#!/usr/bin/env python3
"""Normal stdio MCP entry; failed reliable_r1 is not a runtime capability.

The original mcp_server.py remains byte-identical for frozen research replay.
Normal connections use this entry, with the same Core and scope protections.
"""
import argparse
import copy
import json
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
import mcp_server as _frozen
from agent_memory_runtime import execute,strict_json,MAX_INPUT,MAX_OUTPUT

SUPPORTED_PROTOCOL_VERSIONS=_frozen.SUPPORTED_PROTOCOL_VERSIONS
TOOLS=[]
for name,action,description,original_schema in _frozen.TOOLS:
    schema=copy.deepcopy(original_schema)
    strategy=schema.get('properties',{}).get('strategy')
    if strategy:
        strategy['enum']=[s for s in strategy['enum'] if s!='reliable_r1']
    if action=='search':
        description='Bounded Core lexical search within the configured project. product_v1 remains an explicit unassessed candidate; reliable_r1 is unavailable in normal runtime.'
    elif action=='recall':
        description='Bounded whole saved source records using lexical by default, or explicit unassessed product_v1. reliable_r1 and its short-excerpt format are unavailable in normal runtime. Draft is not confirmed truth.'
    TOOLS.append((name,action,description,schema))
BY_NAME={name:(action,schema) for name,action,_,schema in TOOLS}


def handle(database,project,message,*,expected_store_binding=None):
    valid=type(message) is dict and message.get('jsonrpc')=='2.0'
    method=message.get('method') if valid else None
    respond=valid and 'id' in message
    def result(value):return {'jsonrpc':'2.0','id':message['id'],'result':value} if respond else None
    def error(code,detail):return {'jsonrpc':'2.0','id':message['id'],'error':{'code':code,'message':detail}} if respond else None
    if method=='tools/list':
        return result({'tools':[{'name':name,'description':description,'inputSchema':schema,
            'annotations':{'readOnlyHint':action in ('status','list','show','search','recall','categories','versions'),
                'destructiveHint':False,'idempotentHint':True,'openWorldHint':False}}
            for name,action,description,schema in TOOLS]})
    if method=='tools/call':
        params=message.get('params',{})
        if type(params) is not dict:return error(-32602,'Invalid tool parameters')
        name=params.get('name')
        if name not in BY_NAME:return error(-32602,'Unknown tool')
        action,schema=BY_NAME[name]
        arguments=params.get('arguments',{})
        if type(arguments) is not dict or not set(schema['required'])<=set(arguments) or not set(arguments)<=set(schema['properties']):
            return error(-32602,'Tool arguments do not match schema')
        if action=='apply' and arguments.get('approved') is not True:return error(-32602,'Explicit approval required')
        request={k:v for k,v in arguments.items() if k!='approved'}
        request['action']=action
        # A hidden schema enum is not the enforcement boundary: even a raw
        # JSON client supplying reliable_r1 reaches the explicit runtime gate.
        value=execute(database,project,request,expected_store_binding=expected_store_binding)
        return result({'content':[{'type':'text','text':json.dumps(value,ensure_ascii=False,separators=(',',':'))}],
            'isError':not value['ok']})
    response=_frozen.handle(database,project,message,expected_store_binding=expected_store_binding)
    if method=='initialize' and response and 'result' in response:
        response['result']['serverInfo']['version']='0.3.0-local.13-r1-runtime'
        response['result']['instructions']+=' Normal runtime does not expose reliable_r1. Frozen research entry points are not normal client configuration and confer no permission to use private data.'
    return response


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database',required=True)
    parser.add_argument('--project',required=True)
    args=parser.parse_args()
    sys.stderr.write('Cosmos MCP runtime lifecycle: checking selected store\n');sys.stderr.flush()
    ready=execute(args.database,args.project,{'action':'status'})
    if not ready['ok']:
        sys.stderr.write('Cosmos MCP runtime startup blocked: '+ready['code']+'\n')
        return 10
    pinned_binding=ready.get('store_binding')
    initialized=False
    while True:
        raw=sys.stdin.buffer.readline(MAX_INPUT+1)
        if not raw:break
        if len(raw)>MAX_INPUT:
            sys.stderr.write('Cosmos MCP input limit; connection closed without retry.\n');return 10
        try:
            value=strict_json(raw)
            if type(value) is not dict:
                response={'jsonrpc':'2.0','id':None,'error':{'code':-32600,'message':'Batch and non-object requests unsupported'}}
            elif not initialized and value.get('method') not in ('initialize','ping','server/discover') and not str(value.get('method','')).startswith('notifications/'):
                response={'jsonrpc':'2.0','id':value.get('id'),'error':{'code':-32002,'message':'Initialize first'}}
            else:
                response=handle(args.database,args.project,value,expected_store_binding=pinned_binding)
                if value.get('method')=='initialize' and response and 'result' in response:
                    initialized=True
                    sys.stderr.write('Cosmos MCP runtime lifecycle: initialized\n');sys.stderr.flush()
        except (ValueError,TypeError,KeyError):
            response={'jsonrpc':'2.0','id':None,'error':{'code':-32700,'message':'Parse error'}}
        if response is not None:
            output=json.dumps(response,ensure_ascii=False,separators=(',',':'))+'\n'
            if len(output.encode())>MAX_OUTPUT:
                params=value.get('params',{}) if type(value) is dict else {}
                named=BY_NAME.get(params.get('name')) if type(params) is dict else None
                mutation=value.get('method')=='tools/call' and named and named[0] in ('submit','apply','reject','save_draft')
                if mutation:
                    stopped={'ok':False,'code':'MCP_RESPONSE_LIMIT_NO_RETRY','write_outcome':'UNKNOWN',
                        'may_have_committed':True,'retry_automatically':False}
                    output=json.dumps({'jsonrpc':'2.0','id':value.get('id'),'result':{
                        'content':[{'type':'text','text':json.dumps(stopped,separators=(',',':'))}],'isError':True}})+'\n'
                else:
                    output=json.dumps({'jsonrpc':'2.0','id':value.get('id'),'error':{
                        'code':-32000,'message':'Output limit; narrow query. No mutation was requested.'}})+'\n'
            sys.stdout.write(output);sys.stdout.flush()
    return 0


if __name__=='__main__':raise SystemExit(main())
