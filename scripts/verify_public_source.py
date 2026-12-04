"""Check the Git index, project ignore rules, and the locked build inputs."""

import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import runpy
import subprocess


ROOT = Path(__file__).resolve().parents[1]
FILE_LIST = 'PUBLIC_FILES.txt'
LICENSE_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'
SOURCE_SUFFIXES = {'.cjs', '.css', '.html', '.js', '.json', '.md', '.py', '.sh', '.txt', '.yml'}
DEMO_PROVENANCE = 'docs/demo/local12-r2/provenance.json'
DEMO_MEDIA_PREFIX = 'docs/demo/local12-r2/'
DEMO_MEDIA_SIGNATURES = {
    '.gif': (b'GIF89a', b'GIF87a'),
    '.png': (b'\x89PNG\r\n\x1a\n',),
}
VERIFIED_DEMO_MEDIA = {
    'docs/demo/local12-r2/developer.png': '28db856c4aa9a6dc0cbe7e3e1f196fa44d24bc253feda260343d00f5b172ada6',
    'docs/demo/local12-r2/overview.png': '2d675fa5af15bbb7b6a9d9c98ac98a2d02750cfe0142ad24b23c13d224223109',
    'docs/demo/local12-r2/universe.png': '7cafb981f9e08c014a6e294eac8432aeec5deba1b0448096287fc9c4241e83aa',
    'docs/demo/local12-r2/walkthrough.gif': '510f39aeb5c1949eed017b5765142c30b930ad1ddd47f1be904413d28dcef316',
}
UNSUFFIXED = {'.gitignore', 'LICENSE', 'NOTICE', 'scripts/p2/cosmos'}
ALLOWED_DIRS = {'apps', 'cosmos-memory', 'docs', 'release', 'scripts', 'skills'}
WORKFLOW = '.github/workflows/source-verification.yml'
HIDDEN_SOURCE = {'.gitignore', WORKFLOW}
EXCLUDED_PATHS = {'artifacts', 'evidence', 'reports', 'research', 'current_status.md', 'work_log.md'}
# Synthetic paths test the checked-in rules without reading any local user data.
IGNORE_PROBES = {
    'workspace/memory.sqlite3', 'workspace/memory.sqlite3-wal', 'workspace/memory.sqlite3-shm',
    'workspace/.cosmos-user-management/state.json', 'workspace/.desktop-profile/selection-v1.json',
    'workspace/selection-v1.json.pending-example', 'workspace/client-connections-v1/example.json',
    'workspace/.agents/skills/cosmos-memory/store-binding-v1.json',
    'workspace/.codex/config.toml', 'workspace/.env.local', 'workspace/credentials.json', 'workspace/signing.p12',
    'scripts/__pycache__/example.pyc', 'apps/desktop/node_modules/example.js',
    'dist/receipt.json', 'packages/example.zip', 'packages/Example.app/Contents/Info.plist',
    'docs/WORK_LOG.md',
}
PRIVATE_CONTENT = re.compile(
    rb'/Users/[\w.-]+/|trycloudflare\.com|'
    rb'-----BEGIN [A-Z ]+PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{25,}', re.I
)


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def indexed_paths():
    index = subprocess.check_output(['git', 'ls-files', '--stage', '-z'], cwd=ROOT).decode('utf-8')
    paths = []
    for entry in index.split('\0'):
        if not entry:
            continue
        metadata, name = entry.split('\t', 1)
        mode, _, stage = metadata.split()
        require(mode in {'100644', '100755'} and stage == '0', f'Unexpected Git file type or stage: {name}')
        paths.append(name)
    return paths


def project_ignored_paths(paths):
    result = subprocess.run(
        ['git', '-c', 'core.excludesFile=/dev/null', 'check-ignore', '--no-index', '-v', '-z', '--stdin'],
        cwd=ROOT, input=('\0'.join(sorted(paths)) + '\0').encode('utf-8'), capture_output=True,
    )
    require(result.returncode in {0, 1}, 'Git could not check the project ignore rules')
    fields = result.stdout.decode('utf-8').split('\0')[:-1]
    return {name for source, _, pattern, name in zip(fields[::4], fields[1::4], fields[2::4], fields[3::4], strict=True)
            if source == '.gitignore' and not pattern.startswith('!')}


