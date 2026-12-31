'use strict';
// Local ingestion controller. Native pickers select sources; existing Core owns all records.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {TextDecoder}=require('node:util');
const {pathToFileURL}=require('node:url');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const FLAGS=Object.freeze({runtime_release_allowed:false,model_use_allowed:false,network_send_allowed:false,can_answer:false,adoption_allowed:false});
const TEXT=new Set(['.md','.markdown','.txt','.json','.jsonl']);
const DENIED=/^(auth|credentials?|secrets?|tokens?|cookies?|config)(\.|$)/i;
const fail=code=>{throw Error(code);};
const project=value=>{if(typeof value!=='string'||!value.trim()||value.length>160||/[\x00-\x1f]/.test(value))fail('INVALID_PROJECT');return value;};
function checked(filename,directory=false){
 if(!path.isAbsolute(filename))fail('ABSOLUTE_SOURCE_REQUIRED');
 for(let p=filename;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())fail('SOURCE_SYMLINK_REJECTED');if(p===path.dirname(p))break;}
 const s=fs.statSync(filename);if(directory?!s.isDirectory():!s.isFile())fail('SOURCE_TYPE_REJECTED');
 if(s.uid!==process.getuid())fail('SOURCE_OWNER_MISMATCH');
 return s;
}
function messageText(message){
 const role=message?.author?.role||message?.role;
 if(!['user','assistant'].includes(role)||message.channel==='analysis'||message.channel==='commentary')return null;
 const value=message.content;
 if(value?.content_type&&!['text','multimodal_text'].includes(value.content_type))return null;
 let text=typeof value==='string'?value:Array.isArray(value)?value.filter(v=>['input_text','output_text','text'].includes(v?.type)).map(v=>v.text||'').join('\n'):Array.isArray(value?.parts)?value.parts.filter(v=>typeof v==='string').join('\n'):'';
 return text.trim()?'['+role+']\n'+text:null;
}
function exportedGroups(raw,extension,fallback){
 if(extension==='.jsonl'){
  const events=raw.split(/\r?\n/).filter(v=>v.trim()).map(line=>JSON.parse(line));
  const meta=events.find(e=>e.type==='session_meta')?.payload;
  const name=meta?.cwd?path.basename(meta.cwd):fallback;
  const response=events.filter(e=>e.type==='response_item'&&e.payload?.type==='message').map(e=>messageText(e.payload)).filter(Boolean);
  const messageFallback=events.filter(e=>e.type==='event_msg'&&['user_message','agent_message'].includes(e.payload?.type)).map(e=>'['+(e.payload.type==='user_message'?'user':'assistant')+']\n'+e.payload.message);
  const text=response.length?response:messageFallback.length?messageFallback:events.filter(e=>e.type==='item.completed'&&e.item?.type==='agent_message').map(e=>'[assistant]\n'+e.item.text);
  if(!text.length)fail('NO_EXPORTED_CHAT_MESSAGES');
  return [{name,text:text.join('\n\n')}];
 }
 const data=JSON.parse(raw),conversations=Array.isArray(data)?data:Array.isArray(data.conversations)?data.conversations:[data];
 const groups=[];
 for(const c of conversations){
  let messages=[];
  if(c.mapping){
   if(!c.current_node)fail('EXPORT_BRANCH_NOT_SPECIFIED');
   let id=c.current_node;const visited=new Set();
   while(id&&c.mapping[id]){if(visited.has(id))fail('EXPORT_BRANCH_INVALID');visited.add(id);messages.push(c.mapping[id].message);id=c.mapping[id].parent;}
   messages.reverse();
  }else if(Array.isArray(c.messages))messages=c.messages;
  else continue;
  const texts=messages.map(messageText).filter(Boolean);if(texts.length)groups.push({name:String(c.title||c.name||fallback).slice(0,160),text:texts.join('\n\n')});
 }
 if(!groups.length)fail('UNSUPPORTED_EXPORT_FORMAT');return groups;
}
function textFile(filename,galaxy){
 const stat=checked(filename),ext=path.extname(filename).toLowerCase();if(!TEXT.has(ext)||DENIED.test(path.basename(filename))||path.basename(filename).startsWith('.'))fail('UNSUPPORTED_FILE_TYPE');
 if(stat.size>(ext==='.jsonl'?16:4)*1024*1024)fail('SOURCE_FILE_TOO_LARGE');
 const raw=fs.readFileSync(filename),after=fs.statSync(filename);if(after.ino!==stat.ino||after.size!==raw.length||after.mtimeMs!==stat.mtimeMs)fail('SOURCE_CHANGED_DURING_READ');const text=new TextDecoder('utf-8',{fatal:true}).decode(raw);
 if(text.includes('\x00')||!text.trim())fail('EMPTY_OR_BINARY_SOURCE');
 const sha=hash(raw),base=path.basename(filename,ext),parts=[],partProjects=[],partTitles=[];
 const groups=['.json','.jsonl'].includes(ext)?exportedGroups(text,ext,base):[{name:path.basename(path.dirname(filename)),text}];
 for(const group of groups){
  const chars=Array.from(group.text),chunks=[];for(let at=0;at<chars.length;at+=3000){const part=chars.slice(at,at+3000).join('');if(part.trim())chunks.push(part);}
  for(let i=0;i<chunks.length;i++){parts.push(chunks[i]);partProjects.push(project(galaxy||group.name||base));partTitles.push(Array.from((groups.length>1?group.name:base)+(chunks.length>1?' ['+(i+1)+'/'+chunks.length+']':'')).slice(0,160).join(''));}
 }
 // The old fallback "source-project" is also a valid literal destination.
 const key=!galaxy||galaxy==='source-project'?'text-scope\n'+JSON.stringify([filename,galaxy||'']):galaxy+'\n'+filename;
 return {filename,galaxy:galaxy||'',sha256:sha,bytes:raw.length,characters:groups.reduce((n,g)=>n+Array.from(g.text).length,0),parts,partProjects,partTitles,content_hash:hash(Buffer.from(JSON.stringify([parts,partProjects,partTitles]))),base,key};
}
// Keep the selection in the main process. Object identity distinguishes A -> B -> A
// even if the database and project name are identical when a dialog returns.
function createSourceScope(getSnapshotId){
 let active=null;
 function check(selected,request=selected){
  if(!selected||active!==selected)fail('IMPORT_SCOPE_CHANGED');
  if(request?.project!==selected.project||request?.snapshot_id!==selected.snapshot_id||
     getSnapshotId()!==selected.snapshot_id){
   active=null;
   fail('IMPORT_SCOPE_CHANGED');
  }
 }
 function select(request){
  active=null;
  const name=request?.project,id=request?.snapshot_id;
  if(typeof name!=='string'||(name&&project(name)!==name)||!id||typeof id!=='string'||id!==getSnapshotId())
   fail('IMPORT_SCOPE_REQUIRED');
  active={project:name,snapshot_id:id};
  return active;
 }
 return {select,check,current:()=>active,clear:()=>{active=null;}};
}
function createImportManager({getSnapshotId,dialog,getWindow,bridge,stateDirectory,canWrite=()=>true,onChange=()=>{},onUnknown=()=>{},databaseReader,storeGeneration='legacy'}){
 const scope=createSourceScope(getSnapshotId);
 const pending=new Map(),stateFile=path.join(stateDirectory,'imports-v1.json');
 const emptyState=()=>({format:'cosmos-local-imports-v1',generation:String(storeGeneration),enabled:false,folder:null,project:'cosmos-memory-project',seen:{}});
 let projectEpoch=0;
 let state=emptyState(),busy=false,stopped=false,timer=null,lastError=null,lastRun=null;
 let progress={phase:'idle',processed:0,total:0,imported:0,skipped:0,failed:0,updated_at:null},history=[];
 function updateProgress(fields={}){progress={...progress,...fields,updated_at:new Date().toISOString()};}
 function beginProgress(total){progress={phase:'preparing',processed:0,total,imported:0,skipped:0,failed:0,updated_at:new Date().toISOString()};}
 function finishProgress(phase){updateProgress({phase});history.unshift({...progress});history=history.slice(0,5);}
 function progressStep(imported=0,skipped=0){updateProgress({processed:Math.min(progress.total,progress.processed+imported+skipped),imported:progress.imported+imported,skipped:progress.skipped+skipped});}
 function failProgress(error){if(['preparing','importing'].includes(progress.phase)){updateProgress({failed:progress.failed+1,processed:Math.min(progress.total,progress.processed+1)});finishProgress(stopped||/UNKNOWN/.test(error.message)?'outcome_unknown':'failed');}}

 function persist(){if(Buffer.byteLength(JSON.stringify(state))>4*1024*1024)fail('IMPORT_STATE_LIMIT');const tmp=stateFile+'.pending';const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(state)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,stateFile);}
 function archiveState(){if(!fs.existsSync(stateFile))return null;const name='imports-before-'+Date.now()+'-'+crypto.randomUUID()+'.json';fs.copyFileSync(stateFile,path.join(stateDirectory,name),fs.constants.COPYFILE_EXCL);return name;}
 if(fs.existsSync(stateFile)){const s=checked(stateFile);if((s.mode&0o077)||s.size>4*1024*1024)fail('IMPORT_STATE_UNSAFE');const v=JSON.parse(fs.readFileSync(stateFile,'utf8'));if(v.format!==state.format||typeof v.seen!=='object')fail('IMPORT_STATE_INVALID');if(String(v.generation??'legacy')!==String(storeGeneration)){archiveState();state=emptyState();persist();}else state=v;}
 const response=(code,extra={})=>({ok:true,code,...extra,permissions:FLAGS});
 const error=e=>({ok:false,code:/^[A-Z0-9_]{1,64}$/.test(e.message)?e.message:'IMPORT_SOURCE_REJECTED',permissions:FLAGS});
 function prune(){for(const [key,v]of pending)if(Date.now()>v.expires)pending.delete(key);}
 function token(value){const t=crypto.randomUUID();pending.set(t,{...value,expires:Date.now()+120000});return t;}
 function take(request,kind){
  const t=request?.token,v=pending.get(t);pending.delete(t);
  if(!v||v.kind!==kind||Date.now()>v.expires)fail('IMPORT_PREVIEW_EXPIRED');
  scope.check(v.selected,request);
  return v;
 }
 async function pickSource(request,options){
  pending.clear();
  const selected=scope.select(request);
  const picked=await dialog.showOpenDialog(getWindow(),options);
  scope.check(selected);
  if(picked.canceled||!picked.filePaths.length)fail('CANCELLED');
  return {selected,files:picked.filePaths};
 }
 function invalidateImportScope(reason){
  scope.clear();pending.clear();
  if(reason!=='project')return;
  projectEpoch++;
  if(state.enabled||state.folder){
   state.enabled=false;state.folder=null;state.project='';state.errors={};
   clearInterval(timer);timer=null;persist();
  }
 }
 function preview(files,kind='text',extra={}){if(files.reduce((n,f)=>n+(f.parts?.length||1),0)>128)fail('IMPORT_BATCH_TOO_LARGE');const t=token({kind,files,...extra});return response('IMPORT_PREVIEW_READY',{import_preview:{token:t,records_count:files.reduce((n,f)=>n+(f.parts?.length||1),0),scope:extra.galaxy||[...new Set(files.flatMap(f=>f.partProjects||[f.galaxy]).filter(Boolean))],files:files.map(f=>({name:path.basename(f.filename),bytes:f.bytes,characters:f.characters,sha256:f.sha256,preview:f.parts?.[0]?.slice(0,500)||''}))}});}
 function textPlan(file){
  let prior=state.seen[file.key];
  if(!prior&&(!file.galaxy||file.galaxy==='source-project')){
   // Only a matching digest of the parts, destinations and titles can
   // disambiguate old receipts. An unresolved write blocks both scopes.
   const old=state.seen['source-project\n'+file.filename];
   if(old?.status==='in_progress')fail('IMPORT_PREVIOUS_OUTCOME_UNKNOWN');
   if(old?.sha256===file.sha256&&!old.content_hash)fail('IMPORT_PARTIAL_REVIEW_REQUIRED');
   if(old?.content_hash===file.content_hash)prior=old;
  }
  if(prior?.status==='in_progress')fail('IMPORT_PREVIOUS_OUTCOME_UNKNOWN');
  const complete=prior?.status==='complete'&&(prior.sha256===file.sha256||prior.content_hash===file.content_hash);
  const resume=prior?.status==='stopped'&&prior.sha256===file.sha256?prior.ids:[];
  return {prior,complete,resume,required:complete?0:file.parts.length-resume.length};
 }
 function reserve(key,entry,watched=false){
  const previous=state.seen[key];
  state.seen[key]={...entry,status:'in_progress'};persist();
  // Only release a reservation when this step provably did not write.
  // Keep earlier receipts and require fresh approval before resuming.
  return ()=>{
   if(state.seen[key].ids.length)state.seen[key].status='stopped';
   else if(previous)state.seen[key]=previous;
   else delete state.seen[key];
   if(watched){state.enabled=false;clearInterval(timer);timer=null;}
   persist();
  };
 }
 async function save(operation,permitted,refused){
  // A dispatched Core write must finish and keep its receipt. Stop only
  // before dispatch, so a cancelled preview is never an unknown write.
  if(!permitted())return null;
  if(stopped||!canWrite()){refused();fail('IMPORT_WRITES_BLOCKED');}
  let p;
  try{p=await bridge.preview(operation);}catch(e){refused();throw e;}
  if(!permitted())return null;
  if(!p.ok){refused();fail(p.code);}
  const r=await bridge.commit({previewId:p.previewId});
  if(!r?.ok||!r.last_write||r.write_outcome==='UNKNOWN'||
     (operation.action==='add'&&!/^star-[0-9a-f]{12}$/.test(r.last_write.memory_id))){
   if(!r||r.ok||r.write_outcome==='UNKNOWN'||r.last_write){
    stopUnknown();onUnknown({...r,write_outcome:'UNKNOWN'});
   }else if(r.write_outcome==='NOT_WRITTEN')refused();
   fail(r?.ok?'IMPORT_RECEIPT_UNKNOWN':r?.code||'IMPORT_WRITE_FAILED');
  }
  return r.last_write;
 }
 async function importText(files,automatic=false,selected=null){
  const epoch=projectEpoch,permitted=()=>epoch===projectEpoch&&(!automatic||state.enabled);
  beginProgress(files.reduce((n,f)=>n+f.parts.length,0));const receipts=[];let skipped=0;
  const required=files.reduce((n,f)=>n+textPlan(f).required,0);
  if(required>128)fail('IMPORT_BATCH_TOO_LARGE');if(bridge.refresh){const current=await bridge.refresh();if(!current.ok)fail(current.code);if(current.state.nodes.length+required>2000)fail('IMPORT_CAPACITY_LIMIT');}
  if(selected)scope.check(selected);
  updateProgress({phase:'importing'});
  for(const f of files){
   if(!permitted()){if(!automatic)fail('IMPORT_SCOPE_CHANGED');finishProgress('stopped');return response('AUTO_DISABLED',{imported:receipts.length,skipped,receipts});}
   const current=textFile(f.filename,f.galaxy);if(current.sha256!==f.sha256)fail('IMPORT_SOURCE_CHANGED');
   const {prior,complete,resume}=textPlan(f);
   if(complete){state.seen[f.key]={...prior,sha256:f.sha256,content_hash:f.content_hash};persist();skipped++;progressStep(0,f.parts.length);continue;}
   if(resume.length)progressStep(0,resume.length);
   const watched=automatic||state.enabled&&state.folder&&state.project===f.galaxy&&f.filename.startsWith(state.folder+path.sep);
   const refused=reserve(f.key,{sha256:f.sha256,content_hash:f.content_hash,ids:[...resume]},watched);
   for(let i=resume.length;i<f.parts.length;i++){
    if(!permitted()){state.seen[f.key].status='stopped';persist();if(!automatic)fail('IMPORT_SCOPE_CHANGED');finishProgress('stopped');return response('AUTO_DISABLED',{imported:receipts.length,skipped,receipts});}
    const source=pathToFileURL(f.filename).href+'#sha256='+f.sha256+'&part='+(i+1)+'/'+f.parts.length;
    const r=await save({action:'add',galaxy:f.partProjects[i],title:f.partTitles[i],content:f.parts[i],source},permitted,refused);
    if(!r){state.seen[f.key].status='stopped';persist();fail('IMPORT_SCOPE_CHANGED');}
    receipts.push(r);progressStep(1);state.seen[f.key].ids.push(r.memory_id);persist();
   }
   state.seen[f.key].status='complete';persist();
  }
  finishProgress('completed');onChange();return response('IMPORT_COMPLETED',{imported:receipts.length,skipped,receipts});
 }
 async function locked(fn){if(busy)return error(Error('BUSY'));busy=true;try{return await fn();}catch(e){
  if(!['CANCELLED','IMPORT_SCOPE_CHANGED','IMPORT_SCOPE_REQUIRED','IMPORT_PREVIEW_EXPIRED'].includes(e.message))
   lastError=e.message;
  failProgress(e);return error(e);
 }finally{busy=false;}}
 async function importPick(request){return locked(async()=>{
  const {selected,files}=await pickSource(request,{
   title:'選擇要匯入的記憶檔案',properties:['openFile','multiSelections'],
   filters:[{name:'Notes / Codex / ChatGPT exports',extensions:['md','markdown','txt','json','jsonl']}]
  });
  scope.check(selected);
  if(files.length>20)fail('IMPORT_FILE_COUNT_LIMIT');
  return preview(files.map(p=>textFile(p,selected.project)),'text',{selected});
 });}
 async function importCommit(request){return locked(async()=>{
  const v=take(request,'text');
  return importText(v.files,false,v.selected);
 });}
 async function autoPick(request){return locked(async()=>{
  const sessions=path.join(os.homedir(),'.codex/sessions');
  const {selected,files}=await pickSource(request,{
   title:'選擇自動匯入來源資料夾',properties:['openDirectory'],
   defaultPath:state.folder||(fs.existsSync(sessions)?sessions:undefined)
  });
  scope.check(selected);
  const folder=files[0];checked(folder,true);
  if([path.parse(folder).root,os.homedir(),path.join(os.homedir(),'.codex')].includes(folder))
   fail('CHOOSE_SPECIFIC_MEMORY_FOLDER');
  return response('FOLDER_SELECTED',{token:token({kind:'folder',folder,selected}),folder_label:folder});
 });}
 async function autoEnable(request){return locked(async()=>{
  const v=take(request,'folder');
  if(!canWrite())fail('IMPORT_WRITES_BLOCKED');
  checked(v.folder,true);
  state={...state,enabled:true,folder:v.folder,project:v.selected.project,errors:{}};
  lastError=null;stopped=false;persist();start();setTimeout(scan,250);
  return autoStatus();
 });}
 async function autoDisable(){state.enabled=false;clearInterval(timer);timer=null;persist();return autoStatus();}
 function autoStatus(){return response('AUTO_STATUS',{enabled:state.enabled&&!stopped,folder_label:state.folder,project:state.project,last_run:lastRun,last_error:lastError,warnings:Object.values(state.errors||{}),busy,progress:{...progress},history:history.map(item=>({...item})),progress_unit:'records_and_links'});}
 function walk(folder,depth=0,result=[]){checked(folder,true);for(const entry of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){if(result.length>=10000)fail('SOURCE_FOLDER_FILE_LIMIT');if(entry.name.startsWith('.')||DENIED.test(entry.name)||entry.isSymbolicLink())continue;const p=path.join(folder,entry.name);if(entry.isDirectory()&&depth<4)walk(p,depth+1,result);else if(entry.isFile()&&TEXT.has(path.extname(p).toLowerCase()))result.push(p);}return result;}
 async function scan(){
  prune();if(!state.enabled||stopped||busy||pending.size||!canWrite())return;
  await locked(async()=>{
   const files=[];state.errors=state.errors||{};
   for(const filename of walk(state.folder)){
    if(files.length>=20)break;
    const stat=fs.statSync(filename),stamp=stat.size+':'+stat.mtimeMs;
    if(state.errors[filename]?.stamp===stamp)continue;
    let f;try{f=textFile(filename,state.project);if(f.parts.length>128)fail('IMPORT_BATCH_TOO_LARGE');delete state.errors[filename];}
    catch(e){state.errors[filename]={name:path.basename(filename),code:/^[A-Z0-9_]{1,64}$/.test(e.message)?e.message:'EXPORT_PARSE_FAILED',stamp};continue;}
    if(files.reduce((n,x)=>n+x.parts.length,0)+f.parts.length>128)break;
    const plan=textPlan(f);
    if(!plan.complete||plan.prior.sha256!==f.sha256)files.push(f);
   }
   if(files.length)await importText(files,true);persist();lastRun=new Date().toISOString();lastError=null;return autoStatus();
  });
  if(lastError){state.enabled=false;try{persist();}catch{}clearInterval(timer);timer=null;}
 }
 function start(){clearInterval(timer);if(state.enabled&&!stopped)timer=setInterval(scan,3000);}
 async function importExistingPreview(request){return locked(async()=>{
  if(!databaseReader)fail('DATABASE_IMPORT_UNAVAILABLE');
  const {selected,files}=await pickSource(request,{
   title:'選擇 Cosmos Memory SQLite 記憶庫',properties:['openFile'],
   filters:[{name:'Cosmos Memory SQLite',extensions:['sqlite3','sqlite','db']}]
  });
  scope.check(selected);
  const filename=files[0];checked(filename);
  const data=await databaseReader(filename);
  scope.check(selected);
  const file={filename,sha256:data.source_sha256,bytes:fs.statSync(filename).size,
              characters:data.rows.reduce((n,r)=>n+r.content.length,0)};
  const v=preview([file],'database',{data,selected});
  v.import_preview.records_count=data.rows.length;
  v.import_preview.scope=selected.project?[selected.project]:[...new Set(data.rows.map(r=>r.galaxy))];
  return v;
 });}
 async function importExistingCommit(request){return locked(async()=>{
  const v=take(request,'database'),f=v.files[0];beginProgress(v.data.rows.length+v.data.links.length);
  if(hash(fs.readFileSync(f.filename))!==f.sha256)fail('IMPORT_SOURCE_CHANGED');
  const epoch=projectEpoch,permitted=()=>epoch===projectEpoch;
  const key=v.selected.project?'database-scope\n'+JSON.stringify([f.filename,v.selected.project]):'database\n'+f.filename;
  if(state.seen[key]?.status==='stopped')fail('IMPORT_PARTIAL_REVIEW_REQUIRED');
  if(state.seen[key]?.status==='in_progress')fail('IMPORT_PREVIOUS_OUTCOME_UNKNOWN');
  if(state.seen[key]?.sha256===f.sha256){progressStep(0,progress.total);finishProgress('completed');return response('IMPORT_COMPLETED',{imported:0,skipped:v.data.rows.length});}
  const map={},receipts=[];updateProgress({phase:'importing'});
  const refused=reserve(key,{sha256:f.sha256,ids:[]});
  function stopDatabaseImport(){refused();fail('IMPORT_SCOPE_CHANGED');}
  for(const row of v.data.rows){
   const r=await save({action:'add',galaxy:v.selected.project||row.galaxy,title:row.title,content:row.content,source:row.source,kind:row.kind,tags:JSON.parse(row.tags)},permitted,refused);
   if(!r)stopDatabaseImport();
   map[row.id]=r.memory_id;receipts.push(r);progressStep(1);state.seen[key].ids.push(r.memory_id);persist();
  }
  for(const link of v.data.links)if(map[link.from_id]&&map[link.to_id]&&['supports','contradicts','supersedes','related','depends_on'].includes(link.relation)){
   if(!await save({action:'relate',fromId:map[link.from_id],toId:map[link.to_id],relation:link.relation},permitted,refused))stopDatabaseImport();
   progressStep(1);
  }
  state.seen[key]={...state.seen[key],status:'complete',id_map:map};persist();finishProgress('completed');onChange();return response('IMPORT_COMPLETED',{imported:receipts.length,id_map:map,receipts});
 });}
 function stopUnknown(){stopped=true;state.enabled=false;clearInterval(timer);timer=null;try{persist();}catch{}}
 function shutdown(){stopped=true;clearInterval(timer);timer=null;pending.clear();}
 async function quiesce(){state.enabled=false;stopped=true;clearInterval(timer);timer=null;const until=Date.now()+30000;while(busy&&Date.now()<until)await new Promise(r=>setTimeout(r,25));if(busy)return error(Error('IMPORT_QUIESCE_TIMEOUT'));persist();return response('IMPORT_QUIESCED');}
 async function clearForReset(nextGeneration){if(busy)return error(Error('BUSY'));const archived=archiveState();storeGeneration=String(nextGeneration);state=emptyState();stopped=false;pending.clear();lastError=null;lastRun=null;beginProgress(0);finishProgress('idle');persist();return response('IMPORT_RESET_STATE_READY',{archived_state:archived});}
 function cancel(t){pending.delete(t);return response('CANCELLED');}
 start();
 return Object.freeze({invalidateImportScope,importPick,importCommit,autoPick,autoEnable,autoDisable,autoStatus,importExistingPreview,importExistingCommit,cancel,scanNow:scan,isBusy:()=>busy,shutdown,stopUnknown,quiesce,clearForReset});
}
module.exports={createSourceScope,createImportManager,textFile,exportedGroups};
