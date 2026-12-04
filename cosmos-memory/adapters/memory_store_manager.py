#!/usr/bin/env python3
"""Synthetic managed-store reset/restore using Core and SQLite transactions.

No models, source scanning, installed Skill modification, or schema changes.
Activation retains the stable database path and inode so existing bindings do
not split into detached copies. Backups live outside the active search path.
"""
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from memory_store_lock import (FORMAT, StoreError, durable_json, exclusive_lease,
                               paths_for, probe_lease, read_state, require, safe_path,
                               user_management_present)

PERMISSIONS = dict.fromkeys(('runtime_release_allowed', 'model_use_allowed',
                            'network_send_allowed', 'can_answer', 'adoption_allowed'), False)
MAX_DB = 32 * 1024 * 1024


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def digest(path):
    result = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def identity(path):
    stat = Path(path).stat()
    return {'device': stat.st_dev, 'inode': stat.st_ino}


def _connection(path, readonly=True):
    safe_path(path)
    require(Path(path).stat().st_size <= MAX_DB, 'STORE_DATABASE_LIMIT')
    connection = sqlite3.connect(Path(path).as_uri() + ('?mode=ro' if readonly else '?mode=rw'), uri=True, timeout=2)
    try:
        connection.execute('PRAGMA trusted_schema=OFF')
        connection.execute('PRAGMA busy_timeout=2000')
        if readonly:
            connection.execute('PRAGMA query_only=ON')
    except BaseException:
        connection.close()
        raise
    return connection


