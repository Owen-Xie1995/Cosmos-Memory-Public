"""Cooperative local store leases, shared by the desktop and portable wrapper.

Unmanaged existing stores retain their old behavior. Managed stores fail closed
while a reset journal is pending. This coordinates cooperating local processes;
it is not an OS security boundary against arbitrary SQLite clients.
"""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import time
import uuid

FORMAT = 'cosmos-managed-store-v1'
MANAGEMENT = '.cosmos-management'


class StoreError(ValueError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def require(value, code):
    if not value:
        raise StoreError(code)


def safe_path(value, *, directory=False, exists=True):
    require(isinstance(value, (str, Path)), 'STORE_PATH_ALIAS_REJECTED')
    raw = str(value)
    require(0 < len(raw) < 4096 and '\x00' not in raw, 'STORE_PATH_ALIAS_REJECTED')
    p = Path(raw).absolute()
    require(p.is_absolute() and '..' not in p.parts and not any(x.is_symlink() for x in (p, *p.parents)),
            'STORE_PATH_ALIAS_REJECTED')
    if exists:
        require(p.is_dir() if directory else p.is_file(), 'STORE_PATH_MISSING')
        stat = p.lstat()
        require(stat.st_uid == os.getuid() and (directory or stat.st_nlink == 1), 'STORE_OWNER_OR_LINK_INVALID')
        require(not stat.st_mode & 0o077, 'STORE_PERMISSIONS_INVALID')
    return p


def paths_for(database):
    database = Path(database).absolute()
    return database, database.parent / MANAGEMENT


def read_state(database):
    database, root = paths_for(database)
    if not root.exists() and not root.is_symlink():
        return None
    safe_path(root, directory=True)
    state = safe_path(root / 'state.json')
    require(state.stat().st_size <= 1024 * 1024, 'STORE_STATE_LIMIT')
    value = json.loads(state.read_text(encoding='utf-8'))
    require(type(value) is dict and value.get('format') == FORMAT and value.get('database') == str(database)
            and value.get('synthetic') is True and type(value.get('generation')) is int
            and value['generation'] >= 1 and type(value.get('store_id')) is str and bool(value['store_id']),
            'STORE_STATE_INVALID')
    return value


def durable_json(path, value, *, exclusive=False):
    path = Path(path)
    data = (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n').encode('utf-8')
    temporary = path if exclusive else path.with_name(path.name + '.pending-' + str(uuid.uuid4()))
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0)
    descriptor = os.open(temporary, flags, 0o600)
    wrote = False
    try:
        try:
            with os.fdopen(descriptor, 'wb', closefd=False) as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            wrote = True
        finally:
            os.close(descriptor)
        if not exclusive:
            os.replace(temporary, path)
    finally:
        if not exclusive and not wrote:
            try:
                temporary.unlink()
            except OSError:
                pass
    directory = os.open(path.parent, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0) | getattr(os, 'O_NOFOLLOW', 0))
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def _try_lock(stream):
    if os.name == 'nt':
        import msvcrt
        stream.seek(0)
        try:
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False
    import fcntl
    try:
        fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def _unlock(stream):
    if os.name == 'nt':
        import msvcrt
        stream.seek(0)
        msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
    else:
        import fcntl
        fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _open_lock_stream(lock_path, created, busy_code):
    flags = os.O_CREAT | os.O_EXCL | os.O_RDWR | getattr(os, 'O_NOFOLLOW', 0)
    if created:
        descriptor = os.open(lock_path, flags, 0o600)
        stream = os.fdopen(descriptor, 'r+b')
        try:
            stream.write(b'1')
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            stream.close()
            raise
        return stream, True
    if not lock_path.exists() and not lock_path.is_symlink():
        try:
            descriptor = os.open(lock_path, flags, 0o600)
        except FileExistsError:
            raise StoreError(busy_code) from None
        stream = os.fdopen(descriptor, 'r+b')
        try:
            stream.write(b'1')
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            stream.close()
            raise
        return stream, True
    safe_path(lock_path)
    return lock_path.open('r+b'), False


def _verify_locked_inode(stream, lock_path, busy_code):
    if not lock_path.exists() or lock_path.is_symlink():
        raise StoreError(busy_code)
    opened = os.fstat(stream.fileno())
    current = lock_path.lstat()
    require((opened.st_dev, opened.st_ino) == (current.st_dev, current.st_ino), busy_code)


