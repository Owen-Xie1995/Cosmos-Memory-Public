"""Shared integrity checks for the independent macOS candidate packages."""

import hashlib
import json
import os
from pathlib import Path
import platform
import stat


MODES = ("desktop-only", "skill-only", "complete")
FORMAT = "cosmos-source-macos-arm64-v1"
CORE_REVISION = "local.13-r1"
DEPENDENCY_LOCK = "dependencies.macos-arm64.json"
DEPENDENCY_LOCK_SHA = "8b49fbc5668611c107f0ad3ec63ade4174e7b2552b1db9faa5f9f4f409308094"
SOURCE_LOCK = "source.macos-arm64.json"
SOURCE_LOCK_SHA = "e45a8d0283362eeddca5331fe687e4292495927ac48722d8194bce9eff0c0a42"
APP_NAME = "Cosmos Memory P4.app"
BUNDLE_ID = "org.cosmos-memory.p4-candidate"
MANIFEST = "CANDIDATE.json"


def archive_name(mode):
    return f"Cosmos-Memory-P4-{mode}-macos-arm64.zip"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def require_host():
    require(platform.system() == "Darwin" and platform.machine() == "arm64", "macOS arm64 required")


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def inventory(root, *, ignore=()):
    """Record static package files and internal symlinks, without following links."""
    root = Path(root).resolve(strict=True)
    omitted = {MANIFEST, *ignore}
    rows = []
    for parent, dirs, files in os.walk(root, followlinks=False):
        for name in sorted(dirs + files):
            path = Path(parent) / name
            relative = path.relative_to(root).as_posix()
            if relative in omitted:
                if name in dirs:
                    dirs.remove(name)
                continue
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode):
                target = os.readlink(path)
                require(not Path(target).is_absolute() and path.resolve(strict=True).is_relative_to(root),
                        f"Unsafe symlink: {relative}")
                rows.append({"path": relative, "type": "symlink", "target": target})
            elif stat.S_ISREG(info.st_mode):
                require(info.st_nlink == 1, f"Unexpected linked file: {relative}")
                rows.append({"path": relative, "type": "file", "mode": stat.S_IMODE(info.st_mode),
                             "bytes": info.st_size, "sha256": sha(path)})
            else:
                require(stat.S_ISDIR(info.st_mode), f"Unsupported filesystem entry: {relative}")
    return sorted(rows, key=lambda row: row["path"])
