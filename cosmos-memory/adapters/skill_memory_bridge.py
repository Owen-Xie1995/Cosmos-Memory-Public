#!/usr/bin/env python3
"""U1 fixed synthetic CLI bridge. No Skill/Agent runtime or model permissions."""
from dataclasses import asdict
from datetime import datetime, timezone
import hashlib
import json
import os
import re
from pathlib import Path
import selectors
import signal
import sqlite3
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / 'cosmos-memory' / 'scripts'
sys.path.insert(0, str(SCRIPTS))
GALAXY = 'paperharbor-u1'
SCOPE = {'privacy': ['public'], 'statuses': ['confirmed']}
PERMISSIONS = dict.fromkeys(('runtime_release_allowed','model_use_allowed','network_send_allowed','can_answer','adoption_allowed'), False)
FORMAT = 'cosmos-skill-core-u1-v1'
MAX_OUTPUT = 1048576

class BridgeError(ValueError):
    def __init__(self, code): self.code = code; super().__init__(code)

def digest(data): return hashlib.sha256(data).hexdigest()
def json_bytes(value): return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',',':'), allow_nan=False)+'\n').encode()
def require(ok, code='INVALID_REQUEST'):
    if not ok: raise BridgeError(code)

def strict_json(raw):
    def pairs(items):
        result={}
        for k,v in items:
            require(k not in result, 'INVALID_JSON'); result[k]=v
        return result
    try: return json.loads(raw.decode('utf-8','strict'), object_pairs_hook=pairs,
                           parse_constant=lambda _: (_ for _ in ()).throw(BridgeError('INVALID_JSON')))
    except (UnicodeError, ValueError): raise BridgeError('INVALID_JSON') from None

def bounded(argv, payload=None, timeout=20):
    """Bounded fixed child. No shell, inherited credentials or unbounded output."""
    env={k:os.environ[k] for k in ('SYSTEMROOT','WINDIR','TMPDIR','TEMP','TMP') if k in os.environ}
    env.update({'PATH':os.path.dirname(sys.executable), 'PYTHONNOUSERSITE':'1','PYTHONDONTWRITEBYTECODE':'1','PYTHONIOENCODING':'utf-8'})
    p=subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env=env, cwd=ROOT, start_new_session=(os.name=='posix'), close_fds=True)
    start=time.monotonic(); out=bytearray(); err=bytearray(); sel=None
    try:
        p.stdin.write(payload or b''); p.stdin.close()
        sel=selectors.DefaultSelector(); sel.register(p.stdout,selectors.EVENT_READ,out); sel.register(p.stderr,selectors.EVENT_READ,err)
        while sel.get_map():
            require(time.monotonic()-start < timeout,'PROCESS_TIMEOUT')
            for key,_ in sel.select(.05):
                chunk=os.read(key.fileobj.fileno(),65536)
                if not chunk: sel.unregister(key.fileobj); continue
                key.data.extend(chunk)
                require(len(out)<=MAX_OUTPUT and len(err)<=65536,'OUTPUT_LIMIT')
        p.wait(timeout=max(.1,timeout-(time.monotonic()-start)))
    except BaseException:
        if p.poll() is None:
            try:
                if os.name=='posix': os.killpg(p.pid,signal.SIGTERM)
                else: p.terminate()
            except ProcessLookupError: pass
            try: p.wait(timeout=1)
            except subprocess.TimeoutExpired:
                try:
                    if os.name=='posix': os.killpg(p.pid,signal.SIGKILL)
                    else: p.kill()
                except ProcessLookupError: pass
                p.wait(timeout=2)
        raise
    finally:
        if sel is not None: sel.close()
        p.stdout.close(); p.stderr.close()
    return {'pid':p.pid,'exit_code':p.returncode,'elapsed_seconds':round(time.monotonic()-start,4),
            'reaped':p.poll() is not None,'stdout':bytes(out),'stderr':bytes(err)}

def worker(role, payload):
    raw=bounded([sys.executable,'-I','-S','-B',str(Path(__file__).resolve()),role],json_bytes(payload))
    require(raw['exit_code'] in (0,10),'CHILD_FAILED')
    value=strict_json(raw.pop('stdout')); raw.pop('stderr')
    return value,raw

