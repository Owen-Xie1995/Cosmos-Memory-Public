"""Exercise a source-only Skill install using the caller's Python 3.12."""

import hashlib
import json
import os
from pathlib import Path
import platform
import re
import sqlite3
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
PROJECT = 'Synthetic source Skill'
TITLE = 'Synthetic installation note'
BODY = 'The cobalt observatory tracks synthetic stars.'
SOURCE = 'synthetic:source-skill-smoke'


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def run_python(script, arguments, cwd, env, *, error=None):
    result = subprocess.run(
        [sys.executable, '-I', '-S', '-B', str(script), *map(str, arguments)],
        cwd=cwd, env=env, capture_output=True, text=True, encoding='utf-8', timeout=45,
    )
    if error is None:
        require(result.returncode == 0, f'{script.name} failed: {result.stderr.strip()}')
    else:
        require(result.returncode == 10 and error in result.stderr,
                f'{script.name} did not reject with the expected error: {error}')
    return result.stdout


def inventory(directory):
    paths = list(directory.rglob('*'))
    require(not any(path.is_symlink() for path in paths), 'Skill installation contains an alias')
    return {path.relative_to(directory).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in paths if path.is_file()}


def verify_installation(destination, installed):
    manifest = json.loads((destination / 'install-manifest.json').read_text(encoding='utf-8'))
    require(installed['format'] == manifest['format'] == 'cosmos-skill-runtime-install-v1',
            'The installed Skill must use the official runtime format')
    require(installed['official_entry'] == manifest['official_entry'] == 'scripts/memory.py',
            'The installed Skill must have the supported daily entry point')
    require(manifest['frozen_research_entries'] == [], 'A product install must not claim historical research provenance')
    require(not any(manifest[key] for key in ('database_included', 'binding_included', 'dependencies_downloaded',
                                             'existing_installation_modified')), 'Unexpected install state')
    files = inventory(destination)
    declared = {item['path']: item['sha256'] for item in manifest['files']}
    require(declared == {name: digest for name, digest in files.items() if name != 'install-manifest.json'}
            and len(declared) == len(manifest['files']) == installed['files'], 'Skill manifest differs from installed bytes')
    require(all(Path(name).suffix in {'.md', '.py', '.json'} for name in files),
            'The source Skill installation must contain only text sources and manifests')
    return files, installed['files']


