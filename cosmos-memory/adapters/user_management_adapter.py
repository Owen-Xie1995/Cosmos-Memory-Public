#!/usr/bin/env python3
"""Status bridge for the retained import pipeline, not synthetic reset access."""
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import user_recovery
def main():
    try:
        if len(sys.argv)!=2 or sys.argv[1]!='status':raise ValueError('USER_MAINTENANCE_USE_EXPLICIT_RECOVERY_TOOLS')
        raw=sys.stdin.buffer.read(65537)
        if len(raw)>65536:raise ValueError('INPUT_LIMIT')
        payload=json.loads(raw.decode('utf-8','strict'))
        if type(payload) is not dict or set(payload)!={'database'} or type(payload['database']) is not str:
            raise ValueError('INVALID_USER_STATUS_REQUEST')
        value=user_recovery.dispatch(payload['database'],{'action':'status'})
        value={**value,'enabled':False,'synthetic':False,'private_user_store':True,'synthetic_reset_available':False}
    except (OSError,ValueError,TypeError,UnicodeError,RecursionError) as exc:
        value={'ok':False,'code':str(exc) if str(exc).isupper() else 'USER_STATUS_STOPPED'}
    line=json.dumps(value,ensure_ascii=False)+'\n'
    if hasattr(sys.stdout,'buffer'):
        sys.stdout.buffer.write(line.encode('utf-8'));sys.stdout.buffer.flush()
    else:
        sys.stdout.write(line);sys.stdout.flush()
    return 0 if value.get('ok') else 10
if __name__=='__main__':raise SystemExit(main())
