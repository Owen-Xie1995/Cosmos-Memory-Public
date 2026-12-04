#!/usr/bin/env python3
"""Read metadata from an explicitly selected synthetic store; never initialize."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys

def inspect(database):
    p=Path(database)
    if not p.is_absolute() or '..' in p.parts or any(x.is_symlink() for x in (p,*p.parents)):
        raise ValueError('STORE_PATH_ALIAS_REJECTED')
    marker=p.parent/'synthetic-origin-v1.json'
    if not marker.is_file() or marker.is_symlink() or marker.stat().st_size>4096:
        raise ValueError('SYNTHETIC_STORE_MARKER_REQUIRED')
    m=json.loads(marker.read_text(encoding='utf-8'))
    if m!={'format':'cosmos-synthetic-store-v1','database':p.name,'synthetic':True}:
        raise ValueError('SYNTHETIC_STORE_MARKER_INVALID')
    if not p.is_file():
        raise ValueError('STORE_FILE_UNSAFE')
    s=p.lstat()
    if s.st_size<100 or s.st_size>32*1024*1024 or s.st_uid!=os.getuid() or s.st_nlink!=1 or s.st_mode&0o077:
        raise ValueError('STORE_FILE_UNSAFE')
    if p.parent.stat().st_mode&0o077:
        raise ValueError('STORE_DIRECTORY_UNSAFE')
    if any(Path(str(p)+suffix).exists() or Path(str(p)+suffix).is_symlink() for suffix in ('-wal','-shm','-journal')):
        raise ValueError('STORE_RECOVERY_REQUIRED')
    with p.open('rb') as header_stream:
        header=header_stream.read(100)
    if len(header)!=100 or header[:16]!=b'SQLite format 3\x00' or header[18:20]!=b'\x01\x01':
        raise ValueError('STORE_INTEGRITY_FAILED')
    before=hashlib.sha256(p.read_bytes()).hexdigest()
    con=sqlite3.connect(p.as_uri()+'?mode=ro',uri=True,timeout=2)
    try:
        con.execute('PRAGMA query_only=ON');con.execute('PRAGMA trusted_schema=OFF')
        con.execute('BEGIN')
        if con.execute('PRAGMA quick_check').fetchall()!=[('ok',)]:raise ValueError('STORE_INTEGRITY_FAILED')
        cols={row[1] for row in con.execute('PRAGMA table_info(memory)')}
        if not {'id','galaxy','kind','title','content','source','tags','status','privacy'}<=cols:
            raise ValueError('CORE_SCHEMA_REQUIRED')
        counts={'memories':con.execute('SELECT COUNT(*) FROM memory').fetchone()[0],
                'projects':con.execute('SELECT COUNT(DISTINCT galaxy) FROM memory').fetchone()[0],
                'relations':con.execute('SELECT COUNT(*) FROM link').fetchone()[0]}
        if counts['memories']>2000 or counts['projects']>100:raise ValueError('STORE_SELECTION_LIMIT')
        projects=[{'name':name,'count':count} for name,count in con.execute('SELECT galaxy,COUNT(*) FROM memory GROUP BY galaxy ORDER BY galaxy')]
    finally:con.close()
    after=p.stat()
    if before!=hashlib.sha256(p.read_bytes()).hexdigest() or (s.st_dev,s.st_ino)!=(after.st_dev,after.st_ino):
        raise ValueError('STORE_CHANGED_DURING_CHECK')
    return {'ok':True,'code':'SYNTHETIC_STORE_HEALTHY','database':str(p),'synthetic':True,
            'counts':counts,'projects':projects,'sha256':before,'identity':str(s.st_dev)+':'+str(s.st_ino)}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--database',required=True)
    args=parser.parse_args()
    try:result=inspect(args.database)
    except (ValueError,OSError,sqlite3.Error) as e:
        code=str(e) if isinstance(e,ValueError) and str(e).isupper() else 'STORE_HEALTH_UNAVAILABLE'
        result={'ok':False,'code':code}
    line=json.dumps(result,ensure_ascii=False)+'\n'
    if hasattr(sys.stdout,'buffer'):
        sys.stdout.buffer.write(line.encode('utf-8'));sys.stdout.buffer.flush()
    else:
        sys.stdout.write(line);sys.stdout.flush()
    raise SystemExit(0 if result['ok'] else 10)
