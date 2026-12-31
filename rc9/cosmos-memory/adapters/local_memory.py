#!/usr/bin/env python3
"""Thin local desktop adapter over unchanged Cosmos Memory Core.

The caller supplies one fixed, explicitly initialized local database. Source
strings are references, never paths to fetch. No default/private Skill database,
model, network, source fetching or automatic evidence approval is used.
"""
from contextlib import closing
from dataclasses import asdict
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import signal
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import skill_memory_bridge as base
from memory_store_lock import store_lease

GALAXY = 'cosmos-memory-project'
FORMAT = 'cosmos-local-memory-v1'
SCOPE = {'privacy': ['public', 'internal', 'private'], 'statuses': ['draft', 'confirmed']}
BINDING = Path(os.environ.get('COSMOS_MEMORY_BINDING', '__binding_not_configured__'))
MAX_INPUT = 128 * 1024
MAX_OUTPUT = 32 * 1024 * 1024
PERMISSIONS = base.PERMISSIONS
ID = re.compile(r'star-[0-9a-f]{12}')
RELATIONS = ('supports', 'contradicts', 'supersedes', 'related', 'depends_on')
KINDS = ('fact', 'decision', 'task', 'hypothesis')


def _path(database, initializing=False):
    base.require(not initializing, 'INITIALIZATION_DISABLED')
    base.require(BINDING.is_file() and not BINDING.is_symlink(), 'BINDING_MISSING')
    binding_stat = BINDING.stat()
    base.require(binding_stat.st_uid == os.getuid() and binding_stat.st_nlink == 1 and
                 binding_stat.st_mode & 0o077 == 0 and binding_stat.st_size <= 16384,
                 'UNSAFE_BINDING')
    binding = json.loads(BINDING.read_text(encoding='utf-8'))
    base.require(type(binding) is dict and binding.get('format') == 'cosmos-daily-binding-v1'
                 and binding.get('galaxy') == GALAXY, 'BINDING_MISMATCH')
    base.require(type(database) is str and len(database) < 4096, 'DATABASE_BINDING_MISMATCH')
    path = Path(database)
    base.require(path.is_absolute() and str(path) == binding.get('database') ,
                 'DATABASE_BINDING_MISMATCH')
    base.require(not any(item.is_symlink() for item in (path, *path.parents)), 'UNSAFE_PATH')
    for item in (path.parent,):
        if item.exists():
            stat = item.stat()
            base.require(item.is_dir() and stat.st_uid == os.getuid() and stat.st_mode & 0o077 == 0,
                         'UNSAFE_STORAGE_PERMISSIONS')
    base.require(path.is_file(), 'DATABASE_MISSING')
    stat = path.stat()
    base.require(stat.st_uid == os.getuid() and stat.st_nlink == 1 and stat.st_mode & 0o077 == 0,
                 'UNSAFE_STORAGE_PERMISSIONS')
    base.require(stat.st_size <= 32 * 1024 * 1024, 'SOURCE_LIMIT')
    with path.open('rb') as stream:
        base.require(stream.read(16) == b'SQLite format 3\x00', 'UNRECOGNIZED_DATABASE')
    base.require(not any(Path(str(path) + suffix).exists() or Path(str(path) + suffix).is_symlink()
                         for suffix in ('-journal', '-wal', '-shm')), 'SOURCE_RECOVERY_REQUIRED')
    return path


def _visible(path, memory_id):
    base.require(type(memory_id) is str and ID.fullmatch(memory_id) is not None, 'INVALID_MEMORY_ID')
    data, _ = base.core(path, 'show', f'--id={memory_id}')
    row = data['memory']
    base.require(type(row['galaxy']) is str and bool(row['galaxy']) and row['privacy'] in SCOPE['privacy'] and
                 row['status'] in ('draft', 'confirmed'), 'SCOPE_MISMATCH')
    return row


def _text(value, limit):
    return type(value) is str and bool(value.strip()) and len(value) <= limit and not re.search(
        r'[\x00-\x08\x0b\x0c\x0e-\x1f]', value)


