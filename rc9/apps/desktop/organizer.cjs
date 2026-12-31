'use strict';
// Structured boundary shared by the GUI, an authorized Computer Use session and
// native local providers. All authoritative writes go through the Core adapter.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {projectArgs}=require('./client_connections.cjs');
const ID=/^star-[0-9a-f]{12}$/;
const QUERY_FORBIDDEN_RE=/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u;
const TOPIC_HINT_FORBIDDEN_RE=/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u;
const pageTokenValid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function validPageClues({detail_status,records,next_page_token,next_cursor}){
 if(next_page_token!==undefined&&(next_cursor===null||!pageTokenValid(next_page_token)))return false;
 for(const row of records){
  if(!Object.hasOwn(row,'detail_span'))continue;
  const span=row.detail_span;
  if(row.detail_match!==true||typeof row.content!=='string'||!Array.isArray(span)||span.length!==2||
     !span.every(Number.isSafeInteger)||span[0]<0||span[1]<=span[0]||span[1]-span[0]>240)return false;
  const text=Array.from(row.content);
  if(span[1]>text.length||!text.slice(...span).join('').trim())return false;
 }
 if(detail_status===undefined)return records.every(row=>row.detail_match===undefined);
 if(!records.every(row=>typeof row.detail_match==='boolean'))return false;
 return detail_status===(records.some(row=>row.detail_match)?'possible_match':'related_only');
}
const fail=code=>{throw Error(code);};
function createOrganizer({python,adapter,database,workspace,appName='Cosmos Memory local.11',providers,storeBinding=null,guard=()=>{},onChange=()=>{},onUnknown=()=>{},canWrite=()=>true,invoke}={}){
 let busy=false,blocked=false,computerScope=null,paused=false,modelAbort=null;
 const validProject=project=>typeof project==='string'&&project.trim()&&project.length<=160;
 async function worker(project,payload){
  if(!validProject(project))return {ok:false,code:'EXPLICIT_PROJECT_REQUIRED'};
  if(storeBinding)payload={...payload,store_binding:storeBinding};
  guard(['submit','apply','reject'].includes(payload.action));
  if(invoke)return invoke(project,payload);
  return new Promise(resolve=>{
   const proc=spawn(python,['-S','-B',adapter,'--database',database,'--project='+project],{cwd:workspace,env:{PATH:process.env.PATH||'/usr/bin:/bin',LANG:'en_US.UTF-8',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'},stdio:['pipe','pipe','pipe'],shell:false});
   const output=[];let bytes=0,done=false,timedOut=false;const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value);};
   const timer=setTimeout(()=>{timedOut=true;proc.kill('SIGKILL');},20000);
   proc.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024){timedOut=true;proc.kill('SIGKILL');}else output.push(chunk);});
   proc.stderr.on('data',()=>{});proc.on('error',()=>finish({ok:false,code:'ORGANIZER_ADAPTER_UNAVAILABLE'}));
   proc.on('close',()=>{if(timedOut)return finish({ok:false,code:'ORGANIZER_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'});try{finish(JSON.parse(Buffer.concat(output).toString('utf8')));}catch{finish({ok:false,code:'ORGANIZER_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'});}});
   proc.stdin.on('error',()=>{});proc.stdin.end(JSON.stringify(payload));
  });
 }
 function unknown(result){if(result?.write_outcome==='UNKNOWN'||result?.code==='ORGANIZER_OUTCOME_UNKNOWN'){blocked=true;onUnknown();}return result;}
 function writable(){if(blocked)fail('ORGANIZER_OUTCOME_UNKNOWN');if(paused)fail('ORGANIZER_PAUSED');if(!canWrite())fail('BUSY');}
 async function recallProject(request,snapshot){
  const invalid={ok:false,code:'INVALID_RECALL_REQUEST'};
  if(!request||typeof request!=='object'||Array.isArray(request)||
     Object.keys(request).some(k=>!['project','snapshotId','handoff','query','cursor','topicHint','pageToken'].includes(k)))return invalid;
  const {project,snapshotId,handoff,query,cursor=0,topicHint,pageToken}=request;
  if(!validProject(project)||!Number.isInteger(cursor)||cursor<0||cursor>2000)return invalid;
  if(handoff===true){
   if(query!==undefined)return invalid;
  }else{
   if(handoff!==undefined)return invalid;
   if(typeof query!=='string'||query.length>400||!query.trim()||[...query].length>200||
      QUERY_FORBIDDEN_RE.test(query))return {ok:false,code:'QUERY_INVALID'};
  }
  if(Object.hasOwn(request,'topicHint')&&(handoff||ID.test(query.trim().toLowerCase())||
     typeof topicHint!=='string'||topicHint.length>240||!topicHint.trim()||[...topicHint].length>120||
     TOPIC_HINT_FORBIDDEN_RE.test(topicHint)))return {ok:false,code:'TOPIC_HINT_INVALID'};
  if(Object.hasOwn(request,'pageToken')&&(!cursor||!pageTokenValid(pageToken)))return invalid;
  if(!snapshot?.snapshot_id||snapshotId!==snapshot.snapshot_id||!/^[a-f0-9]{64}$/.test(snapshot.source_sha256))
   return {ok:false,code:'CURRENT_SNAPSHOT_REQUIRED'};
  const visible=new Map(snapshot.nodes.filter(n=>n.galaxy===project).map(n=>[n.id,n.row_version]));
  if(!visible.size)return {ok:false,code:'PROJECT_NOT_IN_SNAPSHOT'};
  if(busy)return {ok:false,code:'BUSY'};
  busy=true;
  try{
   const payload={action:'recall',cursor,budget:6000,snapshot_sha256:snapshot.source_sha256,
                  ...(handoff?{handoff:true}:{query})};
   // Both strings participate in Core's page fingerprint, including whitespace.
   if(Object.hasOwn(request,'topicHint'))payload.topic_hint=topicHint;
   if(Object.hasOwn(request,'pageToken'))payload.page_token=pageToken;
   const result=await worker(project,payload);
   if(!result?.ok)return {ok:false,code:result?.write_outcome?'RECALL_READ_FAILED':result?.code||'RECALL_READ_FAILED'};
   if(result.strategy!=='current_v2'||result.scope?.project!==project||!Array.isArray(result.records)||
      result.records.some(r=>!visible.has(r.id)||r.galaxy!==project||visible.get(r.id)!==r.row_version)||
      !Array.isArray(result.skipped_memory_ids)||result.skipped_memory_ids.some(id=>!visible.has(id))||
      (result.next_cursor!==null&&(!Number.isInteger(result.next_cursor)||result.next_cursor<=cursor))||
      !validPageClues(result))
    return {ok:false,code:'RECALL_SCOPE_MISMATCH'};
   guard(false);
   const {records,warnings,matched_count,next_cursor,skipped_memory_ids,section_counts,truncated}=result;
   return {ok:true,records,warnings,matched_count,next_cursor,skipped_memory_ids,section_counts,truncated,
           ...(result.detail_status?{detail_status:result.detail_status}:{}),
           ...(result.next_page_token?{next_page_token:result.next_page_token}:{})};
  }catch{return {ok:false,code:'RECALL_READ_FAILED'};}
  finally{busy=false;}
 }
 async function status(project,cursor=0){
  const store=validProject(project)?await worker(project,{action:'list',limit:50,cursor}):{ok:true,records:[],proposals:[]};
  return {...store,availability:{agent:{available:fs.existsSync(adapter),reason:fs.existsSync(adapter)?'STRUCTURED_TOOLS_READY_AGENT_CONNECTION_NOT_ASSUMED':'CORE_ADAPTER_UNAVAILABLE'},local_model:{available:!!providers?.status?.().configured,reason:providers?.status?.().configured?'SELECTED_MODEL_READY':'DISCOVER_AND_SELECT_AN_INSTALLED_MODEL'},computer_use:{available:!!computerScope,reason:computerScope?'USER_DECLARED_ACTIVE_AUTHORIZED_SESSION':'REQUIRES_USER_SPECIFIED_APP_SCOPE_AND_ACTIVE_AUTHORIZED_SESSION'},rules:{available:true,reason:'LOCAL_KEYWORD_RULES_NO_MODEL'}},providers:providers?.status?.()||null,app_name:appName,paused,blocked,computer_scope:computerScope,tool_entry:{skill:path.join(workspace,'skills/cosmos-memory/SKILL.md'),mcp:{command:python,args:['-S','-B',path.join(path.dirname(adapter),'mcp_runtime.py'),'--database',database,...projectArgs(project||'YOUR_PROJECT')]}}};
 }
 async function action(request){
  try{
   if(!request||typeof request!=='object'||Array.isArray(request))fail('INVALID_ORGANIZER_REQUEST');
   const {action:operation,project}=request;
   if(operation==='status')return await status(project,request.cursor||0);
   if(operation==='discover')return providers?await providers.discover():{ok:false,code:'LOCAL_PROVIDER_UNAVAILABLE'};
   if(operation==='inventory')return providers?.inventory?await providers.inventory():{ok:false,code:'LOCAL_INVENTORY_UNAVAILABLE'};
   if(operation==='configure_runtime')return providers?.configureRuntime?providers.configureRuntime(request.runtime):{ok:false,code:'LOCAL_CONFIGURATION_UNAVAILABLE'};
   if(operation==='select_model')return providers?providers.select(request.selection):{ok:false,code:'LOCAL_PROVIDER_UNAVAILABLE'};
   if(operation==='pause'){paused=true;modelAbort?.abort();return {ok:true,code:'ORGANIZER_PAUSED'};}
   if(operation==='resume'){if(blocked)fail('ORGANIZER_OUTCOME_UNKNOWN');paused=false;return {ok:true,code:'ORGANIZER_RESUMED'};}
   if(operation==='computer_scope'){
    if(request.enabled!==true){computerScope=null;return {ok:true,code:'COMPUTER_SCOPE_CLOSED'};}
    if(request.app_name!==appName||request.active_authorized_session!==true||request.structured_tools_unavailable!==true||!validProject(project)||typeof request.session_name!=='string'||!request.session_name.trim()||request.session_name.length>160)fail('EXPLICIT_COMPUTER_SESSION_REQUIRED');
    if(!Array.isArray(request.memory_ids)||request.memory_ids.length<1||request.memory_ids.length>5||request.memory_ids.some(id=>!ID.test(id)))fail('SMALL_EXPLICIT_MEMORY_SCOPE_REQUIRED');
    for(const memory_id of request.memory_ids){const r=await worker(project,{action:'show',memory_id});if(!r.ok)return r;}
    computerScope={project,memory_ids:[...new Set(request.memory_ids)],session_name:request.session_name,app_name:appName,declared_by_user:true,declared_at:new Date().toISOString()};
    return {ok:true,code:'COMPUTER_SCOPE_DECLARED',computer_scope:computerScope};
   }
   if(!validProject(project))fail('EXPLICIT_PROJECT_REQUIRED');
   if(operation==='show')return await worker(project,{action:'show',memory_id:request.memory_id});
   if(busy)fail('ORGANIZER_BUSY');writable();busy=true;
   try{
    if(operation==='submit'){
     if(!Array.isArray(request.proposals)||request.proposals.length<1||request.proposals.length>5)fail('SMALL_BATCH_REQUIRED');
     for(const proposal of request.proposals)if(proposal.analyzer?.engine==='computer_use'){
      if(!computerScope||computerScope.project!==project||!computerScope.memory_ids.includes(proposal.memory_id))fail('COMPUTER_SCOPE_REQUIRED');
      if(!Array.isArray(proposal.evidence)||proposal.evidence.some(item=>!computerScope.memory_ids.includes(item?.memory_id))||
         !Array.isArray(proposal.relations)||proposal.relations.some(item=>!computerScope.memory_ids.includes(item?.to_id)))fail('COMPUTER_SCOPE_ESCAPE');
      proposal.analyzer={...proposal.analyzer,name:computerScope.session_name};
     }
     const r=unknown(await worker(project,{action:'submit',request_id:request.request_id,proposals:request.proposals}));if(r.ok)onChange();return r;
    }
    if(operation==='apply'||operation==='reject'){
     const r=unknown(await worker(project,{action:operation,proposal_id:request.proposal_id,reviewer:'user',...(operation==='apply'?{approved:true}:{})}));
     if(!r.ok)return r;
     if(operation==='apply'){
      const memory_id=r.receipt?.memory_id,read=memory_id?await worker(project,{action:'show',memory_id}):null;
      if(!read?.ok||read.record?.row_version!==r.receipt?.row_version){blocked=true;onUnknown();return {...r,ok:false,code:'CLASSIFICATION_SAVED_READBACK_BLOCKED',write_outcome:'UNKNOWN'};}
      r.verified_record=read.record;
     }
     onChange();return r;
    }
    if(operation==='local_analyze'){
     if(request.approved!==true)fail('SELECTED_MODEL_SCOPE_APPROVAL_REQUIRED');
     if(!Array.isArray(request.memory_ids)||request.memory_ids.length<1||request.memory_ids.length>5||request.memory_ids.some(id=>!ID.test(id)))fail('SMALL_EXPLICIT_MEMORY_SCOPE_REQUIRED');
     const nodes=[];for(const memory_id of [...new Set(request.memory_ids)]){const r=await worker(project,{action:'show',memory_id});if(!r.ok)return r;nodes.push(r.record);}
     if(!providers)fail('LOCAL_PROVIDER_UNAVAILABLE');modelAbort=new AbortController();const analysis=await providers.classifyMemories(nodes,{approved:true,signal:modelAbort.signal});modelAbort=null;
     if(!analysis.ok||analysis.model_used!==true)return analysis;
     if(paused)return {ok:false,code:'ORGANIZER_PAUSED_BEFORE_SUBMIT'};
     const r=unknown(await worker(project,{action:'submit',request_id:request.request_id||crypto.randomUUID(),proposals:analysis.proposals}));if(r.ok)onChange();return {...r,analysis:analysis.analysis,model_used:true};
    }
    fail('UNKNOWN_ORGANIZER_OPERATION');
   }finally{busy=false;}
  }catch(e){return {ok:false,code:/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'ORGANIZER_FAILED'};}
 }
 async function recordClassification({node,proposal,request_id}){
  if(blocked)return {ok:false,code:'ORGANIZER_OUTCOME_UNKNOWN'};
  const result=unknown(await worker(node.galaxy,{action:'submit',request_id,proposals:[proposal]}));
  if(result.ok)onChange();return result;
 }
 return Object.freeze({action,recallProject,recordClassification,isBusy:()=>busy,isBlocked:()=>blocked,shutdown:()=>{paused=true;modelAbort?.abort();computerScope=null;}});
}
module.exports={createOrganizer};