def main():
    require(sys.version_info[:2] == (3, 12), 'Select a caller-provided Python 3.12 interpreter')
    with sqlite3.connect(':memory:') as probe:
        probe.execute('CREATE VIRTUAL TABLE preview_fts USING fts5(body)')

    with tempfile.TemporaryDirectory(prefix='cosmos-source-skill-') as temporary:
        root = Path(temporary).resolve()
        home, temporary_files, workspace = (root / name for name in ('home', 'tmp', 'workspace'))
        for directory in (home, temporary_files, workspace):
            directory.mkdir(mode=0o700)
        env = {'HOME': str(home), 'USERPROFILE': str(home), 'TMPDIR': str(temporary_files), 'PATH': os.defpath,
               'LOCALAPPDATA': str(home / 'Local'), 'XDG_CONFIG_HOME': str(home / 'config'),
               'XDG_DATA_HOME': str(home / 'data'), 'LANG': 'en_US.UTF-8'}
        if sys.platform == 'win32':
            env.update(SystemRoot=os.environ['SystemRoot'], TEMP=str(temporary_files), TMP=str(temporary_files))
        destination = workspace / '.agents/skills/cosmos-memory'
        data_dir = root / 'synthetic-store'
        installer = ROOT / 'scripts/install_runtime_skill.py'
        install_args = ('--destination', destination)
        installed = json.loads(run_python(installer, install_args, workspace, env))
        files, manifest_count = verify_installation(destination, installed)
        entry = destination / installed['official_entry']

        def skill(*args, cwd=workspace, error=None):
            return run_python(entry, ('--data-dir', data_dir, *args), cwd, env, error=error)

        location = json.loads(skill('location'))
        database = data_dir / 'memory.sqlite3'
        require(location['data_directory'] == str(data_dir) and location['database'] == str(database)
                and location['initialized'] is False and not location['model_or_network_calls']
                and not data_dir.exists(), 'Location must honor the explicit path without creating it')
        skill('list', '--project', PROJECT, '--brief', error='STORE_MISSING_RUN_INIT_ONLY_FOR_NEW_STORE')
        require(not data_dir.exists(), 'Read access created a store')
        skill('init')
        require(json.loads(skill('location'))['initialized'] is True and database.is_file(),
                'An explicit initialization must create the requested local store')
        require(json.loads(skill('list', '--project', PROJECT, '--brief')) == [], 'The new store is not empty')

        # An agent may invoke the installed entries with its own interpreter
        # without -B. Even an empty __pycache__ breaks package verification.
        for script, args in (
            (entry, ('--data-dir', data_dir, 'handoff', '--project', PROJECT)),
            (destination / installed['official_mcp'], ('--database', database, '--project', PROJECT)),
        ):
            probe = subprocess.run(
                [sys.executable, '-I', '-S', str(script), *map(str, args)], stdin=subprocess.DEVNULL,
                cwd=workspace, env=env, capture_output=True, text=True, encoding='utf-8', timeout=45,
            )
            require(probe.returncode == 0, f'{script.name} failed without -B: {probe.stderr.strip()}')
            require(not any(destination.rglob('__pycache__')) and inventory(destination) == files,
                    f'{script.name} changed the installed Skill without -B')

        skill('remember', '--project', PROJECT, '--kind', 'fact', '--title', TITLE, '--content', BODY, '--source', SOURCE)
        rows = json.loads(skill('list', '--project', PROJECT, '--brief'))
        require(len(rows) == 1 and 'content' not in rows[0], 'Brief listing must return one record without its body')
        memory_id = rows[0]['id']
        require(re.fullmatch(r'star-[0-9a-f]{12}', memory_id) is not None, 'Missing actual Memory ID')
        expected = {'id': memory_id, 'galaxy': PROJECT, 'title': TITLE, 'source': SOURCE,
                    'status': 'draft', 'privacy': 'private'}
        require(all(rows[0][key] == value for key, value in expected.items()), 'Brief record changed')

        # Reopen from a second process and working directory by its explicit path.
        record = json.loads(skill('show', '--project', PROJECT, '--id', memory_id, cwd=root))['memory']
        require(all(record[key] == value for key, value in expected.items()) and record['content'] == BODY,
                'The reopened instance did not return the original Draft')
        skill('show', '--project', 'Unrelated synthetic project', '--id', memory_id,
              error='MEMORY_PROJECT_MISMATCH_OR_MISSING')
        recall = json.loads(skill('context', '--project', PROJECT, '--query', 'cobalt observatory'))
        hits = recall['selected_hits']
        require(recall['mode'] == 'lexical' and len(hits) == 1
                and all(hits[0][key] == value for key, value in {
                    'memory_id': memory_id, 'source': SOURCE, 'text': BODY, 'status': 'draft', 'privacy': 'private',
                }.items()), 'Lexical recall did not return the same sourced Draft')

        marker = data_dir / 'store-v1.json'
        before = (database.read_bytes(), marker.read_bytes())
        run_python(installer, install_args, workspace, env, error='Destination exists or is a symlink')
        skill('init', error='LOCAL_OPERATION_FAILED_NO_RETRY')
        require(inventory(destination) == files, 'A repeated install or Skill operation modified the installed files')
        require((database.read_bytes(), marker.read_bytes()) == before, 'A second initialization changed the data')
        require(not any(home.iterdir()), 'The source Skill wrote outside the intended workspace or store')

    print(json.dumps({'python': platform.python_version(), 'sqlite': sqlite3.sqlite_version, 'fts5': True,
                      'manifest_files': manifest_count, 'initial_memories': 0, 'saved_memories': 1,
                      'round_trip': 'private draft with matching source and lexical recall',
                      'collision_checks': 'install and initialization rejected',
                      'temporary_home_unchanged': True}, sort_keys=True))


if __name__ == '__main__':
    main()
