"""User-store data-loss risks on private temporary synthetic directories only."""
from contextlib import contextmanager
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
        state = self.call('status')
        self.assertEqual(state['phase'], 'READY')
        self.assertEqual(len(state['backups']), 1)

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
        self.assertTrue(self.call('status')['recovery_required'])
        self.assertFalse(self.call('recover',approved=False)['ok'])
        recovered=self.call('recover',approved=True);self.assertTrue(recovered['ok'],recovered)
        self.assertEqual(recovered['code'],'USER_STORE_RESTORE_ABORTED_ORIGINAL_RETAINED')
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])

    def test_restore_crash_after_commit_is_read_back_not_replayed(self):
        before=recovery.inspect(self.db);backup=self.backup();self.add('Later','This is retained in the safeguard.','later');preview=self.preview(backup)
        child=self.child("import os,user_recovery as r;r.restore(sys.argv[1],{'preview_id':sys.argv[2],'approved':True},fault=lambda p:os._exit(93) if p=='restore_after_activation' else None)",preview)
        self.assertEqual(child.returncode,93,child.stderr)
        recovered=self.call('recover',approved=True);self.assertTrue(recovered['ok'],recovered)
        self.assertEqual(recovered['code'],'USER_STORE_RESTORE_COMPLETED_RECOVERED');self.assertFalse(recovered['operation_replayed'])
        self.assertEqual(recovery.inspect(self.db)['logical_sha256'],before['logical_sha256'])
        self.assertEqual(recovered['generation'],2)

    def test_pending_sqlite_transaction_is_rolled_back_only_on_approved_recovery(self):
        before=recovery.inspect(self.db)
        code="import os,sqlite3;from memory_store_lock import store_lease;exec(\"with store_lease(sys.argv[1]):\\n c=sqlite3.connect(sys.argv[1]);c.execute('BEGIN IMMEDIATE');c.execute(\\\"UPDATE memory SET content='Uncommitted synthetic content'\\\");os._exit(94)\")"
        child=self.child(code);self.assertEqual(child.returncode,94,child.stderr)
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
