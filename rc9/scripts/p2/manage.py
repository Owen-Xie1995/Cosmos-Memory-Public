#!/usr/bin/env python3
"""Install and manage an isolated Cosmos Memory macOS candidate."""

import argparse
from contextlib import contextmanager
import ctypes
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from common import APP_NAME, BUNDLE_ID, DEPENDENCY_LOCK, DEPENDENCY_LOCK_SHA, FORMAT, MANIFEST, MODES
from common import CORE_REVISION, SOURCE_LOCK, SOURCE_LOCK_SHA, inventory, read_json, require, require_host, sha

RECEIPT = "install-receipt.json"
LOCK = ".operation.lock"
PROFILE = ".desktop-profile"
AGENTS = ".agents"
SKILL_PATH = Path("skills/cosmos-memory")
SKILL_BINDING = "store-binding-v1.json"
SKILL_MANIFEST = "install-manifest.json"
FROZEN_MANIFEST = "install-manifest.frozen.json"
PAYLOAD = ROOT / "payload"
APP = PAYLOAD / APP_NAME
RESOURCES = APP / "Contents/Resources" if APP.is_dir() else PAYLOAD
PYTHON = RESOURCES / "python-runtime/bin/python3.12"
ADAPTER = RESOURCES / "core/cosmos-memory/adapters/user_store_adapter.py"
SKILL = ROOT / AGENTS / SKILL_PATH
ENV = {"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"}


def absolute(value):
    path = Path(value).expanduser()
    require(path.is_absolute() and ".." not in path.parts, "Use an absolute path without '..'")
    require(path.resolve() == path, "Symlink paths are not supported")
    return path


def private_directory(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid() and not info.st_mode & 0o077,
            f"Expected an owner-only directory: {path}")


def safe_parent(path):
    require(path.parent.is_dir() and path.parent.stat().st_uid == os.getuid(),
            "Choose an existing parent folder owned by the current user")


def separate(left, right):
    require(not left.is_relative_to(right) and not right.is_relative_to(left),
            "Keep the Store and installation in separate folders")


def write_private_json(path, value):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, sort_keys=True)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())


def move_new(source, target):
    # Darwin renamex_np with RENAME_EXCL atomically refuses an existing target.
    rename = ctypes.CDLL(None, use_errno=True).renamex_np
    rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(os.fsencode(source), os.fsencode(target), 0x00000004):
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), str(target))


def run_json(command, payload=None, *, env=ENV):
    result = subprocess.run([str(x) for x in command], env=env, cwd=ROOT, check=False,
                            input=None if payload is None else json.dumps(payload), text=True,
                            capture_output=True, timeout=90)
    try:
        value = json.loads(result.stdout)
    except ValueError:
        detail = result.stderr.strip().splitlines()
        raise ValueError(detail[-1] if detail else "Runtime returned no JSON receipt") from None
    require(result.returncode == 0 and value.get("ok", True),
            value.get("code", "Runtime rejected the operation"))
    return value


def package(root, *, installed=False):
    require((root / MANIFEST).is_file() and not (root / MANIFEST).is_symlink(), "Missing candidate manifest")
    manifest = read_json(root / MANIFEST)
    mode = manifest.get("mode")
    require(manifest.get("format") == FORMAT and mode in MODES and
            manifest.get("core_revision") == CORE_REVISION and
            manifest.get("dependency_lock_sha256") == DEPENDENCY_LOCK_SHA and
            manifest.get("source_lock_sha256") == SOURCE_LOCK_SHA,
            "Invalid source or candidate format")
    # The managed Skill is checked separately from mutable workspace settings.
    ignored = (RECEIPT, AGENTS, PROFILE, LOCK) if installed else ()
    require(inventory(root, ignore=ignored) == manifest.get("files"), "Candidate file manifest mismatch")
    for filename, digest in ((DEPENDENCY_LOCK, DEPENDENCY_LOCK_SHA), (SOURCE_LOCK, SOURCE_LOCK_SHA)):
        lock = root / filename
        require(lock.is_file() and not lock.is_symlink() and sha(lock) == digest, f"Candidate lock mismatch: {filename}")
    have_app = (root / "payload" / APP_NAME).is_dir()
    have_skill = (root / "payload/skill-source/scripts/install_runtime_skill.py").is_file()
    have_standalone_python = (root / "payload/python-runtime/bin/python3.12").is_file()
    require((have_app, have_skill, have_standalone_python) ==
            (mode != "skill-only", mode != "desktop-only", mode == "skill-only"), "Mode payload mismatch")
    if have_app:
        app = root / "payload" / APP_NAME
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        require(info.get("CFBundleIdentifier") == BUNDLE_ID, "Desktop identity mismatch")
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    else:
        subprocess.run(["/usr/bin/codesign", "--verify", "--strict",
                        str(root / "payload/python-runtime/bin/python3.12")], check=True)
    return mode