def inspect(path, *, recovery=False):
    if not recovery:
        require(not any(Path(str(path) + s).exists() or Path(str(path) + s).is_symlink()
                        for s in ('-wal', '-shm', '-journal')), 'STORE_RECOVERY_REQUIRED')
        with Path(path).open('rb') as stream:
            header = stream.read(100)
        require(len(header) == 100 and header[:16] == b'SQLite format 3\x00', 'STORE_INTEGRITY_FAILED')
        require(header[18:20] == b'\x01\x01', 'STORE_JOURNAL_UNSUPPORTED')
    else:
        require(not any(Path(str(path) + s).exists() or Path(str(path) + s).is_symlink()
                        for s in ('-wal', '-shm')), 'STORE_JOURNAL_UNSUPPORTED')
        journal=Path(str(path)+'-journal')
        if journal.exists() or journal.is_symlink():safe_path(journal)
    with closing(_connection(path, readonly=not recovery)) as con:
        require(con.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'STORE_INTEGRITY_FAILED')
        require(con.execute('PRAGMA journal_mode').fetchone()[0] == 'delete', 'STORE_JOURNAL_UNSUPPORTED')
        columns = {r[1] for r in con.execute('PRAGMA table_info(memory)')}
        require({'id','galaxy','kind','title','content','source','status','privacy','tags','created_at','updated_at'} <= columns,
                'STORE_SCHEMA_INVALID')
        extensions={
            'classification_proposal': ('proposal_id', {'proposal_id','project','memory_id','source_row_version',
                'payload','status','created_at','reviewed_at','reviewer','applied_row_version'}),
            'classification_request': ('request_id', {'request_id','digest','result','created_at'}),
        }
        expected_tables={'memory','link','audit','sqlite_sequence','memory_fts','memory_fts_data',
                         'memory_fts_idx','memory_fts_content','memory_fts_docsize','memory_fts_config',*extensions}
        actual_tables={r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        require(actual_tables<=expected_tables,
                'STORE_SCHEMA_EXTRA_OBJECTS')
        present_extensions=actual_tables & extensions.keys()
        require(not present_extensions or present_extensions==extensions.keys(), 'STORE_CLASSIFICATION_SCHEMA_INCOMPLETE')
        for table in present_extensions:
            require({r[1] for r in con.execute('PRAGMA table_info('+table+')')}==extensions[table][1],
                    'STORE_CLASSIFICATION_SCHEMA_INVALID')
        require(not con.execute("SELECT 1 FROM sqlite_master WHERE type IN ('view','trigger')").fetchone(),
                'STORE_SCHEMA_EXTRA_OBJECTS')
        require(con.execute('PRAGMA foreign_key_check').fetchall() == [], 'STORE_RELATION_INTEGRITY_FAILED')
        logical = hashlib.sha256()
        logical_tables=[('memory', 'id'), ('link', 'from_id,to_id,relation'), ('audit', 'id')]
        logical_tables.extend((table,extensions[table][0]) for table in sorted(present_extensions))
        for table, order in logical_tables:
            logical.update(table.encode())
            for row in con.execute('SELECT * FROM ' + table + ' ORDER BY ' + order):
                logical.update(json.dumps(list(row), ensure_ascii=False, separators=(',', ':')).encode())
                logical.update(b'\n')
        counts = dict(zip(('memories','projects','relations','audit'),
                          (con.execute('SELECT COUNT(*) FROM memory').fetchone()[0],
                           con.execute('SELECT COUNT(DISTINCT galaxy) FROM memory').fetchone()[0],
                           con.execute('SELECT COUNT(*) FROM link').fetchone()[0],
                           con.execute('SELECT COUNT(*) FROM audit').fetchone()[0])))
    return {'identity': identity(path), 'sha256': digest(path), 'logical_sha256': logical.hexdigest(),
            'bytes': Path(path).stat().st_size, 'counts': counts}


def _copy_database(source, destination, *, existing=False):
    source = safe_path(source)
    if existing:
        safe_path(destination)
    else:
        require(not Path(destination).exists() and not Path(destination).is_symlink(), 'STORE_DESTINATION_EXISTS')
        descriptor = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_NOFOLLOW', 0), 0o600)
        os.close(descriptor)
    deadline = time.monotonic() + 8
    def progress(_status, _remaining, _total):
        require(time.monotonic() <= deadline, 'STORE_BACKUP_TIMEOUT')
    with closing(_connection(source)) as src, closing(sqlite3.connect(Path(destination).as_uri() + '?mode=rw', uri=True, timeout=2)) as dst:
        with dst:
            dst.execute('PRAGMA busy_timeout=2000')
            dst.execute('PRAGMA synchronous=FULL')
            src.backup(dst, pages=64, progress=progress, sleep=.01)
    descriptor = os.open(destination, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
    # A persisted transition must not refer to an unsynced new backup filename.
    directory = os.open(Path(destination).parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def _ready_state(database, state):
    require(state['phase'] == 'READY' and state.get('pending') is None, 'STORE_MAINTENANCE_REQUIRED')
    require(identity(database) == state['identity'], 'STORE_IDENTITY_CHANGED')


def _public(state, detail):
    return {'format': 'cosmos-memory-management-v1', 'ok': True, 'code': 'STORE_STATUS',
            'synthetic': True, 'enabled': True, 'recovery_required': False,
            'mode': 'local_rules_no_model', 'generation': state['generation'],
            'store_id': state['store_id'], 'phase': state['phase'], 'counts': detail['counts'],
            'database_sha256': detail['sha256'], 'logical_sha256': detail['logical_sha256'],
            'backups': [{k: b[k] for k in ('id','created_at','counts','sha256','transition_id')}
                        for b in state.get('backups', [])], 'permissions': PERMISSIONS}


def enable(payload):
    require(set(payload) == {'database','synthetic'} and payload['synthetic'] is True, 'SYNTHETIC_OPT_IN_REQUIRED')
    database = safe_path(payload['database'])
    safe_path(database.parent, directory=True)
    require(not user_management_present(database), 'USER_STORE_MANAGEMENT_CONFLICT')
    detail = inspect(database)
    _, root = paths_for(database)
    require(not root.exists() and not root.is_symlink(), 'STORE_ALREADY_MANAGED_OR_SETUP_INCOMPLETE')
    root.mkdir(mode=0o700)
    for name in ('backups','staging','previews','transitions'):
        (root/name).mkdir(mode=0o700)
    state = {'format': FORMAT, 'database': str(database), 'synthetic': True,
             'store_id': str(uuid.uuid4()), 'generation': 1, 'phase':'READY', 'pending':None,
             'identity':detail['identity'], 'backups':[], 'created_at':now()}
    durable_json(root/'state.json', state, exclusive=True)
    return {**_public(state, detail), 'code':'STORE_MANAGEMENT_ENABLED'}


def status(payload):
    require(set(payload) == {'database'}, 'INVALID_STORE_REQUEST')
    database = safe_path(payload['database'])
    state = read_state(database)
    require(state is not None, 'STORE_MANAGEMENT_NOT_ENABLED')
    def busy():
        return {'format':'cosmos-memory-management-v1','ok':True,'code':'STORE_BUSY','enabled':True,
                'recovery_required':False,'phase':'BUSY','generation':state['generation'],
                'counts':None,'backups':[],'synthetic':True,'permissions':PERMISSIONS}
    lease=probe_lease(database)
    if lease=='active':return busy()
    if state['phase'] != 'READY' or lease in ('stale','incomplete'):
        return {'format':'cosmos-memory-management-v1','ok':True,'code':'STORE_RECOVERY_REQUIRED',
                'enabled':True,'recovery_required':True,
                'phase':state['phase'],'generation':state['generation'],'synthetic':True,
                'counts':(state.get('pending') or {}).get('before',{}).get('counts'),
                'backups':[{k:b[k] for k in ('id','created_at','counts','sha256','transition_id')} for b in state.get('backups',[])],
                'transition_id':(state.get('pending') or {}).get('id'), 'permissions':PERMISSIONS}
    _ready_state(database, state)
    before=digest(database)
    try:
        detail=inspect(database)
    except (StoreError,sqlite3.Error):
        if probe_lease(database)=='active' or read_state(database)!=state:return busy()
        raise
    # Status remains read-only. If a cooperating write/reset raced the read,
    # discard counts instead of showing a mixed or stale successful snapshot.
    if read_state(database)!=state or probe_lease(database)!='absent' or before!=detail['sha256']:
        return busy()
    return _public(state, detail)


def preview(payload):
    require({'database','action'} <= set(payload) <= {'database','action','backupId','expected_sha256'}, 'INVALID_STORE_REQUEST')
    require(payload['action'] in ('reset','restore'), 'INVALID_STORE_ACTION')
    database = safe_path(payload['database'])
    _, root = paths_for(database)
    with exclusive_lease(database) as state:
        detail = inspect(database)
        if payload.get('expected_sha256'):
            require(payload['expected_sha256'] == detail['sha256'], 'STORE_CHANGED_REVIEW_AGAIN')
        selected = None
        if payload['action'] == 'restore':
            selected = next((b for b in state['backups'] if b['id'] == payload.get('backupId')), None)
            require(selected is not None, 'STORE_BACKUP_NOT_FOUND')
            saved = safe_path(root/'backups'/selected['filename'])
            require(digest(saved) == selected['sha256'], 'STORE_BACKUP_CHANGED')
        else:
            require('backupId' not in payload, 'INVALID_STORE_REQUEST')
        token = str(uuid.uuid4())
        value = {'format':'cosmos-store-preview-v1', 'id':token, 'action':payload['action'],
                 'expires_at':time.time()+120, 'before':detail,'generation':state['generation'],
                 'backup_id':selected['id'] if selected else None,'used':False}
        durable_json(root/'previews'/(token+'.json'),value,exclusive=True)
        return {**_public(state, detail),'code':'STORE_PREVIEW_READY','previewId':token,
                'expiresAt':int(value['expires_at']*1000),'action':value['action'],
                'selected_backup':({k:selected[k] for k in ('id','created_at','counts','sha256')} if selected else None),
                'effect':'replace_active_database_with_empty_core' if value['action']=='reset' else 'restore_selected_local_backup',
                'backups_are_not_searched':True,'sources_untouched':True}


def _candidate(database, root, transition, state):
    path=root/'staging'/(transition['id']+'.sqlite3')
    if transition['action']=='restore':
        selected=next((b for b in state['backups'] if b['id']==transition['restore_id']),None)
        require(selected is not None,'STORE_BACKUP_NOT_FOUND')
        backup=safe_path(root/'backups'/selected['filename'])
        require(digest(backup)==selected['sha256'],'STORE_BACKUP_CHANGED')
        _copy_database(backup,path)
    else:
        require(not path.exists() and not path.is_symlink(),'STORE_STAGING_EXISTS')
        core=Path(__file__).resolve().parents[1]/'scripts/cosmos.py'
        # Portable installation may place the unchanged Core beside this adapter.
        if not core.is_file():core=Path(__file__).resolve().parent/'cosmos.py'
        require(core.is_file(),'CORE_NOT_INSTALLED')
        result=subprocess.run([sys.executable,'-I','-S','-B',str(core),'--db',str(path),'init'],
                              stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                              timeout=10,env={'PATH':'/usr/bin:/bin','PYTHONDONTWRITEBYTECODE':'1'})
        require(result.returncode==0 and not result.stderr and len(result.stdout)<=16384,'STORE_EMPTY_CORE_INIT_FAILED')
        path.chmod(0o600)
    result=inspect(path)
    with closing(_connection(path, readonly=False)) as con:
        con.execute('BEGIN IMMEDIATE')
        con.execute('CREATE TABLE __cosmos_write_probe(x INTEGER)')
        con.rollback()
    verified=inspect(path)
    require(verified['logical_sha256']==result['logical_sha256'],'STORE_WRITE_PROBE_CHANGED_DATA')
    if transition['action']=='reset':require(all(v==0 for v in result['counts'].values()),'STORE_CANDIDATE_NOT_EMPTY')
    return path,verified


def _save_transition(root, state):
    durable_json(root/'state.json',state)
    if state.get('pending'):
        durable_json(root/'transitions'/(state['pending']['id']+'.json'),state['pending'])


def _cleanup_staging(root, transition):
    candidate_name = transition.get('candidate')
    if type(candidate_name) is str and candidate_name == transition.get('id', '') + '.sqlite3':
        staged = root / 'staging' / candidate_name
        if staged.is_file() and not staged.is_symlink():
            try:
                staged.unlink()
            except OSError:
                pass


def _finish(root,state,transition,after,code):
    archived={**transition,'phase':code,'after':after,'finished_at':now()}
    durable_json(root/'transitions'/(transition['id']+'.json'),archived)
    state={**state,'phase':'READY','pending':None,'identity':after['identity'],
           'generation':state['generation']+(0 if code=='ABORTED_RETAINED_ORIGINAL' else 1)}
    durable_json(root/'state.json',state)
    _cleanup_staging(root, transition)
    return {**_public(state,after),'code':code,'transition_id':transition['id'],
            'before_identity':transition['before']['identity'],'after_identity':after['identity'],
            'before_sha256':transition['before']['sha256'],'after_sha256':after['sha256'],
            'before_logical_sha256':transition['before']['logical_sha256'],
            'after_logical_sha256':after['logical_sha256'],'backup_id':transition.get('backup_id'),
            'invalidate_derived_state':code!='ABORTED_RETAINED_ORIGINAL','bindings_path_unchanged':True,
            'activation':'transactional_sqlite_backup_stable_inode'}


def _valid_uuid(value):
    if type(value) is not str:
        return False
    try:
        return str(uuid.UUID(value)) == value
    except (ValueError, AttributeError):
        return False


def commit(payload, *, fault=None):
    require(set(payload)=={'database','previewId','confirmed'} and payload['confirmed'] is True,'STORE_CONFIRMATION_REQUIRED')
    require(_valid_uuid(payload.get('previewId')),'INVALID_STORE_PREVIEW')
    database=safe_path(payload['database']);_,root=paths_for(database)
    with exclusive_lease(database,maintenance=True) as state:
        _ready_state(database,state)
        p=safe_path(root/'previews'/(payload['previewId']+'.json'))
        approval=json.loads(p.read_text(encoding='utf-8'))
        require(type(approval) is dict and not approval.get('used') and time.time()<approval.get('expires_at',0),'STORE_PREVIEW_EXPIRED')
        approval['used']=True;durable_json(p,approval)
        before=inspect(database)
        require(before==approval['before'] and state['generation']==approval['generation'],'STORE_CHANGED_REVIEW_AGAIN')
        transition={'id':str(uuid.uuid4()),'phase':'PREPARING','action':approval['action'],
                    'restore_id':approval['backup_id'],'started_at':now(),'before':before}
        state={**state,'phase':'PREPARING','pending':transition};_save_transition(root,state)
        backup_id=str(uuid.uuid4());backup=root/'backups'/(backup_id+'.sqlite3')
        _copy_database(database,backup);saved=inspect(backup)
        require(saved['logical_sha256']==before['logical_sha256'],'STORE_BACKUP_CONTENT_MISMATCH')
        backup_record={'id':backup_id,'filename':backup.name,'created_at':now(),'counts':saved['counts'],
                       'sha256':saved['sha256'],'logical_sha256':saved['logical_sha256'],'transition_id':transition['id']}
        state['backups']=[*state['backups'],backup_record]
        transition['backup_id']=backup_id;transition['backup_sha256']=saved['sha256']
        _save_transition(root,state)
        candidate,new=_candidate(database,root,transition,state)
        transition.update(phase='PREPARED',candidate=candidate.name,candidate_detail=new)
        state.update(phase='PREPARED',pending=transition);_save_transition(root,state)
        if fault:fault('before_activation')
        require(inspect(database)==before,'STORE_CHANGED_DURING_PREPARATION')
        transition['phase']='ACTIVATING';state['phase']='ACTIVATING';_save_transition(root,state)
        _copy_database(candidate,database,existing=True)
        if fault:fault('after_activation')
        after=inspect(database)
        require(after['identity']==before['identity'] and after['logical_sha256']==new['logical_sha256'],'STORE_ACTIVATION_MISMATCH')
        return _finish(root,state,transition,after,'STORE_RESET' if approval['action']=='reset' else 'STORE_RESTORED')


def recover(payload):
    require(set(payload)=={'database','confirmed'} and payload['confirmed'] is True,'STORE_CONFIRMATION_REQUIRED')
    database=safe_path(payload['database']);_,root=paths_for(database)
    with exclusive_lease(database,maintenance=True,recovery=True) as state:
        transition=state.get('pending')
        # Opening mode=rw is only part of this explicitly approved recovery. It
        # permits SQLite to roll back its own interrupted activation transaction.
        current=inspect(database,recovery=True)
        if transition is None:
            require(state['phase']=='READY' and current['identity']==state['identity'],'STORE_IDENTITY_CHANGED')
            current=_settle_recovery_journal(database,current)
            return {**_public(state,current),'code':'STORE_LEASE_RECOVERED_REVIEW_REQUIRED',
                    'operation_outcome':'unknown','operation_replayed':False,
                    'invalidate_derived_state':True}
        require(current['identity']==transition['before']['identity'],'STORE_IDENTITY_CHANGED')
        old=transition['before']['logical_sha256'];new=transition.get('candidate_detail',{}).get('logical_sha256')
        activated=transition.get('phase')=='ACTIVATING'
        if new and current['logical_sha256']==new and (old!=new or activated):
            code='COMPLETED_EQUIVALENT_RECOVERED' if old==new else 'COMPLETED_RECOVERED'
        elif current['logical_sha256']==old:code='ABORTED_RETAINED_ORIGINAL'
        else:raise StoreError('STORE_RECOVERY_OUTCOME_UNKNOWN')
        current=_settle_recovery_journal(database,current)
        return _finish(root,state,transition,current,code)


def _settle_recovery_journal(database, current):
    """Finish SQLite's own journal lifecycle only during explicit recovery.

    A process exit before the first backup page sync can leave a non-hot journal
    that a SELECT correctly ignores. Do not unlink it ourselves or report READY
    while normal readers would still reject it. Writing the unchanged user_version
    through SQLite completes its journal transaction without changing Core rows,
    links, audit records, schema, or the user_version value.
    """
    journal=Path(str(database)+'-journal')
    if journal.exists():
        safe_path(journal)
        with closing(_connection(database,readonly=False)) as con:
            version=con.execute('PRAGMA user_version').fetchone()[0]
            con.execute('BEGIN IMMEDIATE')
            con.execute('PRAGMA user_version='+str(int(version)))
            con.commit()
            require(con.execute('PRAGMA user_version').fetchone()[0]==version,'STORE_RECOVERY_METADATA_CHANGED')
    after=inspect(database)
    require(after['logical_sha256']==current['logical_sha256'] and after['identity']==current['identity'],
            'STORE_RECOVERY_CONTENT_CHANGED')
    return after


def main():
    try:
        require(len(sys.argv)==2 and sys.argv[1] in ('enable','status','preview','commit','recover'),'INVALID_STORE_COMMAND')
        raw=sys.stdin.buffer.read(65537);require(len(raw)<=65536,'STORE_INPUT_LIMIT')
        payload=json.loads(raw.decode('utf-8','strict'));require(type(payload) is dict,'INVALID_STORE_REQUEST')
        require(type(payload.get('database')) is str and Path(payload['database']).is_absolute(),'ABSOLUTE_DATABASE_REQUIRED')
        value={'enable':enable,'status':status,'preview':preview,'commit':commit,'recover':recover}[sys.argv[1]](payload)
        line=json.dumps(value,ensure_ascii=False,separators=(',',':'))+'\n'
        if hasattr(sys.stdout,'buffer'):
            sys.stdout.buffer.write(line.encode('utf-8'));sys.stdout.buffer.flush()
        else:
            sys.stdout.write(line);sys.stdout.flush()
        return 0 if value.get('ok') else 10
    except (StoreError,OSError,ValueError,UnicodeError,RecursionError,sqlite3.Error,subprocess.SubprocessError) as exc:
        code=str(exc) if isinstance(exc,StoreError) else 'STORE_OPERATION_STOPPED'
        line=json.dumps({'format':'cosmos-memory-management-v1','ok':False,'code':code,'permissions':PERMISSIONS})+'\n'
        if hasattr(sys.stdout,'buffer'):
            sys.stdout.buffer.write(line.encode('utf-8'));sys.stdout.buffer.flush()
        else:
            sys.stdout.write(line);sys.stdout.flush()
        return 10


if __name__=='__main__':
    raise SystemExit(main())
