#!/usr/bin/env python3
"""Pure formatting of one Cosmos MCP entry; never opens or writes files."""
import json
import re
import sys
import tomllib

NAME = 'cosmos_local11_synthetic'
LIMIT = 512 * 1024

def require(value, code):
    if not value:
        raise ValueError(code)

def strict_json(content):
    def pairs(items):
        value = {}
        for key, item in items:
            require(key not in value, 'CLIENT_CONFIG_DUPLICATE_KEY')
            value[key] = item
        return value
    return json.loads(content, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError('CLIENT_CONFIG_INVALID_NUMBER')))

def json_members(content, start):
    decoder = json.JSONDecoder()
    index = start + 1
    members = []
    while True:
        while content[index].isspace():
            index += 1
        if content[index] == '}':
            return members, index
        key, index = decoder.raw_decode(content, index)
        while content[index].isspace():
            index += 1
        require(content[index] == ':', 'CLIENT_CONFIG_INVALID')
        index += 1
        while content[index].isspace():
            index += 1
        value_start = index
        _, index = decoder.raw_decode(content, index)
        members.append((key, value_start, index))
        while content[index].isspace():
            index += 1
        if content[index] == '}':
            return members, index
        require(content[index] == ',', 'CLIENT_CONFIG_INVALID')
        index += 1

def insert_json_member(content, start, key, value, indent):
    members, closing = json_members(content, start)
    entry = json.dumps(key, ensure_ascii=False) + ': ' + json.dumps(value, ensure_ascii=False, indent=2)
    lines = entry.splitlines()
    entry = (' ' * indent) + ('\n' + ' ' * indent).join(lines)
    if members:
        at = members[-1][2]
        return content[:at] + ',\n' + entry + content[at:]
    return content[:start + 1] + '\n' + entry + '\n' + (' ' * max(0, indent - 2)) + content[start + 1:]

def remove_json_member(content, start, key):
    decoder = json.JSONDecoder()
    index = start + 1
    spans = []
    while True:
        while content[index].isspace():index += 1
        if content[index] == '}':break
        key_start = index
        name,index = decoder.raw_decode(content,index)
        while content[index].isspace():index += 1
        require(content[index] == ':','CLIENT_CONFIG_INVALID');index += 1
        while content[index].isspace():index += 1
        _,end = decoder.raw_decode(content,index)
        spans.append((name,key_start,end));index=end
        while content[index].isspace():index += 1
        if content[index] == '}':break
        require(content[index] == ',','CLIENT_CONFIG_INVALID');index += 1
    selected=next((i for i,item in enumerate(spans) if item[0]==key),None)
    require(selected is not None,'CLIENT_OWNED_ENTRY_NOT_FOUND')
    if selected+1 < len(spans):
        left,right=spans[selected][1],spans[selected+1][1]
    elif selected:
        left,right=spans[selected-1][2],spans[selected][2]
    else:
        left,right=spans[selected][1],spans[selected][2]
    return content[:left]+content[right:]


def remove_toml_entry(source, name, entry):
    # Only remove a canonical entry this product can itself generate. An
    # externally reformatted/extended table requires renewed manual review,
    # rather than guessing multiline TOML spans around unrelated settings.
    bodies=[]
    for key in (name,'"'+name+'"',"'"+name+"'"):
        body='[mcp_servers.'+key+']\ncommand = '+json.dumps(entry['command'],ensure_ascii=False)+'\nargs = '+json.dumps(entry['args'],ensure_ascii=False)+'\n'
        if source.count(body)==1:bodies.append(body)
    require(len(bodies)==1,'CLIENT_REVOKE_FORMAT_CHANGED_REVIEW_REQUIRED')
    return source.replace(bodies[0],'',1)