def manifest_hashes(manifest):
    rows = manifest.get("files")
    require(isinstance(rows, list), "Invalid manifest entries")
    hashes = {}
    for row in rows:
        require(isinstance(row, dict) and set(row) == {"path", "sha256"}, "Invalid manifest entry")
        path, digest = row["path"], row["sha256"]
        require(isinstance(path, str) and path not in hashes and isinstance(digest, str)
                and re.fullmatch(r"[0-9a-f]{64}", digest), "Invalid manifest path or digest")
        hashes[path] = digest
    return hashes


def verify_installed_skill(agents):
    """Check the managed Skill against the verified package, without loading it."""
    try:
        # Validate ancestors before checking for a Skill so aliases cannot hide one.
        for directory in (agents, agents / "skills", agents / SKILL_PATH):
            if not os.path.lexists(directory):
                return False
            private_directory(directory)
        skill = agents / SKILL_PATH
        source = PAYLOAD / "skill-source"
        skill_source = source / SKILL_PATH
        frozen_hashes = {
            "SKILL.md": sha(skill_source / "SKILL.md"),
            "scripts/memory.py": sha(skill_source / "scripts/memory.py"),
        }
        for subdir in ("scripts", "adapters"):
            for path in (source / "cosmos-memory" / subdir).iterdir():
                if path.name not in ("agent_memory_runtime.py", "mcp_runtime.py"):
                    frozen_hashes[f"scripts/core/{path.name}"] = sha(path)
        code_hashes = {
            **frozen_hashes,
            "scripts/memory.py": sha(skill_source / "scripts/memory_runtime.py"),
            "scripts/frozen_memory.py": frozen_hashes["scripts/memory.py"],
        }
        for name in ("agent_memory_runtime.py", "mcp_runtime.py"):
            code_hashes[f"scripts/core/{name}"] = sha(source / "cosmos-memory/adapters" / name)

        expected_paths = set(code_hashes) | {SKILL_BINDING, SKILL_MANIFEST, FROZEN_MANIFEST}
        actual_paths = set()
        for path in skill.rglob("*"):
            relative = path.relative_to(skill).as_posix()
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                require(relative in {"scripts", "scripts/core"}, f"Unexpected directory: {relative}")
                private_directory(path)
                continue
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and relative in expected_paths,
                    f"Unexpected file or alias: {relative}")
            actual_paths.add(relative)
        require(actual_paths == expected_paths, "Missing program, manifest, or binding files")
        for path, digest in code_hashes.items():
            require(sha(skill / path) == digest, f"Packaged source digest mismatch: {path}")

        frozen = read_json(skill / FROZEN_MANIFEST)
        require(isinstance(frozen, dict) and set(frozen) == {"format", "files"}
                and frozen.get("format") == "cosmos-skill-install-v1"
                and manifest_hashes(frozen) == frozen_hashes, "Frozen manifest mismatch")
        manifest = read_json(skill / SKILL_MANIFEST)
        metadata = {
            "format": "cosmos-skill-runtime-install-v1",
            "official_entry": "scripts/memory.py",
            "official_mcp": "scripts/core/mcp_runtime.py",
            "product_version": "0.4.0-rc.9",
            "recall_strategy": "current_v2",
            "experimental_reliable_r1_available": False,
            "frozen_research_entries": [],
            "frozen_installer_sha256": sha(source / "scripts/install_skill.py"),
            "frozen_cli_sha256": code_hashes["scripts/frozen_memory.py"],
            "database_included": False,
            "binding_included": True,
            "dependencies_downloaded": False,
            "existing_installation_modified": False,
        }
        require(isinstance(manifest, dict), "Invalid runtime manifest")
        actual_metadata = {key: value for key, value in manifest.items() if key != "files"}
        require(json.dumps(actual_metadata, sort_keys=True) == json.dumps(metadata, sort_keys=True),
                "Runtime manifest metadata mismatch")
        declared = manifest_hashes(manifest)
        # The installer records the initial binding digest. A binding is local
        # state, so validate its schema and scope instead of pinning those bytes.
        require(declared.pop(SKILL_BINDING, None) is not None and
                declared == {**code_hashes, FROZEN_MANIFEST: sha(skill / FROZEN_MANIFEST)},
                "Runtime manifest file list mismatch")
        binding = read_json(skill / SKILL_BINDING)
        require(isinstance(binding, dict) and set(binding) == {"format", "data_directory"}
                and binding["format"] == "cosmos-skill-store-binding-v1"
                and isinstance(binding["data_directory"], str), "Invalid Store binding")
        separate(absolute(binding["data_directory"]), ROOT)
        return True
    except (KeyError, OSError, ValueError) as error:
        raise ValueError(f"Installed Skill integrity: {error}") from error