def _archive_stale_owner(root, lease, lease_id):
    old = lease / 'owner.json'
    if not old.exists() and not old.is_symlink():
        return
    checked = safe_path(old)
    require(checked.stat().st_size <= 65536, 'STORE_STATE_LIMIT')
    raw_text = checked.read_text(encoding='utf-8', errors='replace')
    try:
        previous = json.loads(raw_text)
    except json.JSONDecodeError:
        previous = {'corrupt_owner_record': True, 'raw_preview': raw_text[:4096]}
    durable_json(root / ('recovered-lease-' + lease_id + '.json'), previous, exclusive=True)
    old.unlink()


def probe_lease(database):
    """Read-only status probe; never removes, repairs, or claims a lease."""
    _, root = paths_for(database)
    lease = root / 'operation.lock'
    if not lease.exists() and not lease.is_symlink():
        return 'absent'
    safe_path(lease, directory=True)
    path = lease / 'owner.lock'
    if not path.exists() and not path.is_symlink():
        return 'incomplete'
    safe_path(path)
    before = path.lstat()
    with path.open('r+b' if os.name == 'nt' else 'rb') as stream:
        held = _try_lock(stream)
        if not held:
            return 'active'
        try:
            # A concurrent release/new lease is busy, never crash evidence.
            if not path.exists() or path.is_symlink():
                return 'active'
            after = path.lstat()
            opened = os.fstat(stream.fileno())
            same = (before.st_dev, before.st_ino) == (after.st_dev, after.st_ino) == (opened.st_dev, opened.st_ino)
            return 'stale' if same else 'active'
        finally:
            _unlock(stream)


@contextmanager
def exclusive_lease(database, *, maintenance=False, recovery=False):
    """A crash leaves evidence. Only explicit recovery may claim an idle stale lease.

    The OS advisory lock proves no cooperating old owner still holds this lease;
    PID absence alone is never used as takeover evidence.
    """
    database, root = paths_for(database)
    state = read_state(database)
    require(state is not None, 'STORE_MANAGEMENT_NOT_ENABLED')
    lease = root / 'operation.lock'
    created = False
    try:
        lease.mkdir(mode=0o700)
        created = True
    except FileExistsError:
        require(recovery, 'STORE_BUSY_OR_RECOVERY_REQUIRED')
        safe_path(lease, directory=True)
    lock_path = lease / 'owner.lock'
    stream, created_lock = _open_lock_stream(lock_path, created, 'STORE_BUSY')
    held = False
    owns_record = False
    owner = {'lease_id': str(uuid.uuid4()), 'pid': os.getpid(), 'started_at': time.time(),
             'database': str(database), 'recovery': recovery}
    try:
        require(_try_lock(stream), 'STORE_BUSY')
        held = True
        _verify_locked_inode(stream, lock_path, 'STORE_BUSY')
        state = read_state(database)
        if not maintenance and not recovery:
            require(state['phase'] == 'READY' and state.get('pending') is None, 'STORE_MAINTENANCE_REQUIRED')
            stat = safe_path(database).stat()
            require(state['identity'] == {'device': stat.st_dev, 'inode': stat.st_ino}, 'STORE_IDENTITY_CHANGED')
        if not created:
            _archive_stale_owner(root, lease, owner['lease_id'])
        durable_json(lease / 'owner.json', owner, exclusive=True)
        owns_record = True
        yield state
    finally:
        try:
            if held:
                try:
                    record = lease / 'owner.json'
                    if owns_record and record.exists():
                        saved = json.loads(record.read_text(encoding='utf-8'))
                        require(saved.get('lease_id') == owner['lease_id'], 'STORE_LEASE_CHANGED')
                        record.unlink()
                    # Release only our own directory. A live owner can never be replaced.
                    if owns_record or created:
                        if lock_path.exists():
                            lock_path.unlink()
                        lease.rmdir()
                finally:
                    _unlock(stream)
            elif created:
                if created_lock and lock_path.exists():
                    lock_path.unlink()
                lease.rmdir()
        finally:
            stream.close()


