"""Bounded backup/restore for explicitly initialized user stores.

Uses the retained Core SQLite schema and SQLite backup API. No schema migration,
model, source ingestion or external client modification occurs here. Rollback
journal mode is supported; WAL is rejected without converting or deleting it.
"""
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import time
import uuid

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'adapters'))
from memory_store_lock import (StoreError, USER_FORMAT, durable_json, require,
    safe_path, read_user_state, user_paths_for, user_exclusive_lease, probe_user_lease)
import memory_store_manager as retained
from user_store import UserStoreError, check_recovery_source

FORMAT = 'cosmos-user-recovery-v1'
PERMISSIONS = retained.PERMISSIONS
MAX_BACKUPS = 128


class PreviewOutcomeUnknown(StoreError):
    """A control metadata write was attempted; never infer active DB mutation."""
    def __init__(self, token, state):
        super().__init__('USER_STORE_PREVIEW_OUTCOME_UNKNOWN')
        self.token = token
        self.state = state


def _reference_id(value):
    """Bound error receipts without copying arbitrary management/source text."""
    try:
        return value if type(value) is str and len(value) == 36 and str(uuid.UUID(value)) == value else None
    except ValueError:
        return None


def _valid_uuid(value):
    return _reference_id(value) is not None


def _reference_generation(value):
    return value if type(value) is int and 1 <= value <= 2**63 - 1 else None


class _OperationProgress:
    """Per-dispatch observation only; neither persistent fence nor caller flag."""
    def __init__(self):
        self.attempted = False
        self.completed = False
        self.source_attempted = False
        self.refs = None

    def begin(self, state, transition=None, *, preview_id=None, source=False):
        self.attempted = True
        self.source_attempted = source
        transition = transition if type(transition) is dict else {}
        self.refs = {'store_id': _reference_id(state.get('store_id')),
            'before_generation': _reference_generation(state.get('generation')),
            'completion_generation': None, 'transition_id': _reference_id(transition.get('id')),
            'artifact_ids': {}}
        for name, value in (('preview_id', preview_id), ('backup_id', transition.get('restore_id')),
                            ('safeguard_backup_id', transition.get('safeguard_backup_id'))):
            if _reference_id(value):
                self.refs['artifact_ids'][name] = value

    def transition(self, value):
        self.refs['transition_id'] = _reference_id(value)


def _completed(progress, result):
    if progress is not None:
        progress.completed = True
        progress.refs['completion_generation'] = _reference_generation(result.get('generation'))
        for name in ('backup_id', 'safeguard_backup_id'):
            if _reference_id(result.get(name)):
                progress.refs['artifact_ids'][name] = result[name]
    return result


