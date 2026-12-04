"""Local E5 adapter. Importing this module needs only Python's standard library.

This module does not open a memory database, search the Hugging Face cache, or
download anything. A caller must supply an explicitly prepared local snapshot.
The model is loaded lazily; tests can inject a factory without third-party code.
"""

from bisect import bisect_right
from dataclasses import dataclass
import hashlib
import json
import math
from numbers import Real
import os
from pathlib import Path
import struct


MODEL_ID = "intfloat/multilingual-e5-small"
DIMENSIONS = 384
MODEL_MAX_TOKENS = 512
QUERY_PREFIX = "query: "
PASSAGE_PREFIX = "passage: "
CHUNKING_VERSION = "e5-offsets-v1"
OFFLINE_ENVIRONMENT = (
    "HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE",
    "HF_HUB_DISABLE_TELEMETRY", "DO_NOT_TRACK",
)


class EmbeddingError(RuntimeError):
    """A safe, actionable adapter failure without memory text in its message."""


class MissingModelError(EmbeddingError):
    pass


class MissingDependencyError(EmbeddingError):
    pass


class ModelLoadError(EmbeddingError):
    pass


class InvalidInputError(EmbeddingError, ValueError):
    pass


class InvalidEmbeddingError(EmbeddingError, ValueError):
    pass


@dataclass(frozen=True)
class E5Config:
    model_dir: Path | str
    revision: str
    max_tokens: int = MODEL_MAX_TOKENS
    overlap_tokens: int = 32
    batch_size: int = 16

    def __post_init__(self):
        if not isinstance(self.model_dir, (str, Path)) or not str(self.model_dir).strip():
            raise InvalidInputError("An explicit local model directory is required")
        if not isinstance(self.revision, str) or not self.revision.strip():
            raise InvalidInputError("An explicit model revision label is required")
        for name in ("max_tokens", "batch_size"):
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise InvalidInputError(f"{name} must be a positive integer")
        if (isinstance(self.overlap_tokens, bool)
                or not isinstance(self.overlap_tokens, int) or self.overlap_tokens < 0):
            raise InvalidInputError("overlap_tokens must be a nonnegative integer")


@dataclass(frozen=True)
class TextChunk:
    index: int
    text: str
    char_start: int
    char_end: int
    token_count: int


@dataclass(frozen=True)
class EmbeddedChunk:
    chunk: TextChunk
    vector: tuple[float, ...]


def _default_model_factory(*args, **kwargs):
    try:
        from sentence_transformers import SentenceTransformer
    except ImportError:
        raise MissingDependencyError(
            "Local embeddings require the optional sentence-transformers environment; "
            "nothing was installed or downloaded. Existing lexical search remains available."
        ) from None
    return SentenceTransformer(*args, **kwargs)


def _plain_list(value):
    if hasattr(value, "tolist"):
        value = value.tolist()
    if not isinstance(value, (list, tuple)):
        raise ValueError("Expected a one-dimensional sequence")
    return value


def _tokenize(tokenizer, text, *, offsets=False, special=True):
    """Never ask a tokenizer to truncate; sanitize third-party exceptions."""
    try:
        result = tokenizer(
            text, add_special_tokens=special, truncation=False,
            return_offsets_mapping=offsets,
        )
        ids = _plain_list(result["input_ids"])
        if any(isinstance(v, bool) or not isinstance(v, int) for v in ids):
            raise ValueError("Unexpected token shape")
        if not offsets:
            return len(ids)
        spans = _plain_list(result["offset_mapping"])
        if len(spans) != len(ids) or not spans:
            raise ValueError("Missing character offsets")
        previous_start = previous_end = 0
        checked = []
        for span in spans:
            start, end = _plain_list(span)
            if (isinstance(start, bool) or isinstance(end, bool)
                    or not isinstance(start, int) or not isinstance(end, int)
                    or not 0 <= start <= end <= len(text)
                    or start < previous_start or end < previous_end):
                raise ValueError("Invalid character offsets")
            if start < end:
                checked.append((start, end))
            previous_start, previous_end = start, end
        if not checked:
            raise ValueError("Missing non-empty character offsets")
        return checked
    except Exception:
        raise InvalidInputError(
            "The local tokenizer could not produce valid tokens/character offsets; "
            "a compatible fast E5 tokenizer is required. Input was not truncated."
        ) from None