def _path(database, initializing=False):
    require(type(database) is str and len(database)<4096)
    p=Path(database)
    require(p.is_absolute() and p.name=='memory.sqlite3','DATABASE_BINDING_MISMATCH')
    # Deliberate synthetic root only, never the Core default/private DB.
    require(not any(x.is_symlink() for x in (p,*p.parents)),'UNSAFE_PATH')
    marker=p.parent/'.cosmos-u1-synthetic'
    if initializing:
        require(not p.parent.exists(),'ALREADY_EXISTS')
    else:
        require(marker.is_file() and not marker.is_symlink(),'SYNTHETIC_MARKER_MISSING')
        require(marker.read_text(encoding='utf-8')=='cosmos-u1-synthetic-root-v1\n','DATABASE_BINDING_MISMATCH')
        require(p.is_file(),'DATABASE_MISSING')
    return p

def core(database, *args):
    raw=bounded([sys.executable,'-I','-S','-B',str(SCRIPTS/'cosmos.py'),'--db',str(database),*args])
    require(raw['exit_code']==0,'CORE_REJECTED')
    value=(strict_json(raw['stdout']) if args[0] in ('show','list','search') else raw['stdout'].decode('utf-8','strict'))
    return value, {k:v for k,v in raw.items() if k not in ('stdout','stderr')}

def _visible(database, mid):
    require(type(mid) is str and len(mid)==17 and mid.startswith('star-'),'INVALID_MEMORY_ID')
    data,_=core(database,'show','--id',mid); row=data['memory']
    require(row['galaxy']==GALAXY and row['privacy']=='public','SCOPE_MISMATCH')
    return row

def write(payload):
    require(type(payload) is dict and set(payload)=={'database','operation'})
    op=payload['operation']; require(type(op) is dict and 'action' in op)
    action=op['action']; p=_path(payload['database'], action=='initialize')
    result={'format':FORMAT,'ok':True,'code':'WRITE_COMPLETED','permissions':PERMISSIONS,'writer_pid':os.getpid()}
    if action=='initialize':
        require(set(op)=={'action'})
        p.parent.mkdir(mode=0o700,parents=True)
        (p.parent/'.cosmos-u1-synthetic').write_text('cosmos-u1-synthetic-root-v1\n',encoding='utf-8')
        data,proc=core(p,'init'); os.chmod(p,0o600)
        result.update(action=action,core_process=proc,last_write={'action':action,'status':'initialized'})
    elif action=='add':
        require(set(op)=={'action','title','content','source'})
        for k,limit in [('title',160),('content',1200),('source',240)]:
            require(type(op[k]) is str and 0<len(op[k].strip())<=limit and '\x00' not in op[k])
        require(op['source'].startswith('synthetic://paperharbor-u1/'),'SYNTHETIC_SOURCE_REQUIRED')
        data,proc=core(p,'add',f'--galaxy={GALAXY}','--kind=decision',f"--title={'paperharbor · '+op['title']}",
                       f"--content={'[SYNTHETIC DEMO] '+op['content']}",f"--source={op['source']}",'--privacy=public')
        require(re.fullmatch(r'star-[0-9a-f]{12} \(draft; approval required\)\n',data) is not None,'CORE_OUTPUT_INVALID')
        mid=data.split()[0]; row=_visible(p,mid); require(row['status']=='draft','DRAFT_REQUIRED')
        result.update(action=action,core_process=proc,last_write={'action':action,'memory_id':mid,'status':row['status'],'title':row['title']})
    elif action=='confirm':
        require(set(op)=={'action','memoryId'}); row=_visible(p,op['memoryId']); require(row['status']=='draft','DRAFT_REQUIRED')
        data,proc=core(p,'approve','--id',row['id']); saved=_visible(p,row['id'])
        result.update(action=action,core_process=proc,last_write={'action':action,'memory_id':row['id'],'status':saved['status'],'title':saved['title']})
    elif action=='relate':
        require(set(op)=={'action','fromId','toId'})
        a=_visible(p,op['fromId']); b=_visible(p,op['toId'])
        require(a['status']==b['status']=='confirmed' and a['id']!=b['id'],'CONFIRMED_ENDPOINTS_REQUIRED')
        data,proc=core(p,'relate','--from',a['id'],'--to',b['id'],'--relation','supersedes')
        result.update(action=action,core_process=proc,last_write={'action':action,'from_id':a['id'],'to_id':b['id'],'relation':'supersedes','status':'stored_unassessed'})
    else: raise BridgeError('UNKNOWN_ACTION')
    return result

