"""User-store data-loss risks on private temporary synthetic directories only."""
from contextlib import ExitStack, closing, contextmanager
import errno
import hashlib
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
SCRIPTS = ROOT / 'cosmos-memory/scripts'
ADAPTERS = ROOT / 'cosmos-memory/adapters'
sys.path.insert(0, str(SCRIPTS)); sys.path.insert(0, str(ADAPTERS))
import user_store
import user_recovery as recovery
from agent_memory import execute
from memory_store_lock import read_state, read_user_state, user_exclusive_lease, store_lease, StoreError


class UserRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='cosmos-user-recovery-')
        self.addCleanup(self.temp.cleanup)
        self.parent = Path(self.temp.name).resolve(); self.parent.chmod(0o700)
        self.project = 'Synthetic Reliability'
        created = user_store.initialize({'directory': str(self.parent / 'new-store'), 'project': self.project, 'approved': True})
        self.assertTrue(created['ok'])
        self.db = Path(created['database'])
        self.a = self.add('Architecture', 'Use SQLite as the shared Core.', 'a')
        self.b = self.add('Next step', 'Verify restart and backup recovery.', 'b')
        proposal = {'memory_id': self.a['id'], 'row_version': self.a['row_version'],
            'classification': {'kind': 'decision', 'domain': 'Engineering', 'topic': 'Storage'},
            'evidence': [{'memory_id': r['id'], 'row_version': r['row_version'], 'excerpt': r['content']} for r in (self.a,self.b)],
            'analyzer': {'engine': 'agent', 'name': 'Synthetic contract fixture'},
            'relations': [{'to_id': self.b['id'], 'to_row_version': self.b['row_version'], 'relation': 'related'}]}
        response = self.agent({'action': 'submit', 'request_id': 'analysis-a', 'proposals': [proposal]})
        self.agent({'action': 'apply', 'proposal_id': response['proposals'][0]['proposal_id'], 'reviewer': 'Synthetic test'})

    def agent(self, request):
        if request.get('action') in ('submit','apply','reject','save_draft') and 'store_binding' not in request:
            current=read_user_state(self.db)
            request={**request,'store_binding':{'store_id':current['store_id'],'generation':current['generation']}}
        response = execute(str(self.db), self.project, request)
        self.assertTrue(response['ok'], response)
        return response

    def add(self, title, content, request_id):
        return self.agent({'action': 'save_draft', 'request_id': request_id, 'memory':
            {'title': title, 'content': content, 'source': 'synthetic:local13/recovery/' + request_id, 'kind': 'decision'}})['record']

    def call(self, action, **request):
        return recovery.dispatch(str(self.db), {'action': action, **request})

    def backup(self):
        response = self.call('backup'); self.assertTrue(response['ok'], response)
        return response['backup_id']

    def preview(self, backup_id):
        response = self.call('preview_restore', backup_id=backup_id); self.assertTrue(response['ok'],response)
        return response['preview_id']

    def restore(self, preview_id):
        response = self.call('restore', preview_id=preview_id, approved=True); self.assertTrue(response['ok'],response)
        return response

    def snapshot(self):
        value=self.agent({'action': 'list', 'limit': 50});value.pop('store_binding',None);return value

    def child(self, code, *args, pipe=False):
        prelude = 'import sys;sys.path[:0]=' + repr([str(SCRIPTS),str(ADAPTERS)]) + ';'
        command = [sys.executable,'-I','-S','-B','-c',prelude+code,str(self.db),*args]
        if pipe:
            return subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        return subprocess.run(command,capture_output=True,text=True,timeout=20)

    def stale_lease(self):
        lease = self.db.parent / '.cosmos-user-management' / 'operation.lock'
        lease.mkdir(mode=0o700)
        (lease / 'owner.lock').touch(mode=0o600)
        return lease

    def swap_source(self):
        other = self.db.with_name('replacement')
        other.write_bytes(self.db.read_bytes())
        other.chmod(0o600)
        other.replace(self.db)

    def assert_no_recovery(self, code):
        before = self.db.read_bytes()
        prior = read_user_state(self.db)
        with patch.object(sqlite3, 'connect', side_effect=AssertionError('SQLite must not open')):
            for action in ('startup', 'status', 'recover'):
                with self.subTest(action=action):
                    if action == 'startup':
                        result = user_store.inspect(self.db)
                        self.assertNotEqual(result['state'], 'RECOVERY_REQUIRED')
                        self.assertFalse({'store_id', 'generation', 'identity'} & result.keys())
                    elif action == 'status':
                        result = self.call('status')
                    else:
                        result = self.call('recover', approved=True)
                        self.assertEqual(result['write_outcome'], 'NOT_WRITTEN')
                    self.assertFalse(result['ok'])
                    self.assertEqual(result['code'], code)
                    self.assertFalse(result.get('recovery_required'))
                    self.assertFalse(any(result['permissions'].values()))
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(read_user_state(self.db), prior)

    def assert_recovery_binding(self):
        state = read_user_state(self.db)
        status = user_store.inspect(self.db)
        self.assertEqual(status['code'], 'USER_STORE_RECOVERY_REQUIRED')
        for key in ('store_id', 'generation', 'identity'):
            self.assertEqual(status[key], state[key])

    def test_swapped_database_with_stale_lease_or_pending_transition_cannot_recover(self):
        lease = self.stale_lease()
        self.swap_source()
        self.assert_no_recovery('USER_STORE_IDENTITY_CHANGED')
        self.assertTrue((lease / 'owner.lock').is_file())
        (lease / 'owner.lock').unlink()
        lease.rmdir()
        state = read_user_state(self.db)
        recovery.durable_json(lease.parent / 'state.json', {**state, 'phase': 'ACTIVATING',
            'pending': {'action': 'restore', 'before': {'identity': state['identity']}}})
        self.assert_no_recovery('USER_STORE_IDENTITY_CHANGED')

    def test_pending_restore_cannot_claim_a_different_original_inode(self):
        state = read_user_state(self.db)
        other = {**state['identity'], 'inode': state['identity']['inode'] + 1}
        recovery.durable_json(self.db.parent / '.cosmos-user-management' / 'state.json',
                              {**state, 'phase': 'ACTIVATING',
                               'pending': {'action': 'restore', 'before': {'identity': other}}})
        self.assert_no_recovery('USER_STORE_IDENTITY_CHANGED')

    def test_wal_sidecars_and_wal_header_override_stale_lease(self):
        lease = self.stale_lease()
        for suffix in ('-wal', '-shm'):
            sidecar = Path(str(self.db) + suffix)
            sidecar.write_bytes(b'synthetic evidence')
            sidecar.chmod(0o600)
            self.assert_no_recovery('USER_STORE_JOURNAL_UNSUPPORTED')
            self.assertEqual(sidecar.read_bytes(), b'synthetic evidence')
            sidecar.unlink()
        con = sqlite3.connect(self.db)
        try:
            self.assertEqual(con.execute('PRAGMA journal_mode=WAL').fetchone()[0], 'wal')
        finally:
            con.close()
        self.assert_no_recovery('USER_STORE_JOURNAL_UNSUPPORTED')
        self.assertTrue((lease / 'owner.lock').is_file())
        for suffix in ('-wal', '-shm'):
            self.assertFalse(Path(str(self.db) + suffix).exists())

    def test_swapped_source_or_wal_after_lease_entry_never_opens_sqlite(self):
        journal = Path(str(self.db) + '-journal')
        journal.touch(mode=0o600)
        wal = Path(str(self.db) + '-wal')

        @contextmanager
        def racing_lease(database, **kwargs):
            with user_exclusive_lease(database, **kwargs) as state:
                change()
                yield state

        for change, code in ((lambda: wal.touch(mode=0o600), 'USER_STORE_JOURNAL_UNSUPPORTED'),
                             (self.swap_source, 'USER_STORE_IDENTITY_CHANGED')):
            with self.subTest(code=code), patch.object(recovery, 'user_exclusive_lease', racing_lease), \
                    patch.object(recovery, 'inspect', side_effect=AssertionError('must not attempt rollback')):
                result = self.call('recover', approved=True)
                self.assertEqual(result['code'], code)
                self.assertEqual(result['write_outcome'], 'NOT_WRITTEN')
                self.assertTrue(journal.exists())
            if wal.exists():
                wal.unlink()

    def test_swapped_source_after_writable_inspection_blocks_journal_settlement(self):
        self.stale_lease()
        original = recovery.inspect

        def racing_inspect(database, **kwargs):
            detail = original(database, **kwargs)
            self.swap_source()
            return detail

        with patch.object(recovery, 'inspect', racing_inspect), \
                patch.object(recovery.retained, '_settle_recovery_journal',
                             side_effect=AssertionError('must not settle another database')):
            result = self.call('recover', approved=True)
        self.assertEqual(result['code'], 'USER_STORE_IDENTITY_CHANGED')
        self.assertEqual(result['write_outcome'], 'UNKNOWN')
        self.assertTrue(result['active_database_mutation_attempted'])
        self.assertFalse(result['recovery_required'])

    def test_backup_restore_recovers_exact_sources_versions_relations_and_ledger(self):
        before = recovery.inspect(self.db); original = self.snapshot()
        backup = self.backup()
        saved = read_user_state(self.db)['backups'][0]
        self.assertEqual(saved['source_version'],before['logical_sha256'])
        self.assertEqual(saved['schema']['core_user_version'],0)
        path = self.db.parent/'.cosmos-user-management/backups'/(backup+'.sqlite3')
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(),saved['sha256'])
        self.add('Later', 'This must remain in the safeguard backup.', 'later')
        self.restore(self.preview(backup))
        after = recovery.inspect(self.db)
        self.assertEqual(after['logical_sha256'],before['logical_sha256'])
        self.assertEqual(after['identity'],before['identity'])
        self.assertEqual(self.snapshot(),original)
        status = self.call('status')
        self.assertEqual(status['generation'],2)
        self.assertEqual(status['counts']['relations'],1)
        self.assertEqual(len(status['backups']),2)
        safeguard = status['backups'][-1]['id']
        self.restore(self.preview(safeguard))
        self.assertEqual(self.call('status')['counts']['memories'],3)

    def test_changed_source_invalidates_restore_preview_without_writing(self):
        backup = self.backup(); preview = self.preview(backup)
        self.add('Concurrent progress', 'Do not overwrite new progress.', 'progress')
        before = self.db.read_bytes()
        response = self.call('restore',preview_id=preview,approved=True)
        self.assertFalse(response['ok']); self.assertEqual(response['code'],'USER_STORE_CHANGED_REVIEW_AGAIN')
        self.assertEqual(response['write_outcome'],'NOT_WRITTEN'); self.assertEqual(self.db.read_bytes(),before)
        self.assertEqual(self.call('status')['phase'],'READY')

    def test_corrupt_backup_and_incompatible_schema_never_replace_source(self):
        backup = self.backup(); path = self.db.parent/'.cosmos-user-management/backups'/(backup+'.sqlite3')
        before = self.db.read_bytes(); path.write_bytes(b'broken backup')
        response = self.call('preview_restore',backup_id=backup)
        self.assertEqual(response['code'],'USER_STORE_BACKUP_CORRUPT'); self.assertEqual(self.db.read_bytes(),before)
        con=sqlite3.connect(self.db);con.execute('PRAGMA user_version=99');con.close()
        before=self.db.read_bytes();response=self.call('status')
        self.assertFalse(response['ok']); self.assertEqual(response['code'],'USER_STORE_SCHEMA_INCOMPATIBLE');self.assertEqual(self.db.read_bytes(),before)

    def test_backup_interruption_survives_process_restart_and_requires_recovery(self):
        before = recovery.inspect(self.db)
        child = self.child("import os,user_recovery as r;r.backup(sys.argv[1],fault=lambda p:os._exit(91) if p=='copy_progress' else None)")
        self.assertEqual(child.returncode,91,child.stderr)
        self.assert_recovery_binding()
        response=self.call('status');self.assertTrue(response['recovery_required'])
        self.assertEqual(response['backups'],[])
        denied=execute(str(self.db),self.project,{'action':'list'})
        self.assertFalse(denied['ok'])
        recovered=self.call('recover',approved=True);self.assertTrue(recovered['ok'],recovered)
        self.assertEqual(recovered['code'],'USER_STORE_BACKUP_ABORTED_SOURCE_RETAINED')
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])
        self.assertEqual(self.call('status')['backups'],[])

    def test_simulated_disk_full_retains_source_and_does_not_publish_backup(self):
        before = recovery.inspect(self.db)
        def full(phase):
            if phase=='copy_progress':raise OSError(errno.ENOSPC,'controlled synthetic disk-full injection')
        response=recovery.dispatch(str(self.db),{'action':'backup'},fault=full)
        self.assertFalse(response['ok']);self.assertEqual(response['write_outcome'],'UNKNOWN');self.assertFalse(response['retry_automatically'])
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])
        self.assertEqual(self.call('status')['backups'],[])
        self.assertTrue(self.call('recover',approved=True)['ok'])

    def test_completed_backup_with_failed_lease_exit_requires_readback(self):
        @contextmanager
        def lease_with_failed_exit(database, **kwargs):
            with user_exclusive_lease(database, **kwargs) as state:
                yield state
            error = OSError(errno.EIO, 'synthetic lease exit error')
            error.lease_operation_completed = True
            raise error

        with patch.object(recovery, 'user_exclusive_lease', lease_with_failed_exit):
            result = self.call('backup')
        self.assertFalse(result['ok'])
        self.assertEqual(result['write_outcome'], 'UNKNOWN')
        self.assertFalse(result['retry_automatically'])
        self.assertTrue(result['inspect_before_retry'])
        self.assertTrue(result['manual_review_required'])
        self.assertTrue(result['completion_observed_before_lease_exit'])
        self.assertFalse(result['active_database_mutation_attempted'])
        refs = result['readback_refs']
        state = self.call('status', expected_store_id=refs['store_id'],
                          expected_generation=refs['completion_generation'])
        self.assertEqual(state['phase'], 'READY')
        self.assertEqual(len(state['backups']), 1)
        self.assertEqual(state['backups'][0]['id'], refs['artifact_ids']['backup_id'])

    def test_two_processes_cannot_backup_or_restore_while_one_backup_holds_lease(self):
        backup=self.backup();preview=self.preview(backup)
        code="import user_recovery as r;exec(\"def pause(p):\\n if p=='backup_before_publish':\\n  print('LOCKED',flush=True);sys.stdin.readline()\");print(r.backup(sys.argv[1],fault=pause)['ok'])"
        child=self.child(code,pipe=True)
        try:
            self.assertEqual(child.stdout.readline().strip(),'LOCKED')
            for request in ({'action':'backup'},{'action':'restore','preview_id':preview,'approved':True}):
                response=recovery.dispatch(str(self.db),request)
                self.assertFalse(response['ok']);self.assertIn(response['code'],('USER_STORE_BUSY_OR_RECOVERY_REQUIRED','USER_STORE_BUSY'))
                self.assertEqual(response['write_outcome'],'NOT_WRITTEN')
            self.assertEqual(self.call('status')['code'],'USER_STORE_BUSY')
            child.stdin.write('\n');child.stdin.flush()
            out,err=child.communicate(timeout=15);self.assertEqual(child.returncode,0,err);self.assertIn('True',out)
        finally:
            if child.poll() is None:child.kill();child.communicate()
        self.assertEqual(self.call('status')['counts']['memories'],2)

    def test_restore_crash_before_activation_retains_original_after_explicit_recovery(self):
        backup=self.backup();self.add('Later','Original must remain if activation has not begun.','later')
        before=recovery.inspect(self.db);preview=self.preview(backup)
        child=self.child("import os,user_recovery as r;r.restore(sys.argv[1],{'preview_id':sys.argv[2],'approved':True},fault=lambda p:os._exit(92) if p=='restore_before_activation' else None)",preview)
        self.assertEqual(child.returncode,92,child.stderr)
        self.assert_recovery_binding()
        self.assertTrue(self.call('status')['recovery_required'])
        self.assertFalse(self.call('recover',approved=False)['ok'])
        recovered=self.call('recover',approved=True);self.assertTrue(recovered['ok'],recovered)
        self.assertEqual(recovered['code'],'USER_STORE_RESTORE_ABORTED_ORIGINAL_RETAINED')
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])

    def test_restore_crash_after_commit_is_read_back_not_replayed(self):
        before=recovery.inspect(self.db);backup=self.backup();self.add('Later','This is retained in the safeguard.','later');preview=self.preview(backup)
        child=self.child("import os,user_recovery as r;r.restore(sys.argv[1],{'preview_id':sys.argv[2],'approved':True},fault=lambda p:os._exit(93) if p=='restore_after_activation' else None)",preview)
        self.assertEqual(child.returncode,93,child.stderr)
        self.assert_recovery_binding()
        recovered=self.call('recover',approved=True);self.assertTrue(recovered['ok'],recovered)
        self.assertEqual(recovered['code'],'USER_STORE_RESTORE_COMPLETED_RECOVERED');self.assertFalse(recovered['operation_replayed'])
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])
        self.assertEqual(recovered['generation'],2)

    def test_pending_sqlite_transaction_is_rolled_back_only_on_approved_recovery(self):
        before=recovery.inspect(self.db)
        code="import os,sqlite3;from memory_store_lock import store_lease;exec(\"with store_lease(sys.argv[1]):\\n c=sqlite3.connect(sys.argv[1]);c.execute('BEGIN IMMEDIATE');c.execute(\\\"UPDATE memory SET content='Uncommitted synthetic content'\\\");os._exit(94)\")"
        child=self.child(code);self.assertEqual(child.returncode,94,child.stderr)
        self.assert_recovery_binding()
        self.assertTrue(self.call('status')['recovery_required'])
        response=self.call('recover',approved=True);self.assertTrue(response['ok'],response)
        self.assertEqual(response['write_outcome'],'UNKNOWN');self.assertFalse(response['operation_replayed'])
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])
        self.assertFalse(Path(str(self.db)+'-journal').exists())

    def test_stale_binding_generation_rejected_after_restore_even_when_same_row_versions_return(self):
        before=self.snapshot();backup=self.backup();self.add('Later','Progress.','later');self.restore(self.preview(backup))
        self.assertEqual(self.snapshot(),before)
        for action,fields in [('status',{}),('backup',{}),('preview_restore',{'backup_id':backup})]:
            response=self.call(action,expected_generation=1,**fields)
            self.assertFalse(response['ok']);self.assertEqual(response['code'],'USER_STORE_BINDING_STALE')
        with self.assertRaisesRegex(StoreError,'USER_STORE_BINDING_STALE'):
            with user_exclusive_lease(self.db,expected_generation=1):pass
        self.assertTrue(self.call('status',expected_generation=2)['ok'])

    def test_status_rechecks_for_writer_that_published_journal_after_first_probe(self):
        original = recovery._checked_source
        with ExitStack() as stack:
            def start_writer(database, state):
                stack.enter_context(user_exclusive_lease(database))
                con = stack.enter_context(closing(sqlite3.connect(database)))
                con.execute("UPDATE audit SET details='active write'")
                self.assertTrue(Path(str(database) + '-journal').is_file())
                return original(database, state)

            with patch.object(recovery, '_checked_source', start_writer):
                result = self.call('status')
            self.assertEqual(result['code'], 'USER_STORE_BUSY')
            self.assertFalse(result['recovery_required'])
            self.assertIsNone(result['counts'])
            denied = self.call('recover', approved=True)
            self.assertEqual(denied['code'], 'USER_STORE_BUSY')
            self.assertFalse(denied['recovery_required'])
            self.assertEqual(denied['write_outcome'], 'NOT_WRITTEN')
        self.assertEqual(self.call('status')['code'], 'USER_STORE_READY')

    def test_status_discards_a_journal_that_was_removed_during_inspection(self):
        journal = Path(str(self.db) + '-journal')
        journal.touch(mode=0o600)
        original = recovery._checked_source

        def finish_writing(database, state):
            observed = original(database, state)
            if observed:
                journal.unlink()
            return observed

        with patch.object(recovery, '_checked_source', finish_writing):
            result = self.call('status')
        self.assertEqual(result['code'], 'USER_STORE_BUSY')
        self.assertFalse(result['recovery_required'])
        self.assertEqual(self.call('status')['code'], 'USER_STORE_READY')

    def test_status_drops_recovery_evidence_when_management_state_changes(self):
        lease = self.stale_lease()
        original = recovery._checked_source

        def advance_generation(database, state):
            journal = original(database, state)
            recovery.durable_json(lease.parent / 'state.json', {**state, 'generation': state['generation'] + 1})
            return journal

        with patch.object(recovery, '_checked_source', advance_generation):
            result = self.call('status')
        self.assertEqual(result['code'], 'USER_STORE_BUSY')
        self.assertFalse(result['recovery_required'])

    def test_same_generation_replacement_rejects_all_bound_operations_without_changing_store(self):
        prior = read_user_state(self.db)
        scope = dict(expected_generation=prior['generation'], expected_store_id=prior['store_id'])
        self.db.parent.rename(self.parent / 'prior-store')
        replacement = user_store.initialize({'directory': str(self.db.parent), 'project': 'Other', 'approved': True})
        self.assertNotEqual(prior['store_id'], replacement['store_id'])
        self.assertEqual(prior['generation'], replacement['generation'])
        self.stale_lease()

        def files():
            return {p.relative_to(self.db.parent): (p.stat().st_ino, p.read_bytes())
                    for p in self.db.parent.rglob('*') if p.is_file()}

        before = files()
        token = str(recovery.uuid.uuid4())
        for action, fields in [
                ('status', {}), ('recover', dict(approved=True)), ('backup', {}),
                ('backup_inventory', {}), ('mark_backup', dict(backup_id=token, important=True, approved=True)),
                ('preview_cleanup', dict(backup_ids=[token])), ('preview_restore', dict(backup_id=token)),
                ('restore', dict(preview_id=token, approved=True))]:
            with self.subTest(action=action):
                result = self.call(action, **scope, **fields)
                self.assertEqual(files(), before)
                self.assertFalse(result['ok'])
                self.assertEqual(result['code'], 'USER_STORE_BINDING_STALE')
                self.assertEqual(result['write_outcome'], 'NOT_WRITTEN')
                self.assertFalse(result.get('recovery_required'))
                self.assertNotIn(replacement['store_id'], json.dumps(result))

    def test_bound_inventory_actions_accept_the_current_store(self):
        state = read_user_state(self.db)
        scope = dict(expected_generation=state['generation'], expected_store_id=state['store_id'])
        token = self.backup()
        for action, fields in [('backup_inventory', {}), ('preview_cleanup', dict(backup_ids=[token])),
                               ('mark_backup', dict(approved=True, backup_id=token, important=True))]:
            with self.subTest(action=action):
                result = self.call(action, **scope, **fields)
                self.assertTrue(result['ok'], result)

    def test_recovery_lock_rejects_replacement_before_archiving_its_lease(self):
        prior = read_user_state(self.db)
        self.stale_lease()
        # Both stores were legitimately initialized at this absolute path.
        self.db.parent.rename(self.parent / 'first')
        user_store.initialize({'directory': str(self.db.parent),
            'project': 'Synthetic replacement', 'approved': True})
        other = self.parent / 'second'
        self.db.parent.rename(other)
        (self.parent / 'first').rename(self.db.parent)
        locks = other / '.cosmos-user-management' / 'operation.lock'
        locks.mkdir(mode=0o700)
        (locks / 'owner.lock').touch(mode=0o600)
        (locks / 'owner.json').write_text('{"lease_id":"other"}')
        (locks / 'owner.json').chmod(0o600)

        def snapshot(folder):
            return {p.relative_to(folder): (p.stat().st_ino, p.read_bytes())
                    for p in folder.rglob('*') if p.is_file()}

        before = snapshot(other)

        @contextmanager
        def swap_before_lock(database, **kwargs):
            self.db.parent.rename(self.parent / 'first')
            other.rename(self.db.parent)
            with user_exclusive_lease(database, **kwargs) as state:
                yield state

        with patch.object(recovery, 'user_exclusive_lease', swap_before_lock):
            result = self.call('recover', approved=True, expected_store_id=prior['store_id'],
                               expected_generation=prior['generation'])
        self.assertEqual(result['code'], 'USER_STORE_BINDING_STALE')
        self.assertEqual(result['write_outcome'], 'NOT_WRITTEN')
        self.assertEqual(snapshot(self.db.parent), before)

    def test_recovery_lock_requires_still_present_journal_on_otherwise_ready_store(self):
        prior = read_user_state(self.db)
        journal = Path(str(self.db) + '-journal')
        journal.touch(mode=0o600)

        @contextmanager
        def settled_before_lock(database, **kwargs):
            journal.unlink()
            with user_exclusive_lease(database, **kwargs) as state:
                yield state

        with patch.object(recovery, 'user_exclusive_lease', settled_before_lock):
            result = self.call('recover', approved=True, expected_store_id=prior['store_id'],
                               expected_generation=prior['generation'])
        self.assertEqual(result['code'], 'USER_STORE_NO_RECOVERY_REQUIRED')
        self.assertEqual(result['write_outcome'], 'NOT_WRITTEN')
        self.assertEqual(read_user_state(self.db), prior)
        self.assertEqual(self.call('status')['code'], 'USER_STORE_READY')

    def test_mark_rechecks_store_id_after_acquiring_the_lease(self):
        import user_backup_inventory as inventory
        token = self.backup()
        prior = read_user_state(self.db)

        @contextmanager
        def replacement_lease(database, **kwargs):
            with user_exclusive_lease(database, **kwargs) as state:
                yield {**state, 'store_id': str(recovery.uuid.uuid4())}

        with patch.object(inventory, 'user_exclusive_lease', replacement_lease):
            result = inventory.mark(str(self.db), dict(approved=True, backup_id=token, important=True,
                expected_generation=prior['generation'], expected_store_id=prior['store_id']))
        self.assertEqual(result['code'], 'USER_STORE_BINDING_STALE')
        self.assertEqual(result['write_outcome'], 'NOT_WRITTEN')
        self.assertEqual(read_user_state(self.db), prior)

    def test_status_discards_a_snapshot_when_an_independent_writer_commits_during_inspection(self):
        from unittest.mock import patch
        original = recovery.inspect
        def racing_inspect(database, **kwargs):
            detail = original(database, **kwargs)
            code = "import json;from agent_memory import execute;from memory_store_lock import read_user_state;s=read_user_state(sys.argv[1]);r=execute(sys.argv[1],'Synthetic Reliability',{'store_binding':{'store_id':s['store_id'],'generation':s['generation']},'action':'save_draft','request_id':'status-race','memory':{'title':'Independent progress','content':'Do not label earlier counts as current.','source':'synthetic:local13/recovery/status-race','kind':'task'}});print(json.dumps(r));raise SystemExit(0 if r['ok'] else 10)"
            child = self.child(code)
            self.assertEqual(child.returncode,0,child.stderr)
            return detail
        with patch.object(recovery,'inspect',side_effect=racing_inspect):
            response = self.call('status')
        self.assertEqual(response['code'],'USER_STORE_BUSY')
        self.assertIsNone(response['counts']);self.assertIsNone(response['source_version'])
        self.assertEqual(self.call('status')['counts']['memories'],3)

    def test_wal_is_refused_without_checkpoint_or_mode_conversion(self):
        con=sqlite3.connect(self.db);self.addCleanup(con.close)
        self.assertEqual(con.execute('PRAGMA journal_mode=WAL').fetchone()[0],'wal')
        con.execute("UPDATE memory SET title=title||' WAL'");con.commit()
        before=self.db.read_bytes();wal=Path(str(self.db)+'-wal').read_bytes()
        response=self.call('backup');self.assertFalse(response['ok'])
        self.assertEqual(response['write_outcome'],'NOT_WRITTEN')
        self.assertEqual(self.db.read_bytes(),before);self.assertEqual(Path(str(self.db)+'-wal').read_bytes(),wal)
        self.assertEqual(con.execute('PRAGMA journal_mode').fetchone()[0],'wal')

    def test_legacy_synthetic_coordinator_is_not_reinterpreted_as_user_store(self):
        self.assertIsNone(read_state(self.db))
        state=read_user_state(self.db);self.assertIs(state['synthetic'],False)
        with store_lease(self.db) as current:self.assertEqual(current['store_id'],state['store_id'])

    def test_snapshot_with_current_schema_needs_no_migration_and_bad_approval_is_nonmutating(self):
        before=recovery.inspect(self.db);backup=self.backup();preview=self.preview(backup)
        response=self.call('restore',preview_id=preview,approved=False)
        self.assertEqual(response['code'],'USER_STORE_APPROVAL_REQUIRED');self.assertEqual(response['write_outcome'],'NOT_WRITTEN')
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])
        result=self.restore(preview);self.assertEqual(result['schema']['core_user_version'],0)
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])

if __name__=='__main__':unittest.main()
