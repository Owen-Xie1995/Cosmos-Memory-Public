#!/usr/bin/env python3
"""Bounded JSON adapter; all mutations delegated to the shared Cosmos Core."""
import argparse
import json
from pathlib import Path
import sqlite3
import sys

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'scripts'))
sys.path.insert(0,str(HERE))
from classification_store import dispatch, ClassificationError, encoded
from cosmos import ScopeArgument
from memory_store_lock import store_lease, validate_user_binding, environment_user_binding, USER_FORMAT
MAX_INPUT=512*1024
MAX_OUTPUT=2*1024*1024

def strict_json(raw):
    def pairs(items):
        value={}
        for key,item in items:
            if key in value:raise ClassificationError('DUPLICATE_JSON_KEY')
            value[key]=item
        return value
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=lambda _: (_ for _ in ()).throw(ClassificationError('INVALID_JSON_NUMBER')))

def execute(database,project,request,*,expected_store_binding=None,preflight=None):
    mutation=type(request) is dict and request.get('action') in ('submit','apply','reject','save_draft')
    attempted=False
    completed=False
    try:
        clean=dict(request) if type(request) is dict else request
        supplied=clean.pop('store_binding',None) if type(clean) is dict else None
        supplied=validate_user_binding(supplied) if supplied is not None else None
        pinned=validate_user_binding(expected_store_binding) if expected_store_binding is not None else None
        if pinned and supplied and pinned!=supplied:
            raise ClassificationError('USER_STORE_BINDING_STALE')
        environment=environment_user_binding()
        expected=pinned or supplied or environment
        read_only = type(clean) is dict and clean.get('action') in (
            'status', 'list', 'show', 'search', 'recall', 'categories', 'versions')
        with store_lease(database, expected_binding=expected, read_only=read_only) as state:
            user=type(state) is dict and state.get('format')==USER_FORMAT
            # The token proves freshness/scope, never user approval. A new
            # standalone process cannot silently bless a pre-restore batch.
            if user and mutation and expected is None:
                raise ClassificationError('USER_STORE_BINDING_REQUIRED_READ_FIRST')
            binding={'store_id':state['store_id'],'generation':state['generation']} if user else None
            # The Skill performs its extra SQLite integrity check only once
            # the coordinator has validated and pinned the selected store.
            if preflight is not None:
                preflight(Path(database))
            attempted=True
            value=dispatch(database,project,clean,store_binding=binding)
            completed=True
            if user:
                value={**value,'store_binding':binding}
                if mutation:
                    value['write_outcome']='SUCCEEDED'
                elif clean.get('action')=='recall' and 'characters' in value:
                    # Account for the real scope metadata in the same bounded
                    # envelope. Never silently exceed a caller's context cap.
                    for _ in range(8):
                        size=len(encoded(value))
                        if value['characters']==size:break
                        value['characters']=size
                    budget_limit=clean.get('budget',6000)
                    if type(budget_limit) is int and len(encoded(value))>budget_limit:
                        raise ClassificationError('USER_STORE_CONTEXT_BUDGET_NEEDS_MORE_ROOM')
        if len(encoded(value).encode('utf-8'))>MAX_OUTPUT:
            raise ClassificationError('OUTPUT_LIMIT_NO_RETRY')
        return value
    except (ClassificationError,ValueError,TypeError,OSError,sqlite3.Error) as exc:
        code=str(exc) if isinstance(exc,ClassificationError) else getattr(exc,'code','SHARED_MEMORY_OPERATION_FAILED_NO_RETRY')
        # Known Core validation failures roll back their transaction. Unexpected
        # errors after a mutation began, including lease cleanup or response
        # serialization after commit, cannot prove that nothing was saved.
        unknown=mutation and (completed or attempted and not isinstance(exc,ClassificationError))
        return {'ok':False,'code':code,'retry_automatically':False,
                **({'write_outcome':'UNKNOWN','may_have_committed':True} if unknown else
                   {'write_outcome':'NOT_WRITTEN'} if mutation else {}),
                **({'requires_scope_readback':True} if code.startswith('USER_STORE_BINDING_') else {})}

def _write_stdout(line):
    if hasattr(sys.stdout,'buffer'):
        sys.stdout.buffer.write(line.encode('utf-8'))
        sys.stdout.buffer.flush()
    else:
        sys.stdout.write(line)
        sys.stdout.flush()

def parse_scope(description):
    parser=argparse.ArgumentParser(description=description,allow_abbrev=False)
    parser.add_argument('--database',required=True,action=ScopeArgument)
    parser.add_argument('--project',required=True,action=ScopeArgument)
    return parser.parse_args()

def main():
    args=parse_scope(__doc__)
    try:
        raw=sys.stdin.buffer.read(MAX_INPUT+1)
        if len(raw)>MAX_INPUT:raise ClassificationError('INPUT_LIMIT')
        request=strict_json(raw.decode('utf-8','strict'))
        value=execute(args.database,args.project,request)
    except (ValueError,UnicodeError,RecursionError,ClassificationError):
        value={'ok':False,'code':'INVALID_BOUNDED_JSON_REQUEST','retry_automatically':False}
    _write_stdout(encoded(value)+'\n')
    return 0 if value['ok'] else 10

if __name__=='__main__':raise SystemExit(main())
