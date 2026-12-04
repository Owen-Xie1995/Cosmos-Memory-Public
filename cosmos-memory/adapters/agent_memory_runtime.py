#!/usr/bin/env python3
"""Normal-runtime capability boundary around the unchanged frozen adapter.

reliable_r1 remains a failed, frozen research candidate. Normal Agent/Skill/
Desktop calls cannot enable it by choosing a store or adding request flags.
This is an application boundary, not an OS sandbox against local code changes.
"""
import argparse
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
DISABLED_STRATEGY='reliable_r1'
DISABLED_CODE='EXPERIMENTAL_RECALL_UNAVAILABLE_IN_RUNTIME'


def execute(database,project,request,*,expected_store_binding=None):
    # Reject before opening a store or reaching a Core dispatcher. This also
    # covers malformed mutation requests that attach this unsupported strategy.
    if type(request) is dict and request.get('strategy')==DISABLED_STRATEGY:
        mutation=request.get('action') in ('submit','apply','reject','save_draft')
        return {'ok':False,'code':DISABLED_CODE,'retry_automatically':False,
            'strategy':DISABLED_STRATEGY,'runtime_available':False,
            **({'write_outcome':'NOT_WRITTEN'} if mutation else {})}
    return _legacy.execute(database,project,request,expected_store_binding=expected_store_binding)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database',required=True)
    parser.add_argument('--project',required=True)
    args=parser.parse_args()
    try:
        raw=sys.stdin.buffer.read(MAX_INPUT+1)
        if len(raw)>MAX_INPUT:raise ClassificationError('INPUT_LIMIT')
        value=execute(args.database,args.project,strict_json(raw.decode('utf-8','strict')))
    except (ValueError,UnicodeError,RecursionError,ClassificationError):
        value={'ok':False,'code':'INVALID_BOUNDED_JSON_REQUEST','retry_automatically':False}
    _legacy._write_stdout(encoded(value)+'\n')
    return 0 if value['ok'] else 10


if __name__=='__main__':raise SystemExit(main())
