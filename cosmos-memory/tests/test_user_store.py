"""First-use lifecycle failures; every directory and record is synthetic."""
import errno
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'cosmos-memory/scripts'))
sys.path.insert(0, str(ROOT / 'cosmos-memory/adapters'))
import user_store

ADAPTER = ROOT / 'cosmos-memory/adapters/user_store_adapter.py'


class UserStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='cosmos-user-init-', dir='/private/tmp')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.directory = self.root / 'chosen-private-store'
        self.database = self.directory / 'memory.sqlite3'

    def payload(self, **changes):
        return {'directory': str(self.directory), 'project': 'Synthetic first project', 'approved': True, **changes}

    def adapter(self, value):
        return subprocess.run([sys.executable, '-I', '-S', '-B', str(ADAPTER)],
                              input=json.dumps(value).encode(), stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=15)

    def create(self):
        return user_store.initialize(self.payload())

    def test_explicit_create_reopen_empty_project_and_unchanged_core_schema(self):
        before = user_store.inspect(self.database)
        self.assertEqual((before['ok'], before['state']), (False, 'NEW'))
        self.assertFalse(self.directory.exists())
        created = self.create()
        self.assertEqual((created['code'], created['state']), ('USER_STORE_CREATED', 'READY'))
        self.assertEqual(created['counts']['memories'], 0)
        self.assertEqual(created['projects'], ['Synthetic first project'])
        self.assertEqual(self.database.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.directory.stat().st_mode & 0o777, 0o700)
        reopened = json.loads(self.adapter({'action': 'status', 'database': str(self.database)}).stdout)
        self.assertEqual(reopened['store_id'], created['store_id'])
        self.assertEqual(reopened['logical_sha256'], created['logical_sha256'])
        self.assertFalse(any(reopened['permissions'].values()))
        with sqlite3.connect(self.database.as_uri() + '?mode=ro', uri=True) as con:
            self.assertEqual(con.execute('PRAGMA user_version').fetchone()[0], 0)
            self.assertEqual(con.execute('SELECT action FROM audit ORDER BY id').fetchall(),
                             [('user-store-initialized',), ('project-created',)])
            self.assertEqual(con.execute('SELECT COUNT(*) FROM classification_proposal').fetchone()[0], 0)

    def test_missing_approval_invalid_requests_and_foreign_existing_directory_are_untouched(self):
        for values in (self.payload(approved=False), self.payload(project=''), self.payload(extra='untrusted'),
                       self.payload(directory='relative/path'), self.payload(project='a\nforged')):
            with self.subTest(values=values), self.assertRaises(user_store.UserStoreError):
                user_store.initialize(values)
            self.assertFalse(self.directory.exists())
        self.directory.mkdir(mode=0o700)
        self.database.write_bytes(b'original non-SQLite contents')
        self.database.chmod(0o600)
        before = self.database.read_bytes()
        self.assertFalse(user_store.inspect(self.database)['ok'])
        with self.assertRaisesRegex(user_store.UserStoreError, 'USER_STORE_DESTINATION_EXISTS'):
            self.create()
        self.assertEqual(self.database.read_bytes(), before)

    def test_repeated_initialization_preserves_database_and_metadata(self):
        self.create()
        originals = {p.name: p.read_bytes() for p in self.directory.iterdir() if p.is_file()}
        with self.assertRaisesRegex(user_store.UserStoreError, 'USER_STORE_DESTINATION_EXISTS'):
            self.create()
        for name, value in originals.items():
            self.assertEqual((self.directory / name).read_bytes(), value)
        self.assertTrue(user_store.inspect(self.database)['ok'])

    def test_failures_before_ready_never_publish_a_successful_store(self):
        stages = ('after_directory_created', 'after_database_initialized', 'after_database_published', 'before_ready')
        for index, stage in enumerate(stages):
            directory = self.root / ('fault-' + str(index))
            def fault(current):
                if current == stage:
                    raise OSError(errno.ENOSPC, 'controlled full disk fixture')
            with self.subTest(stage=stage), self.assertRaises(OSError):
                user_store.initialize(self.payload(directory=str(directory)), _fault=fault)
            self.assertFalse(user_store.inspect(directory / 'memory.sqlite3')['ok'])
            receipt = json.loads((directory / user_store.INITIALIZATION).read_text())
            self.assertEqual(receipt['phase'], 'FAILED')
            self.assertFalse((directory / 'store-v1.json').exists())
            with self.assertRaisesRegex(user_store.UserStoreError, 'USER_STORE_DESTINATION_EXISTS'):
                user_store.initialize(self.payload(directory=str(directory)))

    def test_exclusive_publish_does_not_overwrite_racing_file(self):
        def fault(stage):
            if stage == 'after_database_initialized':
                self.database.write_bytes(b'concurrent owned sentinel')
                self.database.chmod(0o600)
        with self.assertRaises(FileExistsError):
            user_store.initialize(self.payload(), _fault=fault)
        self.assertEqual(self.database.read_bytes(), b'concurrent owned sentinel')
        self.assertFalse(user_store.inspect(self.database)['ok'])

    def test_alias_links_and_insecure_permissions_are_rejected(self):
        alias = self.root / 'alias'
        alias.symlink_to(self.root, target_is_directory=True)
        with self.assertRaisesRegex(user_store.UserStoreError, 'USER_STORE_PATH_ALIAS_REJECTED'):
            user_store.initialize(self.payload(directory=str(alias / 'new')))
        self.create()
        link = self.root / 'hardlinked.sqlite3'
        os.link(self.database, link)
        self.assertFalse(user_store.inspect(self.database)['ok'])
        link.unlink()
        self.database.chmod(0o644)
        self.assertEqual(user_store.inspect(self.database)['code'], 'USER_STORE_PERMISSIONS_INVALID')
        self.database.chmod(0o600)
        self.assertTrue(user_store.inspect(self.database)['ok'])

    def test_incompatible_schema_corruption_and_journal_are_not_repaired(self):
        self.create()
        with sqlite3.connect(self.database) as con:
            con.execute('PRAGMA user_version=99')
        digest = hashlib.sha256(self.database.read_bytes()).hexdigest()
        self.assertEqual(user_store.inspect(self.database)['code'], 'USER_STORE_SCHEMA_INCOMPATIBLE')
        self.assertEqual(hashlib.sha256(self.database.read_bytes()).hexdigest(), digest)
        with sqlite3.connect(self.database) as con:
            con.execute('PRAGMA user_version=0')
        journal = Path(str(self.database) + '-journal')
        journal.write_bytes(b'controlled pending journal fixture')
        journal.chmod(0o600)
        self.assertEqual(user_store.inspect(self.database)['state'], 'RECOVERY_REQUIRED')
        self.assertTrue(journal.exists())
        journal.unlink()
        self.database.write_bytes(b'corrupt synthetic database')
        self.assertFalse(user_store.inspect(self.database)['ok'])
        self.assertEqual(self.database.read_bytes(), b'corrupt synthetic database')

    def test_concurrent_initialization_has_one_winner_and_one_refusal(self):
        value = json.dumps({'action': 'initialize', **self.payload()}).encode()
        processes = [subprocess.Popen([sys.executable, '-I', '-S', '-B', str(ADAPTER)],
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(2)]
        for process in processes:
            process.stdin.write(value); process.stdin.close(); process.stdin = None
        results = [json.loads(process.communicate(timeout=20)[0]) for process in processes]
        self.assertEqual(sum(bool(r['ok']) for r in results), 1)
        refusal = next(r for r in results if not r['ok'])
        self.assertEqual(refusal['code'], 'USER_STORE_DESTINATION_EXISTS')
        self.assertEqual(refusal['write_outcome'], 'NOT_WRITTEN')
        self.assertTrue(user_store.inspect(self.database)['ok'])

    def test_lost_response_after_ready_requires_readback_not_reinitialization(self):
        def fault(stage):
            if stage == 'after_ready':
                raise BrokenPipeError('controlled lost acknowledgment')
        with self.assertRaises(BrokenPipeError) as error:
            user_store.initialize(self.payload(), _fault=fault)
        self.assertTrue(error.exception.may_have_written)
        self.assertTrue(user_store.inspect(self.database)['ok'])
        with self.assertRaisesRegex(user_store.UserStoreError, 'USER_STORE_DESTINATION_EXISTS'):
            self.create()

    def test_real_backup_success_then_response_limit_is_unknown_and_readable(self):
        self.create()
        spec = importlib.util.spec_from_file_location('user_store_adapter_test', ADAPTER)
        adapter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(adapter)
        request = {'action': 'recovery', 'database': str(self.database), 'request': {'action': 'backup'}}
        class Input:
            buffer = io.BytesIO(json.dumps(request).encode())
        output = io.StringIO()
        # Only the response budget fails; the actual bounded recovery dispatch,
        # SQLite backup, SHA verification and committed metadata all execute.
        with patch.object(adapter, 'MAX_OUTPUT', 1), patch.object(adapter.sys, 'stdin', Input()), \
                patch.object(adapter.sys, 'stdout', output):
            result_code = adapter.main()
        failure = json.loads(output.getvalue())
        self.assertEqual(result_code, 10)
        self.assertEqual(failure['code'], 'USER_STORE_OUTPUT_LIMIT')
        self.assertEqual(failure['write_outcome'], 'UNKNOWN')
        self.assertTrue(failure['inspect_before_retry'])
        self.assertFalse(failure['retry_automatically'])
        from user_recovery import dispatch
        recovered = dispatch(str(self.database), {'action': 'status'})
        self.assertTrue(recovered['ok'])
        self.assertEqual(len(recovered['backups']), 1)
        record = recovered['backups'][0]
        backup_file = self.directory / '.cosmos-user-management' / 'backups' / (record['id'] + '.sqlite3')
        self.assertEqual(hashlib.sha256(backup_file.read_bytes()).hexdigest(), record['sha256'])
        self.assertEqual(record['source_version'], recovered['source_version'])


if __name__ == '__main__':
    unittest.main()
