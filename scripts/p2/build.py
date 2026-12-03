#!/usr/bin/env python3
"""Build the three macOS arm64 candidates from pinned sources and official assets."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from common import APP_NAME, BUNDLE_ID, DEPENDENCY_LOCK, DEPENDENCY_LOCK_SHA, FORMAT, MANIFEST, MODES
from common import CORE_REVISION, SOURCE_LOCK, SOURCE_LOCK_SHA, archive_name, inventory, read_json, require, require_host, sha
from python_runtime import build_python

R1_PROFILE = "org.cosmos-memory.local13r1-private"
POLICY = "release/allowlist.local13r1.json"
LEGACY_HTML = "cosmos-memory/assets/cosmos3d.html"
SUPPORT = ("cosmos", "manage.py", "common.py", "bind_profile.cjs")
INSTALLERS = {"scripts/install_runtime_skill.py", "scripts/install_skill.py"}
SKILL_FILES = {
    *INSTALLERS,
    "skills/cosmos-memory/SKILL.md",
    "skills/cosmos-memory/scripts/memory.py",
    "skills/cosmos-memory/scripts/memory_runtime.py",
    "cosmos-memory/adapters/agent_memory.py",
    "cosmos-memory/adapters/agent_memory_runtime.py",
    "cosmos-memory/adapters/mcp_runtime.py",
    "cosmos-memory/adapters/mcp_server.py",
    "cosmos-memory/adapters/memory_store_lock.py",
    "cosmos-memory/scripts/classification_store.py",
    "cosmos-memory/scripts/context_builder.py",
    "cosmos-memory/scripts/cosmos.py",
    "cosmos-memory/scripts/embeddings.py",
    "cosmos-memory/scripts/evidence.py",
    "cosmos-memory/scripts/evidence_adapter.py",
    "cosmos-memory/scripts/product_recall.py",
    "cosmos-memory/scripts/recall_terms_r1.json",
    "cosmos-memory/scripts/reliable_recall_r1.py",
    "cosmos-memory/scripts/retrieval.py",
    "cosmos-memory/scripts/vector_index.py",
}
ELECTRON_COMPANIONS = ("LICENSE", "LICENSES.chromium.html", "version")


def command(*argv, timeout=180):
    return subprocess.check_output(list(map(str, argv)), stderr=subprocess.PIPE, timeout=timeout)


def input_file(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and path.resolve(strict=True) == path,
            f"Expected a regular input without aliases: {path.name}")
    return path


def verified_source():
    lock = input_file(ROOT / "release" / SOURCE_LOCK)
    require(sha(lock) == SOURCE_LOCK_SHA, "Source lock checksum differs")
    metadata = read_json(lock)
    require(metadata["format"] == "cosmos-source-lock-v1" and metadata["core_revision"] == CORE_REVISION,
            "Source lock scope differs")

    files = {}
    for name, entry in metadata["files"].items():
        relative = PurePosixPath(name)
        require(relative.parts and not relative.is_absolute() and ".." not in relative.parts,
                f"Unsafe source path: {name}")
        path = input_file(ROOT / relative)
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == entry["sha256"], f"Source checksum differs: {name}")
        files[name] = data

    policy = read_json(ROOT / POLICY)
    require(not policy["core_globs"], "Source policy must use exact paths")
    desktop = {"apps/desktop/" + name for name in policy["app_files"]}
    core = {*policy["core_files"], LEGACY_HTML}
    groups = {"desktop": desktop, "core": core, "installer": INSTALLERS, "policy": {POLICY}}
    require(len(desktop) == 43 and len(core) == 36 and SKILL_FILES <= core | INSTALLERS,
            "Source lock does not cover the product and the Skill")
    require({name: scope for scope, names in groups.items() for name in names}
            == {name: item["scope"] for name, item in metadata["files"].items()}, "Source lock and policy differ")
    return files, desktop, core


def verified_dependency_lock():
    path = input_file(ROOT / "release" / DEPENDENCY_LOCK)
    require(sha(path) == DEPENDENCY_LOCK_SHA, "Official dependency lock checksum differs")
    lock = read_json(path)
    require(lock["format"] == "cosmos-p4-macos-arm64-dependencies-v1", "Invalid dependency lock format")
    return lock


def dependency_copy(path, pin, work):
    source = input_file(path.absolute())
    target = work / pin["filename"]
    shutil.copyfile(source, target)
    require(target.stat().st_size == pin["bytes"] and sha(target) == pin["sha256"],
            f"Official dependency checksum differs: {pin['filename']}")
    return target


def extract(archive, destination, expected_root, companions=()):
    roots = {expected_root, *companions}
    with zipfile.ZipFile(archive) as zipped:
        seen = set()
        for entry in zipped.infolist():
            parts = entry.filename.rstrip("/").split("/")
            require(parts[0] in (roots | {"__MACOSX"}) and all(parts) and "." not in parts
                    and ".." not in parts and "\\" not in entry.filename, f"Unsafe ZIP entry: {entry.filename}")
            key = tuple(part.casefold() for part in parts)
            require(key not in seen, f"Duplicate ZIP entry: {entry.filename}")
            seen.add(key)
            kind = stat.S_IFMT(entry.external_attr >> 16)
            require(kind in (0, stat.S_IFDIR, stat.S_IFREG, stat.S_IFLNK), "Unexpected ZIP member type")
            if kind == stat.S_IFLNK:
                require(parts[0] == expected_root, "ZIP symlink is outside the bundle")
                link = PurePosixPath(zipped.read(entry).decode("utf-8"))
                require(not link.is_absolute(), f"Absolute ZIP symlink: {entry.filename}")
                depth = len(parts) - 2
                for component in link.parts:
                    depth += -1 if component == ".." else 1
                    require(depth >= 0, f"Escaping ZIP symlink: {entry.filename}")
        require(zipped.testzip() is None, f"ZIP CRC check failed: {archive.name}")
    destination.mkdir(mode=0o700)
    command("/usr/bin/ditto", "-x", "-k", archive, destination)
    root = destination / expected_root
    require(root.is_dir() and not root.is_symlink(), f"Missing ZIP root: {expected_root}")
    require({path.name for path in destination.iterdir()} == roots, "Unexpected extracted root")
    for name in companions:
        input_file(destination / name)
    inventory(root)
    return root


def signing_check(path, *, deep=False):
    command("/usr/bin/codesign", "--verify", "--strict", *(("--deep",) if deep else ()), path)


def copy_tree(source, destination):
    command("/usr/bin/ditto", source, destination)


def write_json(path, data):
    with path.open("x", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, sort_keys=True, indent=2)
        handle.write("\n")


def copy_sources(root, files, names, *, strip=""):
    for name in sorted(names):
        target = root / name.removeprefix(strip)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(files[name])


def prepare_desktop(archive, work, dependencies, runtime, python_notice, files, desktop_files, core):
    expanded = work / "electron"
    app = extract(archive, expanded, "Electron.app", ELECTRON_COMPANIONS)
    require((expanded / "version").read_text().strip().lstrip("v") == dependencies["electron"]["version"],
            "Electron version file differs")
    # The official Electron ZIP is linker-signed without a sealed resource
    # envelope. The official SHA-256 pins the input. Seal the finished app below.
    executable = app / "Contents/MacOS/Electron"
    require(command("/usr/bin/lipo", "-archs", executable).decode().split() == ["arm64"],
            "Electron executable must be arm64")
    name = APP_NAME.removesuffix(".app")
    executable.rename(executable.with_name(name))

    contents = app / "Contents"
    resources = contents / "Resources"
    (resources / "default_app.asar").unlink()
    copy_sources(resources / "app", files, desktop_files, strip="apps/desktop/")
    copy_tree(core, resources / "core")
    copy_tree(runtime, resources / "python-runtime")
    # The source preview uses the generic macOS app icon.
    (resources / "electron.icns").unlink()
    notices = resources / "THIRD_PARTY_NOTICES"
    copy_tree(python_notice, notices)
    shutil.copyfile(expanded / "LICENSE", notices / "ELECTRON-LICENSE.txt")
    shutil.copyfile(expanded / "LICENSES.chromium.html", notices / "LICENSES.chromium.html")
    metadata = read_json(notices / "runtime-components.json")
    metadata["electron"] = dependencies["electron"]
    (notices / "runtime-components.json").unlink()
    write_json(notices / "runtime-components.json", metadata)

    entry = read_json(resources / "app/package.json")
    require(entry["main"] == "user_main.cjs" and entry["version"] == "0.3.0-local.13-r1",
            "Unexpected Desktop entry point")
    require(not (resources / "app/preview-instance.json").exists(), "A workspace binding was bundled")
    control = resources / "app/user_runtime.cjs"
    source = control.read_text(encoding="utf-8")
    require(source.count(R1_PROFILE) == 1 and BUNDLE_ID not in source, "R1 profile namespace differs")
    control.write_text(source.replace(R1_PROFILE, BUNDLE_ID), encoding="utf-8")

    main = contents / "Info.plist"
    info = plistlib.loads(main.read_bytes())
    require(info["CFBundleIdentifier"] == "com.github.Electron", "Unexpected upstream Electron identity")
    info.update(CFBundleDisplayName=name, CFBundleName=name, CFBundleIdentifier=BUNDLE_ID,
                CFBundleShortVersionString="0.3.0", CFBundleVersion="4131",
                CFBundleExecutable=name,
                CFBundleGetInfoString="0.3.0-local.13 R1 (P4 candidate)")
    info.pop("CFBundleIconFile", None)
    info.pop("ElectronTeamID", None)
    main.write_bytes(plistlib.dumps(info))
    patches = [control, main]
    for helper in sorted((contents / "Frameworks").glob("*.app/Contents/Info.plist")):
        info = plistlib.loads(helper.read_bytes())
        identifier = info["CFBundleIdentifier"]
        require(identifier.startswith("com.github.Electron."), "Unexpected upstream Electron helper identity")
        info.update(CFBundleIdentifier=BUNDLE_ID + identifier.removeprefix("com.github.Electron"),
                    CFBundleName=name + " Helper", CFBundleDisplayName=name + " Helper")
        helper.write_bytes(plistlib.dumps(info))
        patches.append(helper)
    require(len(patches) >= 3, "Electron helper identities missing")
    require(inventory(core) == inventory(resources / "core"), "Packaged Desktop Core differs")
    command("/usr/bin/codesign", "--force", "--deep", "--sign", "-", app)
    signing_check(app, deep=True)
    return app, [path.relative_to(app).as_posix() for path in patches]


def make_candidate(work, mode, desktop, runtime, core, notices, files, patches):
    archive = work / archive_name(mode)
    package = work / "packages" / archive.stem
    payload = package / "payload"
    payload.mkdir(parents=True)
    for basename in SUPPORT:
        shutil.copy2(HERE / basename, package / basename)
    (package / "cosmos").chmod(0o755)
    shutil.copyfile(ROOT / "docs/P2_MACOS_CANDIDATES.md", package / "INSTALL.md")
    for lock in (DEPENDENCY_LOCK, SOURCE_LOCK):
        shutil.copyfile(ROOT / "release" / lock, package / lock)
    if mode == "skill-only":
        copy_tree(runtime, payload / "python-runtime")
        copy_tree(core, payload / "core")
        copy_tree(notices, payload / "THIRD_PARTY_NOTICES")
        require(inventory(core) == inventory(payload / "core"), "Packaged Skill Core differs")
    else:
        copy_tree(desktop, payload / APP_NAME)
        signing_check(payload / APP_NAME, deep=True)
    if mode != "desktop-only":
        copy_sources(payload / "skill-source", files, SKILL_FILES)
    info = {
        "format": FORMAT, "mode": mode, "core_revision": CORE_REVISION,
        "dependency_lock_sha256": DEPENDENCY_LOCK_SHA, "source_lock_sha256": SOURCE_LOCK_SHA,
        "desktop": None if mode == "skill-only" else {
            "bundle": f"payload/{APP_NAME}", "identifier": BUNDLE_ID, "signature": "ad-hoc",
            "notarized": False, "isolated_profile_and_plists": patches,
        },
        "files": inventory(package),
    }
    write_json(package / MANIFEST, info)
    command("/usr/bin/ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", package, archive)
    roundtrip = extract(archive, work / f"verify-{mode}", package.name)
    require(inventory(roundtrip) == info["files"]
            and (roundtrip / MANIFEST).read_bytes() == (package / MANIFEST).read_bytes(),
            f"Archive roundtrip differs: {mode}")
    if mode == "skill-only":
        signing_check(roundtrip / "payload/python-runtime/bin/python3.12")
    else:
        signing_check(roundtrip / "payload" / APP_NAME, deep=True)
    return {"mode": mode, "name": archive.name, "bytes": archive.stat().st_size, "sha256": sha(archive),
            "candidate_manifest_sha256": sha(package / MANIFEST),
            "archive_roundtrip_verified": True, "roundtrip_signature_verified": True}


def build(args):
    require_host()
    require(args.output.is_absolute() and not os.path.lexists(args.output), "Output must be a new absolute directory")
    files, desktop_files, core_files = verified_source()
    dependencies = verified_dependency_lock()
    with tempfile.TemporaryDirectory(prefix="cosmos-p4-build-", dir="/private/tmp") as stage:
        work = Path(stage)
        electron = dependency_copy(args.electron_zip, dependencies["electron"], work)
        python = dependency_copy(args.python_pkg, dependencies["python"], work)
        core = work / "core"
        copy_sources(core, files, core_files)
        runtime = work / "python-runtime"
        notices = work / "notices"
        notices.mkdir()
        runtime_info = build_python(python, runtime, notices / "PYTHON-LICENSE.txt",
                                    expected_sha256=dependencies["python"]["sha256"])
        write_json(notices / "runtime-components.json", {
            "python": dependencies["python"],
            "runtime_verification": runtime_info,
            "sqlite_notice": "https://www.sqlite.org/copyright.html",
        })
        app, patches = prepare_desktop(electron, work, dependencies, runtime, notices, files, desktop_files, core)
        artifacts = [make_candidate(work, mode, app, runtime, core, notices, files, patches) for mode in MODES]
        with tempfile.TemporaryDirectory(prefix=".cosmos-p4-output-", dir=args.output.parent) as staging:
            output = Path(staging) / "artifacts"
            output.mkdir(mode=0o700)
            for item in artifacts:
                name = item["name"]
                shutil.copyfile(work / name, output / name)
                require(sha(output / name) == item["sha256"], f"Output copy differs: {name}")
            (output / "SHA256SUMS.txt").write_text("".join(
                f"{item['sha256']}  {item['name']}\n" for item in artifacts), encoding="utf-8")
            write_json(output / "BUILD.json", {
                "format": "cosmos-source-macos-arm64-build-v1", "core_revision": CORE_REVISION,
                "verified_source_files": len(files),
                "dependency_lock_sha256": DEPENDENCY_LOCK_SHA, "source_lock_sha256": SOURCE_LOCK_SHA,
                "core_file_count": len(core_files), "shared_core_verified": True,
                "python_runtime": runtime_info, "official_dependencies": dependencies,
                "historical_build_inputs_used": False, "user_data_in_packages": False, "artifacts": artifacts,
            })
            require(not os.path.lexists(args.output), "Output already exists")
            output.rename(args.output)
    for item in artifacts:
        print(f"{item['sha256']}  {item['name']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--electron-zip", type=Path, required=True)
    parser.add_argument("--python-pkg", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    os.umask(0o077)
    try:
        build(parser.parse_args())
    except subprocess.CalledProcessError as error:
        detail = (error.stderr or b"").decode(errors="replace") if isinstance(error.stderr, bytes) else error.stderr or ""
        parser.exit(1, f"{Path(error.cmd[0]).name} failed: {detail.strip()}\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"Build stopped: {error}\n")


if __name__ == "__main__":
    main()
