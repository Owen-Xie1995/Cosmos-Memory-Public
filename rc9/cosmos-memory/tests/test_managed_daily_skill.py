"""A new portable Skill copy follows one managed synthetic store across reset."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'cosmos-memory/adapters'))
import memory_store_manager as manager
from memory_store_lock import store_lease


class InstalledScopeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name).resolve()
        self.env = {'HOME': str(base), 'PATH': os.defpath, 'LANG': 'en_US.UTF-8'}
        data = base / 'synthetic'
        self.db = data / 'memory.sqlite3'
        self.entry = base / 'skill/scripts/memory.py'
        self.call(ROOT / 'skills/cosmos-memory/scripts/memory.py', '--data-dir', data, 'init')
        self.call(ROOT / 'scripts/install_runtime_skill.py', '--destination', base / 'skill', '--data-dir', data)

    def call(self, script, *args, stdin='', code=0):
        result = subprocess.run([sys.executable, '-I', '-S', '-B', script, *args], input=stdin,
                                capture_output=True, text=True, encoding='utf8', env=self.env, timeout=15)
        self.assertEqual(result.returncode, code, result.stderr)
        if code:
            self.assertEqual(result.stdout, '')
        return result.stdout

    def test_show_limits_both_link_endpoints_when_following_a_skipped_id(self):
        anchor, peer, foreign, missing = ['star-' + char * 12 for char in 'abcd']
        date = '2026-01-01T00:00:00+00:00'
        hidden_date = '2026-04-01T00:00:00+00:00'
        legal = [(anchor, peer, 'related', date), (peer, anchor, 'supports', date)]
        # Existing stores can have cross-project edges or dangling endpoints.
        with closing(sqlite3.connect(self.db)) as con, con:
            con.execute('PRAGMA foreign_keys=OFF')
            con.executemany("""INSERT INTO memory(id, galaxy, kind, title, content, source, created_at, updated_at)
                VALUES (?, ?, 'decision', ?, ?, 'synthetic:scope', ?, ?)""",
                [(anchor, 'Alpha', 'Oversized', 'x' * 5000, date, date),
                 (peer, 'Alpha', 'Peer', 'Visible', date, date),
                 (foreign, 'Beta', 'Hidden', 'Foreign', date, date)])
            con.executemany('INSERT INTO link VALUES (?,?,?,?)', legal + [
                (anchor, foreign, 'contradicts', hidden_date), (foreign, anchor, 'depends_on', hidden_date),
                (anchor, missing, 'supersedes', hidden_date), (missing, anchor, 'related', hidden_date)])
        before = hashlib.sha256(self.db.read_bytes()).digest()
        page = json.loads(self.call(self.entry, 'context', '--project', 'Alpha', '--query', 'Oversized',
                                    '--budget', '2400'))
        self.assertEqual(page['skipped_memory_ids'], [anchor])
        shown = self.call(self.entry, 'show', '--project', 'Alpha', '--id', page['skipped_memory_ids'][0])
        self.assertEqual(json.loads(shown)['memory']['id'], anchor)
        self.assertCountEqual(json.loads(shown)['links'], [
            dict(from_id=a, to_id=b, relation=relation, created_at=at) for a, b, relation, at in legal])
        versions = self.call(self.entry, 'organize', '--project=Alpha',
                             stdin=json.dumps({'action': 'versions', 'memory_id': anchor}))
        self.assertCountEqual([(link['from_id'], link['to_id'], link['relation'], link['created_at'])
                               for link in json.loads(versions)['links']], legal)
        for excluded in (foreign, missing, hidden_date, 'contradicts', 'depends_on', 'supersedes'):
            self.assertNotIn(excluded, shown)
        for excluded in (foreign, missing, hidden_date):
            self.assertNotIn(excluded, versions)
        self.call(self.entry, 'show', '--project', 'Alpha', '--id', foreign, code=10)
        core = self.entry.parent / 'core/cosmos.py'
        direct = self.call(core, '--db', self.db, 'show', '--galaxy', 'Alpha', '--id', anchor)
        self.assertEqual(json.loads(direct), json.loads(shown))
        self.call(core, '--db', self.db, 'show', '--galaxy=Alpha', '--id', foreign, code=2)
        self.call(core, '--db', self.db, 'show', '--galaxy=Beta', '--galaxy', 'Alpha', '--id', anchor, code=2)
        self.assertEqual(hashlib.sha256(self.db.read_bytes()).digest(), before)

    def test_dash_project_and_ambiguous_scope_flags(self):
        mid = self.call(self.entry, 'remember', '--project=-Atlas', '--title', 'Marker', '--content', 'Here',
                        '--source', 'synthetic:scope').split()[0]
        shown = self.call(self.entry, 'show', '--project=-Atlas', '--id', mid)
        self.assertEqual(json.loads(shown)['memory']['galaxy'], '-Atlas')
        before = hashlib.sha256(self.db.read_bytes()).digest()
        duplicate = ('--project', 'Other', '--project=-Atlas')
        for flags in (duplicate, ('--proj=-Atlas',)):
            with self.subTest(entry='Skill', flags=flags):
                self.call(self.entry, 'show', *flags, '--id', mid, code=2)
        self.call(self.entry, '--data-dir', self.db.parent, '--data-dir=' + str(self.db.parent), 'show',
                  '--project=-Atlas', '--id', mid, code=2)
        for name in ('mcp_runtime.py', 'mcp_server.py', 'agent_memory_runtime.py', 'agent_memory.py'):
            entry = self.entry.parent / 'core' / name
            with self.subTest(entry=name):
                if name.startswith('mcp_'):
                    request = ('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}\n'
                               '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"cosmos_list"}}\n')
                else:
                    request = '{"action":"list"}'
                output = self.call(entry, '--database', self.db, '--project=-Atlas', stdin=request)
                self.assertIn(mid, output)
                for flags in (duplicate, ('--proj=-Atlas',), ('--database=' + str(self.db), '--project=-Atlas')):
                    with self.subTest(flags=flags):
                        self.call(entry, '--database', self.db, *flags, stdin=request, code=2)
        self.assertEqual(hashlib.sha256(self.db.read_bytes()).digest(), before)


class ManagedDailySkillTests(unittest.TestCase):
    def test_lease_exit_failure_does_not_publish_a_success_receipt(self):
        with tempfile.TemporaryDirectory() as temporary:
            store = Path(temporary).resolve() / 'synthetic-memory'
            entry = ROOT / 'skills/cosmos-memory/scripts/memory.py'
            python = [sys.executable, '-I', '-S', '-B']
            env = {'HOME': temporary, 'PATH': os.defpath, 'LANG': 'en_US.UTF-8'}
            result = subprocess.run([*python, str(entry), '--data-dir', str(store), 'init'],
                                    capture_output=True, text=True, timeout=15, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            simulate_exit_failure = """
