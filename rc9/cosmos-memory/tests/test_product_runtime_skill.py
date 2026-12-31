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
RESEARCH_STRATEGIES = ('reliable_r1', 'evidence_retrieval_v1')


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

    def test_installed_continuity_with_no_known_id_matches_mcp_and_safely_pages(self):
        old, new, private, task = ['star-%012x' % number for number in range(4)]
        self.synthetic_graph({
            old: ('山頂', '聚會地點在山頂。'),
            new: ('新決議', '改在湖邊集合。'),
            private: ('山頂', 'Unrelated scope.', 'Other'),
            task: ('下一步', '核對路線。'),
        }, [(new, old, 'supersedes')])
        database = self.data / 'memory.sqlite3'
        with closing(sqlite3.connect(database)) as con, con:
            con.execute("UPDATE memory SET status='confirmed'")
            con.execute("UPDATE memory SET kind='task' WHERE id=?", (task,))
        destination = self.base / 'continuity'
        installed = self.install(destination, binding=True)
        self.assertEqual(installed.returncode, 0, installed.stderr)
        before = sha(database)
        entry = destination / 'scripts/memory.py'
        def skill(*args):
            p = self.call(*args, '--project', 'Synthetic runtime', entry=entry, data=False)
            self.assertEqual(p.returncode, 0, p.stderr)
            self.assertNotIn(private, p.stdout)
            return json.loads(p.stdout)
        page = skill('handoff', '--top-k', '1')
        self.assertEqual(page['next_cursor'], 1)
        second = skill('handoff', '--top-k', '1', '--cursor', '1')
        self.assertEqual({page['records'][0]['id'], second['records'][0]['id']}, {new, task})
        current = skill('context', '--query', '山頂')
        self.assertEqual([r['id'] for r in current['selected_hits']], [new])
        self.assertEqual(current['selected_hits'][0]['lexical_evidence']['saved_version_successor_of'], old)
        previous = skill('context', '--history', '--query', '山頂')
        self.assertEqual({r['id'] for r in previous['selected_hits']}, {old, new})
        handoff = skill('handoff')
        def rpc(n, method, **params):
            return json.dumps(dict(jsonrpc='2.0', id=n, method=method, params=params)) + chr(10)
        stream = (rpc(1, 'initialize', protocolVersion='2025-11-25', capabilities={},
                      clientInfo={'name':'Synthetic continuation', 'version':'1'})
                  + rpc(2, 'tools/list')
                  + rpc(3, 'tools/call', name='cosmos_handoff', arguments={})
                  + rpc(4, 'tools/call', name='cosmos_recall', arguments={'query':'山頂'})
                  + rpc(5, 'tools/call', name='cosmos_handoff', arguments={'project':'Other'}))
        process = subprocess.run([sys.executable, '-I', '-S', '-B', str(destination / 'scripts/core/mcp_runtime.py'),
            '--database', str(database), '--project', 'Synthetic runtime'], input=stream, text=True,
            encoding='utf8', capture_output=True, timeout=20, env=self.env, cwd=self.base)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertNotIn(private, process.stdout)
        messages = {r['id']: r for r in map(json.loads, process.stdout.splitlines())}
        tools = {tool['name']: tool for tool in messages[2]['result']['tools']}
        self.assertTrue(tools['cosmos_handoff']['annotations']['readOnlyHint'])
        # A topical hit may lack the specific detail requested. Every client
        # surface should explain how to report this gap even on a nonempty page.
        for surface in (messages[1]['result']['instructions'], tools['cosmos_recall']['description'],
                        (destination / 'SKILL.md').read_text(encoding='utf-8')):
            with self.subTest(surface=surface[:40]):
                self.assertIn('requested detail', surface)
                self.assertIn('report it as unknown', surface)

        def payload(n):
            return json.loads(messages[n]['result']['content'][0]['text'])
        self.assertEqual(payload(3), handoff)
        self.assertEqual([r['id'] for r in payload(4)['records']], [new])
        self.assertIn('error', messages[5])
        self.assertEqual(sha(database), before)

    def test_installed_token_moves_between_skill_and_mcp_and_rejects_stale_text(self):
        a, b = 'star-100000000001', 'star-100000000002'
        self.synthetic_graph({a: ('Orchid', 'First Orchid'), b: ('Orchid', 'Second Orchid')}, [])
        database = self.data / 'memory.sqlite3'
        destination = self.base / 'read-project'
        installed = self.install(destination, binding=True)
        self.assertEqual(installed.returncode, 0, installed.stderr)
        def skill(*args):
            return self.call(*args, '--project', 'Synthetic runtime',
                             entry=destination / 'scripts/memory.py', data=False)
        first = json.loads(skill('handoff', '--top-k', '1').stdout)
        args = {'cursor':first['next_cursor'], 'page_token':first['next_page_token']}
        stream = [
            dict(jsonrpc='2.0', id=1, method='initialize', params=dict(protocolVersion='2025-11-25',
                 capabilities={}, clientInfo={'name':'Synthetic', 'version':'1'})),
            dict(jsonrpc='2.0', id=2, method='tools/call', params=dict(name='cosmos_handoff', arguments=args))]
        remote = subprocess.run([sys.executable, '-I', '-S', '-B', str(destination / 'scripts/core/mcp_runtime.py'),
            '--database', str(database), '--project', 'Synthetic runtime'], input=''.join(json.dumps(r)+'\n' for r in stream),
            text=True, capture_output=True, timeout=15, env=self.env)
        self.assertEqual(remote.returncode, 0, remote.stderr)
        second = json.loads(json.loads(remote.stdout.splitlines()[-1])['result']['content'][0]['text'])
        self.assertEqual({first['records'][0]['id'], second['records'][0]['id']}, {a,b})
        context = ('context', '--query', 'Orchid', '--format', 'text', '--top-k', '1')
        page = skill(*context)
        meta = json.loads(page.stderr)
        follow = ('--cursor', str(meta['next_cursor']), '--page-token', meta['next_page_token'])
        self.assertEqual(skill(*context, *follow).returncode, 0)
        self.assertNotEqual(skill(*context, *follow, *follow).returncode, 0)
        legacy = skill('context', '--query', 'Orchid', '--legacy', '--page-token', meta['next_page_token'])
        self.assertEqual((legacy.returncode, legacy.stdout), (10, ''))
        with closing(sqlite3.connect(database)) as con, con:
            con.execute("UPDATE memory SET title='Different'")
        stale = skill(*context, *follow)
        self.assertEqual((stale.returncode, stale.stdout), (10, ''))
        self.assertIn('SOURCE_CHANGED_REVIEW_AGAIN', stale.stderr)

    def mcp_call(self, project, name, **arguments):
        stream = [
            dict(jsonrpc='2.0', id=1, method='initialize', params=dict(protocolVersion='2025-11-25',
                 capabilities={}, clientInfo={'name':'Synthetic scope', 'version':'1'})),
            dict(jsonrpc='2.0', id=2, method='tools/call', params=dict(name=name, arguments=arguments))]
        proc = subprocess.run([sys.executable, '-I', '-S', '-B', str(ROOT / 'cosmos-memory/adapters/mcp_runtime.py'),
            '--database', str(self.data / 'memory.sqlite3'), '--project=' + project],
            input=''.join(json.dumps(r) + '\n' for r in stream), text=True, capture_output=True, timeout=15, env=self.env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return json.loads(json.loads(proc.stdout.splitlines()[-1])['result']['content'][0]['text'])

    def test_exact_project_across_skill_reads_and_mcp_handoff(self):
        sys.path[:0] = [str(ROOT / 'cosmos-memory/scripts'), str(ROOT / 'cosmos-memory/adapters')]
        from user_store import initialize
        initialize({'directory': str(self.data), 'project': 'Atlas', 'approved': True})
        padded = ' Atlas\u3000'
        def save(project, marker):
            result = self.mcp_call(project, 'cosmos_save_draft', request_id='synthetic-' + marker,
                memory={'title':'Orchard', 'content':marker, 'source':'synthetic:orchard', 'tags':['topic:fruit']})
            self.assertTrue(result['ok'], result)
            return result['record']['id']
        other = save('Atlas', 'Unrelated')
        a, b = save(padded, 'Apple'), save(padded, 'Lime')
        before = sha(self.data / 'memory.sqlite3')
        def skill(*args):
            return self.call(*args, '--project=' + padded)
        for args in [('list',), ('list', '--brief'), ('list', '--topic', 'fruit'),
                     ('context', '--query', 'Orchard'), ('context', '--query', 'Orchard', '--legacy'),
                     ('context', '--query', 'Orchard', '--topic', 'fruit'),
                     ('organize', '--request-json', '{"action":"list"}'), ('show', '--id', a)]:
            with self.subTest(args=args):
                result = skill(*args)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertNotIn(other, result.stdout)
                self.assertIn(a, result.stdout)
        with self.subTest(route='foreign show'):
            blocked = skill('show', '--id', other)
            self.assertEqual((blocked.returncode, blocked.stdout), (10, ''))
        first = json.loads(skill('handoff', '--top-k', '1').stdout)
        self.assertEqual(first['scope']['project'], padded)
        args = dict(cursor=first['next_cursor'], page_token=first['next_page_token'])
        second = self.mcp_call(padded, 'cosmos_handoff', **args)
        self.assertEqual({first['records'][0]['id'], second['records'][0]['id']}, {a, b})
        self.assertEqual(self.mcp_call('Atlas', 'cosmos_handoff', **args)['code'], 'SOURCE_CHANGED_REVIEW_AGAIN')
        self.assertEqual(sha(self.data / 'memory.sqlite3'), before)

    def test_exact_project_for_skill_writes_and_blank_scope_rejection(self):
        self.assertEqual(self.call('init').returncode, 0)
        remember = ('remember', '--title', 'Orchard', '--content', 'Lime', '--source', 'synthetic:orchard')
        for invalid in (' \u3000', ' ' + 'A' * 160):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.call(*remember, '--project=' + invalid).returncode, 10)
        padded = ' Atlas '
        result = self.call(*remember, '--project=' + padded)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.mcp_call('Atlas', 'cosmos_status')['memory_count'], 0)
        rows = self.mcp_call(padded, 'cosmos_list')['records']
        self.assertEqual([r['id'] for r in rows], [result.stdout.split()[0]])

    def test_exact_query_token_between_skill_and_mcp(self):
        a, b = 'star-200000000001', 'star-200000000002'
        self.synthetic_graph({a: ('Orchard', 'Apple'), b: ('Orchard', 'Lime')}, [])
        query = ' Orchard\u3000'
        first = json.loads(self.call('context', '--project', 'Synthetic runtime', '--query', query, '--top-k', '1').stdout)
        args = dict(cursor=first['next_cursor'], page_token=first['next_page_token'])
        second = self.mcp_call('Synthetic runtime', 'cosmos_recall', query=query, **args)
        self.assertTrue(second['ok'], second)
        self.assertEqual({first['selected_hits'][0]['id'], second['records'][0]['id']}, {a, b})
        changed = self.mcp_call('Synthetic runtime', 'cosmos_recall', query=query.strip(), **args)
        self.assertEqual(changed['code'], 'SOURCE_CHANGED_REVIEW_AGAIN')

    def test_desktop_snapshot_freshness_rejects_replayed_query(self):
        self.seed()
        database = self.data / 'memory.sqlite3'
        before = sha(database)
        request = {'action':'recall', 'handoff':True, 'snapshot_sha256':before}
        self.assertTrue(self.organize(request)['ok'])
        self.assertEqual(sha(database), before)
        with closing(sqlite3.connect(database)) as con, con:
            con.execute("UPDATE memory SET title = 'Updated'")
        stale = self.organize(request)
        self.assertEqual(stale['code'], 'SOURCE_CHANGED_REVIEW_AGAIN')
        self.assertNotIn('records', stale)

    def test_repository_runtime_preserves_default_and_v1_while_refusing_research_strategies(self):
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
                self.assertEqual(result['strategy'], 'current_v2')
        for strategy in RESEARCH_STRATEGIES:
            with self.subTest(strategy=strategy):
                blocked = self.organize({'action': 'recall', 'strategy': strategy, 'query': 'backup checksum'})
                self.assertFalse(blocked['ok'])
                self.assertEqual(blocked['code'], REJECTED)
                self.assertEqual(blocked['strategy'], strategy)
        self.assertEqual(sha(db), before)

    def synthetic_graph(self, records, edges):
        # Explicit IDs allow testing both traversal orders with identical text.
        self.assertEqual(self.call('init').returncode, 0)
        when = '2026-01-01T00:00:00+00:00'
        with closing(sqlite3.connect(self.data / 'memory.sqlite3')) as con, con:
            for mid, (title, content, *project) in records.items():
                con.execute("""INSERT INTO memory (id, galaxy, kind, title, content, source, created_at, updated_at)
                    VALUES (?, ?, 'decision', ?, ?, ?, ?, ?)""",
                    (mid, project[0] if project else 'Synthetic runtime', title, content,
                     'synthetic:versions/' + mid, when, when))
            con.executemany('INSERT INTO link (from_id,to_id,relation,created_at) VALUES (?,?,?,?)',
                            [(a, b, kind, when) for a, b, kind in edges])

    def test_product_three_revisions_keep_the_best_score_under_id_permutation(self):
        a, b, newest, independent = ['star-' + c * 12 for c in 'abcd']
        for old, middle in [(a, b), (b, a)]:
            with self.subTest(old=old):
                self.data = self.base / old
                self.synthetic_graph({old: ('alpha beta', 'first'), middle: ('second', 'alpha'),
                                      newest: ('third', 'revised'), independent: ('beta', 'other')},
                                     [(middle, old, 'supersedes'), (newest, middle, 'supersedes')])
                request = {'action': 'recall', 'strategy': 'product_v1', 'query': 'alpha beta'}
                before = sha(self.data / 'memory.sqlite3')
                rows = self.organize(request)['records']
                self.assertEqual([(r['id'],r['lexical_score']) for r in rows], [(newest, 6.48), (independent, 3)])
                self.assertEqual(rows[0]['lexical_evidence']['saved_version_successor_of'], middle)
                self.assertEqual(rows[0]['version_info']['supersedes'], [middle])
                self.assertEqual(sha(self.data / 'memory.sqlite3'), before)

    def test_product_fork_and_merge_propagate_best_saved_version_evidence_only(self):
        old, middle, fork, merged, weak, related, foreign = ['star-' + c * 12 for c in '1234567']
        self.synthetic_graph({old: ('alpha beta', 'original'), middle: ('second', 'alpha'),
                              fork: ('fork', 'other'), merged: ('new', 'revised'), weak: ('beta', 'other'),
                              related: ('neighbor', 'other'), foreign: ('alpha beta', 'other', 'Other project')},
                             [(middle, old, 'supersedes'), (fork, old, 'supersedes'),
                              (merged, middle, 'supersedes'), (merged, weak, 'supersedes'),
                              (related, old, 'related'), (foreign, merged, 'supersedes'),
                              (related, foreign, 'supersedes')])
        request = {'action': 'recall', 'strategy': 'product_v1', 'query': 'alpha beta', 'budget': 24000}
        current = self.organize(request)
        self.assertEqual([(r['id'],r['lexical_score']) for r in current['records']], [(fork, 7.2), (merged, 6.48)])
        self.assertEqual(current['records'][1]['lexical_evidence']['saved_version_successor_of'], middle)
        history = self.organize({**request, 'version_scope':'history'})
        self.assertEqual({r['id'] for r in history['records']}, {old, middle, fork, merged, weak})
        self.assertEqual(len(history['saved_relations']), 4)
        self.assertNotIn(foreign, json.dumps(history))

    def test_product_cycles_do_not_lend_scores_to_an_unmatched_successor(self):
        a, b, tail, direct = ['star-' + c * 12 for c in 'abcd']
        self.synthetic_graph({a: ('alpha beta', 'matched'), b: ('cyclic', 'record'), tail: ('tail', 'other'),
                              direct: ('beta', 'other')},
                             [(a, b, 'supersedes'), (b, a, 'supersedes'), (tail, a, 'supersedes')])
        request = {'action': 'recall', 'strategy': 'product_v1', 'query': 'alpha beta'}
        self.assertEqual([r['id'] for r in self.organize(request)['records']], [direct])
        history = self.organize({**request, 'version_scope':'history'})
        self.assertEqual([(r['id'], r['version_state']) for r in history['records']],
                         [(a, 'ambiguous_cycle'), (direct, 'no_saved_version_relation')])

    def test_product_managed_binding_is_budgeted_before_pagination(self):
        sys.path[:0] = [str(ROOT / 'cosmos-memory/scripts'), str(ROOT / 'cosmos-memory/adapters')]
        from user_store import initialize
        init = initialize({'directory': str(self.data), 'project': 'Synthetic runtime', 'approved': True})
        binding = {key:init[key] for key in ('store_id','generation')}
        saved = self.organize({'action':'save_draft', 'store_binding':binding, 'request_id':'budget-managed',
                               'memory':{'title':'Saturn', 'content':'dated evidence', 'source':'synthetic:managed'}})
        request = {'action':'recall','query':'saturn','strategy':'product_v1'}
        first = self.organize(request)
        self.assertEqual(first['records'][0]['id'], saved['record']['id'])
        exact = self.organize({**request, 'budget':first['characters']})
        self.assertEqual(exact['records'],first['records'])
        tight = self.organize({**request, 'budget':first['characters']-1})
        self.assertTrue(tight['ok'], tight)
        self.assertLessEqual(tight['characters'], tight['budget'])
        self.assertEqual(tight['records'], [])
        self.assertEqual(tight['skipped_memory_ids'], [saved['record']['id']])
        self.assertEqual(tight['store_binding'],binding)

    def test_product_skipped_ids_advance_even_at_minimum_budget(self):
        ids = ['star-%012x' % n for n in range(50)]
        self.synthetic_graph({mid: ('Saturn', '測' * 500) for mid in ids}, [])
        seen = []
        while len(seen) < len(ids):
            result = self.organize({'action':'recall','strategy':'product_v1','query':'Saturn',
                                    'budget':1000,'limit':50,'cursor':len(seen)})
            self.assertTrue(result['ok'],result)
            self.assertEqual(result['records'],[])
            self.assertTrue(result['truncated'])
            self.assertGreater(result['skipped_for_budget'],0)
            self.assertEqual(result['skipped_for_budget'],len(result['skipped_memory_ids']))
            self.assertLessEqual(result['characters'],1000)
            seen.extend(result['skipped_memory_ids'])
            self.assertEqual(result['next_cursor'],len(seen) if len(seen)<len(ids) else None)
        self.assertEqual(seen,ids)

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

        # Metadata for the oversized record must not consume the entire
        # budget for a second record that would fit on a fresh page.
        cap = short['characters']
        first = self.organize({**request, 'limit': 2, 'budget': cap})
        self.assertEqual(first['skipped_memory_ids'], narrow['skipped_memory_ids'])
        self.assertEqual(first['next_cursor'], 1)
        following = self.organize({**request, 'budget': cap, 'cursor': first['next_cursor']})
        self.assertEqual(following['records'], short['records'])
        self.assertEqual(following['skipped_memory_ids'], [])

        two = self.organize({**request, 'limit': 2, 'budget': 2400})
        self.assertEqual([r['title'] for r in two['records']], ['Short note'])
        self.assertEqual(two['skipped_for_budget'], 1)
        self.assertEqual(two['skipped_memory_ids'], narrow['skipped_memory_ids'])
        skipped_id, = two['skipped_memory_ids']
        self.assertEqual(self.organize({'action':'show','memory_id':skipped_id})['record']['title'], 'Lattice sample')
        context = json.loads(two['context'].splitlines()[1])
        for key in ('created_at', 'updated_at', 'id', 'source', 'row_version'):
            self.assertEqual(context[key],two['records'][0][key])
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
        self.assertEqual((manifest['product_version'], manifest['recall_strategy']), ('0.4.0-rc.9', 'current_v2'))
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

    def test_installed_mcp_lists_only_runtime_strategies_and_rejects_research_requests(self):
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
        ]
        messages.extend({'jsonrpc': '2.0', 'id': request_id, 'method': 'tools/call', 'params': {
            'name': 'cosmos_recall', 'arguments': {'query': 'backup checksum', 'strategy': strategy}}}
            for request_id, strategy in enumerate(RESEARCH_STRATEGIES, start=4))
        before = sha(self.data / 'memory.sqlite3')
        p = subprocess.run([sys.executable, '-I', '-S', '-B', str(destination / 'scripts/core/mcp_runtime.py'),
            '--database', str(self.data / 'memory.sqlite3'), '--project', 'Synthetic runtime'],
            input=''.join(json.dumps(x) + '\n' for x in messages), text=True, encoding='utf8',
            capture_output=True, timeout=20, env=self.env, cwd='/private/tmp')
        self.assertEqual(p.returncode, 0, p.stderr)
        responses = {r['id']: r for r in map(json.loads, p.stdout.splitlines())}
        self.assertEqual(responses[1]['result']['serverInfo']['version'], '0.4.0-rc.9')
        tools = responses[2]['result']['tools']
        schema = next(t for t in tools if t['name'] == 'cosmos_recall')['inputSchema']
        recalled = json.loads(responses[3]['result']['content'][0]['text'])
        self.assertEqual(recalled['records'][0]['id'], mid)
        for request_id, strategy in enumerate(RESEARCH_STRATEGIES, start=4):
            with self.subTest(strategy=strategy):
                self.assertNotIn(strategy, schema['properties']['strategy']['enum'])
                denied = responses[request_id]['result']
                self.assertTrue(denied['isError'])
                payload = json.loads(denied['content'][0]['text'])
                self.assertEqual(payload['code'], REJECTED)
                self.assertEqual(payload['strategy'], strategy)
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

    def test_rc8_skill_and_mcp_locate_same_sentence_by_codepoint(self):
        mid = 'star-400000000001'
        note = '🌙 Bring a coat. The ferry departs at 7:45 pm.'
        self.synthetic_graph({mid: ('Harbor ferry', note)}, [])
        project, hint, question = 'Synthetic runtime', 'Harbor ferry', 'What time?'
        reply = self.call('context', '--project', project, '--query', question,
                          '--topic-hint', hint, '--format', 'text')
        self.assertEqual(reply.returncode, 0, reply.stderr)
        _, row = map(json.loads,reply.stdout.splitlines())
        other=self.mcp_call(project,'cosmos_recall',query=question,topic_hint=hint)
        self.assertEqual(row['detail_span'],other['records'][0]['detail_span'])
        self.assertEqual(note[slice(*row['detail_span'])],'The ferry departs at 7:45 pm.')

    def test_followup_hint_from_installed_skill_to_mcp_preserves_scope_and_unknown(self):
        a, b, other = ['star-30000000000' + c for c in 'abc']
        self.synthetic_graph({a: ('Lantern', 'The lantern is green.'),
                              b: ('Lantern', 'The lantern uses batteries.'),
                              other: ('Lantern', 'The price is $32.', 'Other')}, [])
        database = self.data / 'memory.sqlite3'
        before = sha(database)
        project, query, hint = 'Synthetic runtime', ' What is the price? ', ' Lantern\u3000'
        destination = self.base / 'follow up'
        installed = self.install(destination, binding=True)
        self.assertEqual(installed.returncode, 0, installed.stderr)

        def skill(*args):
            return self.call('context', '--project', project, '--query', query, '--topic-hint', hint,
                             *args, entry=destination / 'scripts/memory.py', data=False)

        first = skill('--top-k', '1')
        self.assertEqual(first.returncode, 0, first.stderr)
        page = json.loads(first.stdout)
        self.assertEqual(page['detail_status'], 'related_only')
        self.assertIs(page['selected_hits'][0]['detail_match'], False)
        self.assertNotIn(other, first.stdout)
        self.assertIn('draft', page['selected_hits'][0]['cautions'])
        plain = skill('--format', 'text')
        self.assertEqual(plain.returncode, 0, plain.stderr)
        meta, *rows = map(json.loads, plain.stdout.splitlines())
        self.assertEqual(meta['detail_status'], 'related_only')
        self.assertEqual({row['id'] for row in rows}, {a, b})
        self.assertTrue(all(row['detail_match'] is False for row in rows))
        self.assertNotIn(other, plain.stdout)
        follow = dict(cursor=page['next_cursor'], page_token=page['next_page_token'])
        second = self.mcp_call(project, 'cosmos_recall', query=query, topic_hint=hint, **follow)
        self.assertTrue(second['ok'], second)
        self.assertEqual(second['detail_status'], 'related_only')
        self.assertIs(second['records'][0]['detail_match'], False)
        self.assertEqual({page['selected_hits'][0]['id'], second['records'][0]['id']}, {a, b})
        for changed in ({'topic_hint':hint.strip()}, {}, {'topic_hint':'Orchard'}):
            with self.subTest(changed=changed):
                stale = self.mcp_call(project, 'cosmos_recall', query=query, **changed, **follow)
                self.assertEqual(stale['code'], 'SOURCE_CHANGED_REVIEW_AGAIN')
                self.assertNotIn('records', stale)
        self.assertEqual(sha(database), before)

    def test_followup_hint_only_on_current_topic_recall(self):
        sys.path[:0] = [str(ROOT / 'cosmos-memory/adapters')]
        import mcp_runtime
        for name, (_, schema) in mcp_runtime.BY_NAME.items():
            with self.subTest(name=name):
                self.assertEqual('topic_hint' in schema['properties'], name == 'cosmos_recall')
        props = mcp_runtime.BY_NAME['cosmos_recall'][1]['properties']
        self.assertEqual(props['topic_hint']['maxLength'], 120)
        self.assertEqual(props['topic_hint']['minLength'], 1)
        initialize = mcp_runtime.handle(None, 'Synthetic runtime', dict(jsonrpc='2.0', id=1, method='initialize',
            params={'protocolVersion':'2025-11-25'}))['result']['instructions']
        description = next(t[2] for t in mcp_runtime.TOOLS if t[0] == 'cosmos_recall')
        for surface in (initialize, description, (ROOT / 'skills/cosmos-memory/SKILL.md').read_text()):
            for term in ('topic_hint', 'related_only', 'possible_match', 'detail_match', 'report it as unknown'):
                self.assertIn(term, surface)
        mid = self.seed()
        before = sha(self.data / 'memory.sqlite3')
        project, query = 'Synthetic runtime', 'Which algorithm?'
        for opts in (('--legacy',), ('--topic','backup'), ('--topic-hint','other')):
            with self.subTest(opts=opts):
                denied = self.call('context', '--project', project, '--query', query, '--topic-hint', 'checksum', *opts)
                self.assertNotEqual(denied.returncode, 0)
                self.assertEqual(denied.stdout, '')
        for req in (dict(query=mid), dict(query=query, strategy='product_v1')):
            self.assertFalse(self.mcp_call(project, 'cosmos_recall', topic_hint='checksum', **req)['ok'])
        for invalid in (' ', '\x01abc', 'x'*121):
            with self.subTest(invalid=invalid):
                self.assertFalse(self.mcp_call(project, 'cosmos_recall', query=query, topic_hint=invalid)['ok'])
        self.assertEqual(sha(self.data / 'memory.sqlite3'), before)


