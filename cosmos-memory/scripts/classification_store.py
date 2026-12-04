"""Core-owned, version-bound classification ledger shared by every client.

The ledger extends the same SQLite store. Clients submit data, never SQL. Saved
metadata and relations reuse Core FTS/audit semantics and remain unassessed.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import uuid

import cosmos as core
from evidence_adapter import memory_source_version, relation_source_version

FORMAT = 'cosmos-classification-v1'
REQUEST_REFERENCE_FORMAT = 'cosmos-classification-request-reference-v1'
NAMESPACE = 'local-memory'
ID = re.compile(r'^star-[0-9a-f]{12}$')
SHA = re.compile(r'^[0-9a-f]{64}$')
ENGINES = ('agent', 'local_model', 'rules', 'computer_use', 'user')

class ClassificationError(ValueError):
    pass

def require(condition, code):
    if not condition:
        raise ClassificationError(code)

def text(value, maximum=160, empty=False):
    return (type(value) is str and len(value) <= maximum and (empty or bool(value.strip()))
            and not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', value))

def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)

def stamp():
    return datetime.now(timezone.utc).isoformat(timespec='microseconds')

def checked_database(database):
    require(type(database) in (str, Path) or isinstance(database, Path), 'DATABASE_REQUIRED')
    path = Path(database)
    require(path.is_absolute() and not any(p.is_symlink() for p in (path, *path.parents)), 'EXPLICIT_DATABASE_REQUIRED')
    require(path.is_file() and path.stat().st_size <= 32*1024*1024, 'DATABASE_MISSING_OR_LIMIT')
    with path.open('rb') as stream:
        require(stream.read(16) == b'SQLite format 3\x00', 'DATABASE_INVALID')
    return path

def schema(con):
    # Do not executescript: callers hold BEGIN IMMEDIATE for request idempotency.
    con.execute('''CREATE TABLE IF NOT EXISTS classification_proposal (
      proposal_id TEXT PRIMARY KEY, project TEXT NOT NULL, memory_id TEXT NOT NULL
        REFERENCES memory(id) ON DELETE CASCADE, source_row_version TEXT NOT NULL,
      payload TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
      reviewed_at TEXT, reviewer TEXT, applied_row_version TEXT)''')
    con.execute('''CREATE TABLE IF NOT EXISTS classification_request (
      request_id TEXT PRIMARY KEY, digest TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL)''')
    con.execute('CREATE INDEX IF NOT EXISTS ix_classification_memory ON classification_proposal(memory_id,created_at)')
    # Early local.10 candidates cached full source-bearing responses. Replace
    # those caches with references inside this same Core transaction.
    for row in con.execute(
        'SELECT request_id,result FROM classification_request WHERE result NOT LIKE ?',
        ('%"' + REQUEST_REFERENCE_FORMAT + '"%',),
    ).fetchall():
        value=json.loads(row['result'])
        if value.get('format')!=REQUEST_REFERENCE_FORMAT:
            con.execute('UPDATE classification_request SET result=? WHERE request_id=?',
                        (encoded(request_reference(value)),row['request_id']))

def tables_exist(con):
    return bool(con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='classification_proposal'").fetchone())

@contextmanager
def connection(database, write=False):
    path = checked_database(database)
    # Opening an existing store never initializes a replacement or default DB.
    con = sqlite3.connect(path.as_uri() + ('?mode=rw' if write else '?mode=ro'), uri=True)
    try:
        con.row_factory = sqlite3.Row
        con.execute('PRAGMA busy_timeout=3000')
        con.execute('PRAGMA foreign_keys=ON')
        con.execute('PRAGMA trusted_schema=OFF')
        if write:
            con.execute('PRAGMA secure_delete=ON')
        require({'memory','link','audit'} <= {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}, 'CORE_SCHEMA_REQUIRED')
        con.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
        if write:
            schema(con)
        yield con
        if write:
            con.commit()
    except BaseException:
        try:
            con.rollback()
        except sqlite3.Error:
            pass
        raise
    finally:
        con.close()

def project_name(project):
    require(text(project,160), 'PROJECT_REQUIRED')
    return project

def raw_record(con, project, memory_id):
    require(type(memory_id) is str and ID.fullmatch(memory_id), 'INVALID_MEMORY_ID')
    row = con.execute("SELECT * FROM memory WHERE id=? AND galaxy=? AND status IN ('draft','confirmed') AND privacy IN ('public','internal','private')", (memory_id,project)).fetchone()
    require(row is not None, 'MEMORY_NOT_IN_SCOPE')
    return dict(row)

def version(row):
    return memory_source_version(NAMESPACE,row)

def proposal_row(row):
    result = json.loads(row['payload'])
    result.update({k:row[k] for k in ('proposal_id','project','status','created_at','reviewed_at','reviewer','applied_row_version')})
    return result

def payload_in_scope(con,project,payload):
    ids={payload['memory_id']}
    ids.update(e['memory_id'] for e in payload.get('evidence',[]))
    ids.update(r['to_id'] for r in payload.get('relations',[]))
    try:
        for mid in ids:
            raw_record(con,project,mid)
        return True
    except ClassificationError as exc:
        if str(exc)=='MEMORY_NOT_IN_SCOPE':return False
        raise

def record(con, raw):
    item = core.display(raw)
    item.update(memory_id=raw['id'], row_version=version(raw), classification=None, analysis=None)
    if tables_exist(con):
        saved = con.execute("SELECT * FROM classification_proposal WHERE memory_id=? AND project=? AND status='saved' ORDER BY reviewed_at DESC,proposal_id DESC LIMIT 1", (raw['id'], raw['galaxy'])).fetchone()
        if saved and payload_in_scope(con,raw['galaxy'],json.loads(saved['payload'])):
            item['analysis'] = proposal_row(saved)
            item['classification'] = item['analysis']['classification']
            item['analysis_current'] = item['analysis']['applied_row_version'] == item['row_version']
    item['manual_correction'] = 'classification:manual' in item['tags']
    if item['classification'] is None or not item.get('analysis_current',False):
        item['classification'] = {'kind':item['kind'],'tags':item['tags']}
        for tag in item['tags']:
            for key in ('domain','topic','subtopic'):
                if tag.startswith(key+':'):
                    item['classification'][key]=tag[len(key)+1:]
    return item

def proposal(con, project, proposal_id):
    require(text(proposal_id,80), 'INVALID_PROPOSAL_ID')
    row = con.execute('SELECT * FROM classification_proposal WHERE proposal_id=? AND project=?', (proposal_id,project)).fetchone() if tables_exist(con) else None
    require(row is not None, 'PROPOSAL_NOT_IN_SCOPE')
    # A legacy manual edit can move this memory into a different project. The
    # historical proposal must not disclose its source through the old scope.
    raw_record(con,project,row['memory_id'])
    require(payload_in_scope(con,project,json.loads(row['payload'])), 'PROPOSAL_EVIDENCE_NOT_IN_SCOPE')
    return row

def request_reference(value):
    require(type(value) is dict, 'REQUEST_LEDGER_RESULT_INVALID')
    if value.get('format')==REQUEST_REFERENCE_FORMAT:
        return value
    if value.get('code')=='DRAFT_SAVED':
        mid=value.get('receipt',{}).get('memory_id')
        require(type(mid) is str and ID.fullmatch(mid),'REQUEST_LEDGER_RESULT_INVALID')
        return {'format':REQUEST_REFERENCE_FORMAT,'action':'save_draft','memory_id':mid}
    if value.get('code')=='CLASSIFICATION_SUGGESTED':
        values=value.get('proposals')
        require(type(values) is list and 1<=len(values)<=20,'REQUEST_LEDGER_RESULT_INVALID')
        ids=[v.get('proposal_id') for v in values if type(v) is dict]
        require(len(ids)==len(values) and all(text(pid,80) for pid in ids),'REQUEST_LEDGER_RESULT_INVALID')
        return {'format':REQUEST_REFERENCE_FORMAT,'action':'submit','proposal_ids':ids}
    raise ClassificationError('REQUEST_LEDGER_RESULT_INVALID')

def replay_request(con,project,reference):
    require(type(reference) is dict and reference.get('format')==REQUEST_REFERENCE_FORMAT,'REQUEST_LEDGER_RESULT_INVALID')
    try:
        if reference.get('action')=='save_draft':
            item=record(con,raw_record(con,project,reference.get('memory_id')))
            return {'ok':True,'code':'DRAFT_SAVED','record':item,'receipt':{'memory_id':item['id'],'status':item['status']},'idempotent_replay':True}
        require(reference.get('action')=='submit' and type(reference.get('proposal_ids')) is list,'REQUEST_LEDGER_RESULT_INVALID')
        proposals=[proposal_row(proposal(con,project,pid)) for pid in reference['proposal_ids']]
        return {'ok':True,'code':'CLASSIFICATION_SUGGESTED','proposals':proposals,'idempotent_replay':True}
    except ClassificationError as exc:
        if str(exc) in ('MEMORY_NOT_IN_SCOPE','PROPOSAL_NOT_IN_SCOPE','PROPOSAL_EVIDENCE_NOT_IN_SCOPE'):
            raise ClassificationError('IDEMPOTENT_RESULT_REMOVED_OR_OUT_OF_SCOPE_NO_RETRY') from None
        raise

def compact_idempotency_ledger(database):
    """Explicit migration for an existing candidate; retain IDs/hashes only."""
    with connection(database,True):
        pass
    return {'ok':True,'code':'REQUEST_LEDGER_COMPACTED'}

def _request(con, project, action, request_id, payload, produce):
    require(text(request_id,128), 'REQUEST_ID_REQUIRED')
    key = hashlib.sha256(encoded([project,action,request_id]).encode()).hexdigest()
    digest = hashlib.sha256(encoded(payload).encode()).hexdigest()
    old = con.execute('SELECT digest,result FROM classification_request WHERE request_id=?',(key,)).fetchone()
    if old:
        require(old['digest'] == digest, 'REQUEST_ID_REUSED_WITH_DIFFERENT_CONTENT')
        return replay_request(con,project,json.loads(old['result']))
    require(con.execute('SELECT COUNT(*) FROM classification_request').fetchone()[0] < 10000, 'REQUEST_LEDGER_LIMIT')
    result = produce()
    con.execute('INSERT INTO classification_request VALUES(?,?,?,?)',(key,digest,encoded(request_reference(result)),stamp()))
    return result

def validate_classification(value):
    require(type(value) is dict and set(value) <= {'kind','domain','topic','subtopic','tags','summary','decisions','tasks'} and value.get('kind') in core.KINDS, 'CLASSIFICATION_INVALID')
    result = dict(value)
    for key in ('domain','topic','subtopic'):
        if key in result:
            require(text(result[key],50,empty=True) and not re.search(r'[,\r\n]',result[key]), 'CLASSIFICATION_CATEGORY_INVALID')
    if 'summary' in result:
        require(text(result['summary'],3000,empty=True),'SUMMARY_INVALID')
    for key in ('decisions','tasks'):
        if key in result:
            require(type(result[key]) is list and len(result[key]) <= 20 and all(text(v,1000) for v in result[key]), 'CLASSIFICATION_ITEMS_INVALID')
    tags = result.get('tags',[])
    require(type(tags) is list and len(tags) <= 15 and all(text(t,60) and not re.search(r'[,\r\n]',t) and not t.startswith('classification:') for t in tags), 'CLASSIFICATION_TAGS_INVALID')
    result['tags'] = sorted(set(tags))
    return result

def validate_proposal(con,project,value):
    require(type(value) is dict and {'memory_id','row_version','classification','evidence','analyzer'} <= set(value) <= {'memory_id','row_version','classification','evidence','analyzer','relations'}, 'PROPOSAL_INVALID')
    row = raw_record(con,project,value['memory_id'])
    require(value['row_version'] == version(row), 'SOURCE_CHANGED_REVIEW_AGAIN')
    result = dict(value)
    result['classification'] = validate_classification(value['classification'])
    analyzer = value['analyzer']
    require(type(analyzer) is dict and set(analyzer) <= {'engine','name','model','version','session'} and analyzer.get('engine') in ENGINES and text(analyzer.get('name'),160), 'ANALYZER_INVALID')
    require(all(text(v,200) for v in analyzer.values()),'ANALYZER_INVALID')
    evidence = value['evidence']
    require(type(evidence) is list and 1 <= len(evidence) <= 12, 'EVIDENCE_REQUIRED')
    primary = False
    for e in evidence:
        require(type(e) is dict and set(e)=={'memory_id','row_version','excerpt'} and text(e['excerpt'],2000), 'EVIDENCE_INVALID')
        source = raw_record(con,project,e['memory_id'])
        require(e['row_version']==version(source) and e['excerpt'] in source['content'], 'EVIDENCE_SOURCE_MISMATCH')
        primary |= e['memory_id']==row['id']
    require(primary, 'PRIMARY_SOURCE_EVIDENCE_REQUIRED')
    relations = value.get('relations',[])
    require(type(relations) is list and len(relations)<=8,'RELATION_LIMIT')
    for link in relations:
        require(type(link) is dict and {'to_id','to_row_version','relation'} <= set(link) <= {'to_id','to_row_version','relation','reason'} and link['relation'] in core.RELATIONS and link['to_id'] != row['id'], 'RELATION_INVALID')
        target = raw_record(con,project,link['to_id'])
        require(link['to_row_version']==version(target),'RELATION_SOURCE_CHANGED')
        if 'reason' in link:
            require(text(link['reason'],1000),'RELATION_REASON_INVALID')
        require(any(e['memory_id']==target['id'] for e in evidence),'RELATION_TARGET_EVIDENCE_REQUIRED')
    result.update(source=row['source'], source_created_at=row['created_at'], source_updated_at=row['updated_at'], relations=relations, format=FORMAT)
    return result

def submit(database,project,request):
    values = request.get('proposals')
    require(type(values) is list and 1<=len(values)<=20,'PROPOSAL_BATCH_LIMIT')
    with connection(database,True) as con:
        def create():
            require(con.execute('SELECT COUNT(*) FROM classification_proposal').fetchone()[0] + len(values) <= 20000,'PROPOSAL_LEDGER_LIMIT')
            checked = [validate_proposal(con,project,v) for v in values]
            result=[]
            for value in checked:
                pid='classification-'+uuid.uuid4().hex
                con.execute('INSERT INTO classification_proposal(proposal_id,project,memory_id,source_row_version,payload,status,created_at) VALUES(?,?,?,?,?,?,?)',(pid,project,value['memory_id'],value['row_version'],encoded(value),'suggested',stamp()))
                core.audit(con,'classification-suggest',value['memory_id'],{'proposal_id':pid,'analyzer':value['analyzer']})
                result.append(proposal_row(proposal(con,project,pid)))
            return {'ok':True,'code':'CLASSIFICATION_SUGGESTED','proposals':result}
        return _request(con,project,'submit',request.get('request_id'),values,create)

def apply(database,project,request,reject=False):
    require(text(request.get('reviewer'),160), 'REVIEWER_REQUIRED')
    with connection(database,True) as con:
        saved = proposal(con,project,request.get('proposal_id'))
        value = proposal_row(saved)
        if value['status'] in ('saved','rejected'):
            require(value['status']==('rejected' if reject else 'saved'),'PROPOSAL_ALREADY_REVIEWED')
            return {'ok':True,'code':'CLASSIFICATION_ALREADY_REVIEWED','idempotent_replay':True,'proposal':value,'receipt':{'proposal_id':value['proposal_id'],'memory_id':value['memory_id'],'row_version':value['applied_row_version'],'status':value['status']}}
        require(value['status']=='suggested','PROPOSAL_NOT_PENDING')
        current = raw_record(con,project,value['memory_id'])
        if reject:
            con.execute("UPDATE classification_proposal SET status='rejected',reviewed_at=?,reviewer=? WHERE proposal_id=?",(stamp(),request['reviewer'],value['proposal_id']))
        else:
            # Recheck all source records and both relation endpoints inside the
            # transaction. A stale/manual proposal remains visible for review.
            validate_proposal(con,project,{k:value[k] for k in ('memory_id','row_version','classification','evidence','analyzer','relations')})
            old_tags=json.loads(current['tags'])
            require('classification:manual' not in old_tags or value['analyzer']['engine']=='user','MANUAL_CLASSIFICATION_PROTECTED')
            c=value['classification']
            tags=[t for t in old_tags if not t.startswith(('domain:','topic:','subtopic:','classification:'))]
            tags += c.get('tags',[])
            tags += [k+':'+c[k] for k in ('domain','topic','subtopic') if c.get(k)]
            marker={'user':'manual','local_model':'local-model','agent':'agent','rules':'local-rule-v1','computer_use':'computer-use'}[value['analyzer']['engine']]
            tags=sorted(set(tags+['classification:'+marker]))
            require(len(tags)<=20,'SAVED_TAG_LIMIT')
            con.execute('UPDATE memory SET kind=?,tags=?,updated_at=? WHERE id=?',(c['kind'],json.dumps(tags,ensure_ascii=False),stamp(),current['id']))
            if core.fts_exists(con):
                con.execute('DELETE FROM memory_fts WHERE id=?',(current['id'],))
                core.fts_write(con,dict(core.require_memory(con,current['id'])))
            for link in value['relations']:
                con.execute('INSERT OR IGNORE INTO link(from_id,to_id,relation,created_at) VALUES(?,?,?,?)',(current['id'],link['to_id'],link['relation'],stamp()))
            after=raw_record(con,project,current['id'])
            con.execute("UPDATE classification_proposal SET status='saved',reviewed_at=?,reviewer=?,applied_row_version=? WHERE proposal_id=?",(stamp(),request['reviewer'],version(after),value['proposal_id']))
        core.audit(con,'classification-reject' if reject else 'classification-apply',current['id'],{'proposal_id':value['proposal_id'],'reviewer':request['reviewer'],'analyzer':value['analyzer'],'previous':{'kind':current['kind'],'tags':json.loads(current['tags'])}})
        reviewed=proposal_row(proposal(con,project,value['proposal_id']))
        item=record(con,raw_record(con,project,current['id']))
        return {'ok':True,'code':'CLASSIFICATION_REJECTED' if reject else 'CLASSIFICATION_SAVED','proposal':reviewed,'record':item,'receipt':{'proposal_id':value['proposal_id'],'memory_id':current['id'],'row_version':item['row_version'],'status':reviewed['status']}}

def filters_of(filters):
    require(type(filters) is dict and set(filters)<={'domain','topic','subtopic','tag'},'FILTER_INVALID')
    result=[]
    for k,v in filters.items():
        require(text(v,50) and not re.search(r'[,\r\n]',v),'FILTER_INVALID')
        result.append((k+':' if k!='tag' else '')+v)
    return result

def read(database,project,request):
    action=request['action']
    with connection(database) as con:
        if action=='show':
            return {'ok':True,'code':'MEMORY_READ','record':record(con,raw_record(con,project,request.get('memory_id')))}
        if action=='versions':
            mid=request.get('memory_id')
            raw_record(con,project,mid)
            links=[]
            truncated=False
            for link in con.execute("SELECT l.* FROM link l JOIN memory a ON a.id=l.from_id JOIN memory b ON b.id=l.to_id WHERE a.galaxy=? AND b.galaxy=? AND a.status IN ('draft','confirmed') AND b.status IN ('draft','confirmed') AND a.privacy IN ('public','internal','private') AND b.privacy IN ('public','internal','private') AND (l.from_id=? OR l.to_id=?) ORDER BY l.created_at,l.from_id,l.to_id LIMIT 101",(project,project,mid,mid)):
                if len(links)==100:
                    truncated=True
                    break
                a=raw_record(con,project,link['from_id']); b=raw_record(con,project,link['to_id'])
                item=dict(link); item.update(from_row_version=version(a),to_row_version=version(b),link_version=relation_source_version(NAMESPACE,dict(link),version(a),version(b)),status='saved',assessment='Unassessed')
                links.append(item)
            return {'ok':True,'code':'VERSION_RELATIONS_READ','memory_id':mid,'links':links,'limit':100,'truncated':truncated,'direction':'supersedes: newer -> older'}
        limit=request.get('limit',20)
        cursor=request.get('cursor',0)
        require(type(limit) is int and 1<=limit<=50 and type(cursor) is int and 0<=cursor<=2000,'READ_LIMIT_INVALID')
        filters=filters_of(request.get('filters',{}))
        query=request.get('query','')
        require(text(query,200,empty=True),'QUERY_INVALID')
        total=con.execute("SELECT COUNT(*) FROM memory WHERE galaxy=? AND status IN ('draft','confirmed')",(project,)).fetchone()[0]
        require(total<=2000,'PROJECT_SCAN_LIMIT')
        rows=[]
        iterator=core.iter_search(con,query,project) if query else core.iter_memories(con,project)
        for row in iterator:
            if row['status'] not in ('draft','confirmed') or row['privacy'] not in ('public','internal','private'):
                continue
            if all(t in json.loads(row['tags']) for t in filters):
                rows.append(dict(row))
        if action=='categories':
            counts={}
            for row in rows:
                for tag in json.loads(row['tags']):
                    if tag.startswith(('domain:','topic:','subtopic:')):
                        counts[tag]=counts.get(tag,0)+1
            return {'ok':True,'code':'CATEGORIES_READ','categories':[{'tag':k,'count':v} for k,v in sorted(counts.items())],'memory_count':len(rows)}
        records=[record(con,row) for row in rows[cursor:cursor+limit]]
        proposals=[]
        if tables_exist(con):
            proposals=[proposal_row(r) for r in con.execute("SELECT p.* FROM classification_proposal p JOIN memory m ON m.id=p.memory_id WHERE p.project=? AND m.galaxy=? AND m.status IN ('draft','confirmed') AND m.privacy IN ('public','internal','private') ORDER BY p.created_at DESC,p.proposal_id DESC LIMIT 50",(project,project)) if payload_in_scope(con,project,json.loads(r['payload']))]
        result={'ok':True,'code':'MEMORIES_READ','records':records,'proposals':proposals,'next_cursor':cursor+limit if len(rows)>cursor+limit else None,'matched_count':len(rows),'scope':{'project':project},'format':FORMAT}
        if action=='recall':
            budget=request.get('budget',6000)
            require(type(budget) is int and 1000<=budget<=64000,'BUDGET_INVALID')
            result['proposals']=[]
            result['budget']=budget
            result['delivery']='bounded lexical recall; classifications and content unassessed'
            candidate_count=len(records)
            result['truncated']=False
            result['characters']=0
            while True:
                result['truncated']=len(result['records'])<candidate_count or result['next_cursor'] is not None
                result['next_cursor']=cursor+len(result['records']) if cursor+len(result['records'])<len(rows) else None
                # Include the character count field in its own exact fixed point.
                for _ in range(8):
                    size=len(encoded(result))
                    if result['characters']==size:break
                    result['characters']=size
                if len(encoded(result))<=budget:break
                require(bool(result['records']),'BUDGET_TOO_SMALL')
                result['records'].pop()
        return result

def save_draft(database,project,request):
    payload=request.get('memory')
    require(type(payload) is dict and {'title','content','source'}<=set(payload)<={'title','content','source','kind','tags'},'DRAFT_INVALID')
    for field,maximum in (('title',160),('content',20000),('source',1000)):
        require(text(payload[field],maximum),'DRAFT_INVALID')
    kind=payload.get('kind','fact')
    require(kind in core.KINDS,'DRAFT_KIND_INVALID')
    tags=validate_classification({'kind':kind,'tags':payload.get('tags',[])})['tags']
    with connection(database,True) as con:
        def create():
            require(con.execute('SELECT COUNT(*) FROM memory').fetchone()[0]<2000,'MEMORY_CAPACITY_LIMIT')
            mid='star-'+uuid.uuid4().hex[:12]; at=stamp()
            con.execute('INSERT INTO memory VALUES(?,?,?,?,?,?,?,?,?,?,?)',(mid,project,kind,payload['title'],payload['content'],payload['source'],'draft','private',json.dumps(tags,ensure_ascii=False),at,at))
            core.fts_write(con,dict(core.require_memory(con,mid)))
            core.audit(con,'add-draft',mid,{'galaxy':project,'privacy':'private','client':'shared-memory'})
            return {'ok':True,'code':'DRAFT_SAVED','record':record(con,raw_record(con,project,mid)),'receipt':{'memory_id':mid,'status':'draft'}}
        return _request(con,project,'save_draft',request.get('request_id'),payload,create)

def dispatch(database,project,request):
    project=project_name(project)
    require(type(request) is dict and text(request.get('action'),30),'ACTION_REQUIRED')
    action=request['action']
    if 'strategy' in request or 'version_scope' in request or 'relationship_scope' in request:
        if action in ('search','recall') and request.get('strategy')=='reliable_r1':
            from reliable_recall_r1 import recall as reliable_recall
            return reliable_recall(database,project,request)
        require(action in ('search','recall') and request.get('strategy')=='product_v1','PRODUCT_RECALL_STRATEGY_INVALID')
        from product_recall import recall as product_recall
        return product_recall(database,project,request)
    if action=='submit':return submit(database,project,request)
    if action in ('apply','reject'):return apply(database,project,request,reject=action=='reject')
    if action=='save_draft':return save_draft(database,project,request)
    if action=='status':
        with connection(database) as con:
            count=con.execute('SELECT COUNT(*) FROM memory WHERE galaxy=?',(project,)).fetchone()[0]
        return {'ok':True,'code':'SHARED_MEMORY_READY','format':FORMAT,'project':project,'memory_count':count,'analysis_engines':list(ENGINES),'model_required':False,'max_batch':20,'native_agent_connection':'caller_owned_session','manual_corrections_protected':True}
    require(action in ('list','show','search','recall','categories','versions'),'ACTION_UNSUPPORTED')
    return read(database,project,request)