def installed_mode():
    private_directory(ROOT)
    receipt = ROOT / RECEIPT
    require(receipt.is_file() and not receipt.is_symlink(), "Run install from the extracted package first")
    owned = read_json(receipt)
    require(owned.get("format") == FORMAT and owned.get("installed_at") == str(ROOT) and
            owned.get("manifest_sha256") == sha(ROOT / MANIFEST),
            "Installation ownership receipt does not match")
    mode = package(ROOT, installed=True)
    require(owned.get("mode") == mode, "Installed mode does not match receipt")
    return mode, mode != "desktop-only" and verify_installed_skill(ROOT / AGENTS)


@contextmanager
def operation():
    path = ROOT / LOCK
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        yield
    finally:
        os.close(fd)
        path.unlink()


def desktop_idle():
    singleton = ROOT / PROFILE / "electron-profile/SingletonLock"
    require(not os.path.lexists(singleton), "Quit the candidate Desktop before continuing")


def install(destination):
    mode = package(ROOT)
    separate(destination, ROOT)
    safe_parent(destination)
    require(not os.path.lexists(destination), "The installation destination already exists")
    with tempfile.TemporaryDirectory(prefix=".cosmos-p2-install-", dir=destination.parent) as scratch:
        candidate = Path(scratch) / destination.name
        subprocess.run(["/usr/bin/ditto", str(ROOT), str(candidate)], check=True)
        candidate.chmod(0o700)
        require(package(candidate) == mode, "Installation copy failed verification")
        write_private_json(candidate / RECEIPT, {"format": FORMAT, "mode": mode, "installed_at": str(destination),
                                                 "manifest_sha256": sha(candidate / MANIFEST)})
        move_new(candidate, destination)
    return {"installed": str(destination), "mode": mode}


def store_action(action, store, **options):
    separate(store, ROOT)
    payload = {"action": action, **options}
    payload["directory" if action == "initialize" else "database"] = str(
        store if action == "initialize" else store / "memory.sqlite3")
    info = run_json([PYTHON, "-I", "-S", "-B", ADAPTER], payload)
    require(info.get("state") == "READY", "Store is not ready")
    return info


def check_binding(path, root_key, expected):
    require(path.is_file() and not path.is_symlink(), "Unrecognized binding file")
    value = read_json(path)
    require(value.get(root_key) == expected, "Refusing to change an existing binding")
    return value


def bind_desktop(profile, health):
    info = plistlib.loads((APP / "Contents/Info.plist").read_bytes())
    executable = APP / "Contents/MacOS" / info["CFBundleExecutable"]
    # Use the bundled Electron's Node mode. No system Node or network is needed.
    value = run_json([executable, ROOT / "bind_profile.cjs", RESOURCES / "app/user_runtime.cjs", profile, PYTHON],
                     health, env={**ENV, "ELECTRON_RUN_AS_NODE": "1"})
    require(value["database"] == health["database"] and value["store_id"] == health["store_id"] and
            value["generation"] == health["generation"], "Desktop binding could not be verified")


def attach(mode, store, skill_attached):
    health = store_action("status", store)
    profile = ROOT / PROFILE
    need_skill = mode != "desktop-only" and not skill_attached
    need_profile = mode != "skill-only"
    if skill_attached:
        check_binding(SKILL / SKILL_BINDING, "data_directory", str(store))
    if need_skill:
        require(not os.path.lexists(ROOT / AGENTS), "Workspace .agents already exists; no settings were changed")
    if need_profile and os.path.lexists(profile):
        desktop_idle()
        private_directory(profile)
        require(not os.path.lexists(profile / "pending-initialization-v1.json"), "Desktop first use is pending")
        own = check_binding(profile / "selection-v1.json", "database", health["database"])
        check_binding(profile / "binding-v1.json", "database", health["database"])
        require(own.get("store_id") == health["store_id"], "Desktop Store ID has changed")
        need_profile = False
    with tempfile.TemporaryDirectory(prefix=".cosmos-p2-bind-", dir=ROOT) as scratch:
        stage = Path(scratch)
        if need_skill:
            (stage / AGENTS).mkdir(mode=0o700)
            run_json([PYTHON, "-I", "-S", "-B", PAYLOAD / "skill-source/scripts/install_runtime_skill.py",
                      "--destination", stage / AGENTS / SKILL_PATH, "--data-dir", store])
            require(verify_installed_skill(stage / AGENTS), "Installed Skill integrity: staged Skill missing")
            check_binding(stage / AGENTS / SKILL_PATH / SKILL_BINDING, "data_directory", str(store))
        if need_profile:
            bind_desktop(stage / PROFILE, health)
        published = []
        try:
            for name, created in ((AGENTS, need_skill), (PROFILE, need_profile)):
                if created:
                    move_new(stage / name, ROOT / name)
                    published.append(name)
        except OSError:
            for name in reversed(published):
                move_new(ROOT / name, stage / name)
            raise
    return {"attached": True, "mode": mode, "database": health["database"], "store_id": health["store_id"],
            "generation": health["generation"]}