@contextmanager
def store_lease(database):
    if read_state(database) is None:
        yield None
    else:
        with exclusive_lease(database) as state:
            yield state

# A separately initialized user store never impersonates a synthetic managed
# store. The original synthetic state reader and coordinator above stay intact.
USER_FORMAT = 'cosmos-user-managed-store-v1'
USER_MANAGEMENT = '.cosmos-user-management'
USER_MARKER = 'user-store-v1.json'


def user_paths_for(database):
    database = Path(database).absolute()
    return database, database.parent / USER_MANAGEMENT


def user_management_present(database):
    database, root = user_paths_for(database)
    return root.exists() or root.is_symlink() or (database.parent / USER_MARKER).exists() or (database.parent / USER_MARKER).is_symlink()


def read_user_state(database):
    database, root = user_paths_for(database)
    require(not (database.parent / MANAGEMENT).exists() and not (database.parent / MANAGEMENT).is_symlink(),
            'USER_STORE_MANAGEMENT_CONFLICT')
    safe_path(root, directory=True)
    marker_path = safe_path(database.parent / USER_MARKER)
    require(marker_path.stat().st_size <= 16384, 'USER_STORE_MARKER_LIMIT')
    marker = json.loads(marker_path.read_text(encoding='utf-8'))
    require(type(marker) is dict and marker.get('format') == 'cosmos-user-store-v1'
            and marker.get('database') == database.name and marker.get('schema_version') == 1
            and marker.get('core_schema_version') == 0 and type(marker.get('store_id')) is str,
            'USER_STORE_MARKER_INVALID')
    ready_path = safe_path(database.parent / 'initialization-v1.json')
    require(ready_path.stat().st_size <= 16384, 'USER_STORE_INITIALIZATION_LIMIT')
    ready = json.loads(ready_path.read_text(encoding='utf-8'))
    require(type(ready) is dict and ready.get('phase') == 'READY'
            and ready.get('store_id') == marker['store_id'], 'USER_STORE_INITIALIZATION_INCOMPLETE')
    for name in ('backups', 'staging', 'previews', 'transitions'):
        safe_path(root / name, directory=True)
    p = safe_path(root / 'state.json')
    require(p.stat().st_size <= 1024 * 1024, 'USER_STORE_STATE_LIMIT')
    state = json.loads(p.read_text(encoding='utf-8'))
    require(type(state) is dict and state.get('format') == USER_FORMAT
            and state.get('synthetic') is False and state.get('database') == str(database)
            and state.get('store_id') == marker['store_id']
            and type(state.get('generation')) is int and state['generation'] >= 1
            and state.get('phase') in ('READY', 'BACKING_UP', 'PREPARING', 'PREPARED', 'ACTIVATING'),
            'USER_STORE_STATE_INVALID')
    return state


def probe_user_lease(database):
    _, root = user_paths_for(database)
    lease = root / 'operation.lock'
    if not lease.exists() and not lease.is_symlink():
        return 'absent'
    safe_path(lease, directory=True)
    p = lease / 'owner.lock'
    if not p.exists() and not p.is_symlink():
        return 'incomplete'
    safe_path(p)
    before = p.lstat()
    with p.open('r+b' if os.name == 'nt' else 'rb') as stream:
        held = _try_lock(stream)
        if not held:
            return 'active'
        try:
            if not p.exists() or p.is_symlink():
                return 'active'
            after = p.lstat()
            opened = os.fstat(stream.fileno())
            same = (before.st_dev, before.st_ino) == (after.st_dev, after.st_ino) == (opened.st_dev, opened.st_ino)
            return 'stale' if same else 'active'
        finally:
            _unlock(stream)


