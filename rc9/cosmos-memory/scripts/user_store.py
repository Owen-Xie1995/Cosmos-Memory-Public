"""Explicit first-use stores for the private local.13 candidate.

This is a Core lifecycle API, not a second memory engine. It creates the
existing Cosmos schema only in a new directory selected and approved by the
user. Opening a missing, partial, foreign or corrupt store never initializes
or repairs it. No user home, conversation or default database is discovered.
"""
from datetime import datetime, timezone
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import uuid

import cosmos as core

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'adapters'))
import memory_store_lock as store_lock

FORMAT = 'cosmos-user-store-v1'
INITIALIZATION = 'initialization-v1.json'
MARKER = 'user-store-v1.json'
DAILY = {'format': 'cosmos-daily-store-v1', 'database': 'memory.sqlite3', 'state': 'ready'}
MAX_DATABASE = 32 * 1024 * 1024
PERMISSIONS = dict.fromkeys(('runtime_release_allowed', 'model_use_allowed',
                            'network_send_allowed', 'can_answer', 'adoption_allowed'), False)


class UserStoreError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def require(value, code):
    if not value:
        raise UserStoreError(code)


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def explicit_path(value):
    require(isinstance(value, (str, Path)), 'USER_STORE_EXPLICIT_PATH_REQUIRED')
    raw = str(value)
    require(0 < len(raw) < 4096 and '\x00' not in raw, 'USER_STORE_EXPLICIT_PATH_REQUIRED')
    path = Path(raw)
    require(path.is_absolute() and not raw.startswith('//') and '..' not in path.parts,
            'USER_STORE_EXPLICIT_PATH_REQUIRED')
    for current in (path, *path.parents):
        try:
            require(not stat.S_ISLNK(current.lstat().st_mode), 'USER_STORE_PATH_ALIAS_REJECTED')
        except FileNotFoundError:
            continue
    return path


def safe_existing(value, *, directory=False, private=True):
    path = explicit_path(value)
    details = path.lstat()
    require(stat.S_ISDIR(details.st_mode) if directory else stat.S_ISREG(details.st_mode),
            'USER_STORE_UNSAFE_FILE')
    require(details.st_uid == os.getuid() and (directory or details.st_nlink == 1),
            'USER_STORE_OWNER_OR_LINK_INVALID')
    require(not private or details.st_mode & 0o077 == 0, 'USER_STORE_PERMISSIONS_INVALID')
    return path


