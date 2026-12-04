#!/usr/bin/env python3
"""Install a new official runtime Skill; never overwrite an existing copy.

The frozen installer and CLI remain byte-identical research evidence. This
entry installs the preserved dependencies, wraps only the new copy's daily CLI,
and explicitly records both the official and historical entry points.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
ADAPTERS = ('agent_memory_runtime.py', 'mcp_runtime.py')


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def install(destination, data_dir=None):
    destination = Path(destination).expanduser().absolute()
    if destination.exists() or any(p.is_symlink() for p in (destination, *destination.parents)):
        raise ValueError('Destination exists or is a symlink; no existing Skill was changed')
    sources = [(ROOT / 'skills/cosmos-memory/scripts/memory_runtime.py', 'scripts/memory.py')]
    sources += [(ROOT / 'cosmos-memory/adapters' / name, 'scripts/core/' + name) for name in ADAPTERS]
    if any(not source.is_file() or source.is_symlink() for source, _ in sources):
        raise ValueError('Required runtime allowlisted source file missing')
    # Reserve the destination through the existing installer's exclusive mkdir.
    # A partial or racing destination is never silently adopted or removed.
    spec = importlib.util.spec_from_file_location('cosmos_frozen_skill_installer', ROOT / 'scripts/install_skill.py')
    legacy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(legacy)
    original = legacy.install(destination, data_dir)
    (destination / 'scripts/memory.py').rename(destination / 'scripts/frozen_memory.py')
    (destination / 'install-manifest.json').rename(destination / 'install-manifest.frozen.json')
    for source, relative in sources:
        target = destination / relative
        if target.exists():
            raise ValueError('Unexpected runtime destination collision; installation left for inspection')
        shutil.copyfile(source, target)
    files = []
    for path in sorted(destination.rglob('*')):
        if path.is_symlink():
            raise ValueError('Unexpected alias in fresh install; installation stopped')
        if path.is_file():
            files.append({'path': path.relative_to(destination).as_posix(), 'sha256': sha(path)})
    manifest = {'format': 'cosmos-skill-runtime-install-v1', 'official_entry': 'scripts/memory.py',
        'official_mcp': 'scripts/core/mcp_runtime.py', 'experimental_reliable_r1_available': False,
        'frozen_research_entries': ['scripts/frozen_memory.py', 'scripts/core/mcp_server.py', 'scripts/core/agent_memory.py'],
        'frozen_installer_sha256': sha(ROOT / 'scripts/install_skill.py'),
        'frozen_cli_sha256': sha(destination / 'scripts/frozen_memory.py'),
        'files': files, 'database_included': False, 'binding_included': data_dir is not None,
        'dependencies_downloaded': False, 'existing_installation_modified': False}
    (destination / 'install-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf8')
    return {**original, 'format': manifest['format'], 'files': len(files),
        'official_entry': manifest['official_entry'], 'official_mcp': manifest['official_mcp'],
        'experimental_reliable_r1_available': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--destination', type=Path, required=True,
        help='Explicit new project-local location; an existing/global installation is never overwritten')
    parser.add_argument('--data-dir', type=Path,
        help='Optional explicit existing store binding for this new Skill only')
    args = parser.parse_args()
    try:
        print(json.dumps(install(args.destination, args.data_dir), ensure_ascii=False, indent=2))
        return 0
    except (OSError, ValueError) as error:
        parser.exit(10, 'Runtime install stopped: ' + str(error) + '\n')


if __name__ == '__main__':
    raise SystemExit(main())