@contextmanager
def user_exclusive_lease(database, *, maintenance=False, recovery=False, expected_generation=None):
    """Coordinate user-store Core gateways without changing synthetic opt-in.

    A process crash leaves a lease and requires explicit recovery. This remains
    cooperative locking, not an OS sandbox against arbitrary SQLite programs.
    """
    database, root = user_paths_for(database)
    state = read_user_state(database)
    if expected_generation is not None:
        require(type(expected_generation) is int and expected_generation == state['generation'], 'USER_STORE_BINDING_STALE')
    lease = root / 'operation.lock'
    created = False
    try:
        lease.mkdir(mode=0o700)
        created = True
    except FileExistsError:
        require(recovery, 'USER_STORE_BUSY_OR_RECOVERY_REQUIRED')
        safe_path(lease, directory=True)
    lock_path = lease / 'owner.lock'
    stream, created_lock = _open_lock_stream(lock_path, created, 'USER_STORE_BUSY')
    held = False
    owns_record = False
    owner = {'lease_id': str(uuid.uuid4()), 'pid': os.getpid(), 'started_at': time.time(),
             'database': str(database), 'recovery': recovery}
    try:
        require(_try_lock(stream), 'USER_STORE_BUSY')
        held = True
        _verify_locked_inode(stream, lock_path, 'USER_STORE_BUSY')
        state = read_user_state(database)
        if expected_generation is not None:
            require(expected_generation == state['generation'], 'USER_STORE_BINDING_STALE')
        if not maintenance and not recovery:
            require(state['phase'] == 'READY' and state.get('pending') is None, 'USER_STORE_RECOVERY_REQUIRED')
            stat = safe_path(database).stat()
            require(state['identity'] == {'device': stat.st_dev, 'inode': stat.st_ino}, 'USER_STORE_IDENTITY_CHANGED')
        if not created:
            _archive_stale_owner(root, lease, owner['lease_id'])
        durable_json(lease / 'owner.json', owner, exclusive=True)
        owns_record = True
        yield state
    finally:
        try:
            if held:
                try:
                    record = lease / 'owner.json'
                    if owns_record and record.exists():
                        saved = json.loads(record.read_text(encoding='utf-8'))
                        require(saved.get('lease_id') == owner['lease_id'], 'USER_STORE_LEASE_CHANGED')
                        record.unlink()
                    if owns_record or created:
                        if lock_path.exists():
                            lock_path.unlink()
                        lease.rmdir()
                finally:
                    _unlock(stream)
            elif created:
                if created_lock and lock_path.exists():
                    lock_path.unlink()
                lease.rmdir()
        finally:
            stream.close()


# Keep the old synthetic coordinator available unchanged. Only this dispatcher
# chooses the independent user-store coordinator for an explicitly initialized
# user store. Missing/incomplete user metadata fails closed rather than falling
# through to the unmanaged legacy path.
_synthetic_store_lease = store_lease


def validate_user_binding(value):
    require(type(value) is dict and set(value) == {'store_id','generation'}
            and type(value['store_id']) is str and type(value['generation']) is int
            and value['generation'] >= 1, 'USER_STORE_BINDING_INVALID')
    try:
        require(str(uuid.UUID(value['store_id'])) == value['store_id'], 'USER_STORE_BINDING_INVALID')
    except (ValueError, AttributeError):
        raise StoreError('USER_STORE_BINDING_INVALID') from None
    return dict(value)


def environment_user_binding():
    raw = os.environ.get('COSMOS_MEMORY_EXPECTED_USER_STORE')
    if raw is None or raw == "":
        return None
    require(len(raw) <= 256, 'USER_STORE_BINDING_INVALID')
    def pairs(items):
        value = {}
        for key, item in items:
            require(key not in value, 'USER_STORE_BINDING_INVALID')
            value[key] = item
        return value
    try:
        return validate_user_binding(json.loads(raw, object_pairs_hook=pairs))
    except (ValueError, TypeError):
        raise StoreError('USER_STORE_BINDING_INVALID') from None


@contextmanager
def store_lease(database, *, expected_binding=None):
    environment = environment_user_binding()
    explicit = validate_user_binding(expected_binding) if expected_binding is not None else None
    if user_management_present(database):
        require(not (environment and explicit) or environment == explicit, 'USER_STORE_BINDING_STALE')
        expected = explicit or environment
        with user_exclusive_lease(database, expected_generation=expected['generation'] if expected else None) as state:
            if expected:
                require(state['store_id'] == expected['store_id'], 'USER_STORE_BINDING_STALE')
            yield state
    else:
        # A pinned user client must never silently become an unmanaged client
        # after missing metadata, a changed selection, or a detached DB copy.
        require(explicit is None and environment is None, 'USER_STORE_BINDING_SCOPE_MISMATCH')
        with _synthetic_store_lease(database) as state:
            yield state
