#!/usr/bin/env python3
"""Read only a native-picker-selected Cosmos SQLite; never execute its contents."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import sys

FIELDS = ('id', 'galaxy', 'kind', 'title', 'content', 'source', 'status', 'privacy', 'tags', 'created_at', 'updated_at')
CONTROL = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')


class ImportRejected(ValueError):
    pass


def require(condition, code='IMPORT_DATABASE_REJECTED'):
    if not condition:
        raise ImportRejected(code)


def strict_json(raw):
    def pairs(items):
        value = {}
        for key, item in items:
            require(key not in value)
            value[key] = item
        return value
    return json.loads(raw.decode('utf-8', 'strict'), object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ImportRejected('IMPORT_DATABASE_REJECTED')))


def valid_text(value, limit):
    return type(value) is str and 0 < len(value.strip()) <= limit and CONTROL.search(value) is None


def main():
    try:
        raw_input = sys.stdin.buffer.read(8193)
        require(len(raw_input) <= 8192)
        value = strict_json(raw_input)
        require(type(value) is dict and set(value) == {'source_database'})
        source_db = value['source_database']
        require(type(source_db) is str and 0 < len(source_db) < 4096 and '\x00' not in source_db)
        p = Path(source_db)
        require(p.is_absolute() and '..' not in p.parts and not any(x.is_symlink() for x in (p, *p.parents)))
        require(p.is_file())
        s = p.lstat()
        require(s.st_uid == os.getuid() and s.st_nlink == 1 and 100 <= s.st_size <= 32 * 1024 * 1024)
        require(not any(Path(str(p) + suffix).exists() or Path(str(p) + suffix).is_symlink()
                        for suffix in ('-journal', '-wal', '-shm')))
        with p.open('rb') as header_stream:
            header = header_stream.read(100)
        require(len(header) == 100 and header[:16] == b'SQLite format 3\x00' and header[18:20] == b'\x01\x01')
        before = hashlib.sha256(p.read_bytes()).hexdigest()
        with closing(sqlite3.connect(p.as_uri() + '?mode=ro', uri=True, timeout=2)) as con:
            con.row_factory = sqlite3.Row
            con.execute('PRAGMA query_only=ON')
            con.execute('PRAGMA trusted_schema=OFF')
            con.execute('PRAGMA busy_timeout=2000')
            con.execute('BEGIN')
            require([row[0] for row in con.execute('PRAGMA quick_check')] == ['ok'])
            for name in ('memory', 'link'):
                entry = con.execute('SELECT type FROM sqlite_master WHERE name=?', (name,)).fetchone()
                require(entry is not None and entry[0] == 'table')
            rows = [dict(r) for r in con.execute('SELECT ' + ','.join(FIELDS) + ' FROM memory ORDER BY id LIMIT 129')]
            links = [dict(r) for r in con.execute('SELECT from_id,to_id,relation,created_at FROM link ORDER BY from_id,to_id LIMIT 257')]
        require(len(rows) <= 128 and len(links) <= 256)
        ids = {r['id'] for r in rows if type(r.get('id')) is str}
        require(len(ids) == len(rows) and all(
            type(l.get('from_id')) is str and type(l.get('to_id')) is str and
            type(l.get('relation')) is str and type(l.get('created_at')) is str and
            l['from_id'] in ids and l['to_id'] in ids and l['from_id'] != l['to_id']
            for l in links))
        for r in rows:
            require(all(type(r.get(k)) is str for k in FIELDS))
            require(valid_text(r['id'], 160) and valid_text(r['title'], 160) and
                    valid_text(r['content'], 20000) and valid_text(r['source'], 1000) and
                    valid_text(r['galaxy'], 160) and valid_text(r['created_at'], 64) and
                    valid_text(r['updated_at'], 64))
            require(r['status'] in ('draft', 'confirmed') and r['privacy'] in ('private', 'internal', 'public'))
            require(r['kind'] in ('fact', 'decision', 'task', 'hypothesis'))
            tags = json.loads(r['tags'])
            require(type(tags) is list and len(tags) <= 20 and all(
                valid_text(t, 60) and not any(c in t for c in ',\r\n') for t in tags))
        require(all(l['relation'] in ('supports', 'contradicts', 'supersedes', 'related', 'depends_on')
                    for l in links), 'IMPORT_RELATION_NOT_SUPPORTED')
        after = p.lstat()
        require((s.st_dev, s.st_ino) == (after.st_dev, after.st_ino) and
                before == hashlib.sha256(p.read_bytes()).hexdigest())
        result = {'ok': True, 'format': 'cosmos-local-import-v1', 'reader_pid': os.getpid(),
                  'source_sha256': before, 'rows': rows, 'links': links}
        raw = (json.dumps(result, ensure_ascii=False, allow_nan=False) + '\n').encode('utf-8')
        require(len(raw) <= 4 * 1024 * 1024)
        sys.stdout.buffer.write(raw)
        return 0
    except Exception as error:
        code = str(error) if isinstance(error, ImportRejected) else 'IMPORT_DATABASE_REJECTED'
        if code not in ('IMPORT_DATABASE_REJECTED', 'IMPORT_RELATION_NOT_SUPPORTED'):
            code = 'IMPORT_DATABASE_REJECTED'
        sys.stdout.buffer.write((json.dumps({'ok': False, 'code': code}) + '\n').encode('utf-8'))
        return 10


if __name__ == '__main__':
    raise SystemExit(main())
