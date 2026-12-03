"""Isolated Core backups only; no unknown file is modified or deleted."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'cosmos-memory/scripts'),str(ROOT/'cosmos-memory/adapters')]
import user_store
import user_recovery as recovery
import user_backup_inventory as inventory
from memory_store_lock import durable_json, read_user_state, user_exclusive_lease
from agent_memory import execute


class BackupInventoryTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='cosmos-r1-backup-')
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name).resolve();self.root.chmod(0o700)
        self.created=user_store.initialize({'directory':str(self.root/'store'),'project':'Synthetic R1 backup','approved':True})
        self.assertTrue(self.created['ok'],self.created)
        self.db=Path(self.created['database']);self.management=self.db.parent/'.cosmos-user-management'
        binding={'store_id':self.created['store_id'],'generation':1}
        saved=execute(str(self.db),'Synthetic R1 backup',{'action':'save_draft','store_binding':binding,'request_id':'r1-synthetic-one','memory':{'title':'Synthetic source','content':'Keep this memory intact.','source':'synthetic:r1/backup/source','kind':'fact'}})
        self.assertTrue(saved['ok'],saved)

    def call(self,action,**rest):
        return recovery.dispatch(str(self.db),{'action':action,**rest})

    def backup(self):
        value=self.call('backup');self.assertTrue(value['ok'],value);return value['backup_id']

    def hashes(self):
        return {str(p.relative_to(self.db.parent)):hashlib.sha256(p.read_bytes()).hexdigest() for p in self.db.parent.rglob('*') if p.is_file()}

    def test_inventory_is_completely_readonly_and_estimates_space_without_claiming_reservation(self):
        first=self.backup();second=self.backup();before=self.hashes()
        value=self.call('backup_inventory')
        self.assertTrue(value['ok'],value);self.assertEqual(value['checked_ids'],[])
        self.assertEqual(value['backup_count'],2);self.assertEqual(value['maximum_backups'],128)
        self.assertTrue(all(b['integrity']=='not_checked' for b in value['backups']))
        self.assertEqual(value['space']['known_backup_bytes'],sum(p.stat().st_size for p in (self.management/'backups').glob('*.sqlite3')))
        self.assertFalse(value['space']['is_reservation_or_guarantee'])
        checked=self.call('backup_inventory',backup_ids=[first,second]);self.assertTrue(checked['ok'],checked)
        self.assertTrue(all(b['integrity']=='verified' for b in checked['backups']))
        self.assertEqual(self.hashes(),before)
        self.assertFalse((self.management/'operation.lock').exists())

    def test_importance_requires_approval_and_never_alters_core_or_backup_bytes(self):
        first=self.backup();before=self.hashes()
        denied=self.call('mark_backup',backup_id=first,important=True)
        self.assertEqual(denied['code'],'USER_STORE_APPROVAL_REQUIRED');self.assertEqual(self.hashes(),before)
        value=self.call('mark_backup',backup_id=first,important=True,approved=True)
        self.assertTrue(value['ok'],value);self.assertFalse(value['core_database_modified'])
        after=self.hashes();changed=[p for p in before if before[p]!=after[p]]
        self.assertEqual(changed,['.cosmos-user-management/state.json'])
        self.assertTrue(self.call('status')['backups'][0]['important'])
        self.assertTrue(self.call('backup_inventory')['backups'][0]['important'])
        self.assertTrue(self.call('mark_backup',backup_id=first,important=False,approved=True)['ok'])
        self.assertFalse(self.call('backup_inventory')['backups'][0]['important'])

    def test_cleanup_preview_protects_important_latest_and_unverified_backups_never_deletes(self):
        ids=[self.backup() for _ in range(4)]
        self.assertTrue(self.call('mark_backup',backup_id=ids[0],important=True,approved=True)['ok'])
        corrupt=self.management/'backups'/(ids[1]+'.sqlite3');corrupt.write_bytes(b'controlled synthetic corrupt backup')
        unknown=self.management/'backups'/'not-owned.keep';unknown.write_bytes(b'unknown synthetic file; must stay');unknown.chmod(0o600)
        before=self.hashes();value=self.call('preview_cleanup',backup_ids=ids)
        self.assertTrue(value['ok'],value);self.assertFalse(value['deletion_enabled']);self.assertTrue(value['readonly'])
        rows={r['id']:r for r in value['selected']}
        self.assertIn('IMPORTANT_BACKUP_PROTECTED',rows[ids[0]]['protected_reasons'])
        self.assertIn('INTEGRITY_UNCONFIRMED',rows[ids[1]]['protected_reasons'])
        self.assertTrue(rows[ids[2]]['eligible_for_future_cleanup'])
        self.assertIn('LATEST_BACKUP_PROTECTED',rows[ids[3]]['protected_reasons'])
        self.assertEqual(value['reclaimable_bytes_estimate'],rows[ids[2]]['bytes'])
        self.assertEqual(value['unknown_files'],'excluded');self.assertEqual(self.hashes(),before)
        refused=self.call('cleanup',backup_ids=ids,approved=True)
        self.assertFalse(refused['ok']);self.assertEqual(refused['write_outcome'],'NOT_WRITTEN');self.assertEqual(self.hashes(),before)

    def test_corrupt_missing_and_alias_backups_report_failure_while_live_database_is_unchanged(self):
        ids=[self.backup() for _ in range(3)];before=self.db.read_bytes()
        (self.management/'backups'/(ids[0]+'.sqlite3')).write_bytes(b'corrupt')
        (self.management/'backups'/(ids[1]+'.sqlite3')).unlink()
        alias=self.management/'backups'/(ids[2]+'.sqlite3');alias.unlink();alias.symlink_to(self.db)
        value=self.call('backup_inventory',backup_ids=ids)
        self.assertTrue(value['ok'],value);self.assertTrue(all(b['integrity']=='failed' for b in value['backups']))
        self.assertIn('BACKUP_INTEGRITY_FAILED',value['warnings']);self.assertIn('BACKUP_SPACE_INCOMPLETE',value['warnings'])
        self.assertEqual(self.db.read_bytes(),before);self.assertTrue(alias.is_symlink())

    def test_count_limit_and_low_disk_are_explicit_no_automatic_cleanup_or_restore_without_safeguard(self):
        ids=[self.backup() for _ in range(128)];before=self.hashes()
        with patch.object(inventory.shutil,'disk_usage',return_value=shutil._ntuple_diskusage(100,99,1)):
            value=self.call('backup_inventory')
        self.assertTrue(value['ok'],value)
        self.assertIn('BACKUP_COUNT_NEAR_LIMIT',value['warnings']);self.assertIn('BACKUP_CAPACITY_REACHED',value['warnings']);self.assertIn('BACKUP_DISK_SPACE_LOW',value['warnings'])
        self.assertEqual(self.hashes(),before)
        denied=self.call('backup');self.assertEqual(denied['code'],'USER_STORE_BACKUP_CAPACITY');self.assertEqual(denied['write_outcome'],'NOT_WRITTEN')
        self.assertEqual(self.call('status')['phase'],'READY');self.assertEqual(self.hashes(),before)
        preview=self.call('preview_restore',backup_id=ids[0]);self.assertTrue(preview['ok'],preview)
        current=self.db.read_bytes();denied=self.call('restore',preview_id=preview['preview_id'],approved=True)
        self.assertEqual(denied['code'],'USER_STORE_BACKUP_CAPACITY');self.assertEqual(denied['write_outcome'],'NOT_WRITTEN');self.assertEqual(self.db.read_bytes(),current)

    def test_read_checks_stop_on_stale_generation_busy_or_unknown_selection(self):
        first=self.backup();before=self.hashes()
        self.assertEqual(self.call('backup_inventory',expected_generation=2)['code'],'USER_STORE_BINDING_STALE')
        self.assertEqual(self.call('preview_cleanup',backup_ids=['00000000-0000-0000-0000-000000000000'])['code'],'USER_STORE_BACKUP_NOT_FOUND')
        self.assertEqual(self.call('backup_inventory',backup_ids=[first,first])['code'],'USER_STORE_BACKUP_SELECTION_REQUIRED')
        self.assertEqual(self.call('backup_inventory',backup_ids=[first]*9)['code'],'USER_STORE_BACKUP_SELECTION_REQUIRED')
        with user_exclusive_lease(self.db):
            self.assertEqual(self.call('backup_inventory')['code'],'USER_STORE_BUSY_OR_RECOVERY_REQUIRED')
        self.assertEqual(self.hashes(),before)

    def test_metadata_ack_loss_is_unknown_not_not_written_and_preserves_all_data(self):
        first=self.backup();before=self.db.read_bytes();original=inventory.durable_json
        def fail_after_publish(path,value,**kwargs):
            original(path,value,**kwargs);raise OSError('controlled lost metadata acknowledgement')
        with patch.object(inventory,'durable_json',side_effect=fail_after_publish):
            value=self.call('mark_backup',backup_id=first,important=True,approved=True)
        self.assertFalse(value['ok']);self.assertEqual(value['write_outcome'],'UNKNOWN');self.assertFalse(value['retry_automatically'])
        self.assertEqual(self.db.read_bytes(),before);self.assertTrue(self.call('backup_inventory')['backups'][0]['important'])


if __name__=='__main__':unittest.main()