def prepare(request):
    require(type(request) is dict and request.get('client') in ('codex', 'claude'), 'CLIENT_INVALID')
    require(set(request) <= {'client','content','entry','server_name','operation'},'CLIENT_REQUEST_INVALID')
    name=request.get('server_name',NAME)
    require(type(name) is str and re.fullmatch(r'cosmos_[A-Za-z0-9_]{1,48}',name),'CLIENT_SERVER_NAME_INVALID')
    operation=request.get('operation','connect' if 'entry' in request else 'inspect')
    require(operation in ('inspect','connect','revoke'),'CLIENT_OPERATION_INVALID')
    content = request.get('content')
    require(content is None or (type(content) is str and len(content.encode()) <= LIMIT), 'CLIENT_CONFIG_LIMIT')
    source = content if content is not None else ('' if request['client'] == 'codex' else '{}\n')
    try:
        data = tomllib.loads(source) if request['client'] == 'codex' else strict_json(source)
    except (tomllib.TOMLDecodeError, json.JSONDecodeError):
        raise ValueError('CLIENT_CONFIG_PARSE_FAILED') from None
    require(type(data) is dict, 'CLIENT_CONFIG_OBJECT_REQUIRED')
    key = 'mcp_servers' if request['client'] == 'codex' else 'mcpServers'
    servers = data.get(key, {})
    require(type(servers) is dict and len(servers) <= 200, 'CLIENT_MCP_CONFIG_INVALID')
    current = servers.get(name)
    require(current is None or type(current) is dict,'CLIENT_OWNED_ENTRY_INVALID')
    if current is not None:
        require(type(current.get('command')) is str and bool(current['command']) and
                type(current.get('args')) is list and all(type(v) is str for v in current['args']),
                'CLIENT_OWNED_ENTRY_INVALID')
    metadata = {'server_names': list(servers), 'configured': current is not None,'server_name':name,'owned_entry_exact':current is None or set(current)=={'command','args'}}
    result = {'ok': True, 'code': 'CLIENT_CONFIG_INSPECTED', 'metadata': metadata}
    entry = request.get('entry')
    if operation == 'inspect':
        # Only the product-owned namespace is described. No unrelated settings,
        # environment values or credentials are returned by inspect.
        if type(current) is dict:
            result['owned_entry'] = {k: current[k] for k in ('command', 'args') if k in current}
        return result
    require(type(entry) is dict and set(entry) == {'command', 'args'} and
            type(entry['command']) is str and 0 < len(entry['command']) < 4096 and
            not re.search(r'[\x00-\x1f]', entry['command']) and
            type(entry['args']) is list and len(entry['args']) <= 16 and
            all(type(a) is str and len(a) < 4096 and not re.search(r'[\x00-\x1f]', a) for a in entry['args']),
            'CLIENT_ENTRY_INVALID')
    if operation=='revoke':
        if current is None:return {**result,'code':'CLIENT_ALREADY_REVOKED','unchanged':True,'proposed_content':source,'before_entry':None,'after_entry':None,'before_text':'','after_text':''}
        require(current==entry,'CLIENT_OWNED_ENTRY_CHANGED_REVIEW_REQUIRED')
        if request['client']=='codex':proposed=remove_toml_entry(source,name,entry)
        else:
            begin=next(i for i,c in enumerate(source) if not c.isspace())
            members,_=json_members(source,begin);own=next(m for m in members if m[0]==key)
            proposed=remove_json_member(source,own[1],name)
        expected={**data,key:{k:v for k,v in servers.items() if k!=name}}
        parsed=tomllib.loads(proposed) if request['client']=='codex' else strict_json(proposed)
        if request['client']=='codex' and not expected[key] and key not in parsed:expected.pop(key)
        require(parsed==expected,'CLIENT_FORMAT_VERIFY_FAILED')
        return {**result,'code':'CLIENT_REVOKE_FORMATTED','before_entry':entry,'after_entry':None,'before_text':json.dumps({key:{name:entry}},ensure_ascii=False,indent=2),'after_text':'移除 '+name+'；其他設定保留。','proposed_content':proposed,'unchanged':False}
    if current is not None:
        require(current == entry, 'CLIENT_NAMESPACE_ALREADY_EXISTS_RESTORE_FIRST')
        return {**result, 'code': 'CLIENT_ALREADY_CONFIGURED', 'unchanged': True,
                'proposed_content': source, 'before_entry': entry, 'after_entry': entry,
                'before_text': '', 'after_text': ''}
    if request['client'] == 'codex':
        # Appending a new, non-colliding table preserves every existing byte,
        # including comments and any unrelated credentials.
        after = ('\n' if source and not source.endswith('\n') else '') + '\n[' + key + '.' + name + ']\n'
        after += 'command = ' + json.dumps(entry['command'], ensure_ascii=False) + '\n'
        after += 'args = ' + json.dumps(entry['args'], ensure_ascii=False) + '\n'
        proposed = source + after
        require(tomllib.loads(proposed)[key][name] == entry, 'CLIENT_FORMAT_VERIFY_FAILED')
    else:
        begin = next(i for i, char in enumerate(source) if not char.isspace())
        members, _ = json_members(source, begin)
        own = next((m for m in members if m[0] == key), None)
        proposed = insert_json_member(source, own[1], name, entry, 4) if own else insert_json_member(source, begin, key, {name: entry}, 2)
        after = json.dumps({key: {name: entry}}, ensure_ascii=False, indent=2) + '\n'
        require(strict_json(proposed)[key][name] == entry, 'CLIENT_FORMAT_VERIFY_FAILED')
    return {**result, 'code': 'CLIENT_CONFIG_FORMATTED', 'before_entry': None,
            'after_entry': entry, 'before_text': '(尚未設定 ' + name + ')',
            'after_text': after, 'proposed_content': proposed, 'unchanged': False}

if __name__ == '__main__':
    try:
        raw = sys.stdin.buffer.read(LIMIT + 1)
        require(len(raw) <= LIMIT, 'CLIENT_CONFIG_LIMIT')
        value = prepare(strict_json(raw.decode('utf-8', 'strict')))
    except (ValueError, UnicodeError, RecursionError, TypeError, KeyError, IndexError) as error:
        value = {'ok': False, 'code': str(error) if str(error).startswith('CLIENT_') else 'CLIENT_FORMAT_FAILED'}
    line = json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n'
    if hasattr(sys.stdout, 'buffer'):
        sys.stdout.buffer.write(line.encode('utf-8'))
        sys.stdout.buffer.flush()
    else:
        sys.stdout.write(line)
        sys.stdout.flush()