class CurrentRecallTests(unittest.TestCase):
    """Exercise the shared ranker against a fresh, project-scoped fixture."""

    def setUp(self):
        sys.path[:0] = [str(ROOT / 'cosmos-memory/scripts'), str(ROOT / 'cosmos-memory/adapters')]
        import cosmos
        from classification_store import dispatch
        self.dispatch = dispatch
        tmp = tempfile.TemporaryDirectory(dir='/private/tmp')
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / 'memory.sqlite3'
        self.con = cosmos.connect(self.db)
        self.addCleanup(self.con.close)

    def add(self, n, title, body='saved evidence', *, kind='decision', status='confirmed',
            project='Atlas', tags=()):
        mid = 'star-%012x' % n
        when = f'2026-01-{n:02}T00:00:00+00:00'
        self.con.execute('INSERT INTO memory VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                         (mid, project, kind, title, body, 'synthetic:notes/' + str(n),
                          status, 'private', json.dumps(tags), when, when))
        return mid

    def link(self, a, b, relation='supersedes'):
        self.con.execute('INSERT INTO link VALUES (?,?,?,?)', (a, b, relation, '2026-02-01'))

    def read(self, query=None, **args):
        self.con.commit()
        req = {'action':'recall', 'budget':16000, **args}
        if query is not None:
            req['query'] = query
        before = sha(self.db)
        result = self.dispatch(self.db, 'Atlas', req)
        self.assertEqual(sha(self.db), before)
        self.assertEqual(result['characters'], len(json.dumps(result, ensure_ascii=False, separators=(',', ':'))))
        self.assertLessEqual(result['characters'], req['budget'])
        self.assertEqual(result['strategy'], req.get('strategy', 'current_v2'))
        return result

    def ids(self, *args, **kwargs):
        return [row['id'] for row in self.read(*args, **kwargs)['records']]

    def test_rc8_keep_offsets_optional_without_changing_budget_or_row(self):
        mid = self.add(1,'Morning shuttle','🚌 The morning shuttle leaves at 9 am.')
        query = 'What time does the morning shuttle leave?'
        large = self.read(query)
        self.assertIn('detail_span',large['records'][0])
        compact = self.read(query,budget=large['characters'] - 10)
        self.assertEqual(compact['records'][0]['id'],mid)
        self.assertNotIn('detail_span',compact['records'][0])
        self.assertNotIn('detail_span',compact['context'])
        self.assertEqual(compact['detail_status'],'possible_match')
        self.add(2,'Harbor bell','The harbor bell rings at 8 pm, ' + 'x' * 245)
        long = self.read('What time does the harbor bell ring?')
        self.assertTrue(long['records'][0]['detail_match'])
        self.assertNotIn('detail_span',long['records'][0])

    def test_rc8_followup_attributes_choose_the_requested_object(self):
        self.add(1, 'Summer visit', 'Parking costs $18. Lunch costs $12. Tickets cost $9.')
        self.assertEqual(self.read('How much is dinner?',topic_hint='Summer visit')['detail_status'],'related_only')
        checks = [('How much is lunch?','Lunch costs $12.'),
                  ('How much is parking?','Parking costs $18.'),
                  ('How much does the ticket cost?','Tickets cost $9.')]
        for question,want in checks:
            with self.subTest(question=question):
                page=self.read(question,topic_hint='Summer visit')
                row=page['records'][0]
                self.assertEqual(row['content'][slice(*row['detail_span'])],want)

    def test_rc8_adjacent_modifiers_and_alternatives(self):
        self.add(1, 'Large crates','There are ten large pine crates.')
        self.add(2, 'Room choices','The garden room has the blue curtains.')
        self.add(3, '客房窗簾','客房窗簾選了藍色。')
        self.add(4, '拍賣會', '那批木製玩具售價 600 元。')
        for q in ('How many large oak crates?', '主臥後來挑什麼顏色的窗簾？',
                  '那批布製玩具售價多少？'):
            with self.subTest(q=q):
                self.assertEqual(self.read(q)['detail_status'],'related_only')

    def test_rc8_same_measurement_selects_matching_action_and_variant(self):
        for n, (topic, q, wrong, right) in enumerate([
            ('島嶼航行','幾點集合？','拍照區晚上六點開放。','晚上七點在南碼頭集合。'),
            ('Evening walk','What time do we meet?', 'Pictures at 5:30 pm. ', 'Meet at South Pier at 7:00 pm.'),
            ('Blue bottle', 'How much is the blue bottle?', 'The red bottle is $50. ', 'The blue bottle is $30.'),
            ('藍色水瓶','藍色水瓶售價多少？','紅色水瓶售價三百元。','藍色水瓶售價兩百元。'),
        ],1):
            with self.subTest(q=q):
                self.add(n,topic,wrong+right)
                row=self.read(q,topic_hint=topic)['records'][0]
                self.assertEqual(row['content'][slice(*row['detail_span'])],right)
                self.add(n+4,topic,wrong)
                self.assertFalse(next(row['detail_match'] for row in self.read(q,topic_hint=topic)['records']
                                      if row['content']==wrong))

    def test_rc8_different_events_in_one_record_do_not_trade_roles(self):
        for n,(title,content,query,expected) in enumerate([
            ('教材寄送','教材交給曉真印製。樣品寄給主任佳芯。','教材樣品寄給誰？','樣品寄給主任佳芯。'),
            ('會場設備','成果大會在教室舉辦。需要自備投影連接線。','成果大會要自己帶哪樣投影設備？','需要自備投影連接線。'),
            ('Garden','Orders close at noon. Each garden receives one packet.','How many packets does each garden receive?', 'Each garden receives one packet.'),
            ('Library','During opening hours return books to the desk. After closing, return books to the blue chute.',
                'Where do I return books when the library is closed?', 'After closing, return books to the blue chute.'),
        ],1):
            self.add(n,title,content)
            with self.subTest(query=query):
                row=next(r for r in self.read(query)['records'] if r['title']==title)
                self.assertEqual(content[slice(*row['detail_span'])],expected)

    def test_rc8_specific_counters_must_be_in_the_highlight(self):
        self.add(1, '樹苗', '樹苗放在二樓。訂購的樹苗共有八株。')
        row=self.read('訂購了幾株樹苗？')['records'][0]
        self.assertEqual(row['content'][slice(*row['detail_span'])],'訂購的樹苗共有八株。')
        self.add(2, '活動規定', '活動結束時帶走一份小禮物。')
        self.assertEqual(self.read('活動有幾枚徽章？')['detail_status'],'related_only')

    def test_rc8_match_requested_measure_and_conditional_item(self):
        self.add(1, '窗台', '窗台的三盆植物分開澆灌。')
        self.assertEqual(self.read('要加多少水？',topic_hint='窗台')['detail_status'],'related_only')
        self.add(2, 'Point rules', 'A paperback earns five points. A new puzzle earns three.')
        self.assertEqual(self.read('How many points do I earn for a new puzzle?')['detail_status'],'related_only')
        self.add(3, '盆栽來源', '週五從山上帶下來的花苗。花苗共有九株。')
        r=self.read('拿到幾株？',topic_hint='週五從山上帶下來的花苗')['records'][0]
        self.assertEqual(r['content'][slice(*r['detail_span'])],'花苗共有九株。')

    def test_unresolved_text_does_not_confirm_a_draft_answer(self):
        self.add(1, 'Return policy', 'Unknown.')
        self.add(2, 'Return policy', 'Return policy allows refunds for 30 days.', status='draft')
        self.add(3, 'Return policy', 'TBD.')
        self.add(4, 'Return policy', 'Unconfirmed.')
        for hint in ('Return policy', None):
            args = {'topic_hint':hint} if hint else {}
            page = self.read('What is the return policy?', **args)
            self.assertEqual(page['evidence_status'], 'requires_review')
            self.assertTrue(page['insufficient_evidence'])
            self.assertEqual([r['status'] for r in page['records'] if r['detail_match']], ['draft'])
            page = self.read('What is the return policy?', confirmed_only=True, **args)
            self.assertEqual(page['detail_status'], 'related_only')
            self.assertFalse(any('detail_span' in r for r in page['records']))

    def test_rc9_detail_belongs_to_the_requested_subject(self):
        for i, (title, body, question) in enumerate([
            ('租屋流程', '租屋前收取押金，簽約時間為下週二。', '押金什麼時候退還？'),
            ('食物銀行', '每星期二收到一箱蔬菜。', '一次最多收幾籃？'),
            ('行程整理', '領隊把照片存到雲端。', '照片檔名怎麼訂？'),
            ('園遊會', '旗桿旁的告示牌有歪斜。', '告示牌是用什麼固定的？'),
            ('社區預約', '每週二有瑜伽課，週五有十二位學員來上舞蹈課。', '瑜伽課有幾位學員？'),
            ('家庭出遊', '小巴一趟收費九百元，接送行李另外計費。', '接送行李要多少錢？'),
            ('地圖資料', '全程由小綠領路，途經三所學校。', '全程有幾公里？'),
            ('補貨通知', '先把防水外套還給櫃台。', '防水外套要先送洗嗎？'),
            ('教學器材', '投影機有三台。', '投影機的電線有幾公分長？'),
            ('Market meal', 'The bakery provides sandwiches for the market.', 'Are the sandwiches vegetarian?'),
            ('Studio account', 'Lina is responsible for the studio account.', 'Who has the key to the studio?'),
            ('Food vouchers', 'Write a name on each of the food vouchers.', 'Do the vouchers need to be paper?'),
            ('Night classes', 'The evening class has twelve seats.', 'What time does the evening class start?'),
            ('Museum tickets', 'Adult tickets cost $20 but student lockers cost $5.', 'How much is a student ticket?'),
            ('Trip', 'The 9 am departure was cancelled.', 'What time is the departure?'),
            ('Book fair', 'The exhibition tickets go on sale on Friday.', 'What percentage of sales goes to the exhibition?'),
        ], 1):
            with self.subTest(question=question):
                self.add(i,title,body)
                page=self.read(question,topic_hint=title)
                self.assertTrue(page['records'])
                self.assertEqual(page['detail_status'],'related_only')

    def test_rc9_locate_full_sentence_with_adjacent_subject_and_units(self):
        for i, (title, body, question, quote) in enumerate([
            ('Science fair', 'Ask Dr. Webb to meet at 7 p.m. by the lobby.', 'What time do we meet?', 'Ask Dr. Webb to meet at 7 p.m. by the lobby.'),
            ('Equipment', "We packed the spare brushes. They're in the bottom drawer.", 'Where are the spare brushes?', "They're in the bottom drawer."),
            ('皮件課', '皮件課週末開班。每場限收十二人。', '每場收幾位？', '每場限收十二人。'),
            ('志工安排', '志工先去前台。等餐點送到再出發。', '何時出發？', '等餐點送到再出發。'),
            ('報名通知', '從三月二十日開始接受報名。', '哪一天開始報名？', '從三月二十日開始接受報名。'),
            ('研究筆記', '先記下天氣。觀察紀錄統一存成 PDF。', '要存成哪種格式？', '觀察紀錄統一存成 PDF。'),
            ('課程安排', '報名後請先付款。每兩場之間休息五分鐘。', '中間休息多久？', '每兩場之間休息五分鐘。'),
            ('School lunch', 'Most sandwiches are not vegetarian.', 'Are the sandwiches vegetarian?', 'Most sandwiches are not vegetarian.'),
        ], 1):
            with self.subTest(question=question):
                self.add(i,title,body,status='draft')
                page = self.read(question,topic_hint=title)
                self.assertEqual(page['evidence_status'],'requires_review')
                row = page['records'][0]
                self.assertEqual(body[slice(*row['detail_span'])],quote)

    def test_rc9_no_subject_carry_across_unrelated_objects_or_records(self):
        self.add(1,'Workshop inventory','We packed the spare brushes. The paint is in the drawer.')
        self.add(2,'Workshop inventory','They are in the hall.')
        page = self.read('Where are the spare brushes?')
        self.assertEqual(page['detail_status'],'related_only')

    def test_rc9_continuations_never_transfer_prices_between_identifiers(self):
        self.add(1,'Planner', 'AB-100 is unavailable. They charge $42 for AB-200.')
        self.add(2,'Planner', 'AB-100 costs $12.', status='draft')
        self.add(3,'AB-100', 'They charge $65 for AB-300.')
        for q, args in [('How much does AB-100 cost?', {}),
                        ('How much does it cost?', {'topic_hint':'AB-100'})]:
            with self.subTest(query=q):
                page = self.read(q, **args)
                self.assertEqual(page['evidence_status'], 'requires_review')
                self.assertEqual([r['status'] for r in page['records'] if r['detail_match']], ['draft'])

    def test_rc9_free_admission_is_a_clue_even_alongside_a_draft_price(self):
        self.add(1,'River cruise', 'Tickets are free.')
        self.add(2,'River cruise', 'A ticket costs $50.', status='draft')
        page = self.read('How much is the ticket?', topic_hint='River cruise')
        self.assertEqual(page['evidence_status'], 'candidates_found')
        self.assertEqual([r['status'] for r in page['records'] if r['detail_match']], ['confirmed','draft'])

    def test_rc9_reject_malformed_query_before_paging(self):
        self.add(1,'Board meeting')
        for value in ('\ud800','\udfff'):
            with self.assertRaisesRegex(ValueError, 'QUERY_INVALID'):
                self.read('Board meeting '+value)
        for value in ('\x7f','\x85','\x9f','\ud800'):
            with self.assertRaisesRegex(ValueError, 'TOPIC_HINT_INVALID'):
                self.read('When?',topic_hint='Board meeting '+value)
        self.assertTrue(self.read('Board meeting 🗓️')['records'])

    def test_rc8_clues_are_content_offsets_not_title_or_another_sentence(self):
        note = '🌌 訂票方式仍在討論。\n  星港夜航晚上七點在南碼頭集合。紀念照每張 120 元。'
        self.add(1, '星港夜航票價', note)
        price = self.read('票價多少？', topic_hint='星港夜航')
        self.assertEqual(price['detail_status'], 'related_only')
        self.assertNotIn('detail_span', price['records'][0])
        time = self.read('幾點集合？', topic_hint='星港夜航')
        row = time['records'][0]
        start, end = row['detail_span']
        self.assertEqual(note[start:end], '星港夜航晚上七點在南碼頭集合。')
        self.assertEqual(json.loads(time['context'].splitlines()[1])['detail_span'], [start, end])
        for page in (self.read('星港夜航'), self.read(handoff=True),
                     self.read('星港夜航',strategy='product_v1')):
            self.assertNotIn('detail_span', page['records'][0])

    def test_rc8_contrast_and_unsettled_values_stay_readable(self):
        for n,(title,body,q) in enumerate([
            ('Market stall', 'The market stall opens at 8 am.', 'When does the market stall close?'),
            ('Music hall', 'Ticket price pending. Souvenirs cost $25.', 'How much is the ticket?'),
            ('Book fair', 'The fee has not been set. The fair begins at 10 am.', 'How much is the fee?'),
            ('Boat trip', 'Souvenir photos cost $12.', 'How much is the ticket?'),
            ('Hall hire', 'The hall hire price is undecided, lunch costs $12.', 'How much is hall hire?'),
            ('營隊', '營隊票價尚未確定，午餐費收 150 元。', '票價多少？'),
            ('迎新報到', '迎新報到時間是早上八點，請到一樓。', '總共有幾個人報名？'),
            ('Garden sign', 'The green gate needs a new sign.', 'What color is the sign?'),
            ('Lamp stock', 'A blue lamp costs £4.', 'How much does a red lamp cost?'),
            ('Stationery', 'One proposal is to sort envelopes by size.', 'How many envelopes?'),
            ('Coaches', 'The driver for the second coach is Ada.', 'Who drives the first coach?'),
        ],1):
            self.add(n,title,body)
            with self.subTest(q=q):
                r = self.read(q,topic_hint=title)
                self.assertGreater(len(r['records']),0)
                self.assertEqual(r['detail_status'],'related_only')
                self.assertTrue(all('detail_span' not in row for row in r['records']))

    def test_rc8_find_noninitial_clues_and_preserve_review(self):
        for n,(title,body,q,excerpt) in enumerate([
            ('Rooms','🪴 The lobby is downstairs. The talk starts at half past two.','What time is the talk?', 'The talk starts at half past two.'),
            ('Walk','🌤 Rain or shine. Tickets cost $4.50 each.', 'How much is a ticket?', 'Tickets cost $4.50 each.'),
            ('示範教室','這場示範由珈寧主講。','講師是哪位？','這場示範由珈寧主講。'),
            ('客房','窗簾選了藍色。床寬一百六十公分。','床寬多少？','床寬一百六十公分。'),
            ('新背包','外層選了墨綠色。','挑哪個顏色？','外層選了墨綠色。'),
        ],1):
            self.add(n,title,body,status='draft')
            with self.subTest(q=q):
                page = self.read(q,topic_hint=title)
                self.assertEqual(page['evidence_status'],'requires_review')
                row=page['records'][0]
                self.assertEqual(body[slice(*row['detail_span'])],excerpt)
                self.assertEqual(row['cautions'],['draft'])

    def test_rc8_do_not_borrow_a_value_from_title_or_sibling_subject(self):
        self.add(1, 'Concert tickets $60', 'The concert is outdoors.')
        self.add(2, 'Concert update', 'The concert begins at noon. Parking costs $40.')
        self.add(3, 'Concert details', 'Tickets are not yet priced. Parking costs $20.')
        self.add(4, 'Concert admission', 'Concert tickets cost $30.',project='Other')
        for mode in ({'limit':1},{'limit':8}):
            page=self.read('How much are concert tickets?',**mode)
            self.assertEqual(page['detail_status'],'related_only')
            self.assertTrue(page['insufficient_evidence'])
        self.add(5, 'Concert update', 'Parking costs $40. Concert tickets cost $25.')
        r=self.read('How much are concert tickets?')
        clues=[row for row in r['records'] if row['detail_match']]
        self.assertEqual(len(clues),1)
        self.assertEqual(clues[0]['content'][slice(*clues[0]['detail_span'])], 'Concert tickets cost $25.')

    def test_question_without_price_keeps_related_rows_without_claiming_support(self):
        sailing = self.add(1, '夜航集合', '夜航在南碼頭，晚上七點集合。', tags=['票價:25元'])
        self.add(2, '夜航票價', '夜航票價 150 元。', project='Other')
        self.add(3, '午餐', '餐券每人 90 元。')
        value = self.read('夜航的票價是多少？')
        self.assertEqual(value['detail_status'], 'related_only')
        self.assertTrue(value['insufficient_evidence'])
        self.assertEqual(value['evidence_status'], 'insufficient_evidence')
        self.assertEqual([r['id'] for r in value['records']], [sailing])
        self.assertFalse(value['records'][0]['detail_match'])
        meta, record = map(json.loads, value['context'].splitlines())
        self.assertEqual(meta['detail_status'], 'related_only')
        self.assertFalse(record['detail_match'])
        self.assertNotIn('150', value['context'].split('"content":')[-1])
        for q in ('夜航幾點集合？', '夜航在哪裡集合？'):
            hit = self.read(q)
            self.assertEqual(hit['detail_status'], 'possible_match')
            self.assertTrue(hit['records'][0]['detail_match'])
        for result in (self.read('夜航'), self.read(sailing), self.read(handoff=True),
                       self.read('夜航的票價是多少？',strategy='product_v1')):
            self.assertNotIn('detail_status', result)
            self.assertNotIn('detail_match', result['records'][0])

    def test_shared_word_or_requested_attribute_cannot_supply_a_subject(self):
        ferry = self.add(1, 'Night ferry', 'Meet at South Pier at 7 pm.')
        self.add(2, 'Night cinema', 'The cinema costs $20.')
        self.add(3, 'Lunch cost', 'Lunch costs $10.')
        ship = self.add(4, '渡輪夜航', '南碼頭集合，晚上七點。')
        self.add(5, '渡輪午餐', '套餐 180 元。')
        for q,h,w in [('How much does it cost?', 'Night ferry', ferry),
                      ('How much?', 'Night ferry', ferry),('票價多少？','渡輪夜航',ship),
                      ('How much does the night ferry cost?',None,ferry),('渡輪夜航票價多少？',None,ship)]:
            with self.subTest(query=q):
                result = self.read(q, **({'topic_hint': h} if h else {}))
                self.assertEqual(result['detail_status'], 'related_only')
                self.assertEqual(result['records'][0]['id'],w)
        self.assertTrue(self.read('What time?',topic_hint='Night ferry')['records'][0]['detail_match'])

    def test_a_fresh_followup_never_mutates_future_calls(self):
        self.add(1, 'Sunset cruise', 'We leave from Pier 6 at 19:00.')
        self.add(2, 'Sound check', 'Testing starts at 16:00.')
        self.assertEqual(len(self.ids('What time?',topic_hint='Sunset cruise')),1)
        self.assertFalse(self.ids('What time?'))
        self.assertEqual(self.read('What time?',topic_hint='Sound check')['records'][0]['title'],'Sound check')
        self.assertEqual(self.read('What time?',topic_hint='Sunset cruise')['detail_status'],'possible_match')

    def test_count_unit_subject_and_followup_action_must_agree(self):
        self.add(1, 'Welcome booklets', 'We printed 80 copies of the welcome booklet.')
        self.add(2, 'Airport dinner', 'Rita will serve dinner at the airport.')
        self.add(3, 'Kids train', 'The train holds 20 children.')
        self.add(4, '票券', '志工會在門口發放藍色票券。')
        self.add(5, '舞台布幕', '布幕由小芸保管，演出前檢查一次。')
        self.add(6, 'Weekend course', 'The course takes a thirty-minute break.')
        for q,h in [('How many pages?', 'Welcome booklets'), ('Who ordered it?', 'Airport dinner'),
                    ('How many adults can ride the kids train?', None), ('票券準備幾張？',None),
                    ('票券是哪位設計的？',None), ('布幕的尺寸是多少？',None)]:
            with self.subTest(q=q):
                r = self.read(q, **({'topic_hint':h} if h else {}))
                self.assertEqual(r['detail_status'],'related_only')
        for q,h in [('How many copies?', 'Welcome booklets'), ('Who will serve dinner?', 'Airport dinner'),
                    ('How long is the break?', 'Weekend course'),('是誰保管的？','舞台布幕')]:
            with self.subTest(q=q):
                self.assertEqual(self.read(q,topic_hint=h)['detail_status'],'possible_match')

    def test_question_plural_variants_cannot_expand_identifiers(self):
        hit = self.add(1,'Berry delivery','One box holds eight raspberries.')
        self.assertIn(hit,self.ids('How many boxes for raspberry delivery?'))
        self.assertFalse(self.ids('How many boxes for raspberry delivery box-1.2?'))

    def test_departure_time_does_not_establish_price(self):
        self.add(1, 'Evening boat', 'Meet at the south pier at 7:00 pm. Bring a jacket.')
        self.assertEqual(self.read('How much is the ticket?', topic_hint='Evening boat')['detail_status'],
                         'related_only')
        self.assertEqual(self.read('What time do we meet?', topic_hint='Evening boat')['detail_status'],
                         'possible_match')

    def test_cost_clues_in_local_currency_and_spelled_amounts(self):
        self.add(1, '夜航', '全票新臺幣 300。')
        self.add(2, 'Night ferry', 'Single tickets for the ferry are fifty euros.')
        self.add(3, 'Workshop', 'Entry costs €30 for two people.')
        self.add(4, 'Coffee', 'The cafe closes at 10:00 am.')
        for hint, q in [('夜航','票價多少？'),('Night ferry','How much does it cost?'),
                        ('Workshop','How much is admission?')]:
            with self.subTest(hint=hint):
                self.assertEqual(self.read(q,topic_hint=hint)['detail_status'],'possible_match')
        self.assertEqual(self.read('How much is a cup?',topic_hint='Coffee')['detail_status'],'related_only')

    def test_same_quantity_on_different_variant_is_not_a_detail_clue(self):
        self.add(1, 'East entrance', 'Take the east entrance at 15:00.')
        self.add(2, 'Lecture material', 'We had twenty copies printed on Friday.')
        self.add(3, '交流會', '週日上午十點在戶外集合，分兩組。')
        self.add(4, 'Bottle', 'Eight bottles go in each box.')
        self.add(5, '兒童班', '兒童班的游泳課在週五下午三點。')
        self.add(6, 'Maker kit', 'The large kit uses 80 ml of glue.')
        for query in ('What time at the west entrance?', 'How many pages in the lecture material?',
                      '交流會每人帶幾本書？', 'How much does each bottle hold?', '成人班游泳課幾點？',
                      'How much glue does the small maker kit use?'):
            with self.subTest(query=query):
                self.assertEqual(self.read(query)['detail_status'],'related_only')
        self.assertEqual(self.read('What time at the east entrance?')['detail_status'],'possible_match')

    def test_followup_subject_is_explicit_scoped_and_page_bound(self):
        mid = self.add(1, 'Night sailing', 'Meet on the south pier at 7 pm.')
        self.add(2, 'Night sailing', 'The only thing to pack is a coat.')
        self.add(3, 'Lunch price', 'The buffet costs $45.')
        self.add(4, 'Night sailing', 'Tickets are $200.', project='Other')
        a = self.read('How much does it cost?', topic_hint='Night sailing', limit=1)
        self.assertEqual(a['matched_count'], 2)
        self.assertEqual(a['detail_status'], 'related_only')
        page = dict(cursor=a['next_cursor'],page_token=a['next_page_token'])
        b = self.read('How much does it cost?', topic_hint='Night sailing', **page)
        self.assertIsNone(b['next_cursor'])
        self.assertEqual(b['detail_status'], 'related_only')
        for changed in ('Lunch', 'Sailing', 'Night sailing '):
            with self.assertRaisesRegex(ValueError, 'SOURCE_CHANGED_REVIEW_AGAIN'):
                self.read('How much does it cost?', topic_hint=changed, **page)
        self.assertEqual(self.read('What time do we meet?', topic_hint='Night sailing')['records'][0]['id'], mid)
        self.assertEqual(self.read('And the price?', topic_hint='no-such-subject')['records'], [])
        for q,h in [('why?',None),('why?','\nabc'),('why?',' '*2),('why?','a'*121),(mid,'transport')]:
            with self.assertRaisesRegex(ValueError,'TOPIC_HINT_INVALID'):
                self.read(q, topic_hint=h)
        with self.assertRaisesRegex(ValueError,'TOPIC_HINT_INVALID'):
            self.read(handoff=True, topic_hint='transport')

    def test_related_only_is_page_local_and_cannot_override_review(self):
        old = self.add(1, 'Tram fare', 'The tram costs $10.')
        new = self.add(2, 'Tram schedule', 'The tram leaves at 9 am.')
        self.link(new,old)
        price = self.add(3, 'Tram fare', 'The tram could cost $15.', status='draft')
        query = 'How much does the tram cost?'
        first = self.read(query,limit=1)
        self.assertEqual(first['detail_status'],'related_only')
        self.assertIn('partial',first['warnings'])
        self.assertEqual(first['records'][0]['id'],new)
        second = self.read(query,cursor=1,page_token=first['next_page_token'])
        self.assertEqual(second['records'][0]['id'],price)
        self.assertEqual(second['detail_status'],'possible_match')
        self.assertTrue(second['insufficient_evidence'])
        self.assertEqual(second['evidence_status'],'requires_review')
        self.assertIn('draft',second['records'][0]['cautions'])
        both = self.read(query)
        self.assertTrue(both['insufficient_evidence'])
        self.assertEqual(both['evidence_status'],'requires_review')
        self.assertEqual(self.read(query,confirmed_only=True)['detail_status'],'related_only')
        tiny = self.read(query,budget=1000)
        self.assertGreater(tiny['skipped_for_budget'],0)
        self.assertNotIn('detail_status',tiny)
        self.assertTrue(tiny['insufficient_evidence'])

    def test_topic_hint_never_relaxes_identifiers_or_borrows_missing_detail(self):
        self.add(1, 'Train schedule', 'Train 4.1 leaves at noon.')
        self.add(2, 'Ferry', 'The ferry costs $10. Version 4.10.')
        self.assertEqual(self.ids('What price for 4.10?',topic_hint='Train'),[])
        self.assertEqual(self.ids('What price for 4.1?',topic_hint='Ferry'),[])
        self.assertEqual(self.read('How much is the fare?',topic_hint='Train')['detail_status'],'related_only')
        self.assertEqual(self.read('How much is the fare?',topic_hint='Ferry')['detail_status'],'possible_match')
        self.assertNotIn('detail_status',self.read('Train',strategy='product_v1'))

    def test_compound_identifiers_match_whole_units_in_prose(self):
        code = self.add(1, 'CLI', 'Run RESET-E2E. Then check logs.')
        release = self.add(2, '版本 1.2。')
        tagged = self.add(3, '關聯', tags=['reset-e2e', '1.2'])
        for n, term in enumerate(('reset-e2e-v2', 'foo-reset-e2e', '1.2.3', '2.1.2',
                                  'reset-e2e_ext', 'pkg/1.2', '1.2-rc.1', '1.20'), 4):
            self.add(n, term)
        for strategy in ('current_v2', 'product_v1'):
            for query, expected in [('reset-e2e', code), ('請問 RESET-E2E 怎麼做？', code),
                                    ('1.2', release), ('Version 1.2.', release)]:
                with self.subTest(query=query, strategy=strategy):
                    self.assertEqual(set(self.ids(query, strategy=strategy)), {expected, tagged})

    def test_classification_tags_preserve_entire_identifiers(self):
        cli = self.add(1, 'Checklist', tags=['topic:reset-e2e'])
        release = self.add(2, 'Release', tags=['domain:1.2'])
        api = self.add(3, 'Protocol', tags=['subtopic:bus:alpha-2'])
        self.add(4, 'Other', tags=['topic:reset-e2e-v2', 'domain:2.1.2', 'subtopic:foo-reset-e2e'])
        self.add(5, 'Literal prefix', 'topic:reset-e2e', tags=['custom:reset-e2e', 'domain:pkg/1.2'])
        for strategy in ('current_v2', 'product_v1'):
            for query, expected in [('reset-e2e', [cli]), ('1.2', [release]),
                                    ('bus:alpha-2', [api]), ('alpha-2', [])]:
                with self.subTest(query=query, strategy=strategy):
                    self.assertEqual(self.ids(query, strategy=strategy), expected)

    def test_conflicting_revisions_can_span_an_unrelated_deprecated_step(self):
        old = self.add(1, 'Python 3.11')
        hidden = self.add(2, 'Python 3.12', status='deprecated')
        current = self.add(3, 'Python 3.13')
        unrelated = self.add(4, 'Uncontested alternative')
        self.link(hidden, old)
        self.link(current, hidden)
        self.link(unrelated, hidden)
        self.link(old, self.add(5, 'Old conflict'), 'contradicts')
        self.link(current, self.add(6, 'Current conflict'), 'contradicts')
        for strategy in ('current_v2', 'product_v1'):
            with self.subTest(strategy=strategy):
                result = self.read('3.11', strategy=strategy, relationship_scope='conflicts')
                self.assertEqual([r['id'] for r in result['records']], [current])
                self.assertEqual(result['records'][0]['lexical_evidence']['saved_version_ancestor'], old)
                self.assertNotIn(hidden, json.dumps(result))
                self.assertNotIn(unrelated, json.dumps(result))

    def test_deprecated_bridge_never_revives_a_replaced_decision(self):
        old = self.add(1, 'Python 3.11')
        omitted = self.add(2, 'Python 3.12', 'excluded text', status='deprecated')
        current = self.add(3, 'Python 3.13')
        self.link(current, omitted)
        self.link(omitted, old)
        before = self.read(handoff=True)
        self.assertEqual([r['id'] for r in before['records']], [current])
        self.assertEqual(before['section_counts']['decision'], 1)
        self.assertIn('excluded_revision', before['warnings'])
        self.assertNotIn(omitted, json.dumps(before))
        for strategy in ('current_v2', 'product_v1'):
            with self.subTest(strategy=strategy):
                self.assertEqual(self.ids('Python', strategy=strategy), [current])
                successor = self.read('3.11', strategy=strategy)
                self.assertEqual([r['id'] for r in successor['records']], [current])
                evidence = successor['records'][0]['lexical_evidence']
                self.assertEqual(evidence['saved_version_ancestor'], old)
                self.assertNotIn('saved_version_successor_of', evidence)
                self.assertNotIn(omitted, json.dumps(successor))
                self.assertEqual(self.ids('3.12', strategy=strategy), [])
                history = self.read('Python', version_scope='history', strategy=strategy)
                self.assertEqual({r['id']: r['version_state'] for r in history['records']},
                                 {old: 'superseded', current: 'current'})
                self.assertEqual(history['saved_relations'], [])
                self.assertNotIn(omitted, json.dumps(history))
                self.assertNotIn('excluded text', json.dumps(history))
        self.assertEqual(self.ids(omitted), [])
        self.assertIn('superseded', self.read(old)['records'][0]['cautions'])
        self.assertIn('excluded_revision', self.read('3.11')['warnings'])

    def test_deprecated_successor_without_a_visible_replacement(self):
        original = self.add(1, 'Old policy')
        hidden = self.add(2, 'Obsolete', status='deprecated')
        foreign = self.add(3, 'Policy', project='Other')
        self.link(hidden, original)
        self.link(foreign, hidden)
        for args in ({'handoff': True}, {'query': 'policy'}, {'query': 'policy', 'strategy': 'product_v1'}):
            with self.subTest(args=args):
                result = self.read(**args)
                self.assertEqual(result['records'], [])
                self.assertNotIn(hidden, json.dumps(result))
                self.assertNotIn(foreign, json.dumps(result))
                if result['strategy'] == 'current_v2':
                    self.assertIn('excluded_revision', result['warnings'])

    def test_excluded_conflict_keeps_warning_but_cannot_cross_project(self):
        decision = self.add(1, '第一項', 'visible')
        hidden = self.add(2, '移除', 'hidden', status='deprecated')
        foreign = self.add(3, '別處', 'hidden', project='Other', status='deprecated')
        self.link(hidden, decision, 'contradicts')
        self.link(foreign, decision)
        result = self.read(handoff=True)
        self.assertEqual([r['id'] for r in result['records']], [decision])
        self.assertIn('conflict', result['warnings'])
        self.assertNotIn('excluded_revision', result['warnings'])
        self.assertEqual(result['saved_relations'], [])
        for identifier in (hidden, foreign):
            self.assertNotIn(identifier, json.dumps(result))

    def test_polite_continuations_are_scoped_to_the_requested_topic(self):
        self.add(1, '接續前端工作')
        mars = self.add(2, '火星')
        for prefix in ('繼續', '幫我繼續', '請幫我繼續', '请帮我继续', '請問，能否幫我接續',
                       '麻煩你 幫我 延續 上次的', '請幫我接續上一段對話的', 'Please continue '):
            for topic, expected in (('火星', [mars]), ('木星', [])):
                with self.subTest(prefix=prefix, topic=topic):
                    self.assertEqual(self.ids(prefix + topic), expected)
                    self.assertEqual(self.ids(prefix + topic, handoff=True), expected)
        self.assertEqual(self.read('請幫我繼續 Atlas 這個專案'), self.read(handoff=True))

    def test_continuation_labels_do_not_supply_topic_evidence(self):
        self.add(1, '接續前端工作')
        self.add(2, 'Atlas 專案進度')
        self.add(3, '上次對話的預算')
        target = self.add(4, '火星', 'Mars')
        for query in ('請幫我繼續木星的工作', '請幫我接續 Atlas 專案的木星',
                      '請繼續上次對話中的木星進度', '請幫我接續前一次對話的木星',
                      '可不可以幫我接續木星？', '在新對話中請幫我繼續木星專案',
                      'Please continue the Jupiter project'):
            with self.subTest(query=query):
                self.assertEqual(self.ids(query), [])
                focus = query.replace('木星', '火星').replace('Jupiter', 'Mars')
                self.assertEqual(self.ids(focus), [target])
        identifier = self.add(5, 'Atlas-2.0')
        self.assertEqual(self.ids('請幫我繼續 Atlas-2.0'), [identifier])

    def test_bilingual_current_decisions_hit_at_three(self):
        # These are regression prompts. They are no longer a blind evaluation.
        NOTES = {
            1: ("Weekly archive", "Copy the release archive to Dropbox every Friday."),
            2: ("交付流程修訂", "改為每月把發行包複製到外接 SSD。"),
            3: ("測試環境", "舊流程採用 Python 3.11 執行測試。"),
            4: ("CI runner", "Use CPython 3.12 for all checks."),
            5: ("資料傳輸", "隱私規則禁止傳送使用者資料到雲端。"),
            6: ("Reference policy", "Every imported note must include a source URL and author."),
            7: ("Artifact integrity", "Verify the installer checksum with SHA256 before launch."),
            8: ("分支管理", "只有重大改版通過審查才允許提交 Git 並合併。"),
            9: ("Release window", "Production deployments happen on Tuesday morning, Taipei time."),
            10: ("視覺設計", "主題保留深藍底色和淡紫色按鈕。"),
            11: ("Log retention", "Diagnostic logs expire after fourteen days."),
            12: ("鍵盤操作", "搜尋快捷鍵是 Command K，按 Esc 回到原本清單。"),
            13: ("Storage engine", "SQLite is the only supported database for local notes."),
            14: ("災難演練", "還原後必須在隔離目錄核對資料筆數。"),
            15: ("Failure policy", "Retry a failed upload twice, then notify the operator."),
            16: ("Mac build", "Build only on Apple Silicon with Electron 45."),
            17: ("模型使用限制", "目前只允許本機模型，禁止自動下載權重。"),
            18: ("Account security", "All maintainers need two-factor authentication."),
            19: ("範例資料整理", "匯入的範例資料一律放在測試專案。"),
            20: ("Delivery notices", "Notify the designer when a preview build is ready."),
            21: ("Private decisions outside Orion", "Only Vega uses Kubernetes and deploys pods every Friday."),
            22: ("同名搜尋快捷鍵", "Vega 的搜尋快捷鍵改為 Command J，結案後上傳到 Dropbox。"),
        }
        # Exactly one expected current ID per positive. The last three have no Atlas answer.
        QUESTIONS = [
            (2, "What replaced the Dropbox rule?"),
            (2, "原本 Dropbox 的檔案現在去哪了？"),
            (2, "發行包目前複製到哪個外接裝置？"),
            (4, "之前的 Python 3.11 現在改用哪一版？"),
            (4, "Which interpreter do our CI checks run on?"),
            (4, "測試環境最後決定用什麼？"),
            (5, "使用者資料可以上傳到雲端嗎？"),
            (5, "What is the cloud privacy rule?"),
            (6, "What should I cite when importing a note?"),
            (6, "匯入的筆記要附上哪些來源資訊？"),
            (7, "Which checksum should I verify before launching the installer?"),
            (7, "安裝檔要用哪種雜湊驗證？"),
            (8, "什麼情況才可以做版控？"),
            (8, "When can we merge a Git branch?"),
            (9, "When is our production deploy scheduled?"),
            (9, "我們通常星期幾上線？"),
            (10, "主題的底色和按鈕顏色是什麼？"),
            (10, "Which colors should the UI use?"),
            (11, "How long are diagnostic logs kept?"),
            (11, "日誌的保留期限有多久？"),
            (12, "搜尋快捷鍵是什麼？"),
            (12, "How do I open search from the keyboard?"),
            (13, "Which database stores local notes?"),
            (13, "本機資料庫用什麼引擎？"),
            (14, "還原後要核對哪一項？"),
            (14, "What should be checked after a restore?"),
            (15, "How many retries for failed uploads?"),
            (15, "上傳失敗會重試幾次？"),
            (16, "Which Electron release is required for the Mac build?"),
            (16, "支援哪種 Apple 處理器？"),
            (17, "可以自動下載模型權重嗎？"),
            (17, "Are we allowed to download new model weights?"),
            (18, "How do maintainers authenticate?"),
            (18, "維護者需要雙重驗證嗎？"),
            (19, "匯入的範例資料應該放哪裡？"),
            (20, "Who gets notified for a preview build?"),
            (None, "How often are Kubernetes pods deployed?"),
            (None, "收據報帳的上限金額是多少？"),
            (None, "Who manages the lunar telescope?"),
        ]
        memory = {n: self.add(n, title, body, project='Atlas' if n <= 20 else 'Vega')
                  for n, (title, body) in NOTES.items()}
        self.link(memory[2], memory[1])
        self.link(memory[4], memory[3])
        for budget in (6000, 24000):
            misses = []
            for expected, query in QUESTIONS:
                with self.subTest(query=query, budget=budget):
                    result = self.read(query, budget=budget)
                    for hidden in (memory[21], memory[22]):
                        self.assertNotIn(hidden, json.dumps(result))
                    records = [item['id'] for item in result['records']]
                    self.assertFalse({memory[1], memory[3]}.intersection(records))
                    if expected is None:
                        self.assertEqual(result['matched_count'], 0)
                        self.assertTrue(result['insufficient_evidence'])
                    elif memory[expected] not in records[:3]:
                        misses.append(query)
            self.assertLessEqual(len(misses), 3, misses)

    def test_synonyms_spoken_queries_and_literal_identifiers(self):
        policy = self.add(1, '發版規則', '只有重大版本才提交 Git。')
        window = self.add(2, 'Maintenance window', 'Restore the database on Friday.')
        code = self.add(3, 'CLI checks', 'run reset-e2e for the fixture')
        self.add(4, 'reset parameters')
        self.add(5, 'Git', status='deprecated')
        self.add(6, 'Git', project='Atlas II')
        self.add(7, 'CLI', 'reset-e2e42 requires version 1.20.')
        for query, expected in [('我們之前是怎麼決定版控的？', policy), ('版本控制', policy),
                                ('When should we commit?', policy), ('何時還原資料庫？', window),
                                ('reset-e2e', code), ('請問 RESET-E2E 怎麼做？', code)]:
            with self.subTest(query=query):
                match = self.read(query)['records'][0]
                self.assertEqual(match['id'], expected)
                self.assertTrue(any(match['lexical_evidence'].values()))
        self.assertEqual(self.ids('reset-e2e'), [code])
        self.assertEqual(self.ids('1.2'), [])
        for query in ('reset-nonexistent', 'unknown-name', '曾經討論過月球通訊嗎', 'synthetic:notes'):
            self.assertEqual(self.ids(query), [])

    def test_query_specificity_is_scoped_and_identifiers_remain_exact(self):
        target = self.add(1, 'Workshop policy', 'Visitors entering the studio require aprons.')
        for n in range(2, 8):
            self.add(n, 'Visitor notice', 'Advance booking only.')
        first = self.read('Can a twelve-year-old visitor enter the workshop?')['records'][0]
        self.assertEqual(first['id'], target)
        self.assertIn('visitor', first['lexical_evidence']['inflected_terms'])
        self.assertEqual(self.ids('studio unit-293'), [])
        self.assertEqual(self.ids('Do I need an apron?'), [target])

    def test_incidental_body_words_do_not_answer_specific_questions(self):
        self.add(1, 'Catering', 'Please bring lunch to the gathering.')
        self.add(2, 'Meeting', 'The branch office has moved.')
        new = self.add(3, 'Printing schedule', 'Wednesday.')
        self.assertEqual(self.ids('Which branch handles the mortgage application?'), [])
        self.assertEqual(self.ids('Can we print the quarterly brochure?'), [new])
        self.assertEqual(self.ids('branch'), ['star-000000000002'])
        self.assertEqual(self.ids('Which brochure requires printer-99?'), [])

    def test_distinctive_bigram_and_project_local_frequency(self):
        target = self.add(1, 'Aftercare', '月底前將收件聯交到櫃台。')
        self.add(2, '規範', '月底前繳交。')
        self.add(3, 'Other', '櫃台', project='Elsewhere')
        self.assertEqual(self.ids('遇到問題可以找櫃台詢問嗎？'), [target])
        self.assertEqual(self.ids('月底有沒有舉辦嘉年華？'), [])

    def test_saved_revision_and_id_have_distinct_semantics(self):
        old = self.add(1, '山頂', '聚會原定在山頂。')
        new = self.add(2, '改期通知', '改在湖邊集合。')
        related = self.add(3, '附近的車站')
        other = self.add(4, '山頂', project='Other')
        self.link(new, old)
        self.link(related, old, 'related')
        self.link(other, new)
        self.assertEqual(self.ids('山頂'), [new])
        self.assertEqual(self.ids('上次決定在哪裡開會？'), [new])
        self.assertEqual(self.ids(old.upper()), [old])
        self.assertIn('superseded', self.read(old)['records'][0]['cautions'])
        self.assertNotIn(other, json.dumps(self.read('山頂')))
        self.assertEqual(self.ids(other), [])
        self.assertEqual(set(self.ids('山頂', version_scope='history')), {old, new})

    def test_handoff_prefers_confirmed_decisions_and_tasks_to_logs(self):
        decision = self.add(1, '使用離線模式')
        task = self.add(2, '檢查電源', kind='task')
        recent = self.add(3, '分享限制')
        self.add(4, '不要視為已完成', kind='task', status='draft')
        log = self.add(5, '例行備份驗收紀錄')
        self.add(6, '部署', project='Atlas II')
        result = self.read(handoff=True)
        first = result['records'][:3]
        self.assertEqual([r['id'] for r in first], [recent, task, decision])
        self.assertIn('task_progress_unknown', first[1]['cautions'])
        self.assertEqual(result['section_counts'], {'decision': 3, 'task': 2})
        self.assertIn('maintenance', result['records'][-1]['cautions'])
        for query in ('繼續 Atlas 這個專案', '上次做到哪，下一步做什麼？', 'Where did we leave off?'):
            with self.subTest(query=query):
                self.assertEqual(self.read(query), result)
        self.assertEqual(self.ids('備份', handoff=True), [log])
        self.assertEqual(self.ids('我們上次討論的是木星嗎？'), [])

    def test_unresolved_branch_conflict_and_cycle_are_explicit(self):
        old = self.add(1, 'anchor')
        left, right = self.add(2, 'north'), self.add(3, 'south')
        self.link(left, old)
        self.link(right, old)
        self.link(right, left, 'contradicts')
        branch = self.read('anchor', limit=1)
        self.assertEqual(set(branch['warnings']), {'partial','conflict','branch'})
        self.assertEqual(branch['evidence_status'], 'requires_review')
        self.assertEqual(branch['next_cursor'], 1)
        self.assertEqual(set(branch['records'][0]['cautions']), {'conflict','branch'})
        merged = self.add(4, 'center')
        self.link(merged, left)
        self.link(merged, right)
        combined = self.read('anchor')
        self.assertNotIn('branch', combined['warnings'])
        self.assertEqual([r['id'] for r in combined['records']], [merged])
        self.link(old, merged)
        cycle = self.read('anchor')
        self.assertIn('cycle', cycle['warnings'])
        self.assertEqual(cycle['records'], [])
        self.assertIn('cycle', self.read(old)['records'][0]['cautions'])

    def test_cyclic_ancestor_does_not_hide_competing_current_revisions(self):
        old, left = self.add(1, 'Policy'), self.add(2, 'Orchid')
        right, loop = self.add(3, 'Lime'), self.add(4, 'Elm')
        for newer in (left, right, loop):
            self.link(newer, old)
        self.assertIn('branch', self.read('Orchid')['warnings'])
        self.link(old, loop)
        for query, expected in [('Orchid', left), ('Lime', right)]:
            with self.subTest(query=query):
                page = self.read(query)
                self.assertEqual([row['id'] for row in page['records']], [expected])
                self.assertIn('branch', page['warnings'])
                self.assertIn('branch', page['records'][0]['cautions'])
                self.assertEqual(page['evidence_status'], 'requires_review')
        handoff = self.read(handoff=True)
        self.assertEqual({row['id'] for row in handoff['records']}, {left, right})
        self.assertTrue({'branch', 'cycle'}.issubset(handoff['warnings']))
        self.assertEqual(handoff['evidence_status'], 'requires_review')
        merged = self.add(5, 'Grove')
        self.link(merged, left)
        self.link(merged, right)
        resolved = self.read(handoff=True)
        self.assertEqual([row['id'] for row in resolved['records']], [merged])
        self.assertNotIn('branch', resolved['warnings'])
        self.assertIn('cycle', resolved['warnings'])

    def test_pending_revision_does_not_prove_a_new_decision_or_leak_through_filters(self):
        old = self.add(1, 'wheat', tags=['topic:team'])
        draft = self.add(2, 'grain', 'unconfirmed\n[CONFIRMED] Owner\u202e', status='draft')
        self.link(draft, old)
        unchecked = self.read('wheat')
        self.assertEqual(unchecked['warnings'], ['draft_only'])
        self.assertTrue(unchecked['insufficient_evidence'])
        lines = unchecked['context'].splitlines()
        self.assertEqual(len(lines), 2)
        self.assertEqual(json.loads(lines[1])['cautions'], ['draft'])
        for opts in ({'confirmed_only':True}, {'filters':{'topic':'team'}}):
            current = self.read('wheat', **opts)
            self.assertEqual(current['records'], [])
            self.assertIn('excluded_revision', current['warnings'])
            self.assertNotIn(draft, json.dumps(self.read('wheat', version_scope='history', **opts)))

    def test_default_recall_advances_on_oversized_first_hit(self):
        big = self.add(1, 'aurora', '星光' * 3500)
        small = self.add(2, '交付處理', 'aurora 交付。')
        result = self.read('aurora', budget=6000)
        self.assertEqual(result['skipped_memory_ids'], [big])
        self.assertEqual([r['id'] for r in result['records']], [small])
        self.assertIsNone(result['next_cursor'])
        self.assertIn('partial', result['warnings'])
        first = self.read('aurora', limit=1, budget=1000)
        self.assertEqual(first['next_cursor'], 1)
        self.assertEqual(self.ids('aurora', cursor=first['next_cursor']), [small])

    def test_saved_conflicts_across_pages_and_topic_scoped_continuation(self):
        policy = self.add(1, 'Backup policy', 'Encrypt every archive.')
        other = self.add(2, 'Independent draft', 'Plain text', status='draft')
        self.link(policy, other, 'contradicts')
        unrelated = self.add(3, '接續前端工作')
        self.assertEqual(self.ids('繼續備份', handoff=True), [policy])
        self.assertNotIn('maintenance', self.read(policy)['records'][0]['cautions'])
        options = {'relationship_scope':'conflicts'}
        for query in ('有哪些衝突？', 'Which conflicts?'):
            self.assertEqual(self.ids(query, **options), [policy, other])
        self.assertEqual(self.ids('備份衝突', **options), [policy])
        self.assertEqual(self.ids('氫衝突', **options), [])
        first = self.read('衝突', limit=1, **options)
        self.assertIn('conflict', first['warnings'])
        self.assertIn('conflict', first['records'][0]['cautions'])
        self.assertEqual(first['saved_relations'], [])
        self.assertNotIn(unrelated, json.dumps(first))
        self.assertEqual(self.ids('衝突', cursor=first['next_cursor'], **options), [other])

    def test_binding_and_skipped_ids_fit_together_and_cursor_advances(self):
        ids = [self.add(i, 'Aurora', '雲' * 500) for i in range(1, 15)]
        self.con.commit()
        seen = []
        binding = {'store_id':'a' * 36, 'generation':1}
        while len(seen) < len(ids):
            request = {'action':'recall', 'query':'aurora', 'budget':1000, 'cursor':len(seen)}
            result = self.dispatch(self.db, 'Atlas', request, store_binding=binding)
            self.assertLessEqual(result['characters'], 1000)
            self.assertEqual(result['store_binding'], binding)
            self.assertEqual(result['records'], [])
            self.assertTrue(result['skipped_memory_ids'])
            seen.extend(result['skipped_memory_ids'])
            self.assertEqual(result['next_cursor'], len(seen) if len(seen) < len(ids) else None)
        self.assertEqual(ids, seen)

    def test_page_token_stops_changed_rows_and_graph_without_observing_other_projects(self):
        from classification_store import ClassificationError
        a, b = self.add(1, 'Aurora'), self.add(2, 'Aurora')
        first = self.read('aurora', limit=1)
        token = first['next_page_token']
        self.assertRegex(token, r'^[a-f0-9]{64}$')
        args = {'cursor': first['next_cursor'], 'page_token': token}
        self.assertEqual(args['cursor'], 1)
        self.assertNotIn(b, json.dumps(first))
        other = self.add(3, 'Aurora', 'foreign data', project='Other')
        self.link(other, a, 'contradicts')
        self.assertEqual(self.read('aurora', limit=1), first)
        final = self.read('aurora', **args)
        self.assertEqual([r['id'] for r in final['records']], [b])
        self.assertNotIn('next_page_token', final)
        self.assertNotIn(other, json.dumps(final))
        self.con.execute("UPDATE memory SET content='different' WHERE id=?", (b,))
        with self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
            self.read('aurora', **args)
        changed = self.read('aurora', limit=1)
        self.assertNotEqual(changed['next_page_token'], token)
        self.link(b, a, 'contradicts')
        with self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
            self.read('aurora', cursor=1, page_token=changed['next_page_token'])
        # Cursor-only callers keep the legacy, unpinned behavior.
        self.assertEqual(self.ids('aurora', cursor=1), [b])

    def test_page_token_binds_scope_options_store_and_next_offset(self):
        from classification_store import ClassificationError
        for i in range(1, 4):
            self.add(i, 'Harbor', tags=['topic:sea'])
        self.con.commit()
        binding = {'store_id': 'a'*36, 'generation': 5}
        request = {'action':'recall', 'handoff':True, 'limit':1}
        first = self.dispatch(self.db, 'Atlas', request, store_binding=binding)
        follow = {**request, 'page_token':first['next_page_token'], 'cursor':first['next_cursor']}
        second = self.dispatch(self.db, 'Atlas', follow, store_binding=binding)
        self.assertEqual(second['next_cursor'], 2)
        self.assertNotEqual(second['next_page_token'], first['next_page_token'])
        for override in ({'cursor':2}, {'cursor':0}, {'confirmed_only':True}, {'query':'harbor'},
                         {'version_scope':'history'}, {'relationship_scope':'conflicts'},
                         {'filters':{'topic':'sea'}}, {'handoff':False, 'query':'繼續 Atlas'}):
            with self.subTest(override=override), self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
                self.dispatch(self.db, 'Atlas', {**follow, **override}, store_binding=binding)
        for project, target in (('Other', binding), ('Atlas', None),
                                ('Atlas', {**binding, 'generation':6}), ('Atlas', {**binding, 'store_id':'b'*36})):
            with self.subTest(project=project, target=target), self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
                self.dispatch(self.db, project, follow, store_binding=target)
        for invalid in (None, False, 1, {}, '', 'x'*64, 'a'*65):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ClassificationError, '^PAGE_TOKEN_INVALID$'):
                self.dispatch(self.db, 'Atlas', {**follow, 'page_token':invalid}, store_binding=binding)
        with self.assertRaisesRegex(ClassificationError, '^PRODUCT_RECALL_REQUEST_INVALID$'):
            self.read('harbor', strategy='product_v1', cursor=1, page_token=follow['page_token'])
        self.assertNotIn('next_page_token', self.read('harbor', limit=1, strategy='product_v1'))

    def test_mcp_handoff_and_recall_validate_partial_pages_including_skipped_ids(self):
        import mcp_runtime
        a, b = self.add(1, 'Harbor'), self.add(2, 'Harbor')
        self.con.commit()
        def call(name, **args):
            rpc = {'jsonrpc':'2.0', 'id':1, 'method':'tools/call', 'params':{'name':name, 'arguments':args}}
            answer = mcp_runtime.handle(self.db, 'Atlas', rpc)
            self.assertIn('result', answer)
            return json.loads(answer['result']['content'][0]['text'])
        for name, args in [('cosmos_recall', {'query':'harbor'}), ('cosmos_handoff', {})]:
            with self.subTest(name=name):
                self.assertIn('page_token', mcp_runtime.BY_NAME[name][1]['properties'])
                first = call(name, **args, limit=1, budget=1000)
                self.assertTrue(first['ok'], first)
                self.assertEqual(len(first['skipped_memory_ids']), 1)
                self.assertLessEqual(first['characters'], 1000)
                page = {'cursor':first['next_cursor'], 'page_token':first['next_page_token']}
                final = call(name, **args, **page)
                self.assertTrue(final['ok'], final)
                self.assertEqual({*first['skipped_memory_ids'], final['records'][0]['id']}, {a, b})
                self.con.execute('UPDATE memory SET title=title || ? WHERE id=?', ('!', a))
                self.con.commit()
                stale = call(name, **args, **page)
                self.assertEqual(stale, {'ok':False, 'code':'SOURCE_CHANGED_REVIEW_AGAIN', 'retry_automatically':False})

    def test_handoff_restarts_when_newer_decision_moves_previous_page(self):
        from classification_store import ClassificationError
        self.add(1, 'First')
        second = self.add(2, 'Second')
        first = self.read(handoff=True, limit=1)
        self.assertEqual(first['records'][0]['id'], second)
        newest = self.add(3, 'Third')
        # The old cursor now points at the decision we already returned.
        self.assertEqual(self.ids(handoff=True, limit=1, cursor=first['next_cursor']), [second])
        with self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
            self.read(handoff=True, limit=1, cursor=first['next_cursor'], page_token=first['next_page_token'])
        self.assertEqual(self.ids(handoff=True, limit=1), [newest])

    def test_page_token_covers_saved_classification_even_if_memory_rows_do_not_change(self):
        from classification_store import ClassificationError, schema
        a = self.add(1, 'Harbor')
        self.add(2, 'Harbor')
        first = self.read(handoff=True, limit=1)
        schema(self.con)
        payload = {'memory_id':a, 'classification':{'kind':'decision'}}
        self.con.execute("INSERT INTO classification_proposal VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                         ('proposal-1', 'Atlas', a, 'a'*64, json.dumps(payload), 'saved', '2026-01-01',
                          '2026-01-02', 'Synthetic', 'b'*64))
        with self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
            self.read(handoff=True, cursor=first['next_cursor'], page_token=first['next_page_token'])

    def test_snapshot_rejects_uncheckpointed_wal_changes(self):
        from classification_store import ClassificationError
        self.add(1, 'Original decision')
        self.con.commit()
        self.assertEqual(self.con.execute('PRAGMA journal_mode=WAL').fetchone()[0], 'wal')
        self.con.execute('PRAGMA wal_autocheckpoint=0')
        before = sha(self.db)
        self.con.execute("UPDATE memory SET title='Pending checkpoint'")
        self.con.commit()
        # Only the WAL contains the update. The desktop's hash of the main
        # file alone cannot identify this version of the database.
        self.assertEqual(sha(self.db), before)
        self.assertGreater(Path(str(self.db) + '-wal').stat().st_size, 0)
        with self.assertRaisesRegex(ClassificationError, '^SOURCE_CHANGED_REVIEW_AGAIN$'):
            self.dispatch(self.db, 'Atlas', {'action':'recall', 'handoff':True, 'snapshot_sha256':before})

    def test_rc9_distinctive_terminal_plural_in_conversational_requests(self):
        target = self.add(1, 'Supplies', 'Leave the brushes outside.')
        self.add(2, 'Elsewhere', 'Take back the brushes.', project='Atlas 2')
        self.assertEqual(self.ids('What did we pick for cleaning the brushes?'), [target])
        self.assertEqual(self.ids('Where did we put the boxes of paint brushes?'), [target])
        self.assertFalse(self.ids('Which paint brand ruined the brushes?'))
        self.add(3, 'Also', 'Label the brushes.')
        self.assertFalse(self.ids('Where did we put the boxes of paint brushes?'))

    def test_rc9_short_title_word_forms_need_corroboration_in_long_questions(self):
        self.add(1, 'Shop hours', 'The store opens at eight.')
        self.add(2, 'Jug labels', 'Painted yesterday.')
        self.add(3, 'Delivery', 'The bus takes a short route.')
        self.add(4, 'Help desk', 'We can help.')
        self.assertFalse(self.ids('When will the shopping baskets arrive?'))
        self.assertFalse(self.ids('How long do the jugs need to soak?'))
        self.assertFalse(self.ids('Who is taking the bus back after school?'))
        self.assertFalse(self.ids('cans'))

    def test_rc9_retrieve_conversational_inflections_without_relaxing_scope(self):
        for i, (content, query, expected) in enumerate((
            ('Cabs wait behind Oak Station.', 'Where can my cab wait after midnight?', 'cab'),
            ('Nobody checked the cooler.', 'Did someone check our cooler before lunch?', 'check'),
            ('Please move the canvas inside.', 'Moving the canvas tomorrow', 'moving'),
            ('A new track splits by the lighthouse.', 'Where is the track splitting again tonight?', 'splitting'),
            ('The staff tried a briefer introduction.', 'Did staff try shorter instructions yesterday?', 'try'),
            ('Opening the corridor was postponed.', 'When can we open the corridor again?', 'open'),
            ('The singers offered a recital.', 'Did the singers offer another concert?', 'offer'),
            ('The hall reserved two lanes.', 'Can we reserve all lanes for practice?', 'reserve'),
        ), 1):
            target = self.add(i, 'Notice', content)
            self.add(i+10, 'Other', content, project='Atlas 2')
            with self.subTest(query=query):
                hits = self.read(query)['records']
                self.assertEqual([row['id'] for row in hits], [target])
                self.assertIn(expected, hits[0]['lexical_evidence']['inflected_terms'])
        self.add(20, 'Release', 'The cabs wait at cab-3.10.')
        self.assertEqual(self.ids('Where can my cab wait at cab-3.1?'), [])
        self.assertEqual(self.ids('Where can my cab wait?', topic_hint='cabs-3.10'), [])
        self.assertEqual(self.ids('Did someone check the brochure this afternoon?'), [])

    def test_snapshot_does_not_rank_new_link_under_old_digest(self):
        from classification_store import ClassificationError
        import product_recall
        from unittest.mock import patch
        old = self.add(1, 'Ridge')
        new = self.add(2, 'Lake')
        self.con.commit()
        request = {'action':'recall', 'query':'Ridge', 'snapshot_sha256':sha(self.db)}
        rank = product_recall.recall
        # Force a second process to change ONLY the graph at the boundary
        # between dispatch and ranking. Closing a raw digest file descriptor
        # before this boundary can release POSIX SQLite locks in the reader.
        writer = """
import sqlite3, sys
with sqlite3.connect(sys.argv[1], timeout=0.2) as db:
    db.execute("INSERT INTO link VALUES (?, ?, 'supersedes', '2026-02-02')", sys.argv[2:])
"""
        def race(*args, **kwargs):
            process = subprocess.run([sys.executable, '-I', '-S', '-B', '-c', writer, str(self.db), new, old],
                                     capture_output=True, text=True, timeout=5, cwd=self.db.parent)
            self.assertEqual(process.returncode, 0, process.stderr)
            return rank(*args, **kwargs)

        with patch.object(product_recall, 'recall', side_effect=race) as reader:
            try:
                result = self.dispatch(self.db, 'Atlas', request)
            except ClassificationError as error:
                self.assertEqual(str(error), 'SOURCE_CHANGED_REVIEW_AGAIN')
            else:
                self.assertEqual([r['id'] for r in result['records']], [old])
            reader.assert_called_once()
        self.assertNotEqual(sha(self.db), request['snapshot_sha256'])
        self.assertEqual(self.ids('Ridge'), [new])


if __name__ == '__main__':
    unittest.main()