def verify_ignore_rules(expected):
    ignored = project_ignored_paths(set(expected) | IGNORE_PROBES)
    missing = sorted(IGNORE_PROBES - ignored)
    require(not missing, f'Project ignore rules missed synthetic paths: {", ".join(missing)}')
    tracked = sorted(set(expected) & ignored)
    require(not tracked, f'Public Git index contains project-ignored paths: {", ".join(tracked)}')


def verify_file(name):
    path = PurePosixPath(name)
    require(path.as_posix() == name and not path.is_absolute() and '..' not in path.parts,
            f'Invalid source path: {name}')
    require(not EXCLUDED_PATHS.intersection(part.lower() for part in path.parts),
            f'Excluded directory or document: {name}')
    require(name in HIDDEN_SOURCE or (not any(part.startswith('.') for part in path.parts)
            and (len(path.parts) == 1 or path.parts[0] in ALLOWED_DIRS)), f'Unexpected source area: {name}')
    file = ROOT / name
    require(file.is_file() and file.resolve() == file, f'Expected a regular source file: {name}')
    data = file.read_bytes()
    require(not PRIVATE_CONTENT.search(data), f'Private marker: {name}')
    if name in VERIFIED_DEMO_MEDIA:
        signatures = DEMO_MEDIA_SIGNATURES.get(path.suffix, ())
        require(signatures and data.startswith(signatures), f'Unexpected demo media header: {name}')
        require(hashlib.sha256(data).hexdigest() == VERIFIED_DEMO_MEDIA[name], f'Demo media checksum differs: {name}')
        return 'media'
    require(name in UNSUFFIXED or path.suffix in SOURCE_SUFFIXES, f'Unexpected source extension: {name}')
    require(b'\0' not in data, f'Binary data: {name}')
    data.decode('utf-8')
    return 'text'


def verify_demo_provenance(expected):
    require({DEMO_PROVENANCE, *VERIFIED_DEMO_MEDIA} <= set(expected), 'Missing verified demo media or provenance')
    provenance = json.loads((ROOT / DEMO_PROVENANCE).read_text(encoding='utf-8'))
    require(provenance.get('synthetic_only') is True and provenance.get('private_data_used') is False,
            'Demo provenance must be synthetic-only without private data')
    recorded = {DEMO_MEDIA_PREFIX + name: digest for name, digest in provenance.get('media_sha256', {}).items()}
    require(recorded == VERIFIED_DEMO_MEDIA, 'Demo provenance media_sha256 differs from verified allowlist')


def main():
    expected = (ROOT / FILE_LIST).read_text(encoding='utf-8').splitlines()
    require(expected == sorted(set(expected)), 'Public source paths must be sorted and unique')
    require(sorted(indexed_paths()) == expected, 'Git index differs from PUBLIC_FILES.txt')
    require({FILE_LIST, 'LICENSE', 'NOTICE', 'BRAND_POLICY.md'} | HIDDEN_SOURCE <= set(expected),
            'Missing public metadata')
    verify_ignore_rules(expected)
    text_count = 0
    media_count = 0
    for name in expected:
        if verify_file(name) == 'media':
            media_count += 1
        else:
            text_count += 1
    verify_demo_provenance(expected)
    license_data = (ROOT / 'LICENSE').read_bytes()
    require(hashlib.sha256(license_data).hexdigest() == LICENSE_SHA256, 'Apache-2.0 license text differs')
    build = runpy.run_path(str(ROOT / 'scripts/p2/build.py'))
    staged_files, _, _ = build['verified_source']()
    build['verified_dependency_lock']()
    print(f'Confirmed {text_count} public text files, {media_count} verified demo media files, '
          f'{len(IGNORE_PROBES)} ignore probes, {len(staged_files)} locked source inputs and the official dependency lock.')


if __name__ == '__main__':
    main()
