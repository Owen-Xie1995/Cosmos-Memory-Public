"""First-use lifecycle failures; every directory and record is synthetic."""
from contextlib import ExitStack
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
from memory_store_lock import read_user_state, user_exclusive_lease, user_paths_for

ADAPTER = ROOT / 'cosmos-memory/adapters/user_store_adapter.py'


class UserStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='cosmos-user-init-', dir=Path(tempfile.gettempdir()).resolve())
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

    def test_exact_project_name_roundtrips_on_initialization(self):
        for name in ('  ', ' ' + 'P' * 160):
            with self.assertRaisesRegex(ValueError, 'USER_STORE_PROJECT_REQUIRED'):
                user_store.project_name(name)
        name = ' 海霧 '
        self.assertTrue(user_store.initialize(self.payload(project=name))['ok'])
        status = user_store.inspect(self.database)
        self.assertEqual(status['first_project'], name)
        self.assertEqual(status['projects'], [name])

    def create(self):
        return user_store.initialize(self.payload())

    def assert_refused(self, code, state, result=None):
        if result is None:
            result = user_store.inspect(self.database)
        self.assertEqual((result['ok'], result['code'], result['state']), (False, code, state))
        self.assertEqual(result['permissions'], user_store.PERMISSIONS)
        self.assertFalse(any(result['permissions'].values()))
        self.assertNotIn('counts', result)
        self.assertNotIn('projects', result)

    def assert_changed_after_validation(self, change, code, state):
        validate = user_store.validate_database

        def racing_validate(path):
            detail = validate(path)
            change()
            return detail

        with patch.object(user_store, 'validate_database', racing_validate):
            self.assert_refused(code, state)

    def test_denied_reads_distinct_from_invalid_mode_or_other_io_error(self):
        self.create()
        original_open = Path.open
        _, management = user_paths_for(self.database)
        for denied in (self.database, self.directory / user_store.MARKER,
                       self.directory / user_store.INITIALIZATION, self.directory / 'store-v1.json',
                       management / 'state.json'):
            def guarded_open(path, *args, **kwargs):
                if path == denied:
                    raise OSError(number, 'synthetic refusal')
                return original_open(path, *args, **kwargs)
            for number in (errno.EACCES, errno.EPERM):
                with self.subTest(file=denied.name, number=number), patch.object(Path, 'open', guarded_open):
                    self.assert_refused('USER_STORE_ACCESS_DENIED', 'ACCESS_DENIED')
        with patch.object(Path, 'lstat', side_effect=PermissionError(errno.EACCES, 'synthetic refusal')):
            self.assert_refused('USER_STORE_ACCESS_DENIED', 'ACCESS_DENIED')
        with patch.object(Path, 'open', side_effect=OSError(errno.EIO, 'synthetic I/O error')):
            self.assert_refused('USER_STORE_DATABASE_INVALID', 'CORRUPT')
        self.database.chmod(0o644)
        self.assert_refused('USER_STORE_PERMISSIONS_INVALID', 'CORRUPT')

    @unittest.skipIf(os.geteuid() == 0, 'root can read mode 000 files')
    def test_unreadable_files_through_status_adapter(self):
        self.create()
        _, management = user_paths_for(self.database)
        for path in (self.database, self.directory / user_store.MARKER, management / 'state.json'):
            with self.subTest(file=path.name):
                path.chmod(0)
                try:
                    response = self.adapter({'action': 'status', 'database': str(self.database)})
                    self.assertEqual(response.returncode, 10)
                    self.assert_refused('USER_STORE_ACCESS_DENIED', 'ACCESS_DENIED', json.loads(response.stdout))
                finally:
                    path.chmod(0o600)
        self.assertTrue(user_store.inspect(self.database)['ok'])

    def test_live_lease_with_rollback_journal_is_busy_then_ready(self):
        before = self.create()
        journal = Path(str(self.database) + '-journal')
        with user_exclusive_lease(self.database):
            con = sqlite3.connect(self.database)
            try:
                con.execute("UPDATE audit SET details='{}'")
                evidence = journal.read_bytes()
                response = self.adapter({'action': 'status', 'database': str(self.database)})
                self.assertEqual(response.returncode, 10)
                self.assert_refused('USER_STORE_BUSY', 'BUSY', json.loads(response.stdout))
                self.assertEqual(journal.read_bytes(), evidence)
            finally:
                con.rollback()
                con.close()
        self.assertEqual(user_store.inspect(self.database)['logical_sha256'], before['logical_sha256'])

    def test_exclusive_sqlite_lock_without_journal_is_busy(self):
        self.create()
        con = sqlite3.connect(self.database)
        try:
            con.execute('BEGIN EXCLUSIVE')
            self.assertFalse(Path(str(self.database) + '-journal').exists())
            response = self.adapter({'action': 'status', 'database': str(self.database)})
            self.assert_refused('USER_STORE_BUSY', 'BUSY', json.loads(response.stdout))
        finally:
            con.close()
        self.assertTrue(user_store.inspect(self.database)['ok'])

    def test_sqlite_result_codes_do_not_mask_corruption(self):
        self.create()
        for number, code, state in ((5 | (2 << 8), 'USER_STORE_BUSY', 'BUSY'),
                                    (6 | (1 << 8), 'USER_STORE_BUSY', 'BUSY'),
                                    (3, 'USER_STORE_ACCESS_DENIED', 'ACCESS_DENIED'),
                                    (11, 'USER_STORE_DATABASE_INVALID', 'CORRUPT'),
                                    (14, 'USER_STORE_DATABASE_INVALID', 'CORRUPT')):
            error = sqlite3.OperationalError('synthetic SQLite error')
            error.sqlite_errorcode = number
            with self.subTest(number=number), patch.object(sqlite3, 'connect', side_effect=error):
                self.assert_refused(code, state)

    def test_wal_database_without_sidecars_is_not_opened_or_converted(self):
        self.create()
        con = sqlite3.connect(self.database)
        try:
            self.assertEqual(con.execute('PRAGMA journal_mode=WAL').fetchone()[0], 'wal')
        finally:
            con.close()
        before = self.database.read_bytes()
        with patch.object(sqlite3, 'connect', side_effect=AssertionError('must not open WAL')):
            self.assert_refused('USER_STORE_JOURNAL_UNSUPPORTED', 'UNSUPPORTED')
        self.assertEqual(self.database.read_bytes(), before)
        for suffix in ('-wal', '-shm'):
            self.assertFalse(Path(str(self.database) + suffix).exists())

    def test_stale_or_incomplete_lease_and_pending_transition_need_recovery(self):
        self.create()
        _, management = user_paths_for(self.database)
        lease = management / 'operation.lock'
        lease.mkdir(mode=0o700)
        self.assert_refused('USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED')
        lock = lease / 'owner.lock'
        lock.touch(mode=0o600)
        self.assert_refused('USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED')
        lock.unlink()
        lease.rmdir()
        state = read_user_state(self.database)
        for phase in ('READY', 'PREPARING', 'ACTIVATING'):
            user_store.durable_json(management / 'state.json', {**state, 'phase': phase, 'pending': {}})
            self.assert_refused('USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED')

    def test_recovery_evidence_requires_a_stable_managed_binding(self):
        created = self.create()
        _, management = user_paths_for(self.database)
        lease = management / 'operation.lock'
        lease.mkdir(mode=0o700)
        (lease / 'owner.lock').touch(mode=0o600)
        evidence = user_store.inspect(self.database)
        self.assert_refused('USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED', evidence)
        for key in ('store_id', 'generation', 'identity'):
            self.assertEqual(evidence[key], created[key])

        def racing_read(path):
            state = read_user_state(path)
            user_store.durable_json(management / 'state.json', {**state, 'generation': state['generation'] + 1})
            return state

        with patch('memory_store_lock.read_user_state', racing_read):
            unstable = user_store.inspect(self.database)
            self.assert_refused('USER_STORE_BUSY', 'BUSY', unstable)
            for key in ('store_id', 'generation', 'identity'):
                self.assertNotIn(key, unstable)

    def test_sidecar_appearing_after_validation_is_never_ready(self):
        self.create()
        for suffix in ('-journal', '-wal', '-shm'):
            sidecar = Path(str(self.database) + suffix)
            with self.subTest(suffix=suffix):
                code, state = (('USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED') if suffix == '-journal'
                               else ('USER_STORE_JOURNAL_UNSUPPORTED', 'UNSUPPORTED'))
                def create_sidecar():
                    sidecar.touch(mode=0o600)
                    sidecar.write_bytes(b'synthetic evidence')
                self.assert_changed_after_validation(create_sidecar, code, state)
                self.assertEqual(sidecar.read_bytes(), b'synthetic evidence')
            sidecar.unlink()

    def test_live_lease_first_seen_during_validation_is_busy(self):
        self.create()
        validate = user_store.validate_database
        def racing_validate(path):
            stack.enter_context(user_exclusive_lease(path))
            journal = Path(str(path) + '-journal')
            journal.write_bytes(b'synthetic evidence')
            stack.callback(journal.unlink)
            return validate(path)
        with ExitStack() as stack, patch.object(user_store, 'validate_database', racing_validate):
            self.assert_refused('USER_STORE_BUSY', 'BUSY')

    def test_journal_during_final_management_read_needs_recovery(self):
        self.create()
        journal = Path(str(self.database) + '-journal')
        reads = 0

        def observe(path):
            nonlocal reads
            reads += 1
            if reads == 2:
                journal.touch(mode=0o600)
                journal.write_bytes(b'synthetic evidence')
            return read_user_state(path)

        with patch('memory_store_lock.read_user_state', observe):
            self.assert_refused('USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED')

    def test_transition_published_while_validating_needs_recovery(self):
        self.create()
        _, management = user_paths_for(self.database)
        state = read_user_state(self.database)
        def interrupt():
            user_store.durable_json(management / 'state.json', {**state, 'phase': 'ACTIVATING'})
        self.assert_changed_after_validation(interrupt, 'USER_STORE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED')

    def test_database_replaced_after_validation_is_not_ready(self):
        self.create()
        other = self.database.with_name('replacement')
        other.write_bytes(self.database.read_bytes())
        other.chmod(0o600)
        self.assert_changed_after_validation(lambda: other.replace(self.database),
                                             'USER_STORE_IDENTITY_CHANGED', 'CORRUPT')

    def test_late_mode_change_or_completed_write_is_not_ready(self):
        self.create()
        def commit():
            with user_exclusive_lease(self.database):
                con = sqlite3.connect(self.database)
                try:
                    con.execute("UPDATE audit SET details='{}'")
                    con.commit()
                finally:
                    con.close()
        self.assert_changed_after_validation(commit, 'USER_STORE_BUSY', 'BUSY')
        self.assertTrue(user_store.inspect(self.database)['ok'])
        self.assert_changed_after_validation(lambda: self.database.chmod(0o644),
                                             'USER_STORE_PERMISSIONS_INVALID', 'CORRUPT')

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
