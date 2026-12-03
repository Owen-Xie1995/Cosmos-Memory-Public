#!/usr/bin/env python3
"""Read metadata from an explicitly selected synthetic store; never initialize."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3

def inspect(database):
    p=Path(database)
    if not p.is_absolute() or any(x.is_symlink() for x in (p,*p.parents)):
        raise ValueError('STORE_PATH_ALIAS_REJECTED')
    marker=p.parent/'synthetic-origin-v1.json'
    if not marker.is_file() or marker.is_symlink() or marker.stat().st_size>4096:
        raise ValueError('SYNTHETIC_STORE_MARKER_REQUIRED')
    m=json.loads(marker.read_text())
    if m!={'format':'cosmos-synthetic-store-v1','database':p.name,'synthetic':True}:
        raise ValueError('SYNTHETIC_STORE_MARKER_INVALID')
    s=p.stat()
    if not p.is_file() or s.st_size>32*1024*1024 or s.st_uid!=os.getuid() or s.st_nlink!=1 or s.st_mode&0o077:
        raise ValueError('STORE_FILE_UNSAFE')
    if p.parent.stat().st_mode&0o077:
        raise ValueError('STORE_DIRECTORY_UNSAFE')
    if any(Path(str(p)+suffix).exists() or Path(str(p)+suffix).is_symlink() for suffix in ('-wal','-shm','-journal')):
        raise ValueError('STORE_RECOVERY_REQUIRED')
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
        result={'ok':False,'code':str(e) if isinstance(e,ValueError) else 'STORE_HEALTH_UNAVAILABLE'}
    print(json.dumps(result,ensure_ascii=False));raise SystemExit(0 if result['ok'] else 10)