def write(payload):
    base.require(type(payload) is dict and set(payload) == {'database', 'operation'})
    operation = payload['operation']
    base.require(type(operation) is dict and 'action' in operation)
    action = operation['action']
    path = _path(payload['database'], action == 'initialize')
    result = {'format': FORMAT, 'ok': True, 'code': 'WRITE_COMPLETED',
              'permissions': PERMISSIONS, 'writer_pid': os.getpid()}
    if action == 'initialize':
        raise base.BridgeError('INITIALIZATION_DISABLED')
    elif action == 'add':
        base.require({'action', 'title', 'content', 'source'} <= set(operation) <= {'action', 'title', 'content', 'source', 'galaxy', 'kind', 'tags', 'relatedIds'})
        galaxy = operation.get('galaxy', GALAXY)
        kind, tags = operation.get('kind', 'fact'), operation.get('tags', [])
        base.require(kind in KINDS and type(tags) is list and len(tags) <= 20 and
                     all(_text(tag, 60) and not re.search(r'[,\r\n]', tag) for tag in tags), 'INVALID_KIND_OR_TAGS')
        related_ids = operation.get('relatedIds', [])
        base.require(type(related_ids) is list and len(related_ids) <= 8 and
                     all(type(item) is str and ID.fullmatch(item) is not None for item in related_ids) and
                     len(set(related_ids)) == len(related_ids), 'INVALID_RELATED_TARGETS')
        topics = {tag.strip() for tag in tags}
        # Exact shared, user-supplied tags only. No inferred keyword/filename
        # associations and no automatic relation creation during import.
        for memory_id in related_ids:
            target = _visible(path, memory_id)
            base.require(target['galaxy'] == galaxy, 'RELATED_TARGET_SCOPE_MISMATCH')
            target_tags = target['tags']
            if type(target_tags) is str:
                target_tags = json.loads(target_tags)
            base.require(type(target_tags) is list and any(type(tag) is str and tag.strip() in topics for tag in target_tags),
                         'EXPLICIT_SHARED_TOPIC_REQUIRED')
        base.require(_text(galaxy, 160), 'INVALID_PROJECT')
        base.require(all(_text(operation[key], limit) for key, limit in
                         [('title', 160), ('content', 20000), ('source', 1000)]))
        # The Desktop snapshot and shared Agent gateway retain their 2,000-row
        # envelope. Reject under the already-held cooperative lease, before
        # Core add, rather than saving a row that makes the store unreadable.
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as capacity:
            capacity.execute('PRAGMA query_only=ON')
            base.require(capacity.execute('SELECT COUNT(*) FROM memory').fetchone()[0] < 2000,
                         'MEMORY_CAPACITY_LIMIT')
        output, process = base.core(path, 'add', f'--galaxy={galaxy}', f'--kind={kind}', f"--tags={','.join(tags)}",
            f"--title={operation['title']}", f"--content={operation['content']}",
            f"--source={operation['source']}", '--privacy=private')
        base.require(re.fullmatch(r'star-[0-9a-f]{12} \(draft; approval required\)\n', output)
                     is not None, 'CORE_OUTPUT_INVALID')
        memory_id = output.split()[0]
        row = _visible(path, memory_id)
        base.require(row['status'] == 'draft', 'DRAFT_REQUIRED')
        saved = {'action': action, 'memory_id': memory_id, 'status': row['status'], 'title': row['title'], 'kind': row['kind'], 'tags': row['tags']}
        relation_processes = []
        for target_id in related_ids:
            receipt, relation_process = base.core(path, 'relate', f'--from={memory_id}',
                f'--to={target_id}', '--relation=related')
            base.require(receipt == f'Linked {memory_id} related {target_id}\n', 'CORE_OUTPUT_INVALID')
            relation_processes.append(relation_process)
        if related_ids:
            saved['related_ids'] = related_ids
            result['relation_core_processes'] = relation_processes
    elif action == 'confirm':
        base.require(set(operation) == {'action', 'memoryId'})
        row = _visible(path, operation['memoryId'])
        base.require(row['status'] == 'draft', 'DRAFT_REQUIRED')
        output, process = base.core(path, 'approve', f"--id={row['id']}")
        base.require(output == 'Confirmed ' + row['id'] + '\n', 'CORE_OUTPUT_INVALID')
        current = _visible(path, row['id'])
        base.require(current['status'] == 'confirmed', 'CONFIRMATION_NOT_PERSISTED')
        saved = {'action': action, 'memory_id': row['id'], 'status': current['status'], 'title': current['title']}
    elif action == 'relate':
        base.require(set(operation) in ({'action', 'fromId', 'toId'}, {'action', 'fromId', 'toId', 'relation'}))
        relation = operation.get('relation', 'supersedes')
        base.require(relation in RELATIONS, 'INVALID_RELATION')
        newer = _visible(path, operation['fromId'])
        older = _visible(path, operation['toId'])
        base.require(newer['id'] != older['id'],
                     'CONFIRMED_ENDPOINTS_REQUIRED')
        output, process = base.core(path, 'relate', f"--from={newer['id']}", f"--to={older['id']}", f'--relation={relation}')
        base.require(output == f"Linked {newer['id']} {relation} {older['id']}\n", 'CORE_OUTPUT_INVALID')
        saved = {'action': action, 'from_id': newer['id'], 'to_id': older['id'],
                 'relation': relation, 'status': 'stored_unassessed'}
    elif action == 'classify':
        base.require(set(operation) == {'action','memoryId','galaxy','kind','tags'}, 'INVALID_CLASSIFICATION')
        row = _visible(path, operation['memoryId'])
        galaxy,kind,tags = operation['galaxy'],operation['kind'],operation['tags']
        base.require(_text(galaxy,160) and kind in KINDS and type(tags) is list and len(tags)<=19 and
            all(_text(tag,60) and not re.search(r'[,\r\n]',tag) for tag in tags), 'INVALID_CLASSIFICATION')
        # Reuse Core storage/FTS/audit helpers, without changing its schema or
        # overwriting the sourced memory body. User classifications are explicit.
        import cosmos as core
        tags=sorted(set(tags+['classification:manual']))
        con=core.connect(path)
        try:
            con.execute('BEGIN IMMEDIATE')
            current=dict(core.require_memory(con,row['id']))
            if type(current.get('tags')) is str: current['tags']=json.loads(current['tags'])
            base.require(current==row,'SOURCE_CHANGED_REVIEW_AGAIN')
            con.execute('UPDATE memory SET galaxy=?,kind=?,tags=?,updated_at=? WHERE id=?',
                (galaxy,kind,json.dumps(tags,ensure_ascii=False),core.now(),row['id']))
            if core.fts_exists(con):
                con.execute('DELETE FROM memory_fts WHERE id=?',(row['id'],))
                core.fts_write(con,dict(core.require_memory(con,row['id'])))
            core.audit(con,'classify-user',row['id'],{'previous':{'galaxy':row['galaxy'],'kind':row['kind'],'tags':row['tags']},'galaxy':galaxy,'kind':kind,'tags':tags})
            con.commit()
        finally:
            con.close()
        process={'pid':os.getpid(),'exit_code':0,'reaped':True,'method':'existing_core_metadata_helpers'}
        saved={'action':action,'memory_id':row['id'],'galaxy':galaxy,'kind':kind,'tags':tags,'source_preserved':True,'content_preserved':True}
    elif action == 'delete':
        base.require(set(operation) == {'action', 'memoryId'})
        row = _visible(path, operation['memoryId'])
        output, process = base.core(path, 'delete', f"--id={row['id']}", '--yes')
        base.require(output == 'Deleted ' + row['id'] + '\n', 'CORE_OUTPUT_INVALID')
        saved = {'action': action, 'memory_id': row['id'], 'status': 'deleted', 'title': row['title']}
    else:
        raise base.BridgeError('UNKNOWN_ACTION')
    return {**result, 'action': action, 'core_process': process, 'last_write': saved}


