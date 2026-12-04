#!/usr/bin/env python3
"""Inspect only a user-selected registered private store; never initialize."""
import argparse,json,hashlib
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from user_store import inspect,safe_existing,MAX_DATABASE
def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--database',required=True);args=parser.parse_args()
    try:
        source=safe_existing(args.database);before=source.stat()
        if before.st_size>MAX_DATABASE:raise ValueError('USER_STORE_DATABASE_INVALID_OR_LIMIT')
        digest=hashlib.sha256(source.read_bytes()).hexdigest()
        value=inspect(args.database)
        if value.get('ok'):
            after=source.stat()
            from memory_store_lock import read_user_state
            current=read_user_state(source)
            if (before.st_dev,before.st_ino)!=(after.st_dev,after.st_ino) or digest!=hashlib.sha256(source.read_bytes()).hexdigest() or current.get('generation')!=value['generation'] or current.get('phase')!='READY':
                raise ValueError('USER_STORE_CHANGED_DURING_CHECK')
            value['sha256']=digest
    except (OSError,ValueError) as error:
        value={'ok':False,'code':getattr(error,'code',str(error) if str(error).isupper() else 'USER_STORE_CHECK_STOPPED')}
    if value.get('ok'):
        value={**value,'synthetic':False,'identity':str(value['identity']['device'])+':'+str(value['identity']['inode']),
            'projects':[{'name':p,'count':None} for p in value['projects']]}
    line=json.dumps(value,ensure_ascii=False)+'\n'
    if hasattr(sys.stdout,'buffer'):
        sys.stdout.buffer.write(line.encode('utf-8'));sys.stdout.buffer.flush()
    else:
        sys.stdout.write(line);sys.stdout.flush()
    return 0 if value.get('ok') else 10
if __name__=='__main__':raise SystemExit(main())