def read(payload):
    require(type(payload) is dict and set(payload)=={'database','galaxy','scope','query','budget'})
    require(payload['galaxy']==GALAXY and payload['scope']==SCOPE,'SCOPE_MISMATCH')
    require(type(payload['query']) is str and 0<len(payload['query'])<=200)
    require(type(payload['budget']) is int and 1<=payload['budget']<=64000)
    p=_path(payload['database']); before=digest(p.read_bytes())
    import evidence_context as ec
    import evidence_context_builder as cb
    import review_policy as rp
    from vector_index import VectorIndex,IndexScope
    identity=p.stat(); binding=digest(str(p).encode())
    scope=rp.ReviewScope((GALAXY,),('public',),('confirmed',))
    request=ec.SnapshotQuery(rp.DatabaseBinding('synthetic-u1-'+binding[:16],'synthetic-u1'),scope,
        rp.ClaimSpec(payload['query'],(rp.ClaimDefinition('requested-context','Source supports the requested task context'),),
                     'current source capture; validity unassessed','synthetic project only'),
        datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),top_k=32,mode='lexical',
        graph_limits=ec.GraphLimits(128,256,16),capture_limits=ec.CaptureLimits(128,256,200000,1))
    index=VectorIndex(p,p.parent/'unused-index.sqlite3',IndexScope((GALAXY,),('public',),('confirmed',)))
    snap=ec.capture_snapshot(index,request); analysis=ec.analyze_snapshot(snap)
    delivery=cb.build_evidence_context(analysis,budget=payload['budget']); doc=cb.delivery_as_dict(delivery)
    selected=set(analysis.graph.memory_ids)
    # Only same captured authorized rows and graph; never independent export3d DB read.
    versions={v.memory_id:v.source_version for v in snap.versions}
    nodes=[dict(asdict(row),row_version=versions[row.id]) for row in snap.rows if row.id in selected]
    links=[asdict(link) for link in analysis.graph.links if link.relation=='supersedes']
    timeline=sorted([{'memory_id':r['id'],'time':r['created_at'],'event':'created'} for r in nodes]
                    +[{'memory_id':r['id'],'time':r['updated_at'],'event':'last_updated'} for r in nodes],key=lambda e:(e['time'],e['memory_id'],e['event']))
    require(before==digest(p.read_bytes()),'SOURCE_CHANGED_DURING_READ')
    return {'format':FORMAT,'ok':True,'code':'SNAPSHOT_READ','initialized':True,'reader_pid':os.getpid(),
        'database_identity':digest(f'{identity.st_dev}:{identity.st_ino}'.encode()),'source_sha256':before,
        'reader_input_fields':sorted(payload),'scope':{'galaxy':GALAXY,**SCOPE},'snapshot_id':snap.snapshot_id,
        'context_snapshot_id':doc['snapshot_id'],'graph_snapshot_id':snap.snapshot_id,'timeline_snapshot_id':snap.snapshot_id,
        'nodes':nodes,'links':links,'timeline':timeline,'graph_complete':analysis.graph.complete,
        'captured_row_ids':[r.id for r in snap.rows],
        'context':{'text':delivery.text,'characters':delivery.character_count,'budget':delivery.budget,
            'completeness':doc['delivery']['status'],'evidence_state':analysis.assessment.state,
            'can_answer':False,'policy_state':analysis.acceptance.receipt.state},
        'permissions':PERMISSIONS,'skill_runtime':'SKILL_RUNTIME_NOT_TESTED','model_continuation':'NOT_TESTED',
        'layout':'illustrative','relationship_assessment':'Unassessed','reader_read_only_unchanged':True}

def main():
    # Main cancellation raises into bounded(), which reaps its fixed Core child.
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(SystemExit(143)))
    try:
        require(len(sys.argv)==2 and sys.argv[1] in ('writer','reader'))
        raw=sys.stdin.buffer.read(65537); require(len(raw)<=65536,'INPUT_LIMIT')
        payload=strict_json(raw)
        value=(write if sys.argv[1]=='writer' else read)(payload)
        encoded=json_bytes(value); require(len(encoded)<=MAX_OUTPUT,'OUTPUT_LIMIT')
        sys.stdout.buffer.write(encoded); return 0
    except (BridgeError,OSError,ValueError,KeyError,sqlite3.Error,subprocess.SubprocessError) as exc:
        code=getattr(exc,'code','OPERATION_BLOCKED')
        sys.stdout.buffer.write(json_bytes({'format':FORMAT,'ok':False,'code':code,'permissions':PERMISSIONS})); return 10

if __name__=='__main__': raise SystemExit(main())