def status(store, project, skill_attached):
    health = store_action("status", store)
    if skill_attached:
        check_binding(SKILL / SKILL_BINDING, "data_directory", str(store))
        scope = run_json([PYTHON, "-I", "-S", "-B", SKILL / "scripts/memory.py",
                          "--data-dir", store, "organize", "--project=" + project, "--request-json", "-"],
                         {"action": "status"})
        require(scope.get("store_binding") == {"store_id": health["store_id"], "generation": health["generation"]},
                "Skill and Desktop disagree on Store identity")
        require(scope.get("project") == project, "Skill returned a different project")
        health["skill"] = scope
    return health


def uninstall(destination):
    desktop_idle()
    require(not os.path.lexists(ROOT / LOCK), "An installation operation is still in progress")
    safe_parent(destination)
    separate(destination, ROOT)
    for state, key in ((ROOT / PROFILE / "selection-v1.json", "database"),
                       (ROOT / PROFILE / "pending-initialization-v1.json", "database"),
                       (SKILL / SKILL_BINDING, "data_directory")):
        if os.path.lexists(state):
            require(state.is_file() and not state.is_symlink(), "Invalid local binding")
            store = absolute(read_json(state)[key])
            if key == "database":
                store = store.parent
            separate(store, ROOT)
            separate(store, destination)
    require(not any(ROOT.rglob("memory.sqlite3")), "A memory database is inside the installation; keep it in place")
    require(ROOT.stat().st_dev == destination.parent.stat().st_dev, "Choose a retirement path on the same disk")
    move_new(ROOT, destination)
    return {"retired": str(destination), "stores_preserved": True}


class ScopeArgument(argparse.Action):
    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            parser.error(f"Repeated scope option: {option_string}")
        setattr(namespace, self.dest, values)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("verify")
    commands.add_parser("launch")
    commands.add_parser("install").add_argument("--destination", required=True)
    for name in ("init", "attach", "status"):
        cmd = commands.add_parser(name, allow_abbrev=False)
        cmd.add_argument("--store-dir", required=True, action=ScopeArgument)
        if name != "attach":
            cmd.add_argument("--project", required=True, action=ScopeArgument)
        if name == "init":
            cmd.add_argument("--approve", action="store_true", required=True)
    cmd = commands.add_parser("uninstall")
    cmd.add_argument("--retire-to", required=True)
    cmd.add_argument("--approve", action="store_true", required=True)
    args = parser.parse_args()
    require_host()
    if args.command == "verify":
        mode, skill_attached = installed_mode() if os.path.lexists(ROOT / RECEIPT) else (package(ROOT), False)
        skill_integrity = "not-applicable" if mode == "desktop-only" else "not-attached"
        return {"verified": True, "mode": mode, "skill_integrity": "verified" if skill_attached else skill_integrity}
    if args.command == "install":
        return install(absolute(args.destination))
    mode, skill_attached = installed_mode()
    if args.command == "uninstall":
        return uninstall(absolute(args.retire_to))
    if args.command == "launch":
        require(mode != "skill-only", "Skill Only has no Desktop")
        require(not os.path.lexists(ROOT / LOCK), "An installation operation is still in progress")
        subprocess.run(["/usr/bin/open", "-n", "-a", str(APP), "--args", "--profile-directory",
                        str(ROOT / PROFILE)], check=True)
        return {"launched": str(APP)}
    store = absolute(args.store_dir)
    if args.command == "status":
        return status(store, args.project, skill_attached)
    with operation():
        if args.command == "init":
            safe_parent(store)
            require(not os.path.lexists(store), "The Store destination must be new")
            return store_action("initialize", store, project=args.project, approved=args.approve)
        return attach(mode, store, skill_attached)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(main(), ensure_ascii=False, sort_keys=True))
    except (KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        print(f"Stopped: {error}", file=sys.stderr)
        sys.exit(10)