def read(payload):
    base.require(type(payload) is dict and set(payload) == {'database', 'galaxy', 'scope', 'query', 'budget'})
    base.require(payload['galaxy'] == '*' and payload['scope'] == SCOPE, 'SCOPE_MISMATCH')
    base.require(_text(payload['query'], 200))
    base.require(type(payload['budget']) is int and 150 <= payload['budget'] <= 64000)
    path = _path(payload['database'])
    before = base.digest(path.read_bytes())
    identity = path.stat()
    import evidence_context as context
    import evidence_context_builder as builder
    import review_policy as policy
    from vector_index import VectorIndex, IndexScope
    binding = base.digest(str(path).encode())
    # Keep an outer rollback-journal read transaction pinned while the frozen
    # Snapshot reader runs on its own read connection. A real SELECT acquires
    # the shared read lock; writers cannot commit between Snapshot and links.
    # Extra graph relation types are not added to the frozen Evidence contract.
    import evidence_adapter as ea
    metadata = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, isolation_level=None)
    try:
        metadata.row_factory = sqlite3.Row
        metadata.execute('PRAGMA query_only=ON')
        metadata.execute('PRAGMA trusted_schema=OFF')
        metadata.execute('PRAGMA busy_timeout=1000')
        metadata.execute('BEGIN')
        galaxies = tuple(row[0] for row in metadata.execute('SELECT DISTINCT galaxy FROM memory ORDER BY galaxy')) or (GALAXY,)
        scope = policy.ReviewScope(galaxies, tuple(sorted(SCOPE['privacy'])), tuple(sorted(SCOPE['statuses'])))
        request = context.SnapshotQuery(
            policy.DatabaseBinding('local-memory-' + binding[:16], 'local-memory'), scope,
            policy.ClaimSpec(payload['query'], (policy.ClaimDefinition('requested-context',
                'Local source supports the requested context'),), 'validity unassessed', 'local desktop only'),
            datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), top_k=128, mode='lexical', include_draft=True,
            graph_limits=context.GraphLimits(2000, 4000, 32),
            capture_limits=context.CaptureLimits(2000, 4000, 8000000, 1))
        index = VectorIndex(path, path.parent / 'unused-index.sqlite3',
            IndexScope(galaxies, ('public', 'internal', 'private'), ('draft', 'confirmed')))
        snapshot = context.capture_snapshot(index, request)
        analysis = context.analyze_snapshot(snapshot)
        delivery = builder.build_evidence_context(analysis, budget=payload['budget'])
        document = builder.delivery_as_dict(delivery)
        versions = {version.memory_id: version.source_version for version in snapshot.versions}
        nodes = [dict(asdict(row), row_version=versions[row.id]) for row in snapshot.rows]
        raw_links = [asdict(link) for link in snapshot.links]
        # JOIN filters exclude hidden/deprecated endpoints before rows leave SQL.
        gs = ','.join('?' for _ in galaxies)
        condition = "a.galaxy IN (" + gs + ") AND b.galaxy IN (" + gs + ") AND a.status IN ('draft','confirmed') AND b.status IN ('draft','confirmed') AND a.privacy IN ('public','internal','private') AND b.privacy IN ('public','internal','private')"
        extra = [dict(row) for row in metadata.execute(
            "SELECT l.from_id,l.to_id,l.relation,l.created_at FROM link l JOIN memory a ON a.id=l.from_id JOIN memory b ON b.id=l.to_id WHERE l.relation IN ('supports','depends_on','related') AND " + condition + " ORDER BY l.from_id,l.to_id,l.relation LIMIT 4001", (*galaxies, *galaxies))]
        base.require(len(extra) + len(raw_links) <= 4000, 'SNAPSHOT_LIMIT_EXCEEDED')
        base.require(all(link['from_id'] in versions and link['to_id'] in versions for link in extra), 'RELATION_SCOPE_MISMATCH')
        for link in extra:
            link['link_version'] = ea.relation_source_version(request.database.namespace, link,
                versions[link['from_id']], versions[link['to_id']])
        links = [dict(link, from_row_version=versions[link['from_id']],
                      to_row_version=versions[link['to_id']], assessment='Unassessed')
                 for link in sorted(raw_links + extra, key=lambda item: (item['from_id'], item['to_id'], item['relation']))]
        # Bind the visual extension to the same source bytes and original
        # snapshot while exposing its distinct Evidence coverage explicitly.
        base.require(before == base.digest(path.read_bytes()), 'SOURCE_CHANGED_DURING_READ')
        graph_relationship_version = base.digest(base.json_bytes({'source_sha256': before,
            'snapshot_id': snapshot.snapshot_id, 'links': links}))
    finally:
        metadata.close()
    timeline = sorted([{'memory_id': node['id'], 'time': node['created_at'], 'event': 'created'} for node in nodes]
        + [{'memory_id': node['id'], 'time': node['updated_at'], 'event': 'last_updated'} for node in nodes],
        key=lambda event: (event['time'], event['memory_id'], event['event']))
    base.require(before == base.digest(path.read_bytes()), 'SOURCE_CHANGED_DURING_READ')
    after = path.stat()
    base.require((identity.st_dev, identity.st_ino) == (after.st_dev, after.st_ino), 'SOURCE_CHANGED_DURING_READ')
    return {'format': FORMAT, 'ok': True, 'code': 'SNAPSHOT_READ', 'initialized': True,
        'reader_pid': os.getpid(), 'database_identity': base.digest(f'{identity.st_dev}:{identity.st_ino}'.encode()),
        'source_sha256': before, 'reader_input_fields': sorted(payload), 'scope': {'galaxies': list(galaxies), **SCOPE},
        'snapshot_id': snapshot.snapshot_id, 'context_snapshot_id': document['snapshot_id'],
        'graph_snapshot_id': snapshot.snapshot_id, 'timeline_snapshot_id': snapshot.snapshot_id,
        'nodes': nodes, 'drafts': [node for node in nodes if node['status'] == 'draft'],
        'links': links, 'timeline': timeline, 'graph_complete': True,
        'graph_relationship_version': graph_relationship_version,
        'graph_relation_source': {'source_sha256': before, 'read_consistency': 'same_rollback_read_lock',
            'evidence_snapshot_relations': ['supersedes', 'contradicts'],
            'unassessed_visual_extension_relations': ['supports', 'depends_on', 'related']},
        'captured_row_ids': [node['id'] for node in nodes],
        'context': {'text': delivery.text, 'characters': delivery.character_count, 'budget': delivery.budget,
            'completeness': document['delivery']['status'], 'evidence_state': analysis.assessment.state,
            'can_answer': False, 'policy_state': analysis.acceptance.receipt.state,
            'selection': 'lexical_subset_of_same_snapshot', 'retrieved_ids': list(analysis.graph.memory_ids)},
        'permissions': PERMISSIONS, 'skill_runtime': 'SKILL_RUNTIME_NOT_TESTED', 'model_continuation': 'NOT_TESTED',
        'layout': 'illustrative', 'relationship_assessment': 'Unassessed', 'reader_read_only_unchanged': True}