def _snapshot_files(directory):
    """Check explicit paths only; do not look up a model ID or global cache."""
    try:
        root = Path(directory).expanduser().resolve()
        required = ("config.json", "modules.json", "tokenizer_config.json",
                    "1_Pooling/config.json", "model.safetensors")
        if not root.is_dir() or any(not (root / name).is_file() for name in required):
            raise MissingModelError("Incomplete snapshot")
        tokenizer = next((name for name in ("tokenizer.json", "sentencepiece.bpe.model")
                          if (root / name).is_file()), None)
        if tokenizer is None:
            raise MissingModelError("Missing tokenizer")
        names = list(required) + [tokenizer]
        names += [name for name in ("sentence_bert_config.json", "special_tokens_map.json",
                                   "config_sentence_transformers.json", "added_tokens.json")
                  if (root / name).is_file()]
        # If both tokenizer representations exist, both affect snapshot identity.
        for name in ("tokenizer.json", "sentencepiece.bpe.model"):
            if (root / name).is_file() and name not in names:
                names.append(name)
        return root, sorted(names)
    except (OSError, RuntimeError, ValueError):
        raise MissingModelError(
            "The explicitly selected local E5 snapshot is missing or incomplete. "
            "It must contain config/modules/tokenizer files and model.safetensors. "
            "No cache lookup, download, or pickle-only fallback was attempted."
        ) from None


