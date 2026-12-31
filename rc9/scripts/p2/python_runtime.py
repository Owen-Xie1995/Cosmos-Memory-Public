"""Build the bundled Python runtime from a verified python.org installer."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import require, require_host

PYTHON_VERSION = "3.12.9"
PYTHON_SERIES = "3.12"
PYTHON_PKG_SHA256 = "cca03f4d7ed77e93074d64936435d56d1f329870240cdb1ef0fd8e37cdaae8a0"
PSF_INSTALLER = "Developer ID Installer: Python Software Foundation (BMM5U3QVKW)"
INSTALLED_DYLIB = f"/Library/Frameworks/Python.framework/Versions/{PYTHON_SERIES}/Python"
SKIPPED_STDLIB_DIRS = frozenset({
    "site-packages", "test", "tests", "__pycache__", "idlelib", "tkinter",
    "turtledemo", "ensurepip", "venv", "config-3.12-darwin",
})
SKIPPED_EXTENSIONS = frozenset({"_ssl", "_hashlib", "_tkinter"})


def run(*args: os.PathLike | str, timeout: int = 120) -> str:
    result = subprocess.run(
        [os.fspath(arg) for arg in args], stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        env={"PATH": "/usr/bin:/bin:/usr/sbin", "LC_ALL": "C"}, timeout=timeout,
    )
    require(result.returncode == 0,
            f"{Path(args[0]).name} failed ({result.returncode}): {(result.stderr or result.stdout).strip()}")
    return result.stdout


def copy_regular(source: Path, destination: Path) -> None:
    require(source.is_file() and not source.is_symlink(), f"Missing or linked input: {source.name}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with source.open("rb") as reader, destination.open("xb") as writer:
        shutil.copyfileobj(reader, writer)
    destination.chmod(0o755 if source.stat().st_mode & 0o111 else 0o644)


def extract_framework(pkg: Path, work: Path, expected_sha256: str) -> Path:
    require(re.fullmatch(r"[a-f0-9]{64}", expected_sha256), "Invalid Python installer SHA-256 pin")
    verified = work / "python-origin.pkg"
    copy_regular(pkg, verified)
    digest = hashlib.sha256()
    with verified.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    require(digest.hexdigest() == expected_sha256, "Python installer SHA-256 mismatch")
    status = run("/usr/sbin/pkgutil", "--check-signature", verified)
    require(
        re.search(r"^\s*Status: signed by (?:a certificate trusted by macOS|a developer certificate issued by Apple for distribution)\s*$",
                  status, re.MULTILINE)
        and re.search(r"^\s*Notarization: trusted by the Apple notary service\s*$", status, re.MULTILINE)
        and re.search(r"^\s*Signed with a trusted timestamp on:", status, re.MULTILINE)
        and re.search(r"^\s*1\. " + re.escape(PSF_INSTALLER) + r"\s*$", status, re.MULTILINE),
        "Expected trusted Python Software Foundation package signature",
    )
    expanded = work / "expanded"
    # Expand the authenticated installer as data; Installer and its scripts never run.
    run("/usr/sbin/pkgutil", "--expand-full", verified, expanded)
    payload = expanded / "Python_Framework.pkg" / "Payload"
    require(payload.is_dir() and not payload.is_symlink(), "Python framework payload missing")
    frameworks = tuple(payload.glob(f"**/Versions/{PYTHON_SERIES}"))
    require(len(frameworks) == 1, "Unexpected Python framework layout")
    framework = frameworks[0]
    require(framework.is_dir() and framework.resolve() == framework, "Unsafe Python framework alias")
    return framework


def copy_stdlib(source_root: Path, destination_root: Path) -> list[Path]:
    require(source_root.is_dir() and source_root.resolve() == source_root, "Python standard library missing")
    native = []
    for source in sorted(source_root.rglob("*")):
        relative = source.relative_to(source_root)
        if SKIPPED_STDLIB_DIRS.intersection(relative.parts) or source.suffix not in {".py", ".so"}:
            continue
        stem = source.name.split(".", 1)[0]
        if source.suffix == ".so" and (stem in SKIPPED_EXTENSIONS or stem.startswith(("_test", "_xxtest"))):
            continue
        target = destination_root / relative
        copy_regular(source, target)
        if target.suffix == ".so":
            native.append(target)
    require(bool(native), "Python standard library extensions are missing")
    return native


def sign_runtime(executable: Path, dylib: Path, extensions: list[Path]) -> None:
    run("/usr/bin/install_name_tool", "-change", INSTALLED_DYLIB, "@executable_path/../Python", executable)
    run("/usr/bin/install_name_tool", "-id", "@rpath/Python", dylib)
    for file in [dylib, executable, *extensions]:
        loads = run("/usr/bin/otool", "-L", file)
        dependencies = [line.strip().split(" (", 1)[0] for line in loads.splitlines() if line.startswith("\t")]
        require(bool(dependencies), f"Missing Mach-O dependency table: {file.name}")
        for dependency in dependencies:
            require(
                dependency.startswith(("/usr/lib/", "/System/Library/"))
                or dependency in {"@executable_path/../Python", "@rpath/Python"},
                f"Unbundled Python dependency in {file.name}: {dependency}",
            )
        run("/usr/bin/codesign", "--force", "--sign", "-", file)
        run("/usr/bin/codesign", "--verify", "--strict", file)


def verify_runtime(runtime: Path) -> dict:
    code = """import ctypes, hashlib, importlib.util, json, pathlib, platform, sqlite3, sys
