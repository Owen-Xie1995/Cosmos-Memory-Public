'use strict';
// Fixed local coordination only. Native source choices become bounded tokens;
// Renderer cannot supply a DB path, backup path, executable or SQL.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {runWorker,limitedEnvironment,FLAGS}=require('./bridge.cjs');
const {createSourceScope}=require('./import_manager.cjs');
const {createKnowledgePipeline}=require('./knowledge_pipeline.cjs');
const fail=code=>{throw Error(code);};
const error=e=>({ok:false,code:/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'MEMORY_MANAGEMENT_STOPPED',permissions:FLAGS});
const exact=(v,allowed,required=[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k))&&required.every(k=>Object.hasOwn(v,k));
function createMemoryCenterController({getSnapshotId,database,index,python,worker,bridge,dialog,getWindow,stateDirectory,getImporter=()=>null,canOperate=()=>true,setMaintenance=()=>{},onChange=()=>{},onUnknown=()=>{},databaseReader,modelAdapter=null,recordClassification=null}){
 if(![database,python,worker,stateDirectory].every(v=>typeof v==='string'&&path.isAbsolute(v))||(index&&(typeof index!=='string'||!path.isAbsolute(index)||index===database||path.dirname(index)!==path.dirname(database))))fail('FIXED_MANAGEMENT_PATH_REQUIRED');
 let projectEpoch=0;
 let generation='legacy',generationEpoch=0,pipeline=null,busy=false,closed=false,managed=null,cleanupPending=null,transitionError=null;
 const approvals=new Map(),scope=createSourceScope(getSnapshotId);
 function invalidateImportScope(reason){
  if(reason==='project')projectEpoch++;
  scope.clear();
  for(const [id,item] of approvals)if(item.action==='rebuild')approvals.delete(id);
  pipeline?.invalidateImportScope(reason);
 }
 function approvedSource(request,token){
  const selected=scope.current();
  scope.check(selected,request);
  if(request.approved!==true||!selected.token||selected.token!==token)fail('SOURCE_APPROVAL_REQUIRED');
  if(request.automatic===true&&selected.kind!=='folder')fail('AUTOMATIC_FOLDER_REQUIRED');
  return selected;
 }
 const transitionFile=path.join(stateDirectory,'memory-center-transition-v1.json');
 function readTransition(){
  if(!fs.existsSync(transitionFile))return null;
  const s=fs.lstatSync(transitionFile);
  if(!s.isFile()||s.isSymbolicLink()||s.size>8192||(s.mode&0o077)||(typeof process.getuid==='function'&&s.uid!==process.getuid()))fail('MANAGEMENT_TRANSITION_RECORD_UNSAFE');
  const v=JSON.parse(fs.readFileSync(transitionFile,'utf8'));
  if(v?.format!=='cosmos-memory-center-transition-v1'||v.database!==database||!/^\d+$/.test(v.from_generation)||!['reset','restore','rebuild'].includes(v.action))fail('MANAGEMENT_TRANSITION_RECORD_INVALID');
  return v;
 }
 function saveTransition(action){
  if(cleanupPending||fs.existsSync(transitionFile))fail('MANAGEMENT_TRANSITION_RECONCILIATION_REQUIRED');
  const v={format:'cosmos-memory-center-transition-v1',database,from_generation:generation,action};
  cleanupPending=v;
  const fd=fs.openSync(transitionFile,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(v)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const dir=fs.openSync(stateDirectory,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
 }
 function finishTransition(){
  if(fs.existsSync(transitionFile))fs.unlinkSync(transitionFile);
  const dir=fs.openSync(stateDirectory,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
  cleanupPending=null;transitionError=null;
 }
 const unavailable=()=>managed?.ok!==true&&managed?.code!=='STORE_MANAGEMENT_NOT_ENABLED';
 const isBlocked=()=>busy||closed||!!cleanupPending||!!transitionError||unavailable()||managed?.recovery_required===true||(managed?.enabled===true&&!['READY','BUSY'].includes(managed.phase));
 async function admitCore(method,...args){
  // Queue only before the first Core call. A returned failure or UNKNOWN is
  // never resubmitted. This prevents an ordinary GUI Reader from racing the
  // background import bridge and turning normal local contention into failure.
  const epoch=projectEpoch,deadline=Date.now()+30000;
  while(bridge.isBusy?.()){
   if(isBlocked()||!canOperate())return {ok:false,code:'PIPELINE_COORDINATION_STOPPED',permissions:FLAGS};
   if(Date.now()>=deadline)return {ok:false,code:'PIPELINE_CORE_BUSY_TIMEOUT',permissions:FLAGS};
   await new Promise(r=>setTimeout(r,25));
  }
  if(isBlocked()||!canOperate())return {ok:false,code:'PIPELINE_COORDINATION_STOPPED',permissions:FLAGS};
  if(epoch!==projectEpoch)return {ok:false,code:'IMPORT_SCOPE_CHANGED',permissions:FLAGS};
  return bridge[method](...args);
 }
 async function manager(command,extra={}){
  const r=await runWorker({python,worker,command,payload:{database,...extra},cwd:path.dirname(database),environment:limitedEnvironment(path.dirname(database)),limits:{timeoutMs:30000,stdoutBytes:131072,stderrBytes:16384}});
  return r.ok?{...r.value,process:r.process}:{ok:false,code:r.code,process:r.process,permissions:FLAGS};
 }
 async function initialize(){
  managed=await manager('status');generation=managed.ok&&Number.isSafeInteger(managed.generation)?String(managed.generation):'legacy';
  try{cleanupPending=readTransition();}catch(e){transitionError=e.message;}
  const pipelineBridge={refresh:(...args)=>admitCore('refresh',...args),preview:(...args)=>admitCore('preview',...args),commit:(...args)=>admitCore('commit',...args)};
  try{pipeline=createKnowledgePipeline({bridge:pipelineBridge,modelAdapter,recordClassification,stateDirectory,storeGeneration:generation,databaseReader,onChange,onUnknown,canWrite:()=>!isBlocked()&&canOperate()});}
  catch(e){transitionError=/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'PIPELINE_STATE_REVIEW_REQUIRED';}
  return managed;
 }
 async function status(){
  if(busy)return {ok:true,management:{enabled:managed?.enabled===true,synthetic_only:managed?.synthetic===true,phase:'BUSY',generation,counts:null},permissions:FLAGS};
  const epoch=generationEpoch;
  const r=await manager('status');
  if(busy||epoch!==generationEpoch)return {ok:true,management:{enabled:managed?.enabled===true,synthetic_only:managed?.synthetic===true,phase:'BUSY',generation,counts:null},permissions:FLAGS};
  managed=r;
  if(r.ok&&r.enabled===true&&String(r.generation)!==generation&&!cleanupPending)transitionError='STORE_GENERATION_CHANGED_RECONCILIATION_REQUIRED';
  const m=r.ok?r:{enabled:false,phase:'UNAVAILABLE',counts:null,backups:[]};
  return {ok:true,code:transitionError||r.code,management:{...m,synthetic_only:m.synthetic===true,requires_recovery:m.recovery_required===true||!!cleanupPending||!!transitionError,derived_state_pending:!!cleanupPending||!!transitionError,scope_label:'目前作用中的隔離開發記憶庫；來源原件與歷史封存不在清除範圍'},permissions:FLAGS};
 }
 async function preview(request){
  try{
   if(!exact(request,['action','backupId','project','snapshot_id','approved','sourceToken','automatic','engine','modelApproved','continuousModelApproved'],['action'])||!['reset','restore','rebuild','recover'].includes(request.action))fail('INVALID_MANAGEMENT_REQUEST');
   const keys={reset:['action'],restore:['action','backupId'],rebuild:['action','project','snapshot_id','approved','sourceToken','automatic','engine','modelApproved','continuousModelApproved'],recover:['action']}[request.action];
   if(!exact(request,keys,request.action==='restore'?['action','backupId']:request.action==='rebuild'?['action','sourceToken']:['action'])||('automatic'in request&&typeof request.automatic!=='boolean'))fail('INVALID_MANAGEMENT_REQUEST');
   if(busy||closed||!canOperate())fail('BUSY_OR_WRITES_BLOCKED');
   const source=request.action==='rebuild'?approvedSource(request,request.sourceToken):null;
   const s=await status();if(!s.management.enabled)fail('STORE_MANAGEMENT_NOT_ENABLED');
   if(request.action==='recover'){
    if(!s.management.requires_recovery)fail('NO_RECOVERY_REQUIRED');
    if(transitionError&&!cleanupPending&&transitionError!=='STORE_GENERATION_CHANGED_RECONCILIATION_REQUIRED')fail('MANAGEMENT_TRANSITION_RECORD_REVIEW_REQUIRED');
    const id=crypto.randomUUID();approvals.set(id,{action:'recover',expires:Date.now()+120000});return {ok:true,previewId:id,summary:{counts:s.management.counts,scope_label:'只核對未完成交易的真實狀態；不重新執行、不退款、不重送'},permissions:FLAGS};
   }
   if(s.management.requires_recovery)fail('STORE_RECOVERY_REQUIRED');
   if(s.management.phase!=='READY')fail('STORE_BUSY');
   if(request.action==='rebuild'){
    scope.check(source,request);
    if(request.engine==='local_model'&&(!pipeline.status().pipeline.model_adapter.available||request.modelApproved!==true))fail(pipeline.status().pipeline.model_adapter.available?'MODEL_APPROVAL_REQUIRED':'MODEL_NOT_CONFIGURED');
    if(request.engine&&!['rules','local_model'].includes(request.engine))fail('PIPELINE_ENGINE_INVALID');
    if(request.engine==='local_model'&&request.automatic===true&&request.continuousModelApproved!==true)fail('MODEL_CONTINUOUS_SOURCE_APPROVAL_REQUIRED');
    if(typeof request.sourceToken!=='string')fail('SOURCE_TOKEN_REQUIRED');
    const v=await pipeline.validatePreview(request.sourceToken);if(!v.ok)throw Error(v.code);
   }
   const r=await manager('preview',{action:request.action==='restore'?'restore':'reset',...(request.action==='restore'?{backupId:request.backupId}:{})});
   if(!r.ok)return r;
   if(source)scope.check(source,request);
   approvals.set(r.previewId,{source,action:request.action,sourceToken:request.sourceToken,automatic:request.automatic===true,engine:request.engine||'rules',modelApproved:request.modelApproved===true,continuousModelApproved:request.continuousModelApproved===true,expires:Date.now()+120000});
   return {...r,summary:{counts:r.counts||r.before?.counts||s.management.counts,scope_label:s.management.scope_label,backup_id:request.backupId||null}};
  }catch(e){return error(e);}
 }
 function archiveIndexes(){
  const targets=[...new Set([index,path.join(path.dirname(database),'unused-index.sqlite3'),path.join(path.dirname(database),'unbuilt-sidecar.sqlite3')].filter(Boolean))];
  const managementDir=path.join(path.dirname(database),'.cosmos-management');
  if(!fs.existsSync(managementDir)||fs.lstatSync(managementDir).isSymbolicLink())fail('INDEX_ARCHIVE_PATH_UNSAFE');
  const folder=path.join(managementDir,'derived-state');
  if(!fs.existsSync(folder))fs.mkdirSync(folder,{mode:0o700});
  const folderStat=fs.lstatSync(folder);if(!folderStat.isDirectory()||folderStat.isSymbolicLink())fail('INDEX_ARCHIVE_PATH_UNSAFE');
  const archive=path.join(folder,Date.now()+'-'+crypto.randomUUID());fs.mkdirSync(archive,{mode:0o700});
  for(const p of targets)for(const suffix of ['','-wal','-shm','-journal']){
   const source=p+suffix;if(!fs.existsSync(source))continue;
   if(source===database||path.dirname(source)!==path.dirname(database)||!fs.lstatSync(source).isFile()||fs.lstatSync(source).isSymbolicLink())fail('INDEX_PATH_NOT_MANAGED');
   fs.renameSync(source,path.join(archive,path.basename(source)));
  }
 }
 async function commit(request){
  let selected,result,ownsMaintenance=false;
  function releaseMaintenance(){
   if(!ownsMaintenance)return;
   ownsMaintenance=false;busy=false;setMaintenance(false);
  }
  try{
   if(!exact(request,['previewId','confirmation','project','snapshot_id'],['previewId','confirmation']))fail('INVALID_MANAGEMENT_CONFIRMATION');
   selected=approvals.get(request.previewId);approvals.delete(request.previewId);
   if(!selected||Date.now()>selected.expires)fail('MANAGEMENT_PREVIEW_EXPIRED');
   if(selected.action==='rebuild')scope.check(selected.source,request);
   else if(!exact(request,['previewId','confirmation']))fail('INVALID_MANAGEMENT_CONFIRMATION');
   if(request.confirmation!==(selected.action==='restore'?'RESTORE':selected.action==='recover'?'RECOVER':'RESET'))fail('MANAGEMENT_CONFIRMATION_REQUIRED');
   if(busy||closed||!canOperate())fail('BUSY_OR_WRITES_BLOCKED');
   if(selected.action==='rebuild'){const v=pipeline.validatePreview(selected.sourceToken);if(!v.ok)throw Error(v.code);}
   busy=true;ownsMaintenance=true;setMaintenance(true);
   const q=await pipeline.quiesce();if(!q.ok)throw Error(q.code);
   const importer=getImporter();if(importer?.quiesce){const r=await importer.quiesce();if(!r.ok)throw Error(r.code);}
   const deadline=Date.now()+30000;while(bridge.isBusy?.()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
   if(bridge.isBusy?.())fail('CORE_QUIESCE_TIMEOUT');
   if(selected.action==='rebuild'){
    scope.check(selected.source,request);
    const valid=pipeline.validatePreview(selected.sourceToken);if(!valid.ok)fail(valid.code);
   }
   if(selected.action!=='recover')saveTransition(selected.action);
   const beforeGeneration=generation;
   if(selected.action==='recover'){
    const current=await manager('status');managed=current;
    if(!current.ok)return current;
    if(current.recovery_required)result=await manager('recover',{confirmed:true});
    else if(cleanupPending||transitionError)result={...current,code:'STORE_DERIVED_STATE_RECONCILED',operation_replayed:false};
    else fail('NO_RECOVERY_REQUIRED');
   }else result=await manager('commit',{previewId:request.previewId,confirmed:true});
   if(!result.ok)return result;
   generationEpoch++;
   generation=String(result.generation??generation);managed={...managed,...result,phase:'READY',generation,recovery_required:false};
   // Generation is already durable in the DB controller. A crash here leaves
   // old import files tagged with the prior generation; startup archives them.
   // A recovered dead ordinary operation has no new store generation. Keep its
   // queue/unknown evidence; recovery must never silently turn it into a reset.
   if(generation!==beforeGeneration||(cleanupPending&&generation!==cleanupPending.from_generation)||transitionError==='STORE_GENERATION_CHANGED_RECONCILIATION_REQUIRED'){
    archiveIndexes();
    const cleared=await pipeline.clearForReset(generation,{preserveToken:selected.action==='rebuild'&&scope.current()===selected.source?selected.sourceToken:undefined});if(!cleared.ok)throw Error(cleared.code);
    if(importer?.clearForReset){const r=await importer.clearForReset(generation);if(!r.ok)throw Error(r.code);}
   }
   finishTransition();
   releaseMaintenance();
   if(selected.action==='rebuild'){
    if(scope.current()!==selected.source)return {...error(Error('STORE_RESET_REBUILD_NOT_STARTED')),store_result:result,backup_preserved:true};
    scope.clear();
    const started=await pipeline.start(selected.sourceToken,{automatic:selected.automatic,engine:selected.engine,modelApproved:selected.modelApproved,continuousModelApproved:selected.continuousModelApproved});
    if(!started.ok)return {...started,code:'STORE_RESET_REBUILD_NOT_STARTED',store_result:result,backup_preserved:true};
    onChange();return {...started,code:'STORE_RESET_REBUILD_STARTED',store_result:result};
   }
   onChange();const readback=await bridge.refresh();
   if(!readback.ok)return {...error(Error('STORE_TRANSITION_READBACK_BLOCKED')),store_result:result,store_transition_completed:true,backup_preserved:true,readback:{ok:false,code:readback.code},state:null};
   return {...result,state:readback.state,readback:{ok:true}};
  }catch(e){if(result?.ok)transitionError=e.message;return {...error(e),...(result?.ok?{store_transition_completed:true,backup_preserved:true,requires_manual_review:true}:{})};}
  finally{releaseMaintenance();if(result?.ok)onChange();}
 }
 async function pick(request={}){
  try{
   if(!exact(request,['kind','project','snapshot_id'],['kind'])||!['files','folder','database'].includes(request.kind))fail('INVALID_SOURCE_SELECTION');
   if(busy||closed)fail('BUSY');if(!pipeline)fail(transitionError||'PIPELINE_NOT_READY');
   invalidateImportScope();
   const selected=scope.select(request);
   const folder=request.kind==='folder';
   const picked=await dialog.showOpenDialog(getWindow(),{title:'選擇要整理的本機來源',properties:folder?['openDirectory']:['openFile',...(request.kind==='files'?['multiSelections']:[])],...(folder?{}:{filters:[{name:'Memory sources',extensions:request.kind==='database'?['sqlite3','sqlite','db']:['md','markdown','txt','json','jsonl']}]})});
   scope.check(selected,request);
   if(picked.canceled||!picked.filePaths.length)return {ok:false,cancelled:true,code:'CANCELLED',permissions:FLAGS};
   const r=await pipeline.preview({...(folder?{folder:picked.filePaths[0]}:{files:picked.filePaths}),project:selected.project},()=>scope.check(selected));
   if(!r.ok)return r;
   scope.check(selected,request);
   selected.token=r.preview.token;selected.kind=request.kind;
   return {...r,source_preview:{...r.preview,kind:request.kind,records_count:r.preview.memory_count,files:r.preview.scope.source_names.map(name=>({name}))}};
  }catch(e){return error(e);}
 }
 async function start(request){
  try{
   if(!exact(request,['token','project','snapshot_id','approved','automatic','engine','modelApproved','continuousModelApproved'],['token'])||
      typeof request.token!=='string'||('automatic'in request&&typeof request.automatic!=='boolean')||isBlocked())fail('INVALID_PIPELINE_REQUEST');
   approvedSource(request,request.token);
   scope.clear();
   return await pipeline.start(request.token,{automatic:request.automatic===true,engine:request.engine||'rules',
    modelApproved:request.modelApproved===true,continuousModelApproved:request.continuousModelApproved===true});
  }catch(e){return error(e);}
 }
 async function control(request){if(!exact(request,['action'],['action'])||!['pause','resume','cancel','retry'].includes(request.action)||!pipeline||busy||closed||(['resume','retry'].includes(request.action)&&isBlocked()))return error(Error('INVALID_PIPELINE_CONTROL'));return pipeline[request.action]();}
 async function reorganize(request){try{if(!exact(request,['memoryIds'],['memoryIds'])||!Array.isArray(request.memoryIds)||!request.memoryIds.length||request.memoryIds.length>100||new Set(request.memoryIds).size!==request.memoryIds.length||request.memoryIds.some(id=>!/^star-[0-9a-f]{12}$/.test(id)))fail('CLASSIFICATION_SCOPE_REQUIRED');if(isBlocked()||pipeline.isBusy())fail('BUSY');const r=await admitCore('refresh');if(!r.ok)return r;const selected=request.memoryIds.map(id=>r.state.nodes.find(n=>n.id===id));if(selected.some(n=>!n))fail('CLASSIFICATION_SCOPE_MISMATCH');return pipeline.reorganize(selected);}catch(e){return error(e);}}
 async function shutdown(){closed=true;await pipeline?.shutdown();}
 return Object.freeze({invalidateImportScope,initialize,status,preview,commit,pick,start,control,reorganize,pipelineStatus:()=>pipeline?.status()||error(Error(transitionError||'PIPELINE_NOT_READY')),generation:()=>generation,isBusy:()=>busy,isPipelineBusy:()=>pipeline?.isBusy()===true,isBlocked,shutdown,rememberCorrection:(...args)=>pipeline?.rememberCorrection(...args)});
}
module.exports={createMemoryCenterController};