from contextlib import contextmanager
import runpy
import sys
entry = sys.argv.pop(1)
main = runpy.run_path(entry)['main']
lease = main.__globals__['operation_lease']
@contextmanager
def lease_with_failed_exit(*args):
    with lease(*args) as state:
        yield state
    raise OSError('synthetic lease exit error')
main.__globals__['operation_lease'] = lease_with_failed_exit
raise SystemExit(main())
"""
            attempt = subprocess.run([*python, '-c', simulate_exit_failure, str(entry), '--data-dir', str(store),
                'remember', '--project', 'Synthetic project', '--kind', 'fact', '--title', 'Synthetic Draft',
                '--content', 'Synthetic content.', '--source', 'synthetic:lease-exit'],
                capture_output=True, text=True, timeout=15, env=env)
            self.assertEqual(attempt.returncode, 10, attempt.stderr)
            self.assertEqual(attempt.stdout, '')
            self.assertIn('LOCAL_WRITE_OUTCOME_UNKNOWN_NO_RETRY', attempt.stderr)
            readback = subprocess.run([*python, str(entry), '--data-dir', str(store), 'list', '--project',
                'Synthetic project', '--brief'], capture_output=True, text=True, timeout=15, env=env)
            self.assertEqual(readback.returncode, 0, readback.stderr)
            self.assertEqual([record['title'] for record in json.loads(readback.stdout)], ['Synthetic Draft'])

    def test_fresh_skill_processes_recall_only_the_active_reset_or_restored_database(self):
        with tempfile.TemporaryDirectory() as temporary:
            base=Path(temporary).resolve();data=base/'synthetic-memory'
            source=ROOT/'skills/cosmos-memory/scripts/memory.py'
            env=dict(os.environ);env.pop('COSMOS_MEMORY_HOME',None)

            def call(script,*args,explicit=False,okay=True):
                argv=[sys.executable,'-I','-S','-B',str(script)]
                if explicit:argv+=['--data-dir',str(data)]
                result=subprocess.run(argv+list(args),stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                                      timeout=35,env=env)
                if okay:self.assertEqual(result.returncode,0,result.stderr.decode('utf8','replace'))
                return result

            call(source,'init',explicit=True)
            database=data/'memory.sqlite3';inode=database.stat().st_ino
            manager.enable({'database':str(database),'synthetic':True})
            destination=base/'new-skill-copy/cosmos-memory'
            installed=subprocess.run([sys.executable,'-I','-S','-B',str(ROOT/'scripts/install_skill.py'),
                                      '--destination',str(destination),'--data-dir',str(data)],
                                     capture_output=True,timeout=10,env=env)
            self.assertEqual(installed.returncode,0,installed.stderr.decode())
            manifest=json.loads((destination/'install-manifest.json').read_text())
            self.assertEqual(len(manifest['files']),16)
            for item in manifest['files']:
                self.assertEqual(hashlib.sha256((destination/item['path']).read_bytes()).hexdigest(),item['sha256'])
            script=destination/'scripts/memory.py'
            binding=destination/'store-binding-v1.json';binding_bytes=binding.read_bytes()
            self.assertFalse(any(destination.rglob('*.sqlite3')))
            self.assertEqual(json.loads(call(script,'location').stdout)['database'],str(database))

            def save(title,body,revision):
                r=call(script,'remember','--project','Managed Synthetic Project','--title',title,
                       '--content','reset-e2e '+body,'--source','synthetic://managed-skill/'+revision,
                       '--kind','decision','--tags','topic:release')
                memory_id=re.search(rb'star-[0-9a-f]{12}',r.stdout).group().decode()
                call(script,'confirm','--project','Managed Synthetic Project','--id',memory_id)
                return memory_id

            old=save('Old beacon','The prior policy selected cyan.','r1')
            new=save('Current beacon','The revised policy selected amber.','r2')
            call(script,'relate','--project','Managed Synthetic Project','--from',new,'--to',old,'--relation','supersedes')
            before=call(script,'context','--project','Managed Synthetic Project','--query','reset-e2e',
                        '--budget','6000','--confirmed-only','--history').stdout
            self.assertIn(old.encode(),before);self.assertIn(new.encode(),before)
            self.assertIn(b'synthetic://managed-skill/r1',before)
            self.assertIn(b'synthetic://managed-skill/r2',before)
            page=json.loads(call(script,'handoff','--project','Managed Synthetic Project').stdout)
            self.assertNotIn('store_binding',page)
            self.assertEqual([row['id'] for row in page['records']], [new])
            before_show=json.loads(call(script,'show','--project','Managed Synthetic Project','--id',new).stdout)
            self.assertEqual([(l['from_id'],l['to_id'],l['relation']) for l in before_show['links']],[(new,old,'supersedes')])
            with store_lease(database):
                blocked=call(script,'context','--project','Managed Synthetic Project','--query','reset-e2e',
                             '--budget','6000',okay=False)
                self.assertEqual(blocked.returncode,10)
                self.assertIn(b'STORE_BUSY_OR_RECOVERY_REQUIRED',blocked.stderr)
                self.assertNotIn(old.encode(),blocked.stdout)

            preview=manager.preview({'database':str(database),'action':'reset'})
            reset=manager.commit({'database':str(database),'previewId':preview['previewId'],'confirmed':True})
            self.assertEqual(reset['code'],'STORE_RESET')
            self.assertEqual(reset['counts']['memories'],0)
            self.assertEqual(database.stat().st_ino,inode)
            self.assertEqual(binding.read_bytes(),binding_bytes)
            empty=call(script,'context','--project','Managed Synthetic Project','--query','reset-e2e',
                       '--budget','6000','--confirmed-only','--history').stdout
            empty_data=json.loads(empty)
            self.assertEqual(empty_data['selected_hits'],[])
            self.assertNotIn(old.encode(),empty);self.assertNotIn(new.encode(),empty)
            self.assertNotIn(b'synthetic://managed-skill/r1',empty)
            fresh=save('Newly rebuilt note','Only this newly rebuilt note is now active.','rebuild-r1')
            rebuilt=call(script,'context','--project','Managed Synthetic Project','--query','reset-e2e',
                         '--budget','6000','--confirmed-only','--history').stdout
            self.assertIn(fresh.encode(),rebuilt)
            self.assertNotIn(old.encode(),rebuilt);self.assertNotIn(new.encode(),rebuilt)

            preview=manager.preview({'database':str(database),'action':'restore','backupId':reset['backup_id']})
            restored=manager.commit({'database':str(database),'previewId':preview['previewId'],'confirmed':True})
            self.assertEqual(restored['code'],'STORE_RESTORED')
            result=call(script,'context','--project','Managed Synthetic Project','--query','reset-e2e',
                        '--budget','6000','--confirmed-only','--history').stdout
            self.assertIn(old.encode(),result);self.assertIn(new.encode(),result)
            self.assertNotIn(fresh.encode(),result)
            self.assertIn(b'synthetic://managed-skill/r1',result)
            self.assertIn(b'synthetic://managed-skill/r2',result)
            links=json.loads(call(script,'show','--project','Managed Synthetic Project','--id',new).stdout)['links']
            self.assertEqual([(l['from_id'],l['to_id'],l['relation']) for l in links],[(new,old,'supersedes')])
            self.assertEqual(database.stat().st_ino,inode)
            self.assertEqual(binding.read_bytes(),binding_bytes)
            self.assertFalse(any(restored['permissions'].values()))


if __name__=='__main__':
    unittest.main()
