"""User-store backup inspection and metadata labels; deletion is not enabled.

Only backup IDs already registered by Core are eligible. Read-only views never
repair state, settle SQLite journals, remove a lease, or authorize later writes.
"""
import hashlib
import json
from pathlib import Path
import shutil
import time

from memory_store_lock import (StoreError, durable_json, probe_user_lease,
    read_user_state, require, safe_path, user_exclusive_lease, user_paths_for)

FORMAT = 'cosmos-user-backup-inventory-r1'
MAX_CHECK = 8
MAX_PREVIEW = 8


def _base(database, request):
    import user_recovery as recovery
    database = safe_path(database)
    state = read_user_state(database)
    recovery._expected(request, state)
    recovery._ready(database, state)
    require(probe_user_lease(database) == 'absent', 'USER_STORE_BUSY_OR_RECOVERY_REQUIRED')
    records = state.get('backups', [])
    require(type(records) is list and len(records) <= recovery.MAX_BACKUPS and
            all(type(b) is dict and type(b.get('id')) is str for b in records),
            'USER_STORE_BACKUP_INVENTORY_INVALID')
    require(len({b['id'] for b in records}) == len(records), 'USER_STORE_BACKUP_INVENTORY_INVALID')
    labels = state.get('backup_labels', {})
    require(type(labels) is dict and not set(labels) - {b['id'] for b in records},
            'USER_STORE_BACKUP_LABELS_INVALID')
    for value in labels.values():
        require(type(value) is dict and type(value.get('important')) is bool,
                'USER_STORE_BACKUP_LABELS_INVALID')
    _, root = user_paths_for(database)
    return database, root, state, records, labels


def _ids(request, records, maximum):
    ids = request.get('backup_ids', [])
    require(type(ids) is list and 1 <= len(ids) <= maximum and
            all(type(x) is str for x in ids) and len(set(ids)) == len(ids),
            'USER_STORE_BACKUP_SELECTION_REQUIRED')
    require(set(ids) <= {b['id'] for b in records}, 'USER_STORE_BACKUP_NOT_FOUND')
    return ids


def _entry(root, record, labels):
    import user_recovery as recovery
    require(recovery._valid_uuid(record.get('id')) and
            record.get('filename') == record['id'] + '.sqlite3', 'USER_STORE_BACKUP_PATH_INVALID')
    value = {key: record[key] for key in ('id', 'created_at', 'sha256',
        'source_version', 'source_generation', 'counts')}
    value.update(important=labels.get(record['id'], {}).get('important', False),
                 integrity='not_checked', bytes=None)
    try:
        p = safe_path(root / 'backups' / record['filename'])
        require(p.stat().st_size <= recovery.retained.MAX_DB, 'STORE_DATABASE_LIMIT')
        value['bytes'] = p.stat().st_size
    except (StoreError, OSError) as error:
        value.update(integrity='unavailable', code=getattr(error, 'code', 'USER_STORE_BACKUP_UNAVAILABLE'))
    return value


def _verify(root, state, backup_id):
    import user_recovery as recovery
    record, path, detail = recovery._selected(root, state, backup_id)
    receipt_path = safe_path(root / 'backups' / (backup_id + '.json'))
    require(receipt_path.stat().st_size <= 65536, 'USER_STORE_BACKUP_RECEIPT_LIMIT')
    receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
    require(type(receipt) is dict and receipt.get('format') == 'cosmos-user-backup-v1' and
            all(receipt.get(k) == v for k, v in record.items()), 'USER_STORE_BACKUP_METADATA_MISMATCH')
    return path.stat().st_size, detail['sha256']


def inventory(database, request):
    import user_recovery as recovery
    database, root, state, records, labels = _base(database, request)
    before = recovery.retained.digest(database)
    ids = _ids(request, records, MAX_CHECK) if request.get('backup_ids') is not None else []
    entries = [_entry(root, record, labels) for record in records]
    deadline = time.monotonic() + 12
    for entry in entries:
        if entry['id'] not in ids:
            continue
        require(time.monotonic() < deadline, 'USER_STORE_BACKUP_INSPECTION_TIMEOUT')
        try:
            size, checked_sha = _verify(root, state, entry['id'])
            entry.update(bytes=size, integrity='verified', verified_sha256=checked_sha)
        except (StoreError, OSError, ValueError) as error:
            entry.update(integrity='failed', code=getattr(error, 'code', 'USER_STORE_BACKUP_CHECK_STOPPED'))
    # A cooperative writer or maintenance operation invalidates the whole view.
    require(read_user_state(database) == state and probe_user_lease(database) == 'absent' and
            recovery.retained.digest(database) == before, 'USER_STORE_CHANGED_REVIEW_AGAIN')
    source_bytes = database.stat().st_size
    free = shutil.disk_usage(root).free
    total = sum(e['bytes'] or 0 for e in entries)
    unknown = sum(e['bytes'] is None for e in entries)
    # SQLite copies and a restore safeguard can coexist; free bytes are a
    # current observation, not a guarantee against later disk consumption.
    estimated_backup = max(source_bytes, max((e['bytes'] or 0 for e in entries), default=0))
    required_peak = 2 * estimated_backup + 1024 * 1024
    warnings = []
    if len(records) >= 120:
        warnings.append('BACKUP_COUNT_NEAR_LIMIT')
    if len(records) >= recovery.MAX_BACKUPS:
        warnings.append('BACKUP_CAPACITY_REACHED')
    if free < required_peak:
        warnings.append('BACKUP_DISK_SPACE_LOW')
    if unknown:
        warnings.append('BACKUP_SPACE_INCOMPLETE')
    if any(e['integrity'] == 'failed' for e in entries):
        warnings.append('BACKUP_INTEGRITY_FAILED')
    return {'ok': True, 'code': 'USER_BACKUP_INVENTORY_READY', 'format': FORMAT,
        'store_id': state['store_id'], 'generation': state['generation'],
        'backups': entries, 'checked_ids': ids, 'maximum_backups': recovery.MAX_BACKUPS,
        'backup_count': len(entries), 'space': {'active_database_bytes': source_bytes,
            'known_backup_bytes': total, 'unknown_backup_sizes': unknown,
            'free_bytes_observed': free, 'next_backup_estimate_bytes': estimated_backup,
            'restore_peak_additional_estimate_bytes': required_peak,
            'estimate_method': 'max(active, largest known backup); restore allows safeguard + staging + 1 MiB margin',
            'is_reservation_or_guarantee': False}, 'warnings': warnings,
        'readonly': True, 'automatic_deletion': False, 'deletion_enabled': False,
        'unknown_files': 'not inspected, selected or deleted',
        'permissions': recovery.PERMISSIONS}


