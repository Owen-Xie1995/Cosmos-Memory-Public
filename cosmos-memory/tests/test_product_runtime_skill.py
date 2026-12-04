"""Official Skill routing on new synthetic stores.

The product runner covers the supported routes. The source lock verifies file
provenance separately from the preserved historical candidate-freeze test.
"""
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
ENTRY = ROOT / 'skills/cosmos-memory/scripts/memory_runtime.py'
INSTALL = ROOT / 'scripts/install_runtime_skill.py'
REJECTED = 'EXPERIMENTAL_RECALL_UNAVAILABLE_IN_RUNTIME'


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


class RuntimeSkillTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='cosmos-runtime-skill-', dir='/private/tmp')
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.home = self.base / 'home'
        self.home.mkdir(mode=0o700)
        self.data = self.base / 'data'
        self.env = {'PATH': '/usr/bin:/bin', 'HOME': str(self.home), 'LANG': 'en_US.UTF-8',
            'PYTHONIOENCODING': 'utf8', 'PYTHONDONTWRITEBYTECODE': '1',
            'HF_HUB_OFFLINE': '1', 'TRANSFORMERS_OFFLINE': '1', 'DO_NOT_TRACK': '1'}

    def call(self, *args, entry=ENTRY, data=True, stdin=None, env=None):
        return subprocess.run([sys.executable, '-I', '-S', '-B', str(entry),
            *(['--data-dir', str(self.data)] if data else []), *args],
            input=stdin, text=True, encoding='utf8', capture_output=True, timeout=25,
            env=self.env if env is None else env, cwd='/private/tmp')

    def organize(self, request, entry=ENTRY, data=True):
        p = self.call('organize', '--project', 'Synthetic runtime', entry=entry, data=data,
            stdin=json.dumps(request))
        self.assertTrue(p.stdout, p.stderr)
        value = json.loads(p.stdout)
        self.assertEqual(p.returncode, 0 if value['ok'] else 10, value)
        return value

    def seed(self):
        initialized = self.call('init')
        self.assertEqual(initialized.returncode, 0, initialized.stderr)
        saved = self.call('remember', '--project', 'Synthetic runtime', '--title', 'Backup checksum',
            '--content', 'Backup checksum is SHA256. Synthetic runtime source.',
            '--source', 'synthetic:runtime-skill/checksum', '--kind', 'decision')
        self.assertEqual(saved.returncode, 0, saved.stderr)
        return re.search(r'star-[0-9a-f]{12}', saved.stdout).group()

    def install(self, destination, binding=False):
        return subprocess.run([sys.executable, '-I', '-S', '-B', str(INSTALL),
            '--destination', str(destination), *(['--data-dir', str(self.data)] if binding else [])],
            text=True, encoding='utf8', capture_output=True, timeout=25, env=self.env, cwd='/private/tmp')

    def test_repository_runtime_preserves_default_and_v1_while_refusing_r1(self):
        mid = self.seed()
        db = self.data / 'memory.sqlite3'
        before = sha(db)
        shown = self.organize({'action': 'show', 'memory_id': mid})['record']
        for strategy in (None, 'product_v1'):
            request = {'action': 'recall', 'query': 'backup checksum', 'budget': 6000}
            if strategy:
                request['strategy'] = strategy
            result = self.organize(request)
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['records'][0]['id'], mid)
            self.assertEqual(result['records'][0]['row_version'], shown['row_version'])
            if strategy is None:
                self.assertNotIn('strategy', result)
        blocked = self.organize({'action': 'recall', 'strategy': 'reliable_r1', 'query': 'backup checksum'})
        self.assertFalse(blocked['ok'])
        self.assertEqual(blocked['code'], REJECTED)
        self.assertEqual(sha(db), before)

    def test_product_recall_pagination_advances_past_a_record_too_large_for_the_page(self):
        self.assertEqual(self.call('init').returncode, 0)
        records = (
            ('Lattice sample', 'Lattice sample ' + '測' * 2400),
            ('Short note', 'Lattice sample baseline.'),
        )
        for title, content in records:
            saved = self.call('remember', '--project', 'Synthetic runtime', '--title', title,
                              '--content', content, '--source', 'synthetic:runtime-skill/page-budget')
            self.assertEqual(saved.returncode, 0, saved.stderr)
        request = {'action': 'recall', 'strategy': 'product_v1', 'query': 'lattice sample'}

        narrow = self.organize({**request, 'limit': 1, 'budget': 2400})
        self.assertTrue(narrow['ok'], narrow)
        self.assertEqual(narrow['records'], [])
        self.assertEqual(narrow['skipped_for_budget'], 1)
        self.assertEqual(narrow['next_cursor'], 1)
        short = self.organize({**request, 'budget': 2400, 'cursor': narrow['next_cursor']})
        self.assertEqual([r['title'] for r in short['records']], ['Short note'])
        self.assertIsNone(short['next_cursor'])

        two = self.organize({**request, 'limit': 2, 'budget': 2400})
        self.assertEqual([r['title'] for r in two['records']], ['Short note'])
        self.assertEqual(two['skipped_for_budget'], 1)
        self.assertIsNone(two['next_cursor'])

        large = self.organize({**request, 'limit': 1, 'budget': 32000})
        self.assertEqual([r['title'] for r in large['records']], ['Lattice sample'])
        partial = self.organize({**request, 'limit': 2, 'budget': large['characters'] + 20})
        self.assertEqual([r['title'] for r in partial['records']], ['Lattice sample'])
        self.assertEqual(partial['skipped_for_budget'], 0)
        self.assertEqual(partial['next_cursor'], 1)

    def test_product_recall_conflict_search_requires_the_subject_in_both_languages(self):
        self.assertEqual(self.call('init').returncode, 0)
        ids = []
        for title, content in (
            ('星門現況', 'Observatory open until 7 pm.'),
            ('星門替代規格', 'Observatory open until 8 pm.'),
            ('港口衝突', 'Conflicts in the ferry schedule.'),
            ('碼頭衝突', 'Conflicts in the ferry roster.'),
        ):
            saved = self.call('remember', '--project', 'Synthetic runtime', '--title', title,
                              '--content', content, '--source', 'synthetic:runtime-skill/conflicts')
            self.assertEqual(saved.returncode, 0, saved.stderr)
            ids.append(re.search(r'star-[0-9a-f]{12}', saved.stdout).group())
        for pivot in (0, 2):
            link = self.call('relate', '--project', 'Synthetic runtime', '--from', ids[pivot],
                             '--to', ids[pivot + 1], '--relation', 'contradicts')
            self.assertEqual(link.returncode, 0, link.stderr)
        request = {'action': 'recall', 'strategy': 'product_v1', 'relationship_scope': 'conflicts',
                   'budget': 16000}
        for query, expected in [('observatory conflicts', ids[:2]), ('星門衝突', ids[:2]),
                                ('conflicts', ids), ('衝突', ids)]:
            with self.subTest(query=query):
                result = self.organize({**request, 'query': query})
                self.assertTrue(result['ok'], result)
                self.assertEqual({row['id'] for row in result['records']}, set(expected))

    def test_legacy_request_cache_is_compacted_even_if_body_mentions_reference_format(self):
        reference_format = 'cosmos-classification-request-reference-v1'
        self.assertEqual(self.call('init').returncode, 0)
        request = {'action': 'save_draft', 'request_id': 'synthetic-cache-compatibility',
                   'memory': {'title': 'Synthetic format reference',
                              'content': reference_format, 'source': 'synthetic:runtime-skill/cache'}}
        saved = self.organize(request)
        self.assertTrue(saved['ok'], saved)
        database = self.data / 'memory.sqlite3'
        # Represent the older ledger on this new synthetic store only.
        with closing(sqlite3.connect(database)) as connection:
            with connection:
                updated = connection.execute('UPDATE classification_request SET result=?', (json.dumps(saved),))
                self.assertEqual(updated.rowcount, 1)
            replay = self.organize(request)
            self.assertTrue(replay['ok'], replay)
            self.assertTrue(replay['idempotent_replay'])
            self.assertEqual(replay['record']['id'], saved['record']['id'])
            cached = connection.execute('SELECT result FROM classification_request').fetchone()[0]
            self.assertEqual(json.loads(cached), {'format': reference_format, 'action': 'save_draft',
                                                  'memory_id': saved['record']['id']})

    def test_fresh_installed_entry_manifest_and_store_binding_are_exact(self):
        mid = self.seed()
        destination = self.base / 'installed'
        result = self.install(destination, binding=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        manifest = json.loads((destination / 'install-manifest.json').read_text())
        self.assertEqual(manifest['format'], 'cosmos-skill-runtime-install-v1')
        self.assertEqual(manifest['official_entry'], 'scripts/memory.py')
        self.assertEqual(manifest['official_mcp'], 'scripts/core/mcp_runtime.py')
        self.assertFalse(manifest['experimental_reliable_r1_available'])
        actual = {str(p.relative_to(destination)) for p in destination.rglob('*')
                  if p.is_file() and p.name != 'install-manifest.json'}
        recorded = {item['path'] for item in manifest['files']}
        self.assertEqual(actual, recorded)
        for item in manifest['files']:
            self.assertEqual(sha(destination / item['path']), item['sha256'])
        self.assertEqual(sha(destination / 'scripts/frozen_memory.py'),
                         sha(ROOT / 'skills/cosmos-memory/scripts/memory.py'))
        installed = destination / 'scripts/memory.py'
        location = json.loads(self.call('location', entry=installed, data=False).stdout)
        self.assertEqual(location['data_directory'], str(self.data))
        row = self.organize({'action': 'show', 'memory_id': mid}, installed, data=False)['record']
        self.assertEqual(row['source'], 'synthetic:runtime-skill/checksum')
        self.assertFalse(self.organize({'action': 'recall', 'strategy': 'reliable_r1',
            'query': 'backup checksum'}, installed, data=False)['ok'])
        v1 = self.organize({'action': 'recall', 'strategy': 'product_v1', 'query': 'backup checksum',
            'budget': 6000}, installed, data=False)
        self.assertEqual(v1['records'][0]['id'], mid)
        self.assertFalse(list(destination.rglob('*.sqlite3')))

    def test_default_location_and_explicit_environment_override_do_not_create_stores(self):
        default = self.call('location', data=False)
        self.assertEqual(default.returncode, 0, default.stderr)
        expected = self.home / ('Library/Application Support/CosmosMemory' if sys.platform == 'darwin'
                                else '.local/share/cosmos-memory')
        self.assertEqual(json.loads(default.stdout)['data_directory'], str(expected))
        self.assertFalse(expected.exists())
        named = self.base / 'explicit-env-store'
        env = {**self.env, 'COSMOS_MEMORY_HOME': str(named)}
        value = self.call('location', data=False, env=env)
        self.assertEqual(json.loads(value.stdout)['data_directory'], str(named))
        self.assertFalse(named.exists())

    def test_installed_mcp_lists_only_runtime_strategies_and_rejects_raw_r1(self):
        mid = self.seed()
        destination = self.base / 'installed-mcp'
        result = self.install(destination)
        self.assertEqual(result.returncode, 0, result.stderr)
        messages = [
            {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {
                'protocolVersion': '2025-11-25', 'capabilities': {},
                'clientInfo': {'name': 'Synthetic installed-runtime test', 'version': 'engineering'}}},
            {'jsonrpc': '2.0', 'method': 'notifications/initialized'},
            {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/list', 'params': {}},
            {'jsonrpc': '2.0', 'id': 3, 'method': 'tools/call', 'params': {
                'name': 'cosmos_recall', 'arguments': {'query': 'backup checksum', 'budget': 6000}}},
            {'jsonrpc': '2.0', 'id': 4, 'method': 'tools/call', 'params': {
                'name': 'cosmos_recall', 'arguments': {'query': 'backup checksum', 'strategy': 'reliable_r1'}}}
        ]
        before = sha(self.data / 'memory.sqlite3')
        p = subprocess.run([sys.executable, '-I', '-S', '-B', str(destination / 'scripts/core/mcp_runtime.py'),
            '--database', str(self.data / 'memory.sqlite3'), '--project', 'Synthetic runtime'],
            input=''.join(json.dumps(x) + '\n' for x in messages), text=True, encoding='utf8',
            capture_output=True, timeout=20, env=self.env, cwd='/private/tmp')
        self.assertEqual(p.returncode, 0, p.stderr)
        responses = {r['id']: r for r in map(json.loads, p.stdout.splitlines())}
        tools = responses[2]['result']['tools']
        schema = next(t for t in tools if t['name'] == 'cosmos_recall')['inputSchema']
        self.assertNotIn('reliable_r1', schema['properties']['strategy']['enum'])
        recalled = json.loads(responses[3]['result']['content'][0]['text'])
        self.assertEqual(recalled['records'][0]['id'], mid)
        denied = responses[4]['result']
        self.assertTrue(denied['isError'])
        self.assertEqual(json.loads(denied['content'][0]['text'])['code'], REJECTED)
        self.assertEqual(sha(self.data / 'memory.sqlite3'), before)

    def test_existing_or_alias_install_destination_is_never_modified(self):
        dest = self.base / 'new-skill'
        self.assertEqual(self.install(dest).returncode, 0)
        before = {str(p.relative_to(dest)): sha(p) for p in dest.rglob('*') if p.is_file()}
        again = self.install(dest)
        self.assertEqual(again.returncode, 10)
        self.assertEqual(before, {str(p.relative_to(dest)): sha(p) for p in dest.rglob('*') if p.is_file()})
        alias = self.base / 'alias'
        alias.symlink_to(dest, target_is_directory=True)
        self.assertEqual(self.install(alias).returncode, 10)
        self.assertEqual(before, {str(p.relative_to(dest)): sha(p) for p in dest.rglob('*') if p.is_file()})

    def test_installer_prevalidates_runtime_sources_before_creating_destination(self):
        spec = importlib.util.spec_from_file_location('runtime_installer_contract', INSTALL)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.ROOT = self.base / 'missing-source-tree'
        destination = self.base / 'must-not-exist'
        with self.assertRaisesRegex(ValueError, 'Required runtime allowlisted'):
            module.install(destination)
        self.assertFalse(destination.exists())

    def test_bounded_input_and_inline_request_use_same_gate_without_writes(self):
        self.seed()
        database = self.data / 'memory.sqlite3'
        before = sha(database)
        oversized = self.call('organize', '--project', 'Synthetic runtime', stdin='x' * (512 * 1024 + 1))
        self.assertEqual(oversized.returncode, 10)
        self.assertIn('ORGANIZER_INPUT_LIMIT', oversized.stderr)
        inline = self.call('organize', '--project', 'Synthetic runtime', '--request-json',
            json.dumps({'action': 'recall', 'query': 'backup', 'strategy': 'reliable_r1'}))
        self.assertEqual(inline.returncode, 10)
        self.assertEqual(json.loads(inline.stdout)['code'], REJECTED)
        self.assertEqual(sha(database), before)

    def test_managed_user_store_binding_is_still_required_and_stale_writes_are_refused(self):
        sys.path[:0] = [str(ROOT / 'cosmos-memory/scripts'), str(ROOT / 'cosmos-memory/adapters')]
        from user_store import initialize
        created = initialize({'directory': str(self.data), 'project': 'Synthetic runtime', 'approved': True})
        status = self.organize({'action': 'status'})
        self.assertEqual(status['store_binding']['store_id'], created['store_id'])
        request = {'action': 'save_draft', 'request_id': 'runtime-private-bound',
            'memory': {'title': 'Scoped source', 'content': 'Isolated synthetic private-format source.',
                       'source': 'synthetic:runtime-skill/private-format'}}
        missing = self.organize(request)
        self.assertEqual(missing['write_outcome'], 'NOT_WRITTEN')
        self.assertFalse(missing['ok'])
        saved = self.organize({**request, 'store_binding': status['store_binding']})
        self.assertTrue(saved['ok'], saved)
        before = sha(self.data / 'memory.sqlite3')
        stale = self.organize({**request, 'request_id': 'runtime-private-stale',
            'store_binding': {**status['store_binding'], 'generation': status['store_binding']['generation'] + 1}})
        self.assertFalse(stale['ok'])
        self.assertEqual(stale['write_outcome'], 'NOT_WRITTEN')
        denied = self.organize({'action': 'recall', 'strategy': 'reliable_r1', 'query': 'Scoped source'})
        self.assertEqual(denied['code'], REJECTED)
        self.assertEqual(sha(self.data / 'memory.sqlite3'), before)
        destination = self.base / 'private-installed'
        installed = self.install(destination, binding=True)
        self.assertEqual(installed.returncode, 0, installed.stderr)
        entry = destination / 'scripts/memory.py'
        recalled = self.organize({'action': 'show', 'memory_id': saved['record']['id']}, entry, data=False)
        self.assertEqual(recalled['record']['row_version'], saved['record']['row_version'])
        self.assertEqual(self.organize({'action': 'recall', 'strategy': 'reliable_r1',
            'query': 'Scoped source'}, entry, data=False)['code'], REJECTED)
        self.assertEqual(sha(self.data / 'memory.sqlite3'), before)

if __name__ == '__main__':
    unittest.main()