def backup(payload):
    """Online SQLite backup to one user-selected new file, never an overwrite."""
    base.require(type(payload) is dict and set(payload) == {'database', 'destination'})
    path = _path(payload['database'])
    base.require(type(payload['destination']) is str and len(payload['destination']) < 4096, 'BACKUP_DESTINATION_INVALID')
    destination = Path(payload['destination'])
    base.require(destination.is_absolute() and destination.suffix in ('.sqlite3', '.sqlite', '.db') and
                 destination.parent.is_dir() and not any(p.is_symlink() for p in (destination, *destination.parents)),
                 'BACKUP_DESTINATION_INVALID')
    base.require(not destination.exists(), 'BACKUP_DESTINATION_EXISTS')
    fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    # A failed backup is retained for inspection; the source is opened read-only.
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=2)) as source:
        source.execute('PRAGMA query_only=ON')
        source.execute('PRAGMA trusted_schema=OFF')
        with closing(sqlite3.connect(destination, timeout=2)) as target:
            with target:
                source.backup(target, pages=64, sleep=.01)
                base.require(target.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'BACKUP_INTEGRITY_FAILED')
                count = target.execute('SELECT COUNT(*) FROM memory').fetchone()[0]
    with destination.open('rb') as stream:
        os.fsync(stream.fileno())
    raw = destination.read_bytes()
    return {'format': FORMAT, 'ok': True, 'code': 'BACKUP_SAVED', 'file_name': destination.name,
            'bytes': len(raw), 'sha256': base.digest(raw), 'memory_count': count,
            'source_modified': False, 'permissions': PERMISSIONS}


