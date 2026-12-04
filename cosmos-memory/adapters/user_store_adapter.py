#!/usr/bin/env python3
"""Bounded first-use adapter. Explicit paths only; no default private lookup."""
import json
import os
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
from user_store import UserStoreError, initialize, inspect, PERMISSIONS

MAX_INPUT = 16384
# Recovery summaries contain metadata for at most 128 backups, never memory
# body. Keep that supported bounded history readable without changing its cap.
MAX_OUTPUT = 128 * 1024


def strict_json(raw):
    def pairs(items):
        value = {}
        for key, item in items:
            if key in value:
                raise UserStoreError('USER_STORE_REQUEST_INVALID')
            value[key] = item
        return value
    return json.loads(raw.decode('utf8', 'strict'), object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(UserStoreError('USER_STORE_REQUEST_INVALID')))


def execute(request):
    if type(request) is not dict:
        raise UserStoreError('USER_STORE_REQUEST_INVALID')
    if request.get('action') == 'initialize' and set(request) == {'action', 'directory', 'project', 'approved'}:
        return initialize({k: v for k, v in request.items() if k != 'action'})
    if request.get('action') == 'status' and set(request) == {'action', 'database'}:
        return inspect(request['database'])
    if request.get('action') == 'recovery' and set(request) == {'action', 'database', 'request'}:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from user_recovery import dispatch
        return dispatch(request['database'], request['request'])
    raise UserStoreError('USER_STORE_REQUEST_INVALID')


def main():
    attempted = False
    completed = False
    mutation = False
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise UserStoreError('USER_STORE_INPUT_LIMIT')
        request = strict_json(raw)
        mutation = type(request) is dict and (request.get('action') == 'initialize' or
                    request.get('action') == 'recovery' and type(request.get('request')) is dict and
                    request['request'].get('action') in ('backup', 'restore', 'recover', 'mark_backup', 'preview_restore'))
        # Lifecycle mutations use different path fields. Recovery has database
        # rather than directory; neither field can prove that an operation was
        # not attempted once it has entered execute().
        attempted = mutation
        value = execute(request)
        completed = mutation
        output = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)
        if len(output.encode('utf-8')) > MAX_OUTPUT:
            raise UserStoreError('USER_STORE_OUTPUT_LIMIT')
    except (UserStoreError, ValueError, TypeError, UnicodeError, RecursionError, OSError, sqlite3.Error) as error:
        code = getattr(error, 'code', 'USER_STORE_OPERATION_FAILED')
        # Validation exceptions prove rejection. I/O/SQLite failure can leave a
        # partial or complete store: report UNKNOWN and require status readback.
        unknown = mutation and (completed or attempted and
                  (getattr(error, 'may_have_written', False) or
                   not isinstance(error, (UserStoreError, UnicodeError, RecursionError, json.JSONDecodeError))))
        value = {'ok': False, 'code': code, 'retry_automatically': False, 'permissions': PERMISSIONS}
        if mutation:
            value['write_outcome'] = 'UNKNOWN' if unknown else 'NOT_WRITTEN'
            value['inspect_before_retry'] = unknown
        output = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    if hasattr(sys.stdout, 'buffer'):
        sys.stdout.buffer.write((output + '\n').encode('utf-8'))
        sys.stdout.buffer.flush()
    else:
        sys.stdout.write(output + '\n')
        sys.stdout.flush()
    return 0 if value.get('ok') else 10


if __name__ == '__main__':
    raise SystemExit(main())