def fsync_directory(path):
    descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0) | getattr(os, 'O_NOFOLLOW', 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def durable_json(path, value, *, exclusive=False):
    path = Path(path)
    temporary = path if exclusive else path.with_name(path.name + '.pending-' + uuid.uuid4().hex)
    descriptor = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_NOFOLLOW', 0), 0o600)
    try:
        data = (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n').encode()
        offset = 0
        while offset < len(data):
            offset += os.write(descriptor, data[offset:])
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
    if not exclusive:
        os.replace(temporary, path)
    fsync_directory(path.parent)


def read_json(path):
    path = safe_existing(path)
    require(path.stat().st_size <= 16384, 'USER_STORE_METADATA_LIMIT')
    def pairs(items):
        value = {}
        for key, item in items:
            require(key not in value, 'USER_STORE_METADATA_INVALID')
            value[key] = item
        return value
    try:
        value = json.loads(path.read_text(encoding='utf8'), object_pairs_hook=pairs,
                           parse_constant=lambda _: (_ for _ in ()).throw(UserStoreError('USER_STORE_METADATA_INVALID')))
    except (UnicodeError, json.JSONDecodeError):
        raise UserStoreError('USER_STORE_METADATA_INVALID') from None
    require(type(value) is dict, 'USER_STORE_METADATA_INVALID')
    return value


def project_name(value):
    require(type(value) is str and bool(value.strip()) and len(value) <= 160 and
            not re.search(r'[\x00-\x1f\x7f]', value), 'USER_STORE_PROJECT_REQUIRED')
    return value


def _present(path):
    # Path.exists() can suppress permission errors. Only ENOENT means absent.
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def _require_no_wal(path):
    require(not any(_present(Path(str(path) + suffix)) for suffix in ('-wal', '-shm')),
            'USER_STORE_JOURNAL_UNSUPPORTED')


def _database_header(path):
    _require_no_wal(path)
    with path.open('rb') as stream:
        opened = os.fstat(stream.fileno())
        require(16 <= opened.st_size <= MAX_DATABASE, 'USER_STORE_DATABASE_INVALID_OR_LIMIT')
        header = stream.read(100)
        require(len(header) == 100 and header[:16] == b'SQLite format 3\x00', 'USER_STORE_DATABASE_INVALID')
        # Opening a WAL database in mode=ro can still create -wal and -shm.
        require(header[18:20] != b'\x02\x02', 'USER_STORE_JOURNAL_UNSUPPORTED')
        require(header[18:20] == b'\x01\x01', 'USER_STORE_DATABASE_INVALID')
        return opened


def _require_identity(details, state):
    identity = {'device': details.st_dev, 'inode': details.st_ino}
    require(state.get('identity') == identity, 'USER_STORE_IDENTITY_CHANGED')
    # Restore copies pages into the original inode. The staged candidate's
    # identity is never an alternative identity for the active database.
    pending = state.get('pending')
    if isinstance(pending, dict) and pending.get('action') in ('backup', 'restore'):
        before = pending.get('before')
        require(isinstance(before, dict) and before.get('identity') == identity, 'USER_STORE_IDENTITY_CHANGED')


def check_recovery_source(database, state):
    """Check the managed source without opening SQLite and report a rollback journal."""
    path = safe_existing(database)
    safe_existing(path.parent, directory=True)
    _require_identity(path.lstat(), state)
    opened = _database_header(path)
    _require_identity(opened, state)
    journal = Path(str(path) + '-journal')
    has_journal = _present(journal)
    if has_journal:
        safe_existing(journal)
    require(os.path.samestat(opened, path.lstat()), 'USER_STORE_IDENTITY_CHANGED')
    return has_journal


def _sqlite_failure(error):
    # Extended result codes carry the primary SQLite result in the low byte.
    number = getattr(error, 'sqlite_errorcode', None)
    if number is not None:
        primary = number & 0xff
        if primary in (5, 6):  # SQLITE_BUSY, SQLITE_LOCKED
            return 'USER_STORE_BUSY'
        if primary in (3, 23):  # SQLITE_PERM, SQLITE_AUTH
            return 'USER_STORE_ACCESS_DENIED'
    elif str(error).partition(':')[0] in ('database is locked', 'database table is locked',
                                          'database schema is locked'):
        # Python versions before 3.11 do not expose sqlite_errorcode.
        return 'USER_STORE_BUSY'
    return 'USER_STORE_DATABASE_INVALID'


def validate_database(database):
    """Read-only existing-schema validation, also usable before ready markers.

    A journal is deliberately reported for explicit recovery; inspection does
    not checkpoint, replay or change WAL/rollback mode behind the user's back.
    """
    path = safe_existing(database)
    safe_existing(path.parent, directory=True)
    opened = _database_header(path)
    require(not _present(Path(str(path) + '-journal')), 'USER_STORE_RECOVERY_REQUIRED')
    try:
        con = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=2)
        try:
            con.execute('PRAGMA trusted_schema=OFF')
            con.execute('PRAGMA query_only=ON')
            con.execute('PRAGMA busy_timeout=2000')
            con.execute('BEGIN')
            require(con.execute('PRAGMA user_version').fetchone()[0] == 0, 'USER_STORE_SCHEMA_INCOMPATIBLE')
            require(con.execute('PRAGMA journal_mode').fetchone()[0] == 'delete', 'USER_STORE_JOURNAL_UNSUPPORTED')
            require(con.execute('PRAGMA quick_check').fetchall() == [('ok',)], 'USER_STORE_INTEGRITY_FAILED')
            require(con.execute('PRAGMA foreign_key_check').fetchall() == [], 'USER_STORE_RELATION_INTEGRITY_FAILED')
            schema = con.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
            require(not any(row[0] in ('view', 'trigger') for row in schema), 'USER_STORE_SCHEMA_INCOMPATIBLE')
            tables = {row[0] for row in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            expected = {'memory', 'link', 'audit', 'sqlite_sequence', 'memory_fts', 'memory_fts_data',
                        'memory_fts_idx', 'memory_fts_content', 'memory_fts_docsize', 'memory_fts_config'}
            optional = {'classification_proposal', 'classification_request'}
            require(expected <= tables and tables <= expected | optional and
                    (not tables & optional or optional <= tables), 'USER_STORE_SCHEMA_INCOMPATIBLE')
            columns = {
                'memory': ('id','galaxy','kind','title','content','source','status','privacy','tags','created_at','updated_at'),
                'link': ('from_id','to_id','relation','created_at'),
                'audit': ('id','at','action','memory_id','details'),
                'classification_proposal': ('proposal_id','project','memory_id','source_row_version','payload','status','created_at','reviewed_at','reviewer','applied_row_version'),
                'classification_request': ('request_id','digest','result','created_at'),
            }
            for table, wanted in columns.items():
                if table in tables:
                    actual = tuple(row[1] for row in con.execute('PRAGMA table_info(' + table + ')'))
                    require(actual == wanted, 'USER_STORE_SCHEMA_INCOMPATIBLE')
            counts = {name: con.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0]
                      for name, table in (('memories','memory'), ('relations','link'), ('audit','audit'))}
            counts['projects'] = con.execute('SELECT COUNT(DISTINCT galaxy) FROM memory').fetchone()[0]
            projects = [row[0] for row in con.execute('SELECT DISTINCT galaxy FROM memory ORDER BY galaxy')]
            logical = hashlib.sha256()
            for table, order in [('memory','id'), ('link','from_id,to_id,relation'), ('audit','id'),
                                 *[(name, columns[name][0]) for name in sorted(optional & tables)]]:
                logical.update(table.encode())
                for row in con.execute('SELECT * FROM ' + table + ' ORDER BY ' + order):
                    logical.update(json.dumps(list(row), ensure_ascii=False, separators=(',', ':')).encode())
                    logical.update(b'\n')
        finally:
            con.close()
    except sqlite3.Error as error:
        raise UserStoreError(_sqlite_failure(error)) from None
    require(os.path.samestat(opened, path.lstat()), 'USER_STORE_IDENTITY_CHANGED')
    return {'database': str(path), 'schema_version': 1, 'core_schema_version': 0,
            'schema_sha256': hashlib.sha256(json.dumps(schema, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest(),
            'logical_sha256': logical.hexdigest(), 'counts': counts, 'projects': projects,
            'identity': {'device': opened.st_dev, 'inode': opened.st_ino},
            'journal_mode': 'delete', 'bytes': opened.st_size}


def _registration(path):
    marker = read_json(path.parent / MARKER)
    receipt = read_json(path.parent / INITIALIZATION)
    require(read_json(path.parent / 'store-v1.json') == DAILY, 'USER_STORE_METADATA_INVALID')
    require(marker.get('format') == FORMAT and marker.get('database') == path.name and
            marker.get('schema_version') == 1 and marker.get('core_schema_version') == 0 and
            marker.get('generation') == 1, 'USER_STORE_METADATA_INVALID')
    require(type(marker.get('store_id')) is str and str(uuid.UUID(marker['store_id'])) == marker['store_id'],
            'USER_STORE_METADATA_INVALID')
    project = project_name(marker.get('first_project'))
    require(marker.get('projects') == [project], 'USER_STORE_METADATA_INVALID')
    require(receipt.get('format') == 'cosmos-user-initialization-v1' and
            receipt.get('phase') == 'READY' and receipt.get('store_id') == marker['store_id'] and
            receipt.get('database') == path.name, 'USER_STORE_INITIALIZATION_INCOMPLETE')
    state = store_lock.read_user_state(path)
    require(state is not None and state.get('store_id') == marker['store_id'], 'USER_STORE_MANAGEMENT_MISSING')
    return marker, state


def _needs_recovery(path, state):
    lease = store_lock.probe_user_lease(path)
    require(lease != 'active', 'USER_STORE_BUSY')
    _require_no_wal(path)
    return (lease != 'absent' or state.get('phase') != 'READY' or state.get('pending') is not None
            or _present(Path(str(path) + '-journal')))


def _recovery_status(path, marker, state):
    # Recovery is offered only for the same managed store still requiring it.
    current_marker, current = _registration(path)
    require(current_marker == marker and current['generation'] == state['generation'], 'USER_STORE_BUSY')
    require(current.get('identity') == state['identity'], 'USER_STORE_IDENTITY_CHANGED')
    require(_needs_recovery(path, current), 'USER_STORE_BUSY')
    check_recovery_source(path, current)
    require(_registration(path) == (current_marker, current) and _needs_recovery(path, current), 'USER_STORE_BUSY')
    _require_identity(safe_existing(path).lstat(), current)
    return {'ok': False, 'code': 'USER_STORE_RECOVERY_REQUIRED', 'state': 'RECOVERY_REQUIRED',
            'store_id': current['store_id'], 'generation': current['generation'],
            'identity': current['identity'], 'permissions': PERMISSIONS}


def inspect(database):
    """Classify one explicitly supplied path without scanning or modifying it."""
    try:
        path = explicit_path(database)
        require(path.name == 'memory.sqlite3', 'USER_STORE_DATABASE_NAME_REQUIRED')
        if not _present(path.parent):
            return {'ok': False, 'code': 'USER_STORE_NEW', 'state': 'NEW', 'database': str(path), 'permissions': PERMISSIONS}
        safe_existing(path.parent, directory=True)
        if not _present(path):
            return {'ok': False, 'code': 'USER_STORE_INITIALIZATION_INCOMPLETE', 'state': 'INCOMPLETE', 'database': str(path), 'permissions': PERMISSIONS}
        before = safe_existing(path).lstat()
        if not all(_present(path.parent / name) for name in (MARKER, 'store-v1.json', INITIALIZATION)):
            validate_database(path)
            return {'ok': False, 'code': 'USER_STORE_UNREGISTERED', 'state': 'UNREGISTERED', 'database': str(path), 'permissions': PERMISSIONS}
        # A cooperating writer may have a live journal. Check its lease before
        # opening SQLite, then recheck after reading to catch intervening work.
        marker, state = _registration(path)
        _require_identity(before, state)
        try:
            require(not _needs_recovery(path, state), 'USER_STORE_RECOVERY_REQUIRED')
            detail = validate_database(path)
            current_marker, current = _registration(path)
            safe_existing(path.parent, directory=True)
            after = safe_existing(path).lstat()
            require(not _needs_recovery(path, current), 'USER_STORE_RECOVERY_REQUIRED')
        except UserStoreError as error:
            if error.code == 'USER_STORE_RECOVERY_REQUIRED':
                return _recovery_status(path, marker, state)
            raise
        require(os.path.samestat(before, after) and state['identity'] == detail['identity'] == current.get('identity'),
                'USER_STORE_IDENTITY_CHANGED')
        require(current_marker == marker and current == state and before.st_mtime_ns == after.st_mtime_ns and
                before.st_size == after.st_size, 'USER_STORE_BUSY')
        project = project_name(marker['first_project'])
        return {'ok': True, 'code': 'USER_STORE_READY', 'state': 'READY',
                **detail, 'store_id': marker['store_id'], 'project': project, 'first_project': project,
                'projects': sorted(set([project, *detail['projects']])), 'generation': state['generation'],
                'permissions': PERMISSIONS}
    except (OSError, ValueError, TypeError, RecursionError) as error:
        code = getattr(error, 'code', 'USER_STORE_DATABASE_INVALID')
        if isinstance(error, PermissionError) or getattr(error, 'errno', None) in (errno.EACCES, errno.EPERM):
            code = 'USER_STORE_ACCESS_DENIED'
        phase = {'USER_STORE_BUSY': 'BUSY', 'USER_STORE_ACCESS_DENIED': 'ACCESS_DENIED',
                 'USER_STORE_JOURNAL_UNSUPPORTED': 'UNSUPPORTED',
                 'USER_STORE_RECOVERY_REQUIRED': 'RECOVERY_REQUIRED',
                 'USER_STORE_INITIALIZATION_INCOMPLETE': 'RECOVERY_REQUIRED'}.get(code, 'CORRUPT')
        return {'ok': False, 'code': code, 'state': phase, 'permissions': PERMISSIONS}


def initialize(payload, *, _fault=None):
    """Create a new store. `_fault` is a trusted test hook, never a request key."""
    require(type(payload) is dict and set(payload) == {'directory', 'project', 'approved'}, 'USER_STORE_INITIALIZATION_REQUEST_INVALID')
    require(payload['approved'] is True, 'USER_STORE_APPROVAL_REQUIRED')
    directory = explicit_path(payload['directory'])
    require(directory.name not in ('', '.', '..'), 'USER_STORE_EXPLICIT_PATH_REQUIRED')
    project = project_name(payload['project'])
    parent = safe_existing(directory.parent, directory=True, private=False)
    parent_identity = (parent.stat().st_dev, parent.stat().st_ino)
    require(not directory.exists(), 'USER_STORE_DESTINATION_EXISTS')
    try:
        directory.mkdir(mode=0o700)
    except FileExistsError:
        raise UserStoreError('USER_STORE_DESTINATION_EXISTS') from None
    fsync_directory(parent)
    store_id = str(uuid.uuid4())
    receipt = {'format': 'cosmos-user-initialization-v1', 'store_id': store_id,
               'database': 'memory.sqlite3', 'phase': 'INITIALIZING', 'started_at': now()}
    ready = False
    try:
        durable_json(directory / INITIALIZATION, receipt, exclusive=True)
        if _fault:
            _fault('after_directory_created')
        staging = directory / ('.initializing-' + uuid.uuid4().hex + '.sqlite3')
        fd = os.open(staging, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_NOFOLLOW', 0), 0o600)
        os.close(fd)
        con = core.connect(staging)
        try:
            con.execute('PRAGMA synchronous=FULL')
            con.execute('PRAGMA journal_mode=DELETE')
            # Provision the already-supported Core ledger in the unpublished
            # new database. The first normal Skill write is not an implicit
            # schema extension of a user's previously completed store.
            from classification_store import schema as classification_schema
            con.execute('BEGIN IMMEDIATE')
            classification_schema(con)
            core.audit(con, 'user-store-initialized', None, {'store_id': store_id, 'schema_version': 1})
            core.audit(con, 'project-created', None, {'galaxy': project})
            con.commit()
        finally:
            con.close()
        validate_database(staging)
        descriptor = os.open(staging, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
        if _fault:
            _fault('after_database_initialized')
        database = directory / 'memory.sqlite3'
        # link() is an exclusive publish: it never replaces a concurrently
        # created destination, unlike rename() on a database filename.
        os.link(staging, database, follow_symlinks=False)
        staging.unlink()
        fsync_directory(directory)
        if _fault:
            _fault('after_database_published')
        from user_recovery import init_management
        init_management(database, store_id)
        marker = {'format': FORMAT, 'store_id': store_id, 'database': database.name,
                  'schema_version': 1, 'core_schema_version': 0, 'first_project': project,
                  'projects': [project], 'generation': 1, 'created_at': now()}
        if _fault:
            _fault('before_ready')
        require(parent_identity == (parent.stat().st_dev, parent.stat().st_ino), 'USER_STORE_PARENT_CHANGED')
        safe_existing(directory, directory=True)
        durable_json(directory / MARKER, marker, exclusive=True)
        durable_json(directory / 'store-v1.json', DAILY, exclusive=True)
        durable_json(directory / INITIALIZATION, {**receipt, 'phase': 'READY', 'completed_at': now()})
        ready = True
        if _fault:
            _fault('after_ready')
        result = inspect(database)
        require(result['ok'], result['code'])
        return {**result, 'code': 'USER_STORE_CREATED', 'write_outcome': 'SUCCESS'}
    except BaseException as error:
        # The directory was exclusively claimed. A lifecycle rejection after
        # that point is not proof that nothing happened; adapters must require
        # explicit readback even when the failure has a known validation code.
        try:
            error.may_have_written = True
        except (AttributeError, TypeError):
            pass
        if not ready:
            # Keep evidence in this newly created directory. Never delete or
            # reuse it as a supposedly empty successful store after failure.
            try:
                durable_json(directory / INITIALIZATION, {**receipt, 'phase': 'FAILED', 'failed_at': now()})
            except (OSError, ValueError):
                pass
        raise
