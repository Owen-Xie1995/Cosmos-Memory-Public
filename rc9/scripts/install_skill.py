#!/usr/bin/env python3
"""Install a file-allowlisted daily Skill without a database or user state."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
CORE = ("cosmos.py", "context_builder.py", "retrieval.py", "vector_index.py", "embeddings.py", "evidence.py", "evidence_adapter.py", "classification_store.py", "product_recall.py", "reliable_recall_r1.py", "recall_terms_r1.json")


def install(destination, data_dir=None):
    destination = Path(destination).expanduser().absolute()
    if any(p.is_symlink() for p in (destination, *destination.parents)) or destination.exists():
        raise ValueError("Destination exists or is a symlink; no existing Skill was changed")
    sources = [(ROOT / "skills/cosmos-memory/SKILL.md", "SKILL.md"),
               (ROOT / "skills/cosmos-memory/scripts/memory.py", "scripts/memory.py")]
    sources += [(ROOT / "cosmos-memory/scripts" / name, "scripts/core/" + name) for name in CORE]
    sources += [(ROOT/'cosmos-memory/adapters'/name,'scripts/core/'+name) for name in ('memory_store_lock.py','agent_memory.py','mcp_server.py')]
    if not all(source.is_file() and not source.is_symlink() for source, _ in sources):
        raise ValueError("Required allowlisted source file missing")
    bound=None
    if data_dir:
        bound=Path(data_dir).expanduser().absolute()
        if not bound.is_dir() or any(p.is_symlink() for p in (bound,*bound.parents)) or not (bound/'store-v1.json').is_file() or not (bound/'memory.sqlite3').is_file():
            raise ValueError('An explicitly initialized portable store is required')
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    manifest = []
    for source, relative in sources:
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        manifest.append({"path": relative, "sha256": hashlib.sha256(target.read_bytes()).hexdigest()})
    (destination / "install-manifest.json").write_text(json.dumps({"format": "cosmos-skill-install-v1", "files": manifest}, indent=2) + "\n", encoding="utf-8")
    if bound:
        binding = destination / 'store-binding-v1.json'
        data = (json.dumps({'format': 'cosmos-skill-store-binding-v1', 'data_directory': str(bound)}, ensure_ascii=False) + '\n').encode('utf-8')
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0)
        fd = os.open(binding, flags, 0o600)
        try:
            with os.fdopen(fd, 'wb', closefd=False) as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
        finally:
            os.close(fd)
    return {"installed": str(destination), "files": len(manifest), "database_included": False,
            "dependencies_downloaded": False, "existing_installation_modified": False}


def main():
    parser = argparse.ArgumentParser(description="Install portable Cosmos Memory Skill; existing installs are never overwritten")
    parser.add_argument("--destination", type=Path, default=Path.home() / ".agents/skills/cosmos-memory")
    parser.add_argument('--data-dir',type=Path,help='Explicit existing store binding for this NEW Skill copy; never changes an existing installation')
    args = parser.parse_args()
    try:
        print(json.dumps(install(args.destination,args.data_dir), ensure_ascii=False, indent=2))
        return 0
    except (OSError, ValueError) as error:
        parser.exit(10, "Install stopped: " + str(error) + "\n")


if __name__ == "__main__":
    raise SystemExit(main())