def main():
    writer_dispatched = False
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(SystemExit(143)))
    try:
        base.require(len(sys.argv) == 2 and sys.argv[1] in ('writer', 'reader', 'backup'))
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        base.require(len(raw) <= MAX_INPUT, 'INPUT_LIMIT')
        payload = base.strict_json(raw)
        base.require(type(payload) is dict and type(payload.get('database')) is str)
        with store_lease(payload['database'], read_only=sys.argv[1] == 'reader'):
            writer_dispatched = sys.argv[1] == 'writer'
            value = {'writer': write, 'reader': read, 'backup': backup}[sys.argv[1]](payload)
        encoded = base.json_bytes(value)
        base.require(len(encoded) <= MAX_OUTPUT, 'OUTPUT_LIMIT')
        sys.stdout.buffer.write(encoded)
        return 0
    except (base.BridgeError, OSError, ValueError, KeyError, UnicodeError, sqlite3.Error) as error:
        code = getattr(error, 'code', 'OPERATION_BLOCKED')
        if not re.fullmatch(r'[A-Z0-9_]{1,64}', str(code)):
            code = 'OPERATION_BLOCKED'
        # A busy gate before dispatch cannot have committed anything. Once
        # dispatched, preserve unknown outcomes (including lease exit errors).
        not_written = (sys.argv[1:] == ['writer'] and not writer_dispatched) or code == 'MEMORY_CAPACITY_LIMIT'
        sys.stdout.buffer.write(base.json_bytes({'format': FORMAT, 'ok': False, 'code': code, 'permissions': PERMISSIONS,
            **({'write_outcome':'NOT_WRITTEN'} if not_written else {})}))
        return 10


if __name__ == '__main__':
    raise SystemExit(main())