def mark(database, request):
    import user_recovery as recovery
    require(request.get('approved') is True, 'USER_STORE_APPROVAL_REQUIRED')
    require(type(request.get('important')) is bool, 'USER_STORE_BACKUP_LABEL_REQUIRED')
    database, root, _state, records, _labels = _base(database, request)
    selected = _ids({'backup_ids': [request.get('backup_id')]}, records, 1)[0]
    attempted = False
    try:
        with user_exclusive_lease(database, expected_generation=request.get('expected_generation')) as state:
            recovery._ready(database, state)
            require(any(b['id'] == selected for b in state['backups']), 'USER_STORE_BACKUP_NOT_FOUND')
            before = recovery.retained.digest(database)
            labels = {**state.get('backup_labels', {}), selected: {'important': request['important'], 'marked_at': recovery.now()}}
            attempted = True
            durable_json(root / 'state.json', {**state, 'backup_labels': labels})
            require(recovery.retained.digest(database) == before, 'USER_STORE_CHANGED_REVIEW_AGAIN')
        return {'ok': True, 'code': 'USER_BACKUP_IMPORTANCE_SAVED', 'backup_id': selected,
            'important': request['important'], 'core_database_modified': False,
            'write_outcome': 'SUCCEEDED', 'deletion_enabled': False, 'permissions': recovery.PERMISSIONS}
    except (StoreError, OSError, ValueError) as error:
        return {'ok': False, 'code': getattr(error, 'code', 'USER_STORE_BACKUP_LABEL_STOPPED'),
            'write_outcome': 'UNKNOWN' if attempted else 'NOT_WRITTEN', 'retry_automatically': False,
            'core_database_modified': False, 'deletion_enabled': False, 'permissions': recovery.PERMISSIONS}



def cleanup_preview(database, request):
    import user_recovery as recovery
    database, root, state, records, labels = _base(database, request)
    ids = _ids(request, records, MAX_PREVIEW)
    before = recovery.retained.digest(database)
    selected = []
    latest = records[-1]['id'] if records else None
    for record in records:
        if record['id'] not in ids:
            continue
        row = _entry(root, record, labels)
        reasons = []
        if row['important']:
            reasons.append('IMPORTANT_BACKUP_PROTECTED')
        if row['id'] == latest:
            reasons.append('LATEST_BACKUP_PROTECTED')
        try:
            size, sha = _verify(root, state, row['id'])
            row.update(bytes=size, integrity='verified', verified_sha256=sha)
        except (StoreError, OSError, ValueError) as error:
            row.update(integrity='failed', code=getattr(error, 'code', 'USER_STORE_BACKUP_CHECK_STOPPED'))
            reasons.append('INTEGRITY_UNCONFIRMED')
        row.update(protected_reasons=reasons, eligible_for_future_cleanup=not reasons)
        selected.append(row)
    require(read_user_state(database) == state and probe_user_lease(database) == 'absent' and
            recovery.retained.digest(database) == before, 'USER_STORE_CHANGED_REVIEW_AGAIN')
    digest = hashlib.sha256(json.dumps({'store_id': state['store_id'], 'generation': state['generation'],
        'selected': selected}, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    return {'ok': True, 'code': 'USER_BACKUP_CLEANUP_PREVIEW_ONLY', 'format': FORMAT,
        'preview_digest': digest, 'selected': selected,
        'reclaimable_bytes_estimate': sum(e['bytes'] or 0 for e in selected if e['eligible_for_future_cleanup']),
        'readonly': True, 'deletion_enabled': False, 'automatic_deletion': False,
        'requires_separate_governance_and_explicit_approval': True,
        'interruption_policy': 'No deletion operation exists. Cancel/close retains all backups and active data.',
        'unknown_files': 'excluded', 'permissions': recovery.PERMISSIONS}
