'use strict';
// Structured boundary shared by the GUI, an authorized Computer Use session and
// native local providers. All authoritative writes go through the Core adapter.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ID=/^star-[0-9a-f]{12}$/;
const fail=code=>{throw Error(code);};
function createOrganizer({python,adapter,database,workspace,appName='Cosmos Memory local.11',providers,storeBinding=null,guard=()=>{},onChange=()=>{},onUnknown=()=>{},canWrite=()=>true,invoke}={}){
 let busy=false,blocked=false,computerScope=null,paused=false,modelAbort=null;
 const validProject=project=>typeof project==='string'&&project.trim()&&project.length<=160;
 async function worker(project,payload){
  if(!validProject(project))return {ok:false,code:'EXPLICIT_PROJECT_REQUIRED'};
  if(storeBinding)payload={...payload,store_binding:storeBinding};
  const isMutation=['submit','apply','reject'].includes(payload.action);
  guard(isMutation);
  if(invoke)return invoke(project,payload);
  return new Promise(resolve=>{
   const proc=spawn(python,['-I','-S','-B',adapter,'--database',database,'--project',project],{cwd:workspace,env:{PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',DO_NOT_TRACK:'1'},stdio:['pipe','pipe','pipe'],shell:false});
   const output=[];let bytes=0,done=false,timedOut=false;const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value);};
   const timer=setTimeout(()=>{timedOut=true;proc.kill('SIGKILL');},20000);
   proc.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024){timedOut=true;proc.kill('SIGKILL');}else output.push(chunk);});
   proc.stderr.on('data',()=>{});proc.on('error',()=>finish({ok:false,code:'ORGANIZER_ADAPTER_UNAVAILABLE'}));
   proc.on('close',()=>{
    const failed=isMutation?{ok:false,code:'ORGANIZER_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'}:{ok:false,code:'ORGANIZER_READ_FAILED'};
    if(timedOut)return finish(failed);
    try{finish(JSON.parse(Buffer.concat(output).toString('utf8')));}catch{finish(failed);}
   });
   proc.stdin.on('error',()=>{});proc.stdin.end(JSON.stringify(payload));
  });
 }
 function unknown(result){if(result?.write_outcome==='UNKNOWN'||result?.code==='ORGANIZER_OUTCOME_UNKNOWN'){blocked=true;onUnknown();}return result;}
 function writable(){if(blocked)fail('ORGANIZER_OUTCOME_UNKNOWN');if(paused)fail('ORGANIZER_PAUSED');if(!canWrite())fail('BUSY');}
 async function status(project,cursor=0){
  const store=validProject(project)?await worker(project,{action:'list',limit:50,cursor}):{ok:true,records:[],proposals:[]};
  return {...store,availability:{agent:{available:fs.existsSync(adapter),reason:fs.existsSync(adapter)?'STRUCTURED_TOOLS_READY_AGENT_CONNECTION_NOT_ASSUMED':'CORE_ADAPTER_UNAVAILABLE'},local_model:{available:!!providers?.status?.().configured,reason:providers?.status?.().configured?'SELECTED_MODEL_READY':'DISCOVER_AND_SELECT_AN_INSTALLED_MODEL'},computer_use:{available:!!computerScope,reason:computerScope?'USER_DECLARED_ACTIVE_AUTHORIZED_SESSION':'REQUIRES_USER_SPECIFIED_APP_SCOPE_AND_ACTIVE_AUTHORIZED_SESSION'},rules:{available:true,reason:'LOCAL_KEYWORD_RULES_NO_MODEL'}},providers:providers?.status?.()||null,app_name:appName,paused,blocked,computer_scope:computerScope,tool_entry:{skill:path.join(workspace,'skills/cosmos-memory/SKILL.md'),mcp:{command:python,args:['-S','-B',path.join(path.dirname(adapter),'mcp_runtime.py'),'--database',database,'--project',project||'YOUR_PROJECT']}}};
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
     if(!providers)fail('LOCAL_PROVIDER_UNAVAILABLE');
     let analysis;
     modelAbort=new AbortController();
     try{analysis=await providers.classifyMemories(nodes,{approved:true,signal:modelAbort.signal});}finally{modelAbort=null;}
     if(!analysis.ok||analysis.model_used!==true)return analysis;
     if(paused)return {ok:false,code:'ORGANIZER_PAUSED_BEFORE_SUBMIT'};
     const r=unknown(await worker(project,{action:'submit',request_id:request.request_id||crypto.randomUUID(),proposals:analysis.proposals}));if(r.ok)onChange();return {...r,analysis:analysis.analysis,model_used:true};
    }
    fail('UNKNOWN_ORGANIZER_OPERATION');
   }finally{busy=false;}
  }catch(e){return {ok:false,code:/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'ORGANIZER_FAILED'};}
 }
 async function recordClassification({node,proposal,request_id}={}){
  if(blocked)return {ok:false,code:'ORGANIZER_OUTCOME_UNKNOWN'};
  if(busy)return {ok:false,code:'ORGANIZER_BUSY'};
  if(!node||!validProject(node.galaxy)||!proposal||typeof proposal!=='object')return {ok:false,code:'INVALID_ORGANIZER_REQUEST'};
  busy=true;
  try{
   const result=unknown(await worker(node.galaxy,{action:'submit',request_id,proposals:[proposal]}));
   if(result.ok)onChange();return result;
  }finally{busy=false;}
 }
 return Object.freeze({action,recordClassification,isBusy:()=>busy,isBlocked:()=>blocked,shutdown:()=>{paused=true;modelAbort?.abort();computerScope=null;}});
}
module.exports={createOrganizer};