def _read_config(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        raise ModelLoadError("The selected local E5 snapshot has invalid JSON configuration") from None


def _validate_profile(root):
    """Accept the official E5-small structure, not arbitrary local module code.

    This checks the supported recipe, not the origin of the model weights.
    """
    config = _read_config(root / "config.json")
    modules = _read_config(root / "modules.json")
    pooling = _read_config(root / "1_Pooling/config.json")
    tokenizer = _read_config(root / "tokenizer_config.json")
    expected = [("Transformer", ""), ("Pooling", "1_Pooling"), ("Normalize", "2_Normalize")]
    valid = (
        isinstance(config, dict) and config.get("model_type") == "bert"
        and config.get("hidden_size") == DIMENSIONS
        and config.get("max_position_embeddings") == MODEL_MAX_TOKENS
        and not config.get("auto_map")
        and isinstance(modules, list) and len(modules) == len(expected)
        and all(isinstance(item, dict)
                and item.get("type") == "sentence_transformers.models." + kind
                and item.get("path") == path
                for item, (kind, path) in zip(modules, expected))
        and isinstance(pooling, dict) and pooling.get("word_embedding_dimension") == DIMENSIONS
        and pooling.get("pooling_mode_mean_tokens") is True
        and all(value is False for key, value in pooling.items()
                if key.startswith("pooling_mode_") and key != "pooling_mode_mean_tokens")
        and pooling.get("include_prompt", True) is True
        and isinstance(tokenizer, dict) and not tokenizer.get("auto_map")
        and tokenizer.get("tokenizer_class", "XLMRobertaTokenizer")
        in ("XLMRobertaTokenizer", "XLMRobertaTokenizerFast")
    )
    if not valid:
        raise ModelLoadError("The local snapshot does not match the supported multilingual-e5-small profile")
    extra_path = root / "config_sentence_transformers.json"
    if extra_path.is_file():
        extra = _read_config(extra_path)
        if not isinstance(extra, dict) or extra.get("truncate_dim") not in (None, DIMENSIONS):
            raise ModelLoadError("The local snapshot requests unsupported embedding truncation")
    bert_path = root / "sentence_bert_config.json"
    if bert_path.is_file():
        bert = _read_config(bert_path)
        if not isinstance(bert, dict) or bert.get("do_lower_case", False) is not False:
            raise ModelLoadError("The local E5 snapshot must preserve input case")


def _snapshot_fingerprint(root, names):
    digest = hashlib.sha256()
    try:
        for name in names:
            encoded_name = name.encode("utf-8")
            digest.update(len(encoded_name).to_bytes(8, "little") + encoded_name)
            with (root / name).open("rb") as handle:
                digest.update(os.fstat(handle.fileno()).st_size.to_bytes(8, "little"))
                for block in iter(lambda: handle.read(1024 * 1024), b""):
                    digest.update(block)
    except OSError:
        raise ModelLoadError("Unable to fingerprint the selected local model files") from None
    return digest.hexdigest()


def _normalize_vector(value):
    try:
        values = _plain_list(value)
        if len(values) != DIMENSIONS:
            raise ValueError("Wrong dimension")
        if any(isinstance(v, bool) or not isinstance(v, Real) for v in values):
            raise ValueError("Non-numeric vector")
        values = [float(v) for v in values]
        if not all(math.isfinite(v) for v in values):
            raise ValueError("Non-finite vector")
        scale = max(abs(v) for v in values)
        if not scale:
            raise ValueError("Zero vector")
        scaled = [v / scale for v in values]
        norm = math.sqrt(math.fsum(v * v for v in scaled))
        # Materialize float32 using stdlib only; a future index can store <f4.
        return tuple(struct.unpack("<f", struct.pack("<f", v / norm))[0] for v in scaled)
    except Exception:
        raise InvalidEmbeddingError(
            "The backend must return finite, nonzero 384-dimensional numeric vectors"
        ) from None


class LocalE5Adapter:
    def __init__(self, config: E5Config, *, model_factory=None):
        self.config = config
        self._factory = model_factory
        self._model = None
        self._tokenizer = None
        self._max_tokens = None
        self._metadata = None

    def load(self):
        if self._model is not None:
            return self
        root, names = _snapshot_files(self.config.model_dir)
        _validate_profile(root)
        # Deliberately process-wide and enforced before any optional import.
        # local_files_only also protects callers that imported HF earlier.
        for name in OFFLINE_ENVIRONMENT:
            os.environ[name] = "1"
        factory = self._factory if self._factory is not None else _default_model_factory
        try:
            model = factory(
                str(root), device="cpu", local_files_only=True, trust_remote_code=False,
                model_kwargs={"local_files_only": True, "trust_remote_code": False,
                              "use_safetensors": True},
            )
        except MissingDependencyError:
            if self._factory is None:
                raise
            raise ModelLoadError("The injected local model factory could not load the snapshot") from None
        except Exception:
            raise ModelLoadError(
                "The selected local E5 snapshot could not be loaded on CPU. "
                "No remote fallback or automatic installation was attempted."
            ) from None
        try:
            if model.get_sentence_embedding_dimension() != DIMENSIONS:
                raise ModelLoadError("The selected model must produce 384-dimensional E5 vectors")
            tokenizer = model.tokenizer
            if not callable(tokenizer) or getattr(tokenizer, "is_fast", None) is False:
                raise ModelLoadError("A compatible fast E5 tokenizer is required")
            limits = [MODEL_MAX_TOKENS, self.config.max_tokens]
            for limit in (model.max_seq_length, tokenizer.model_max_length):
                if isinstance(limit, bool) or not isinstance(limit, int) or limit <= 0:
                    raise ModelLoadError("The local model/tokenizer has an invalid token limit")
                limits.append(limit)
            max_tokens = min(limits)
            overhead = max(_tokenize(tokenizer, prefix) for prefix in (QUERY_PREFIX, PASSAGE_PREFIX))
            if max_tokens <= overhead or self.config.overlap_tokens >= max_tokens - overhead:
                raise InvalidInputError("Token budget must leave room for text and the requested overlap")
        except EmbeddingError:
            raise
        except Exception:
            raise ModelLoadError(
                "The selected local E5 snapshot could not be loaded on CPU. "
                "No remote fallback or automatic installation was attempted."
            ) from None
        recipe = {
            "model_id": MODEL_ID, "revision": self.config.revision,
            "revision_verified": False,
            "model_fingerprint": _snapshot_fingerprint(root, names),
            "dimensions": DIMENSIONS, "max_tokens": max_tokens,
            "query_prefix": QUERY_PREFIX, "passage_prefix": PASSAGE_PREFIX,
            "normalization": "l2", "pooling": "masked-mean",
            "dtype": "float32", "device": "cpu",
            "chunking_version": CHUNKING_VERSION, "overlap_tokens": self.config.overlap_tokens,
            "backend": "injected" if self._factory is not None else "sentence-transformers",
        }
        recipe["config_fingerprint"] = hashlib.sha256(
            json.dumps(recipe, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        self._model, self._tokenizer = model, tokenizer
        self._max_tokens, self._metadata = max_tokens, recipe
        return self

    def metadata(self):
        self.load()
        return dict(self._metadata)

    @staticmethod
    def _validate_text(text):
        if not isinstance(text, str) or not text.strip():
            raise InvalidInputError("Embedding input must be nonempty text")

    def chunk_passage(self, text):
        self._validate_text(text)
        self.load()
        spans = _tokenize(self._tokenizer, text, offsets=True, special=False)
        ends = [end for _, end in spans]
        chunks, start = [], 0
        while start < len(text):
            first = bisect_right(ends, start)
            if first >= len(spans):
                # Only tokenizer-ignored trailing whitespace remains.
                if chunks:
                    tail = text[chunks[-1].char_start:len(text)]
                    count = _tokenize(self._tokenizer, PASSAGE_PREFIX + tail)
                    if count <= self._max_tokens:
                        chunks[-1] = TextChunk(chunks[-1].index, tail, chunks[-1].char_start, len(text), count)
                        break
                tail = text[start:len(text)]
                count = _tokenize(self._tokenizer, PASSAGE_PREFIX + tail)
                if count <= self._max_tokens:
                    chunks.append(TextChunk(len(chunks), tail, start, len(text), count))
                    break
                raise InvalidInputError(
                    "A passage unit cannot fit the token budget with the E5 prefix; "
                    "no text was silently discarded."
                )
            # Include trailing tokenizer-ignored whitespace with the last chunk.
            last = min(len(spans), first + self._max_tokens)
            accepted = None
            min_end = chunks[-1].char_end if chunks else 0
            while last > first:
                end = len(text) if last == len(spans) else spans[last - 1][1]
                count = _tokenize(self._tokenizer, PASSAGE_PREFIX + text[start:end])
                if end > start and end > min_end and count <= self._max_tokens:
                    accepted = TextChunk(len(chunks), text[start:end], start, end, count)
                    break
                last -= 1
            if accepted is None:
                if chunks and start < chunks[-1].char_end:
                    # Drop overlap when multi-token boundaries prevent advancing char_end.
                    start = chunks[-1].char_end
                    continue
                raise InvalidInputError(
                    "A passage unit cannot fit the token budget with the E5 prefix; "
                    "no text was silently discarded."
                )
            chunks.append(accepted)
            if accepted.char_end == len(text):
                break
            if self.config.overlap_tokens:
                overlap_index = max(first, last - self.config.overlap_tokens)
                next_start = min(accepted.char_end, spans[overlap_index][0])
            else:
                next_start = accepted.char_end
            # Repeated offsets (e.g. multi-token Unicode characters) must never
            # trap the splitter. If necessary reduce overlap, preserving coverage.
            start = next_start if next_start > start else accepted.char_end
        return chunks

    def _encode(self, texts):
        for text in texts:
            if _tokenize(self._tokenizer, text) > self._max_tokens:
                raise InvalidInputError("Prefixed input exceeds the local E5 token budget")
        vectors = []
        for start in range(0, len(texts), self.config.batch_size):
            batch = texts[start:start + self.config.batch_size]
            try:
                raw = _plain_list(self._model.encode(
                    batch, batch_size=self.config.batch_size, show_progress_bar=False,
                    convert_to_numpy=False, convert_to_tensor=False,
                    normalize_embeddings=True, precision="float32", device="cpu", prompt="",
                ))
            except Exception:
                raise EmbeddingError("Local E5 encoding failed; input and backend details were omitted") from None
            if len(raw) != len(batch):
                raise InvalidEmbeddingError("The backend returned an unexpected number of vectors")
            vectors.extend(_normalize_vector(value) for value in raw)
        return vectors

    def embed_query(self, text):
        self._validate_text(text)
        self.load()
        return self._encode([QUERY_PREFIX + text])[0]

    def embed_passages(self, text):
        chunks = self.chunk_passage(text)
        vectors = self._encode([PASSAGE_PREFIX + chunk.text for chunk in chunks])
        return [EmbeddedChunk(chunk, vector) for chunk, vector in zip(chunks, vectors)]
