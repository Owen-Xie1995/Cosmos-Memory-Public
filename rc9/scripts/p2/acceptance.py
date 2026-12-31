#!/usr/bin/env python3
"""Exercise P4 package lifecycles in fresh macOS temporary directories."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import plistlib
import stat
import subprocess
import sys
import tempfile
import zipfile


sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import APP_NAME, BUNDLE_ID, DEPENDENCY_LOCK_SHA, FORMAT, MODES, CORE_REVISION, SOURCE_LOCK_SHA, archive_name

PROJECT = "P4 Synthetic"
SOURCE = "synthetic:p4/complete/shared-store"
APP = Path("payload") / APP_NAME
PROFILE = Path(".desktop-profile")
SKILL = Path(".agents/skills/cosmos-memory")
ENV = {"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "PYTHONDONTWRITEBYTECODE": "1"}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run(executable: Path | str, *args: Path | str, cwd: Path, request: dict | None = None,
        reject: bool = False, reject_reason: str | None = None, read_stderr: bool = False) -> str:
    command = [str(executable), *map(str, args)]
    result = subprocess.run(
        command,
        cwd=cwd,
        env={**ENV, "TMPDIR": str(cwd)},
        input=json.dumps(request) if request is not None else "",
        capture_output=True,
        text=True,
        timeout=120,
    )
    operation = str(args[0]) if args else Path(executable).name
    rejected = reject or reject_reason is not None
    if (result.returncode != 0) != rejected:
        expectation = "rejection" if rejected else "success"
        raise RuntimeError(
            f"Expected {expectation} for {operation}, received exit {result.returncode}: "
            f"{(result.stderr or result.stdout).strip()[-500:]}"
        )
    if reject_reason is not None:
        require(reject_reason in result.stderr,
                f"Unexpected rejection for {operation}: {result.stderr.strip()[-500:]}")
    return result.stderr if read_stderr else result.stdout


def sums(artifacts: Path) -> dict[str, str]:
    pairs = {}
    for line in (artifacts / "SHA256SUMS.txt").read_text().splitlines():
        value, filename = line.split(maxsplit=1)
        require(len(value) == 64 and all(c in "0123456789abcdef" for c in value),
                f"Invalid checksum for {filename}")
        require(filename not in pairs, f"Duplicate checksum for {filename}")
        pairs[filename] = value
    require(set(pairs) == {archive_name(mode) for mode in MODES}, "Missing or unexpected checksums")
    return pairs


def validate_zip(archive: Path, package: str) -> None:
    with zipfile.ZipFile(archive) as contents:
        require(contents.testzip() is None, "Invalid archive CRC")
        seen = set()
        for member in contents.infolist():
            path = PurePosixPath(member.filename)
            require(not path.is_absolute() and ".." not in path.parts and "\\" not in member.filename,
                    f"Unsafe archive path: {member.filename}")
            require(path.parts and path.parts[0] in {package, "__MACOSX"}, "Unexpected archive root")
            kind = stat.S_IFMT(member.external_attr >> 16)
            if path.parts[0] == "__MACOSX":
                require(kind in (0, stat.S_IFREG, stat.S_IFDIR), "Unexpected AppleDouble member")
                continue
            require(path not in seen, f"Duplicate archive entry: {path}")
            seen.add(path)
            require(kind in (0, stat.S_IFDIR, stat.S_IFREG, stat.S_IFLNK), "Unexpected archive member")
            require(path.suffix not in {".sqlite3", ".sqlite", ".db", ".jsonl"}
                    and path.name not in {"store-binding-v1.json", "selection-v1.json"},
                    f"Installed data or binding in archive: {path}")
            if kind == stat.S_IFLNK:
                target = PurePosixPath(contents.read(member).decode("utf-8"))
                require(not target.is_absolute(), f"Absolute archive link: {path}")
                destination = list(path.parent.parts)
                for part in target.parts:
                    if part == "..":
                        require(len(destination) > 1, f"Escaping archive link: {path}")
                        destination.pop()
                    else:
                        destination.append(part)


def manifest(root: Path) -> dict:
    return json.loads((root / "CANDIDATE.json").read_bytes())


def resources(root: Path, mode: str) -> Path:
    return root / ("payload" if mode == "skill-only" else APP / "Contents/Resources")


def interpreter(root: Path, mode: str) -> Path:
    return resources(root, mode) / "python-runtime/bin/python3.12"


def check_desktop(app: Path, cwd: Path) -> dict:
    # Pin the upgrade contract independently of the builder and its shared constants.
    contents = app / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    require(info.get("CFBundleVersion") == "4209", "Expected Desktop build 4209")
    require(info.get("CFBundleShortVersionString") == "0.4.0" and
            info.get("CFBundleGetInfoString") == "0.4.0-rc.9 (private candidate)", "Desktop version differs")
    require(info.get("CFBundleIdentifier") == BUNDLE_ID == "org.cosmos-memory.p4-candidate",
            "Desktop bundle identifier changed")
    entry = json.loads((contents / "Resources/app/package.json").read_bytes())
    require(entry.get("version") == "0.4.0-rc.9", "Desktop package version differs")
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", app, cwd=cwd)
    details = run("/usr/bin/codesign", "--display", "--verbose=2", app, cwd=cwd, read_stderr=True).splitlines()
    require(f"Identifier={BUNDLE_ID}" in details and "Signature=adhoc" in details,
            "Expected the local ad hoc signature and stable signing identifier")
    return {"bundle_id": info["CFBundleIdentifier"], "build": info["CFBundleVersion"],
            "product_version": entry["version"], "signature": "ad-hoc", "signature_verified": True}


def check_modes(root: Path, mode: str, cwd: Path) -> dict | None:
    app = root / APP
    require(app.is_dir() == (mode != "skill-only"), "Archive App does not match its mode")
    require((root / "payload/skill-source").is_dir() == (mode != "desktop-only"),
            "Archive Skill source does not match its mode")
    require((root / "payload/python-runtime").is_dir() == (mode == "skill-only"),
            "Unexpected standalone Python copy")
    require(not (root / PROFILE).exists() and not (root / SKILL).exists(),
            "Candidate archive includes settings from an installation")
    output = run(interpreter(root, mode), "-I", "-S", "-B", "-c",
                 "import json, platform; print(json.dumps([platform.machine(),platform.python_version()]))",
                 cwd=cwd)
    require(json.loads(output) == ["arm64", "3.12.9"], "Bundled runtime differs from the pinned runtime")
    if mode != "skill-only":
        runtime_source = (resources(root, mode) / "app/user_runtime.cjs").read_text()
        require(BUNDLE_ID in runtime_source and
                "org.cosmos-memory.local13r1-private" not in runtime_source, "Default profile not isolated")
        return check_desktop(app, cwd)
    return None


def inspect_store(root: Path, mode: str, database: Path, cwd: Path) -> dict:
    adapter = resources(root, mode) / "core/cosmos-memory/adapters/user_store_adapter.py"
    result = json.loads(run(interpreter(root, mode), "-I", "-S", "-B", adapter, cwd=cwd,
                            request={"action": "status", "database": str(database)}))
    require(result["ok"] and result["state"] == "READY", "Store is not READY")
    require(result["database"] == str(database) and result["first_project"] == PROJECT and
            result["generation"] == 1, "Unexpected canonical path, first project, or generation")
    metadata = database.stat()
    require(result["identity"] == {"device": metadata.st_dev, "inode": metadata.st_ino},
            "Desktop adapter's file identity differs from the SQLite file")
    return result


def inspect_binding(root: Path, mode: str, store: dict, cwd: Path) -> None:
    database = Path(store["database"])
    if mode != "skill-only":
        selection = json.loads((root / PROFILE / "selection-v1.json").read_bytes())
        require(selection["database"] == str(database) and selection["store_id"] == store["store_id"],
                "Desktop selected a different store")
        desktop = json.loads((root / PROFILE / "binding-v1.json").read_bytes())
        require(Path(desktop["database"]).samefile(database), "Desktop binding points to a different SQLite file")
    else:
        require(not (root / PROFILE).exists(), "Skill Only created a Desktop profile")
    if mode != "desktop-only":
        binding = json.loads((root / SKILL / "store-binding-v1.json").read_bytes())
        require(binding == {"format": "cosmos-skill-store-binding-v1", "data_directory": str(database.parent)},
                "Skill was not explicitly bound to the temporary store")
        location = json.loads(run(interpreter(root, mode), "-I", "-S", "-B", root / SKILL / "scripts/memory.py",
                                  "location", cwd=cwd))
        require(location["initialized"] and Path(location["database"]).samefile(database),
                "Skill's configured database differs from the initialized database")
        result = json.loads(run(interpreter(root, mode), "-I", "-S", "-B", root / SKILL / "scripts/memory.py",
                                "organize", "--project", PROJECT, cwd=cwd, request={"action": "status"}))
        require(result["code"] == "SHARED_MEMORY_READY" and
                result["store_binding"] == {"store_id": store["store_id"], "generation": store["generation"]},
                "Skill's Store ID or generation differs from Desktop adapter")
    else:
        require(not (root / SKILL).exists(), "Desktop Only installed a discoverable Skill")


def verify_shared_write(root: Path, db: Path, store: dict, cwd: Path) -> dict:
    python = interpreter(root, "complete")
    entry = root / SKILL / "scripts/memory.py"
    scope = ["--store-id", store["store_id"], "--generation", str(store["generation"])]
    run(python, "-I", "-S", "-B", entry, *scope, "remember", "--project", PROJECT, "--kind", "fact",
        "--title", "P4 same file acceptance", "--source", SOURCE,
        "--content", "Disposable synthetic validation record.", cwd=cwd)
    rows = json.loads(run(python, "-I", "-S", "-B", entry, "list", "--project", PROJECT, "--brief", cwd=cwd))
    require(len(rows) == 1 and rows[0]["id"].startswith("star-") and rows[0]["status"] == "draft" and
            rows[0]["privacy"] == "private" and rows[0]["source"] == SOURCE and "content" not in rows[0],
            "Unexpected draft or brief metadata")
    context = json.loads(run(python, "-I", "-S", "-B", entry, "context", "--project", PROJECT,
                             "--query", "Disposable synthetic validation", cwd=cwd))
    matches = json.dumps(context["selected_hits"])
    require(len(context["selected_hits"]) == 1 and rows[0]["id"] in matches and SOURCE in matches,
            "Bundled Skill context could not recall the saved synthetic draft")
    updated = inspect_store(root, "complete", db, cwd)
    require(updated["store_id"] == store["store_id"] and updated["identity"] == store["identity"] and
            updated["generation"] == store["generation"] and updated["counts"]["memories"] == 1,
            "Desktop adapter did not observe the same persisted synthetic write")
    return updated


def verify_installed_skill_integrity(install: Path, store: Path) -> None:
    launcher = install / "cosmos"
    skill = install / SKILL
    binding = skill / "store-binding-v1.json"
    original_binding = binding.read_bytes()
    settings = install / ".agents/settings.json"
    settings_bytes = b'{"review_fixture":true}\n'
    with settings.open("xb") as stream:
        stream.write(settings_bytes)
    try:
        # Binding formatting and separate user settings can change independently.
        binding.write_bytes(original_binding + b"\n")
        checked = json.loads(run(launcher, "verify", cwd=install))
        require(checked["verified"] and checked["skill_integrity"] == "verified",
                "Valid mutable state prevented the installed Skill from verifying")
        run(launcher, "attach", "--store-dir", store, cwd=install)
        run(launcher, "status", "--store-dir", store, "--project", PROJECT, cwd=install)
        require(settings.read_bytes() == settings_bytes and binding.read_bytes() == original_binding + b"\n",
                "Verifying or attaching rewrote mutable Skill state")
    finally:
        binding.write_bytes(original_binding)
        settings.unlink()

    program = skill / "scripts/memory.py"
    receipt = skill / "install-manifest.json"
    original_program = program.read_bytes()
    original_receipt = receipt.read_bytes()
    try:
        program.write_bytes(original_program + b"\n# Synthetic integrity regression.\n")
        for args in (("verify",), ("attach", "--store-dir", store),
                     ("status", "--store-dir", store, "--project", PROJECT)):
            output = run(launcher, *args, cwd=install, reject_reason="Installed Skill integrity")
            require(not output.strip(), f"Integrity rejection also emitted a success receipt for {args[0]}")

        forged = json.loads(original_receipt)
        entries = [item for item in forged["files"] if item["path"] == "scripts/memory.py"]
        require(len(entries) == 1, "Synthetic fixture is missing the installed program digest")
        entries[0]["sha256"] = digest(program)
        receipt.write_text(json.dumps(forged) + "\n", encoding="utf-8")
        output = run(launcher, "verify", cwd=install, reject_reason="Installed Skill integrity")
        require(not output.strip(), "Modified Skill with a rehashed manifest emitted a success receipt")
    finally:
        program.write_bytes(original_program)
        receipt.write_bytes(original_receipt)
    run(launcher, "verify", cwd=install)
    run(launcher, "attach", "--store-dir", store, cwd=install)
    run(launcher, "status", "--store-dir", store, "--project", PROJECT, cwd=install)


def scenario(artifacts: Path, mode: str, expected: str, scratch: Path) -> dict:
    archive = artifacts / archive_name(mode)
    require(digest(archive) == expected, f"Checksum mismatch: {archive.name}")
    validate_zip(archive, archive.stem)
    base = scratch / mode
    base.mkdir(mode=0o700)
    expanded = base / "expanded"
    run("/usr/bin/ditto", "-x", "-k", archive, expanded, cwd=base)
    require({item.name for item in expanded.iterdir()} == {archive.stem}, "Unexpected extracted content")
    package = expanded / archive.stem
    receipt = manifest(package)
    require(receipt["format"] == FORMAT and receipt["mode"] == mode and
            receipt["core_revision"] == CORE_REVISION and
            receipt["source_lock_sha256"] == SOURCE_LOCK_SHA and receipt["dependency_lock_sha256"] == DEPENDENCY_LOCK_SHA,
            "Candidate provenance differs from expected")
    launcher = package / "cosmos"
    run(launcher, "verify", cwd=package)
    desktop = check_modes(package, mode, base)

    install = base / "installed"
    run(launcher, "install", "--destination", install, cwd=package)
    installed = install / "cosmos"
    require(manifest(install) == receipt, "Installed provenance differs from package")
    run(installed, "verify", cwd=install)
    if desktop is not None:
        require(check_desktop(install / APP, base) == desktop, "Installed Desktop differs from package")
    run(launcher, "install", "--destination", install, cwd=package, reject=True)
    require(manifest(install) == receipt, "Rejected install changed existing installation")

    store = base / "external-store"
    run(installed, "init", "--store-dir", store, "--project", PROJECT, cwd=install, reject=True)
    require(not store.exists(), "Unapproved initialization created a store")
    nested = install / "unexpected-store"
    run(installed, "init", "--store-dir", nested, "--project", PROJECT, "--approve", cwd=install, reject=True)
    require(not nested.exists(), "Initialization permitted data underneath the uninstall boundary")
    alias = base / "alias-directory"
    alias.symlink_to(base, target_is_directory=True)
    run(installed, "init", "--store-dir", alias / "alias-store", "--project", PROJECT, "--approve",
        cwd=install, reject=True)
    require(not (base / "alias-store").exists(), "Initialization followed a symlink ancestor")

    run(installed, "init", "--store-dir", store, "--project", PROJECT, "--approve", cwd=install)
    require(not (install / PROFILE).exists() and not (install / SKILL).exists(),
            "Initialization attached a client without explicit approval")
    db = store / "memory.sqlite3"
    initial = inspect_store(install, mode, db, base)
    require(initial["counts"]["memories"] == 0, "First-use store was not empty")
    initial_sha = digest(db)
    run(installed, "init", "--store-dir", store, "--project", PROJECT, "--approve", cwd=install, reject=True)
    require(digest(db) == initial_sha and inspect_store(install, mode, db, base) == initial,
            "Rejected initialization changed an existing store")
    run(installed, "attach", "--store-dir", store, cwd=install)
    inspect_binding(install, mode, initial, base)
    status = json.loads(run(installed, "status", "--store-dir", store, "--project", PROJECT, cwd=install))
    require(all(status[field] == initial[field] for field in ("database", "store_id", "generation", "counts")),
            "Installed launcher reports a different Store")
    dash_status = json.loads(run(installed, "status", "--store-dir", store, "--project=-Atlas", cwd=install))
    require(dash_status["store_id"] == initial["store_id"], "Leading dash changed Store scope")
    run(installed, "status", "--store-dir", store, "--project", PROJECT, "--project=-Atlas",
        cwd=install, reject_reason="Repeated scope option")
    if mode != "desktop-only":
        require(dash_status["skill"]["project"] == "-Atlas", "Launcher lost a leading dash in project")
        verify_installed_skill_integrity(install, store)
    require(digest(db) == initial_sha, "Attaching changed SQLite")

    current = verify_shared_write(install, db, initial, base) if mode == "complete" else initial
    before_remove_sha = digest(db)
    retired = base / "retired"
    run(installed, "uninstall", "--retire-to", retired, cwd=install, reject=True)
    require(install.exists() and not retired.exists(), "Unapproved uninstall moved an installation")
    retired.mkdir()
    run(installed, "uninstall", "--retire-to", retired, "--approve", cwd=install, reject=True)
    require(install.exists() and not any(retired.iterdir()), "Uninstall modified an existing retirement target")
    retired.rmdir()
    run(installed, "uninstall", "--retire-to", retired, "--approve", cwd=install)
    require(not install.exists() and (retired / "cosmos").is_file() and manifest(retired) == receipt,
            "Reversible uninstall did not preserve the installed package")
    require(digest(db) == before_remove_sha and inspect_store(retired, mode, db, base) == current,
            "Uninstall changed SQLite bytes, identity, or contents")
    retired.rename(install)
    run(installed, "verify", cwd=install)
    inspect_binding(install, mode, current, base)
    require(digest(db) == before_remove_sha, "Restoring the installation changed the external Store")
    require(digest(archive) == expected, "Acceptance modified the source package")
    result = {
        "mode": mode, "archive": archive.name, "sha256": expected, "installed": True,
        "initial_memory_count": 0, "generation": current["generation"],
        "same_file_binding_verified": True, "synthetic_skill_writes": 1 if mode == "complete" else 0,
        "reversible_uninstall_preserved_store": True,
        "restored_installation_verified": True,
        "protected_cases": ["existing_install", "unapproved_init", "nested_store", "symlink_ancestor",
                            "existing_store", "unapproved_uninstall", "existing_retirement_target"],
    }
    if desktop is not None:
        result["desktop"] = desktop
    if mode != "desktop-only":
        result["protected_cases"].extend(("modified_installed_skill_program", "rehash_of_modified_skill_program"))
        result["mutable_skill_binding_verified"] = True
    if mode == "complete":
        result["skill_context_recall_verified"] = True
        result["separate_agent_settings_preserved"] = True
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifacts", required=True, type=Path)
    parser.add_argument("--receipt", required=True, type=Path)
    args = parser.parse_args()
    require(platform.system() == "Darwin" and platform.machine() == "arm64", "Requires macOS arm64")
    require(not args.receipt.exists() and not args.receipt.is_symlink(), "Receipt path already exists")
    artifacts = args.artifacts.resolve(strict=True)
    expected = sums(artifacts)
    results = []
    with tempfile.TemporaryDirectory(prefix="cosmos-p4-acceptance-", dir="/private/tmp") as scratch:
        for mode in MODES:
            result = scenario(artifacts, mode, expected[archive_name(mode)], Path(scratch))
            results.append(result)
            print(f"PASS {mode}: verified, installed, opened fresh store, attached, and retired", flush=True)
    receipt = {
        "format": "cosmos-p4-local-acceptance-v1",
        "platform": "macos-arm64",
        "core_revision": CORE_REVISION,
        "source_lock_sha256": SOURCE_LOCK_SHA,
        "dependency_lock_sha256": DEPENDENCY_LOCK_SHA,
        "desktop_gui_exercised": False,
        "desktop_first_use_adapter_exercised": True,
        "real_store_used": False,
        "results": results,
    }
    with args.receipt.open("x", encoding="utf-8") as stream:
        json.dump(receipt, stream, indent=2, ensure_ascii=False)
        stream.write("\n")


if __name__ == "__main__":
    main()
