#!/usr/bin/env python3
"""Product capability boundary for the shared Agent, Skill and Desktop adapter.

Scoped current_v2 recall and explicit product_v1 are available in normal runtime.
Research strategies are refused before the adapter opens the store.
"""
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
# Hold the original module before a Skill launcher replaces its import alias.
import agent_memory as _legacy

MAX_INPUT=_legacy.MAX_INPUT
MAX_OUTPUT=_legacy.MAX_OUTPUT
strict_json=_legacy.strict_json
encoded=_legacy.encoded
ClassificationError=_legacy.ClassificationError
DISABLED_STRATEGIES=frozenset(('reliable_r1','evidence_retrieval_v1'))
DISABLED_CODE='EXPERIMENTAL_RECALL_UNAVAILABLE_IN_RUNTIME'


def execute(database,project,request,*,expected_store_binding=None,preflight=None):
    # Reject before opening a store or reaching a Core dispatcher. This also
    # covers malformed mutation requests that attach an unsupported strategy.
    strategy=request.get('strategy') if type(request) is dict else None
    if type(strategy) is str and strategy in DISABLED_STRATEGIES:
        mutation=request.get('action') in ('submit','apply','reject','save_draft')
        return {'ok':False,'code':DISABLED_CODE,'retry_automatically':False,
            'strategy':strategy,'runtime_available':False,
            **({'write_outcome':'NOT_WRITTEN'} if mutation else {})}
    return _legacy.execute(database,project,request,expected_store_binding=expected_store_binding,preflight=preflight)


def main():
    args=_legacy.parse_scope(__doc__)
    try:
        raw=sys.stdin.buffer.read(MAX_INPUT+1)
        if len(raw)>MAX_INPUT:raise ClassificationError('INPUT_LIMIT')
        value=execute(args.database,args.project,strict_json(raw.decode('utf-8','strict')))
    except (ValueError,UnicodeError,RecursionError,ClassificationError):
        value={'ok':False,'code':'INVALID_BOUNDED_JSON_REQUEST','retry_automatically':False}
    _legacy._write_stdout(encoded(value)+'\n')
    return 0 if value['ok'] else 10


if __name__=='__main__':raise SystemExit(main())
