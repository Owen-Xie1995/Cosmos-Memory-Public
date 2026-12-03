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
        payload=json.loads(raw)
        if set(payload)!={'database'}:raise ValueError('INVALID_USER_STATUS_REQUEST')
        value=user_recovery.dispatch(payload['database'],{'action':'status'})
        value={**value,'enabled':False,'synthetic':False,'private_user_store':True,'synthetic_reset_available':False}
    except (OSError,ValueError) as exc:value={'ok':False,'code':str(exc) if str(exc).isupper() else 'USER_STATUS_STOPPED'}
    print(json.dumps(value,ensure_ascii=False));return 0 if value.get('ok') else 10
if __name__=='__main__':raise SystemExit(main())