root = pathlib.Path(sys.argv[1]).resolve()
assert sys.version_info[:3] == (3, 12, 9) and platform.machine() == 'arm64'
assert sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode
assert sys.path and all(pathlib.Path(path).resolve().is_relative_to(root) for path in sys.path)
assert importlib.util.find_spec('sitecustomize') is None
assert importlib.util.find_spec('numpy') is None
assert hashlib.sha256(b'cosmos-u1').hexdigest() == '8ebd399dea472550c138dd59ba27ff5006cf17f2eed7a849857dabf95f51826a'
with sqlite3.connect(':memory:') as db:
    db.execute('CREATE VIRTUAL TABLE f USING fts5(x)')
print(json.dumps({'version': platform.python_version(), 'architecture': platform.machine(),
                  'sqlite': sqlite3.sqlite_version, 'fts5': True, 'isolated_stdlib_paths': True}))
"""
    result = run(runtime / f"bin/python{PYTHON_SERIES}", "-I", "-S", "-B", "-c", code, runtime)
    return json.loads(result)


def build_python(pkg: Path, destination: Path, license_output: Path, *, expected_sha256: str) -> dict:
    """Create a relocatable runtime and copy its license, without installing the pkg."""
    require(not os.path.lexists(destination), "Python runtime destination already exists")
    require(not os.path.lexists(license_output), "Python notice destination already exists")
    require(expected_sha256 == PYTHON_PKG_SHA256, "Unexpected official Python dependency pin")
    with tempfile.TemporaryDirectory(prefix="cosmos-python-pkg-", dir="/private/tmp") as temporary:
        framework = extract_framework(pkg, Path(temporary), expected_sha256)
        executable = destination / f"bin/python{PYTHON_SERIES}"
        dylib = destination / "Python"
        copy_regular(framework / "Resources/Python.app/Contents/MacOS/Python", executable)
        copy_regular(framework / "Python", dylib)
        stdlib = Path(f"lib/python{PYTHON_SERIES}")
        copy_regular(framework / stdlib / "LICENSE.txt", license_output)
        (destination / "Python._pth").write_text(f"{stdlib}\n{stdlib}/lib-dynload\n", encoding="utf-8")
        extensions = copy_stdlib(framework / stdlib, destination / stdlib)
        sign_runtime(executable, dylib, extensions)
    return {
        **verify_runtime(destination),
        "installer_sha256": expected_sha256,
        "installer_signer": PSF_INSTALLER,
        "native_files": len(extensions) + 2,
    }


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--python-pkg", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--license-output", required=True, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        require_host()
        result = build_python(args.python_pkg, args.output, args.license_output, expected_sha256=PYTHON_PKG_SHA256)
        print(json.dumps(result, sort_keys=True))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Python bootstrap stopped: {error}\n")


if __name__ == "__main__":
    main()