def _recovery_required(database, observed_store_id=None):
    """Readback observation, not shared snapshot or permission revalidation."""
    try:
        state = read_user_state(database)
        return (observed_store_id is not None and state['store_id'] != observed_store_id or
            state['phase'] != 'READY' or state.get('pending') is not None or probe_user_lease(database) != 'absent')
    except (StoreError, OSError, ValueError, TypeError, KeyError, RecursionError):
        return True


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def _schema(database):
    with closing(retained._connection(database)) as con:
        version = con.execute('PRAGMA user_version').fetchone()[0]
        require(version == 0, 'USER_STORE_SCHEMA_INCOMPATIBLE')
        entries = [list(row) for row in con.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")]
        full = hashlib.sha256(json.dumps(entries, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
        core = [row for row in entries if row[1] in ('memory', 'link', 'audit', 'memory_fts', 'ix_memory_galaxy_status')]
        signature = hashlib.sha256(json.dumps(core, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
        return {'core_user_version': version, 'metadata_version': 1, 'signature': full, 'core_signature': signature}


def inspect(database, *, recovery=False):
    database = safe_path(database)
    # Retained inspector covers memory/link/audit and both classification ledger
    # tables, rejects unknown tables/triggers/views, and checks foreign keys.
    detail = retained.inspect(database, recovery=recovery)
    return {**detail, 'schema': _schema(database)}


def init_management(database, store_id):
    """Called only while the initializer exclusively owns its new directory."""
    database = safe_path(database)
    require(_valid_uuid(store_id), 'USER_STORE_ID_REQUIRED')
    detail = inspect(database)
    _, root = user_paths_for(database)
    require(not root.exists() and not root.is_symlink(), 'USER_STORE_ALREADY_MANAGED')
    root.mkdir(mode=0o700)
    for name in ('backups', 'staging', 'previews', 'transitions'):
        (root / name).mkdir(mode=0o700)
    state = {'format': USER_FORMAT, 'database': str(database), 'synthetic': False,
        'store_id': store_id, 'generation': 1, 'phase': 'READY', 'pending': None,
        'identity': detail['identity'], 'backups': [], 'created_at': now(),
        'schema': detail['schema']}
    durable_json(root / 'state.json', state, exclusive=True)
    return state


def _expected(request, state):
    if 'expected_store_id' in request:
        require(request['expected_store_id'] == state['store_id'], 'USER_STORE_BINDING_STALE')
    if 'expected_generation' in request:
        require(type(request['expected_generation']) is int and request['expected_generation'] == state['generation'], 'USER_STORE_BINDING_STALE')


def _ready(database, state):
    require(state['phase'] == 'READY' and state.get('pending') is None, 'USER_STORE_RECOVERY_REQUIRED')
    require(retained.identity(database) == state['identity'], 'USER_STORE_IDENTITY_CHANGED')


def _checked_source(database, state):
    try:
        return check_recovery_source(database, state)
    except UserStoreError as error:
        raise StoreError(error.code) from None


def _public(database, state, detail=None, *, code='USER_STORE_READY', recovery=False):
    return {'format': FORMAT, 'ok': True, 'code': code, 'database': str(database),
        'synthetic': False, 'store_id': state['store_id'], 'generation': state['generation'],
        'phase': state['phase'], 'recovery_required': recovery,
        'counts': detail['counts'] if detail else None,
        'source_version': detail['logical_sha256'] if detail else None,
        'schema': detail['schema'] if detail else state.get('schema'),
        'backups': [{**{k: b[k] for k in ('id', 'created_at', 'sha256', 'source_version', 'source_generation', 'schema', 'counts')},
                     'important': state.get('backup_labels', {}).get(b['id'], {}).get('important', False)}
                    for b in state.get('backups', [])], 'permissions': PERMISSIONS,
        'journal_policy': 'rollback_delete_only_wal_refused_without_conversion',
        'encryption': False, 'cooperative_lock_not_os_isolation': True}


def status(database, request=None):
    request = request or {}
    database = safe_path(database)
    state = read_user_state(database)
    _expected(request, state)
    lease = probe_user_lease(database)

    def changed():
        current = read_user_state(database)
        _expected(request, current)
        return current != state or probe_user_lease(database) != lease

    if lease == 'active':
        return _public(database, state, code='USER_STORE_BUSY')
    journal = _checked_source(database, state)
    # A writer can acquire the lease after the first probe. Its live journal
    # must never grant recovery, even if the transaction finishes mid-read.
    if changed():
        return _public(database, state, code='USER_STORE_BUSY')
    if state['phase'] != 'READY' or state.get('pending') is not None or lease in ('stale', 'incomplete') or journal:
        if _checked_source(database, state) != journal or changed():
            return _public(database, state, code='USER_STORE_BUSY')
        return _public(database, state, code='USER_STORE_RECOVERY_REQUIRED', recovery=True)
    _ready(database, state)
    before_hash = retained.digest(database)
    try:
        detail = inspect(database)
    except (StoreError, sqlite3.Error):
        if changed():
            return _public(database, state, code='USER_STORE_BUSY')
        raise
    if before_hash != detail['sha256'] or retained.digest(database) != detail['sha256'] or changed():
        return _public(database, state, code='USER_STORE_BUSY')
    value = _public(database, state, detail)
    if 'preview_id' in request:
        token = request['preview_id']
        require(_valid_uuid(token), 'USER_STORE_PREVIEW_REQUIRED')
        _, root = user_paths_for(database)
        path = root / 'previews' / (token + '.json')
        observation = {'preview_id': token, 'found': False,
            'stable_observation_not_snapshot': True, 'absence_proves_not_written': False,
            'retry_automatically': False}
        if path.exists() or path.is_symlink():
            path = safe_path(path)
            require(path.stat().st_size <= 131072, 'USER_STORE_PREVIEW_INVALID')
            preview = json.loads(path.read_text(encoding='utf-8'))
            require(type(preview) is dict and preview.get('format') == 'cosmos-user-restore-preview-v1' and preview.get('id') == token,
                'USER_STORE_PREVIEW_INVALID')
            require(type(preview.get('used')) is bool and type(preview.get('generation')) is int and
                preview['generation'] >= 1 and type(preview.get('expires_at')) in (int, float) and
                0 <= preview['expires_at'] <= 253402300799 and _valid_uuid(preview.get('backup_id')),
                'USER_STORE_PREVIEW_INVALID')
            observation.update(found=True, used=preview['used'], expired=time.time() >= preview['expires_at'],
                generation=preview['generation'], backup_id=preview['backup_id'])
        require(not changed(), 'USER_STORE_BUSY')
        value['preview_observation'] = observation
    return value


def _save(root, state):
    durable_json(root / 'state.json', state)
    if state.get('pending'):
        durable_json(root / 'transitions' / (state['pending']['id'] + '.json'), state['pending'])


def _copy(source, destination, *, existing=False, fault=None):
    source = safe_path(source)
    destination = Path(destination)
    if existing:
        safe_path(destination)
    else:
        fd = os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
    deadline = time.monotonic() + 10
    def progress(_status, _remaining, _total):
        require(time.monotonic() < deadline, 'USER_STORE_BACKUP_TIMEOUT')
        if fault:
            fault('copy_progress')
    with closing(retained._connection(source)) as src, closing(sqlite3.connect(
            destination.as_uri() + '?mode=rw', uri=True, timeout=2)) as dst:
        with dst:
            dst.execute('PRAGMA trusted_schema=OFF')
            dst.execute('PRAGMA synchronous=FULL')
            dst.execute('PRAGMA busy_timeout=2000')
            src.backup(dst, pages=16, progress=progress, sleep=.01)
    fd = os.open(destination, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
    fd = os.open(destination.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _make_backup(database, root, state, before, transition, *, fault=None):
    require(len(state['backups']) < MAX_BACKUPS, 'USER_STORE_BACKUP_CAPACITY')
    backup_id = str(uuid.uuid4())
    staging = root / 'staging' / (backup_id + '.backup-partial.sqlite3')
    _copy(database, staging, fault=fault)
    saved = inspect(staging)
    require(saved['logical_sha256'] == before['logical_sha256'] and saved['schema'] == before['schema'], 'USER_STORE_BACKUP_CONTENT_MISMATCH')
    require(inspect(database) == before, 'USER_STORE_CHANGED_DURING_BACKUP')
    if fault:
        fault('backup_before_publish')
    target = root / 'backups' / (backup_id + '.sqlite3')
    os.link(staging, target)
    staging.unlink()
    fd = os.open(target.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
    record = {'id': backup_id, 'filename': target.name, 'created_at': now(),
        'sha256': retained.digest(target), 'source_version': before['logical_sha256'],
        'source_generation': state['generation'], 'source_database_sha256': before['sha256'],
        'schema': before['schema'], 'counts': saved['counts'], 'transition_id': transition['id']}
    durable_json(root / 'backups' / (backup_id + '.json'), {'format': 'cosmos-user-backup-v1', **record}, exclusive=True)
    return record


def backup(database, request=None, *, fault=None, _progress=None):
    request = request or {}
    database = safe_path(database)
    _, root = user_paths_for(database)
    with user_exclusive_lease(database, expected_generation=request.get('expected_generation')) as state:
        _expected(request, state)
        _ready(database, state)
        require(len(state['backups']) < MAX_BACKUPS, 'USER_STORE_BACKUP_CAPACITY')
        before = inspect(database)
        transition = {'id': str(uuid.uuid4()), 'action': 'backup', 'phase': 'BACKING_UP',
            'before': before, 'started_at': now()}
        state = {**state, 'phase': 'BACKING_UP', 'pending': transition}
        if _progress is not None: _progress.begin(state, transition)
        _save(root, state)
        record = _make_backup(database, root, state, before, transition, fault=fault)
        state = {**state, 'backups': [*state['backups'], record], 'phase': 'READY', 'pending': None}
        durable_json(root / 'transitions' / (transition['id'] + '.json'), {**transition, 'phase': 'BACKUP_SAVED', 'backup_id': record['id'], 'finished_at': now()})
        durable_json(root / 'state.json', state)
        return _completed(_progress, {**_public(database, state, before, code='USER_STORE_BACKUP_SAVED'),
            'backup_id': record['id'], 'backup_sha256': record['sha256'], 'write_outcome': 'SUCCEEDED'})


def _selected(root, state, backup_id):
    require(_valid_uuid(backup_id), 'USER_STORE_BACKUP_ID_REQUIRED')
    record = next((b for b in state['backups'] if b['id'] == backup_id), None)
    require(record is not None, 'USER_STORE_BACKUP_NOT_FOUND')
    require(record.get('filename') == record['id'] + '.sqlite3', 'USER_STORE_BACKUP_PATH_INVALID')
    path = safe_path(root / 'backups' / record['filename'])
    require(path.parent == root / 'backups', 'USER_STORE_BACKUP_PATH_INVALID')
    require(retained.digest(path) == record['sha256'], 'USER_STORE_BACKUP_CORRUPT')
    detail = inspect(path)
    require(detail['logical_sha256'] == record['source_version'] and detail['schema'] == record['schema'] and detail['counts'] == record['counts'], 'USER_STORE_BACKUP_METADATA_MISMATCH')
    return record, path, detail


def preview_restore(database, request, *, fault=None):
    database = safe_path(database)
    _, root = user_paths_for(database)
    attempted = False
    try:
        with user_exclusive_lease(database, expected_generation=request.get('expected_generation')) as state:
            _expected(request, state)
            before = inspect(database)
            record, path, saved = _selected(root, state, request.get('backup_id'))
            require(saved['schema']['core_signature'] == before['schema']['core_signature'], 'USER_STORE_SCHEMA_INCOMPATIBLE')
            token = str(uuid.uuid4())
            value = {'format': 'cosmos-user-restore-preview-v1', 'id': token, 'expires_at': time.time() + 120,
                'used': False, 'before': before, 'generation': state['generation'],
                'backup_id': record['id'], 'backup_sha256': record['sha256'], 'backup_schema': record['schema']}
            if fault: fault('preview_before_write')
            attempted = True
            durable_json(root / 'previews' / (token + '.json'), value, exclusive=True)
            if fault: fault('preview_after_publish')
            return {**_public(database, state, before, code='USER_STORE_RESTORE_PREVIEW'),
                'preview_id': token, 'expires_at': value['expires_at'],
                'restore_from': {k: record[k] for k in ('id', 'created_at', 'source_version', 'schema', 'counts', 'sha256')},
                'effect': 'replace_active_data_with_selected_backup_and_preserve_current_recovery_backup',
                'requires_approval': True, 'same_database_path_and_inode': True}
    except (StoreError, OSError, ValueError, TypeError, KeyError, RecursionError, sqlite3.Error) as error:
        if attempted:
            raise PreviewOutcomeUnknown(token, state) from error
        raise


def _cleanup_staging(root, transition):
    transition_id = transition.get('id')
    name = transition.get('candidate')
    if _valid_uuid(transition_id) and name == transition_id + '.restore.sqlite3':
        staged = root / 'staging' / name
        if staged.is_file() and not staged.is_symlink():
            try:
                staged.unlink()
            except OSError:
                pass


def _finish(database, root, state, transition, after, code, *, restored):
    durable_json(root / 'transitions' / (transition['id'] + '.json'),
        {**transition, 'phase': code, 'after': after, 'finished_at': now()})
    state = {**state, 'phase': 'READY', 'pending': None, 'identity': after['identity'],
        'generation': state['generation'] + (1 if restored else 0), 'schema': after['schema']}
    durable_json(root / 'state.json', state)
    _cleanup_staging(root, transition)
    return {**_public(database, state, after, code=code), 'before_generation': state['generation'] - (1 if restored else 0),
        'bindings_path_unchanged': True, 'invalidate_derived_state': restored,
        'clients_must_revalidate_generation': restored, 'operation_replayed': False,
        'write_outcome': 'SUCCEEDED' if restored else 'NOT_WRITTEN'}


def restore(database, request, *, fault=None, _progress=None):
    require(request.get('approved') is True, 'USER_STORE_APPROVAL_REQUIRED')
    token = request.get('preview_id')
    require(_valid_uuid(token), 'USER_STORE_PREVIEW_REQUIRED')
    database = safe_path(database)
    _, root = user_paths_for(database)
    with user_exclusive_lease(database, maintenance=True, expected_generation=request.get('expected_generation')) as state:
        _expected(request, state)
        _ready(database, state)
        require(len(state['backups']) < MAX_BACKUPS, 'USER_STORE_BACKUP_CAPACITY')
        preview_path = safe_path(root / 'previews' / (token + '.json'))
        preview = json.loads(preview_path.read_text(encoding='utf-8'))
        require(type(preview) is dict and preview.get('format') == 'cosmos-user-restore-preview-v1'
                and preview.get('used') is False and type(preview.get('expires_at')) in (int, float)
                and time.time() < preview['expires_at'], 'USER_STORE_PREVIEW_EXPIRED')
        before = inspect(database)
        require(before == preview['before'] and state['generation'] == preview['generation'], 'USER_STORE_CHANGED_REVIEW_AGAIN')
        record, selected, selected_detail = _selected(root, state, preview['backup_id'])
        require(record['sha256'] == preview['backup_sha256'] and record['schema'] == preview['backup_schema'], 'USER_STORE_BACKUP_CHANGED_REVIEW_AGAIN')
        require(selected_detail['schema']['core_signature'] == before['schema']['core_signature'], 'USER_STORE_SCHEMA_INCOMPATIBLE')
        if _progress is not None: _progress.begin(state, preview_id=token)
        preview['used'] = True; durable_json(preview_path, preview)
        transition = {'id': str(uuid.uuid4()), 'action': 'restore', 'phase': 'PREPARING',
            'before': before, 'restore_id': record['id'], 'started_at': now()}
        if _progress is not None: _progress.transition(transition['id'])
        state = {**state, 'phase': 'PREPARING', 'pending': transition}; _save(root, state)
        safeguard = _make_backup(database, root, state, before, transition, fault=fault)
        state['backups'] = [*state['backups'], safeguard]
        transition['safeguard_backup_id'] = safeguard['id']
        _save(root, state)
        candidate = root / 'staging' / (transition['id'] + '.restore.sqlite3')
        _copy(selected, candidate, fault=fault)
        after_candidate = inspect(candidate)
        require(after_candidate['logical_sha256'] == record['source_version'] and after_candidate['schema'] == record['schema'], 'USER_STORE_RESTORE_CANDIDATE_MISMATCH')
        transition.update(phase='PREPARED', candidate=candidate.name, candidate_detail=after_candidate)
        state.update(phase='PREPARED', pending=transition); _save(root, state)
        if fault: fault('restore_before_activation')
        require(inspect(database) == before, 'USER_STORE_CHANGED_DURING_PREPARATION')
        transition['phase'] = 'ACTIVATING'; state['phase'] = 'ACTIVATING'; _save(root, state)
        if _progress is not None: _progress.source_attempted = True
        _copy(candidate, database, existing=True, fault=fault)
        if fault: fault('restore_after_activation')
        after = inspect(database)
        require(after['identity'] == before['identity'] and after['logical_sha256'] == after_candidate['logical_sha256'] and after['schema'] == after_candidate['schema'], 'USER_STORE_RESTORE_OUTCOME_UNKNOWN')
        return _completed(_progress, {**_finish(database, root, state, transition, after, 'USER_STORE_RESTORED', restored=True), 'safeguard_backup_id': safeguard['id']})


def recover(database, request, *, _progress=None):
    require(request.get('approved') is True, 'USER_STORE_APPROVAL_REQUIRED')
    database = safe_path(database)
    _, root = user_paths_for(database)
    current_state = read_user_state(database)
    require(current_state is not None, 'USER_STORE_MANAGEMENT_MISSING')
    _expected(request, current_state)
    lease = probe_user_lease(database)
    require(lease != 'active', 'USER_STORE_BUSY')
    journal = _checked_source(database, current_state)
    require(current_state.get('phase') != 'READY' or current_state.get('pending') is not None or
            lease in ('stale', 'incomplete') or journal,
            'USER_STORE_NO_RECOVERY_REQUIRED')
    with user_exclusive_lease(database, maintenance=True, recovery=True,
                              expected_generation=current_state['generation'],
                              expected_store_id=current_state['store_id']) as state:
        _expected(request, state)
        require(current_state == state, 'USER_STORE_BINDING_STALE')
        still_journal = _checked_source(database, state)
        # If the only evidence was a live transaction that has since finished,
        # do not open SQLite for writing or advance a healthy generation.
        if state['phase'] == 'READY' and state.get('pending') is None and lease == 'absent':
            require(still_journal, 'USER_STORE_NO_RECOVERY_REQUIRED')
        # Recovery inspection opens SQLite read/write: hot-journal rollback can
        # occur before the explicit journal-settlement helper returns.
        if _progress is not None: _progress.begin(state, state.get('pending'), source=True)
        # SQLite performs its own interrupted rollback. We never unlink or edit
        # journal/WAL files, and we never replay the interrupted operation.
        current = inspect(database, recovery=True)
        require(current['identity'] == state['identity'], 'USER_STORE_IDENTITY_CHANGED')
        _checked_source(database, state)
        current = {**retained._settle_recovery_journal(database, current), 'schema': _schema(database)}
        transition = state.get('pending')
        require(current['identity'] == state['identity'], 'USER_STORE_IDENTITY_CHANGED')
        if transition is None:
            require(state['phase'] == 'READY', 'USER_STORE_RECOVERY_OUTCOME_UNKNOWN')
            state = {**state, 'generation': state['generation'] + 1}
            durable_json(root / 'state.json', state)
            return _completed(_progress, {**_public(database, state, current, code='USER_STORE_LEASE_RECOVERED_REVIEW_REQUIRED'),
                'write_outcome': 'UNKNOWN', 'operation_replayed': False, 'invalidate_derived_state': True,
                'clients_must_revalidate_generation': True})
        if transition['action'] == 'backup':
            return _completed(_progress, {**_finish(database, root, state, transition, current, 'USER_STORE_BACKUP_ABORTED_SOURCE_RETAINED', restored=False),
                'incomplete_backups_not_published': True})
        require(transition['action'] == 'restore', 'USER_STORE_RECOVERY_OUTCOME_UNKNOWN')
        old = transition['before']['logical_sha256']
        candidate = transition.get('candidate_detail')
        activated = transition.get('phase') == 'ACTIVATING'
        if (candidate and current['logical_sha256'] == candidate['logical_sha256']
                and current['schema'] == candidate['schema']
                and (old != candidate['logical_sha256'] or activated)):
            return _completed(_progress, _finish(database, root, state, transition, current, 'USER_STORE_RESTORE_COMPLETED_RECOVERED', restored=True))
        require(current['logical_sha256'] == old and current['schema'] == transition['before']['schema'], 'USER_STORE_RECOVERY_OUTCOME_UNKNOWN')
        return _completed(_progress, _finish(database, root, state, transition, current, 'USER_STORE_RESTORE_ABORTED_ORIGINAL_RETAINED', restored=False))


def dispatch(database, request, *, fault=None):
    """JSON-callable interface; fault is Python-only test injection, never JSON."""
    mutation_started = False
    progress = _OperationProgress()
    tracked_operation = False
    try:
        require(type(request) is dict, 'USER_STORE_REQUEST_INVALID')
        allowed = {
            'status': {'action', 'expected_generation', 'expected_store_id', 'preview_id'},
            'backup': {'action', 'expected_generation', 'expected_store_id'},
            'backup_inventory': {'action', 'backup_ids', 'expected_generation', 'expected_store_id'},
            'mark_backup': {'action', 'backup_id', 'important', 'approved', 'expected_generation', 'expected_store_id'},
            'preview_cleanup': {'action', 'backup_ids', 'expected_generation', 'expected_store_id'},
            'preview_restore': {'action', 'backup_id', 'expected_generation', 'expected_store_id'},
            'restore': {'action', 'preview_id', 'approved', 'expected_generation', 'expected_store_id'},
            'recover': {'action', 'approved', 'expected_generation', 'expected_store_id'}}
        action = request.get('action')
        require(action in allowed and set(request) <= allowed[action], 'USER_STORE_REQUEST_INVALID')
        require(type(database) is str and Path(database).is_absolute(), 'ABSOLUTE_DATABASE_REQUIRED')
        if 'expected_generation' in request:
            require(type(request['expected_generation']) is int and request['expected_generation'] >= 1, 'USER_STORE_GENERATION_REQUIRED')
        if 'expected_store_id' in request:
            require(_valid_uuid(request['expected_store_id']), 'USER_STORE_ID_REQUIRED')
            # These operations acquire a lease before their in-lock check.
            # Reject a replacement store before touching its lease directory.
            if action in ('backup', 'preview_restore', 'restore'):
                _expected(request, read_user_state(safe_path(database)))
        mutation_started = action in ('backup', 'restore', 'recover', 'mark_backup')
        if action in ('backup_inventory', 'mark_backup', 'preview_cleanup'):
            from user_backup_inventory import inventory, mark, cleanup_preview
            return {'backup_inventory': inventory, 'mark_backup': mark, 'preview_cleanup': cleanup_preview}[action](database, request)
        fn = {'status': status, 'backup': backup, 'preview_restore': preview_restore, 'restore': restore, 'recover': recover}[action]
        tracked_operation = action in ('backup', 'restore', 'recover')
        kwargs = {'fault': fault} if action in ('backup', 'preview_restore', 'restore') else {}
        if tracked_operation: kwargs['_progress'] = progress
        return fn(database, request, **kwargs)
    except PreviewOutcomeUnknown as error:
        try:
            recovery_required = probe_user_lease(database) != 'absent' or read_user_state(database).get('pending') is not None
        except (StoreError, OSError, ValueError, TypeError, KeyError):
            recovery_required = True
        return {'format': FORMAT, 'ok': False, 'code': str(error), 'write_outcome': 'UNKNOWN',
            'retry_automatically': False, 'preview_id': error.token,
            'store_id': error.state['store_id'], 'generation': error.state['generation'],
            'control_write_attempted': True, 'write_scope': 'preview_control_metadata',
            'active_database_mutation_attempted': False, 'inspect_before_retry': True,
            'manual_review_required': True, 'recovery_required': recovery_required, 'permissions': PERMISSIONS}
    except (StoreError, OSError, ValueError, TypeError, KeyError, RecursionError, sqlite3.Error) as error:
        code = str(error) if isinstance(error, StoreError) else 'USER_STORE_OPERATION_STOPPED'
        recovery_blocked = code in ('USER_STORE_IDENTITY_CHANGED', 'USER_STORE_JOURNAL_UNSUPPORTED',
                                    'USER_STORE_BINDING_STALE', 'USER_STORE_BUSY')
        if tracked_operation:
            result = {'format': FORMAT, 'ok': False, 'code': code, 'retry_automatically': False,
                'write_outcome': 'UNKNOWN' if progress.attempted else 'NOT_WRITTEN',
                'recovery_required': not recovery_blocked and _recovery_required(database, progress.refs['store_id'] if progress.refs else None),
                'permissions': PERMISSIONS}
            if progress.attempted:
                result.update(inspect_before_retry=True, manual_review_required=True,
                    operation_observation='COMPLETION_OBSERVED_BEFORE_LEASE_EXIT' if progress.completed else 'WRITE_ATTEMPTED_COMPLETION_UNKNOWN',
                    completion_observed_before_lease_exit=progress.completed,
                    active_database_mutation_attempted=progress.source_attempted,
                    readback_refs=progress.refs)
            return result
        # A backup label write can complete without a transition record.
        cleanup_after_completion = mutation_started and getattr(error, 'lease_operation_completed', False)
        pending = False
        try:
            pending = read_user_state(database).get('pending') is not None
        except Exception:
            pending = mutation_started and not isinstance(error, StoreError)
        not_started = code in ('USER_STORE_BUSY', 'USER_STORE_BUSY_OR_RECOVERY_REQUIRED', 'USER_STORE_RECOVERY_REQUIRED', 'USER_STORE_APPROVAL_REQUIRED', 'USER_STORE_BINDING_STALE')
        unknown = cleanup_after_completion or (pending and mutation_started and not not_started)
        return {'format': FORMAT, 'ok': False, 'code': code, 'retry_automatically': False,
            'write_outcome': 'UNKNOWN' if unknown else 'NOT_WRITTEN',
            'recovery_required': not recovery_blocked and (cleanup_after_completion or
                (bool(pending) and code not in ('USER_STORE_BUSY', 'USER_STORE_BUSY_OR_RECOVERY_REQUIRED'))),
            'permissions': PERMISSIONS}
