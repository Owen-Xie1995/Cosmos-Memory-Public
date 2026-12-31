'use strict';
// Local task modules coordinate the existing import parser and Core bridge.
// Rules remain the default. A registered local model requires separate selected-source consent; no inferred relationship is auto-saved.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {textFile}=require('./import_manager.cjs');
const {createClassificationCorrections,correctionKey}=require('./classification_corrections.cjs');
const Tasks=require('./agent_tasks.cjs');
const FORMAT='cosmos-knowledge-pipeline-v1';
const ID=/^star-[0-9a-f]{12}$/;
const TEXT=new Set(['.md','.markdown','.txt','.json','.jsonl']);
const DATABASE=new Set(['.sqlite','.sqlite3','.db']);
const DENIED=/^(auth|credentials?|secrets?|tokens?|cookies?|config)(\.|$)/i;
const FLAGS=Object.freeze({runtime_release_allowed:false,model_use_allowed:false,network_send_allowed:false,can_answer:false,adoption_allowed:false});
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const fail=code=>{throw Error(code);};
const clone=value=>JSON.parse(JSON.stringify(value));
function checked(filename,directory=false){
 if(typeof filename!=='string'||!path.isAbsolute(filename))fail('ABSOLUTE_SOURCE_REQUIRED');
 for(let p=filename;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())fail('SOURCE_SYMLINK_REJECTED');if(p===path.dirname(p))break;}
 const s=fs.statSync(filename);if(directory?!s.isDirectory():!s.isFile())fail('SOURCE_TYPE_REJECTED');
 if(typeof process.getuid==='function'&&s.uid!==process.getuid())fail('SOURCE_OWNER_MISMATCH');return s;
}
function boundedProject(value){if(typeof value!=='string'||value.length>160||/[\x00-\x1f]/.test(value))fail('INVALID_PROJECT');if(value&&!value.trim())fail('INVALID_PROJECT');return value;}
function sourceDigest(filename){const before=checked(filename);if(before.size>32*1024*1024)fail('SOURCE_FILE_TOO_LARGE');const bytes=fs.readFileSync(filename),after=fs.statSync(filename);if(before.ino!==after.ino||before.mtimeMs!==after.mtimeMs||bytes.length!==after.size)fail('SOURCE_CHANGED_DURING_READ');return hash(bytes);}
function walk(folder,depth=0,output=[]){
 checked(folder,true);for(const e of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
  if(output.length>=500)fail('PIPELINE_SOURCE_COUNT_LIMIT');if(e.name.startsWith('.')||DENIED.test(e.name)||e.isSymbolicLink())continue;
  const p=path.join(folder,e.name);if(e.isDirectory()&&depth<4)walk(p,depth+1,output);else if(e.isFile()&&TEXT.has(path.extname(p).toLowerCase()))output.push(p);
 }return output;
}
const TOPICS=[
 {match:/論文|文獻|研究|引用|\b(paper|research|thesis|citation)\b/i,topic:'研究方法',domain:'研究',subtopic:'來源與論證'},
 {match:/記憶|召回|接續|\b(memory|recall|context|skill)\b/i,topic:'記憶接續',domain:'軟體工程',subtopic:'來源記憶'},
 {match:/介面|桌面|星圖|視覺|\b(ui|desktop|canvas|webgl|visual)\b/i,topic:'產品介面',domain:'軟體工程',subtopic:'互動與視覺'},
 {match:/發佈|發布|部署|版本|\b(release|deploy|version|build)\b/i,topic:'版本發布',domain:'軟體工程',subtopic:'發布流程'},
 {match:/測試|驗收|錯誤|\b(test|verification|acceptance|bug)\b/i,topic:'測試與品質',domain:'軟體工程',subtopic:'功能驗證'},
 {match:/排程|時間|時槽|\b(schedule|deadline|time slot)\b/i,topic:'排程管理',domain:'專案管理',subtopic:'時間安排'}
];
function classifyUnit(content,options={}){
 const uncertain=/未知|未確認|假設|可能|尚未決定|無法判定|\b(unknown|hypothesis|perhaps|uncertain|undecided)\b/i.test(content);
 const task=/待辦|下一步|待完成|尚待|未完成|\b(todo|next step|action item|pending|follow[- ]up)\b/i.test(content);
 const decision=/決策|決定|採用|政策|規則|\b(decision|decided|policy|we chose|we choose)\b/i.test(content);
 const kind=uncertain?'hypothesis':task?'task':decision?'decision':'fact';
 const matches=TOPICS.filter(rule=>rule.match.test(content));
 const tags=[...new Set(['classification:local-rule-v1',...(matches.length?matches.flatMap(r=>['domain:'+r.domain,'topic:'+r.topic,'subtopic:'+r.subtopic]):['topic:未分類'])])].slice(0,18);
 return {kind,tags,status:'draft',engine:'local_rules_v1',model_used:false,classification_status:'suggested',uncertain,
  basis:matches.length?'bounded_keyword_cues':'unclassified_fallback',project:options.project||null};
}
function segments(text){
 const results=[];let cursor=0;
 const add=(start,end)=>{
  while(start<end&&/\s/u.test(text[start]))start++;
  while(end>start&&/\s/u.test(text[end-1]))end--;
  while(start<end){let next=Math.min(end,start+2400);if(next<end&&/[\uDC00-\uDFFF]/.test(text[next]))next--;
   results.push({start,end:next,content:text.slice(start,next)});start=next;}
 };
 for(const m of text.matchAll(/\n[ \t]*\n+/g)){add(cursor,m.index);cursor=m.index+m[0].length;}add(cursor,text.length);return results;
}
function extractUnits(file,corrections={}){
 const units=[],occurrences=new Map();
 for(let part=0;part<file.parts.length;part++)for(const segment of segments(file.parts[part])){
  const galaxy=boundedProject(file.partProjects[part]),contentHash=hash(Buffer.from(segment.content)),occurrence=occurrences.get(contentHash)||0;occurrences.set(contentHash,occurrence+1);
  const id=hash(Buffer.from(JSON.stringify([file.filename,galaxy,contentHash,occurrence]))),rules=classifyUnit(segment.content,{project:galaxy}),manual=corrections[hash(Buffer.from(JSON.stringify([file.filename,galaxy,contentHash])))];
  const classification=manual?{...rules,...manual,classification_status:'user_corrected',engine:'user_correction'}:rules;
  const source=pathToFileURL(file.filename).href+'#sha256='+file.sha256+'&parsed_part='+(part+1)+'&start='+segment.start+'&end='+segment.end+'&offset=utf16';
  if(source.length>1000)fail('SOURCE_LOCATOR_TOO_LONG');
  units.push({id,kind:'memory',status:'pending',filename:file.filename,source_name:path.basename(file.filename),source_key:file.key,source_sha256:file.sha256,
   content_hash:contentHash,content:segment.content,title:Array.from(segment.content.split('\n')[0].replace(/^#+\s*/,'' )).slice(0,120).join('')||file.partTitles[part],
   galaxy:classification.project||galaxy,memory_kind:classification.kind,tags:classification.tags,source,classification,
   locator:{domain:'parsed_source_chunk',part:part+1,start:segment.start,end:segment.end,offset_unit:'utf16'},memory_id:null,error:null,retryable:false});
 }return units;
}

function createKnowledgePipeline({bridge,stateDirectory,canWrite=()=>true,onChange=()=>{},onUnknown=()=>{},databaseReader,storeGeneration='legacy',scanIntervalMs=3000,modelAdapter=null,recordClassification=null}){
 checked(stateDirectory,true);const directoryStat=fs.statSync(stateDirectory);if(directoryStat.mode&0o077)fail('PIPELINE_STATE_DIRECTORY_UNSAFE');
 const stateFile=path.join(stateDirectory,'knowledge-pipeline-v1.json'),pendingFile=stateFile+'.pending',previews=new Map();
 let state,work=null,closed=false,timer=null,analysisModule=null,abortModel=null;
 const adapter=modelAdapter||Tasks.createLocalModelAdapter();
 const corrections=createClassificationCorrections({stateDirectory,generation:String(storeGeneration)});
 const generation=()=>String(storeGeneration);
 const empty=()=>({format:FORMAT,engine:'local_rules_v1',requested_engine:'rules',model_used:false,agents:Tasks.stages(),generation:generation(),phase:'idle',job_id:null,automatic:false,sources:[],items:[],history:{},corrections:{},suggestions:[],last_error:null,updated_at:new Date().toISOString()});
 function persist(){state.updated_at=new Date().toISOString();const bytes=Buffer.from(JSON.stringify(state)+'\n');if(bytes.length>24*1024*1024)fail('PIPELINE_STATE_LIMIT');const fd=fs.openSync(pendingFile,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(pendingFile,stateFile);const dir=fs.openSync(stateDirectory,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}
 function archive(){if(!fs.existsSync(stateFile))return null;const name='knowledge-pipeline-before-'+Date.now()+'-'+crypto.randomUUID()+'.json',target=path.join(stateDirectory,name);fs.copyFileSync(stateFile,target,fs.constants.COPYFILE_EXCL);const fd=fs.openSync(target,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return name;}
 if(fs.existsSync(pendingFile))fail('PIPELINE_STATE_RECOVERY_REQUIRED');
 if(fs.existsSync(stateFile)){
  const s=checked(stateFile);if(s.mode&0o077||s.size>24*1024*1024)fail('PIPELINE_STATE_UNSAFE');state=JSON.parse(fs.readFileSync(stateFile,'utf8'));
  if(state.format!==FORMAT||!Array.isArray(state.items)||state.items.length>2000||!Array.isArray(state.sources)||state.sources.length>500||typeof state.history!=='object'||typeof state.corrections!=='object')fail('PIPELINE_STATE_INVALID');
  if(state.generation!==generation()){archive();state=empty();state.phase='paused';persist();}
  else {const unresolved=state.items.filter(i=>i.status==='in_progress');if(unresolved.length){for(const i of unresolved){i.status='unknown';i.retryable=false;i.error='INTERRUPTED_COMMIT_OUTCOME_UNKNOWN';}state.phase='outcome_unknown';state.automatic=false;state.last_error='INTERRUPTED_COMMIT_OUTCOME_UNKNOWN';persist();}
   else if(state.phase==='running'){state.phase='paused';state.last_error='INTERRUPTED_QUEUE_REQUIRES_CONTINUE';persist();}
   // A local model selection belongs to the current desktop session. Reopening
   // the app cannot silently reactivate a previously selected model endpoint.
   if(state.requested_engine==='local_model'&&state.automatic){state.resume_automatic=false;state.automatic=false;state.phase='paused';state.last_error='MODEL_SESSION_REQUIRES_NEW_SELECTION';persist();}}
 }else{state=empty();persist();}
 if(state.items.some(i=>i.status==='unknown'))onUnknown({code:'PIPELINE_PREVIOUS_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'});
 const response=(code,extra={})=>({ok:true,code,...extra,permissions:FLAGS});
 const error=e=>({ok:false,code:/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'PIPELINE_OPERATION_FAILED',permissions:FLAGS});
 function agentPhase(id,phase,extra={}){state.agents??=Tasks.stages(state.requested_engine||'rules');state.agents[id]={...state.agents[id],phase,...extra};}
 function status(){const counts={total:state.items.length,pending:0,saved:0,skipped:0,failed:0,unknown:0,cancelled:0,in_progress:0};for(const i of state.items)if(Object.hasOwn(counts,i.status))counts[i.status]++;
  const items=state.items.slice(-100).map(i=>({id:i.id,status:i.status,title:i.title,kind:i.memory_kind,tags:i.tags,memory_id:i.memory_id,source_name:i.source_name,error:i.error,retryable:i.retryable,classification:i.classification,source:i.source,analysis_ledger:i.analysis_ledger}));
  return response('PIPELINE_STATUS',{pipeline:{format:FORMAT,engine:state.engine||'local_rules_v1',requested_engine:state.requested_engine||'rules',model_used:state.model_used===true,agents:clone(state.agents||Tasks.stages()),model_adapter:Tasks.adapterAvailability(adapter),generation:state.generation,phase:state.phase,automatic:state.automatic,job_id:state.job_id,
   source_count:state.sources.length,counts,progress:{processed:counts.saved+counts.skipped+counts.failed+counts.unknown+counts.cancelled,total:counts.total},items,suggestions:clone(state.suggestions.slice(0,40)),last_error:state.last_error,
   can_resume:(state.requested_engine!=='local_model'||state.model_analysis_phase==='completed')&&state.phase==='paused'&&(counts.pending>0||state.resume_automatic===true)&&!counts.unknown&&!counts.failed,can_retry:counts.failed>0&&!counts.unknown&&state.items.some(i=>i.status==='failed'&&i.retryable),has_unknown:counts.unknown>0,
   limitations:[state.model_used===true?'Local model proposals; source excerpts checked, semantic quality and truth unverified':'Local keyword rules or explicit protocol fixture; no generative model used','Imported metadata is saved with Draft content; analysis ledger remains suggested until separately approved','Suggested links are not saved until separately approved']}});
 }
 async function prepare(options){
  const project=boundedProject(options?.project||''),folder=options?.folder||null,files=options?.files||[];
  if(folder&&files.length)fail('CHOOSE_FILES_OR_FOLDER');if(!folder&&(!Array.isArray(files)||!files.length))fail('SOURCE_REQUIRED');
  if(folder){checked(folder,true);if(folder===path.parse(folder).root||folder===require('node:os').homedir())fail('CHOOSE_SPECIFIC_MEMORY_FOLDER');}
  const selected=folder?walk(folder):[...new Set(files)];if(selected.length>500)fail('PIPELINE_SOURCE_COUNT_LIMIT');
  const units=[],sources=[],importedRelations=[];let bytes=0;
  for(const filename of selected){const ext=path.extname(filename).toLowerCase();if(DENIED.test(path.basename(filename))||path.basename(filename).startsWith('.'))fail('SOURCE_NAME_REJECTED');
   if(TEXT.has(ext)){const f=textFile(filename,project);bytes+=f.bytes;sources.push({filename,sha256:f.sha256,bytes:f.bytes,project,kind:'text'});units.push(...extractUnits(f,state.corrections).map(u=>corrections.applyToUnit(u)));}
   else if(DATABASE.has(ext)&&databaseReader&&!folder){
    const digest=sourceDigest(filename),data=await databaseReader(filename);if(data.source_sha256!==digest)fail('SOURCE_CHANGED_DURING_READ');
    sources.push({filename,sha256:digest,bytes:checked(filename).size,project,kind:'database'});bytes+=checked(filename).size;
    const sourceItemIds=new Map();for(const row of data.rows){if(typeof row.content!=='string'||!row.content.trim()||row.content.length>20000)fail('DATABASE_ROW_INVALID');const galaxy=project||row.galaxy,classification=classifyUnit(row.content,{project:galaxy}),tags=typeof row.tags==='string'?JSON.parse(row.tags):row.tags;
     const source=row.source+(row.source.includes('#')?'&':'#')+'imported_database_sha256='+digest+'&original_memory_id='+encodeURIComponent(row.id);if(source.length>1000)fail('SOURCE_LOCATOR_TOO_LONG');
     units.push({id:hash(Buffer.from(JSON.stringify([filename,galaxy,row.id,hash(Buffer.from(row.content))]))),kind:'memory',status:'pending',filename,source_name:path.basename(filename),source_key:filename,source_sha256:digest,content_hash:hash(Buffer.from(row.content)),content:row.content,title:row.title,galaxy,memory_kind:['fact','decision','task','hypothesis'].includes(row.kind)?row.kind:classification.kind,tags:Array.isArray(tags)?tags.slice(0,18):classification.tags,source,classification:{...classification,classification_status:'imported_metadata_unassessed'},memory_id:null,error:null,retryable:false,original_memory_id:row.id});
     sourceItemIds.set(row.id,units.at(-1).id);
    }
    for(const link of data.links||[])if(sourceItemIds.has(link.from_id)&&sourceItemIds.has(link.to_id)&&['supports','contradicts','supersedes','related','depends_on'].includes(link.relation))importedRelations.push({from_item:sourceItemIds.get(link.from_id),to_item:sourceItemIds.get(link.to_id),relation:link.relation,source_sha256:digest});
   }else fail('UNSUPPORTED_PIPELINE_SOURCE');
   if(bytes>32*1024*1024||units.length>2000)fail('PIPELINE_BATCH_LIMIT');
  }
  // A manual correction may point to a different project. Require review
  // instead of silently overriding either the selection or the correction.
  if(project&&units.some(unit=>unit.galaxy!==project))fail('IMPORT_PROJECT_CONFLICT');
  return {sources,units,importedRelations,scope:{folder,project},bytes};
 }
 function invalidateImportScope(reason){
  previews.clear();
  if(reason!=='project'||state.scope_revoked||!state.job_id)return;
  abortModel?.abort();
  state.scope_revoked=true;state.automatic=false;state.resume_automatic=false;state.model_scope_approval=null;
  if(['paused','running'].includes(state.phase)){
   state.phase='cancelled';state.last_error='IMPORT_SCOPE_CHANGED';
  }
  for(const item of state.items){
   if(item.status==='pending')item.status='cancelled';
   if(item.status==='failed')item.retryable=false;
  }
  persist();
 }
 async function preview(options,checkScope=()=>{}){try{if(work||state.items.some(i=>['pending','in_progress','unknown'].includes(i.status)))fail('PIPELINE_CURRENT_JOB_NOT_CLOSED');const prepared=await prepare(options),token=crypto.randomUUID();checkScope();previews.set(token,{...prepared,expires:Date.now()+120000});return response('PIPELINE_PREVIEW_READY',{preview:{token,engine:'local_rules_v1',model_used:false,source_count:prepared.sources.length,memory_count:prepared.units.length,source_bytes:prepared.bytes,scope:{project:prepared.scope.project||null,source_names:prepared.sources.map(s=>path.basename(s.filename))},items:prepared.units.slice(0,12).map(i=>({title:i.title,content:i.content.slice(0,400),source:i.source,kind:i.memory_kind,tags:i.tags,status:'draft',classification:i.classification})),all_saved_as:'draft',inferred_relations_not_saved:true}});}catch(e){return error(e);}}
 function take(token){const p=previews.get(token);previews.delete(token);if(!p||Date.now()>p.expires)fail('PIPELINE_PREVIEW_EXPIRED');return p;}
 function validatePreview(token){try{const p=previews.get(token);if(!p||Date.now()>p.expires)fail('PIPELINE_PREVIEW_EXPIRED');for(const s of p.sources)if(sourceDigest(s.filename)!==s.sha256)fail('PIPELINE_SOURCE_CHANGED');return response('PIPELINE_PREVIEW_VALID',{source_count:p.sources.length,memory_count:p.units.length});}catch(e){return error(e);}}
 async function analyze(snapshot){
  if(!snapshot?.nodes)return;
  try{analysisModule??=import(pathToFileURL(path.join(__dirname,'renderer/knowledge_suggestions.js')).href);const {suggestKnowledge}=await analysisModule;const analysis=suggestKnowledge(snapshot.nodes,snapshot.links,{maxNodes:500,maxPairs:10000,maxSuggestions:30});state.suggestions=[...analysis.suggestions,...(state.classification_proposals||[])];
   const nodes=snapshot.nodes.slice(0,500),seen=new Set(state.suggestions.map(s=>[s.action?.from_id,s.action?.to_id,s.action?.relation].join('|'))),byId=new Map(nodes.map(n=>[n.id,n])),items=new Map(state.items.map(i=>[i.id,i]));
   for(const link of state.importedRelations||[]){if(state.suggestions.length>=40)break;const a=byId.get(items.get(link.from_item)?.memory_id),b=byId.get(items.get(link.to_item)?.memory_id);if(!a||!b||a.galaxy!==b.galaxy)continue;
    if((snapshot.links||[]).some(l=>l.from_id===a.id&&l.to_id===b.id&&l.relation===link.relation))continue;
    state.suggestions.push({id:'source-relation-'+hash(Buffer.from(JSON.stringify([a.id,b.id,link.relation,link.source_sha256]))),type:link.relation,status:'suggested',origin:'selected_database_relation_pending_import',source_ids:[a.id,b.id],source_versions:{[a.id]:a.row_version,[b.id]:b.row_version},evidence:[a,b].map(n=>({memory_id:n.id,row_version:n.row_version,source:n.source,excerpt:n.content.slice(0,400)})),action:{kind:'relate',from_id:a.id,to_id:b.id,relation:link.relation},needs_review:true,automatically_persisted:false,reasons:['relation_stored_in_selected_source_database_not_yet_saved_here']});
   }
   for(const a of nodes){if(state.suggestions.length>=40)break;const cue=/取代|新版|supersed|replac/i.test(a.content)?'supersedes':/依賴|前置|depends on|requires/i.test(a.content)?'depends_on':/支持|證據|supports?|evidence/i.test(a.content)?'supports':null;if(!cue)continue;
    for(const b of nodes){if(state.suggestions.length>=40)break;if(a.id===b.id||a.galaxy!==b.galaxy||!b.title||b.title.length<4||(!a.content.includes(b.id)&&!a.content.includes(b.title)))continue;
     const key=[a.id,b.id,cue].join('|');if(seen.has(key)||(snapshot.links||[]).some(l=>l.from_id===a.id&&l.to_id===b.id&&l.relation===cue))continue;seen.add(key);
     state.suggestions.push({id:'pipeline-'+hash(Buffer.from(key+a.row_version+b.row_version)),type:cue,status:'suggested',engine:'local_rules_v1',model_used:false,source_ids:[a.id,b.id],source_versions:{[a.id]:a.row_version,[b.id]:b.row_version},evidence:[a,b].map(n=>({memory_id:n.id,row_version:n.row_version,source:n.source,excerpt:n.content.slice(0,400)})),action:{kind:'relate',from_id:a.id,to_id:b.id,relation:cue},needs_review:true,automatically_persisted:false,reasons:['explicit_reference_and_relation_keyword_not_semantic_verification']});
    }
   }
   state.suggestions.push(...Tasks.modelRelationshipSuggestions(state.model_relationships,state.items,snapshot,state.model_used===true));
   state.suggestions=state.suggestions.slice(0,60);
  }catch{state.suggestions=[];state.analysis_warning='RELATION_SUGGESTIONS_UNAVAILABLE';}
 }
 function stopWith(item,code,retryable,unknown=false){for(const id of ['import','extraction','classification','relationships'])if(state.agents?.[id]?.phase==='running')agentPhase(id,'failed',{error:code});item.status=unknown?'unknown':'failed';item.error=code;item.retryable=retryable&&!unknown&&!state.scope_revoked;state.phase=unknown?'outcome_unknown':'failed';state.last_error=code;state.automatic=false;if(unknown)onUnknown({code,write_outcome:'UNKNOWN'});}
 async function recordImportedClassification(item,node){
  if(typeof recordClassification!=='function')return;
  if(!node||!ID.test(node.id)||typeof node.row_version!=='string')fail('PIPELINE_CLASSIFICATION_READBACK_REQUIRED');
  const tags=typeof node.tags==='string'?JSON.parse(node.tags):node.tags,c={kind:node.kind,tags:tags.filter(t=>!t.startsWith('classification:')).slice(0,15)};
  for(const [field,prefix]of [['domain','domain:'],['topic','topic:'],['subtopic','subtopic:']]){const label=tags.find(t=>t.startsWith(prefix));if(label)c[field]=label.slice(prefix.length);}
  const p=adapter.status().provider;
  const analyzer=state.model_used===true?{engine:'local_model',name:p?.id||'Local Provider',model:p?.model||'unknown'}:{engine:'rules',name:state.engine==='protocol_fixture_v1'?'Synthetic protocol fixture (not AI)':'Local Rules v1'};
  const proposal={memory_id:node.id,row_version:node.row_version,classification:c,evidence:[{memory_id:node.id,row_version:node.row_version,excerpt:node.content.slice(0,2000)}],analyzer,relations:[]};
  const r=await recordClassification({node,proposal,request_id:'pipeline-'+state.job_id+'-'+node.id});
  item.analysis_ledger={status:r?.ok?'suggested':'blocked',code:r?.code||'PIPELINE_CLASSIFICATION_LEDGER_UNKNOWN',imported_metadata_already_saved:true};persist();
  if(!r?.ok){state.phase=r?.write_outcome==='UNKNOWN'?'outcome_unknown':'paused';state.automatic=false;state.last_error=r?.code||'PIPELINE_CLASSIFICATION_LEDGER_UNKNOWN';if(r?.write_outcome==='UNKNOWN')onUnknown(r);persist();}
 }
 async function pump(){
  if(work||closed||state.phase!=='running')return;
  work=(async()=>{
   if(state.requested_engine==='local_model'&&state.model_analysis_phase==='pending'){
    try{
     for(const id of ['extraction','classification','relationships'])agentPhase(id,'running',{mode:'local_model'});persist();
     const pending=state.model_pending_units||state.items,plan=Tasks.modelPlan(pending);abortModel=new AbortController();
     const analysis=await adapter.analyze(plan.request,{consent:state.model_consent,signal:abortModel.signal});abortModel=null;
     if(state.scope_revoked)return;
     state.analysis_process=analysis.process||null;state.model_analysis_phase=analysis.ok?'completed':'failed';
     if(analysis.capture){const prefix=path.join(stateDirectory,'agent-analysis-'+state.job_id);for(const key of ['stdout','stderr'])fs.writeFileSync(prefix+'.'+key,analysis.capture[key],{flag:'wx',mode:0o600});}
     if(!analysis.ok){state.automatic=false;state.resume_automatic=false;state.phase=analysis.code==='MODEL_CANCELLED'?(state.phase==='cancelled'?'cancelled':'paused'):'failed';state.last_error=analysis.code;agentPhase('import',analysis.code==='MODEL_CANCELLED'?'cancelled':'failed',{error:analysis.code});for(const id of ['extraction','classification','relationships'])agentPhase(id,analysis.code==='MODEL_CANCELLED'?'cancelled':'failed',{error:analysis.code,model_used:analysis.model_used===true});persist();return;}
     const pendingIds=new Set(pending.map(u=>u.id));state.items=[...state.items.filter(u=>!pendingIds.has(u.id)),...Tasks.unitsFromModel(analysis,plan).map(u=>corrections.applyToUnit(u))].slice(-2000);state.model_source_history??={};for(const u of pending)state.model_source_history[u.id]={provider_digest:adapter.status().provider_digest,analyzed_at:new Date().toISOString()};state.model_pending_units=null;state.model_relationships=analysis.proposals.relationships;state.model_used=analysis.model_used===true;state.engine=state.model_used?'local_model_v1':'protocol_fixture_v1';
     for(const id of ['extraction','classification'])agentPhase(id,'completed',{mode:state.model_used?'local_model':'simulation',model_used:state.model_used});agentPhase('relationships','running',{mode:state.model_used?'local_model':'simulation',model_used:state.model_used});persist();
    }catch(e){state.automatic=false;state.resume_automatic=false;state.phase='failed';state.model_analysis_phase='failed';state.last_error=/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'MODEL_ANALYSIS_STOPPED';agentPhase('import','failed',{error:state.last_error});for(const id of ['extraction','classification','relationships'])agentPhase(id,'failed',{error:state.last_error});try{persist();}catch{}return;}
   }
   for(const item of state.items){if(closed||state.phase!=='running')break;if(item.status!=='pending')continue;
    try{
     if(state.scope?.project&&item.galaxy!==state.scope.project){stopWith(item,'IMPORT_PROJECT_CONFLICT',false);persist();break;}
     if(sourceDigest(item.filename)!==item.source_sha256){stopWith(item,'PIPELINE_SOURCE_CHANGED',false);persist();break;}
     if(!canWrite()){state.phase='paused';state.last_error='PIPELINE_WAITING_FOR_WRITE_COORDINATION';persist();break;}
     const prior=state.history[item.id];if(prior?.memory_id){item.status='skipped';item.memory_id=prior.memory_id;persist();continue;}
     const read=await bridge.refresh();if(state.scope_revoked)break;if(!read.ok){stopWith(item,read.code||'PIPELINE_READ_BLOCKED',true);persist();break;}
     if(closed||state.phase!=='running'||item.status!=='pending')break;
     const sourceBase=item.source.split('#')[0],existing=read.state?.nodes?.find(n=>n.galaxy===item.galaxy&&n.content===item.content&&String(n.source).split('#')[0]===sourceBase);
     if(existing){item.status='skipped';item.memory_id=existing.id;state.history[item.id]={memory_id:existing.id,content_hash:item.content_hash};persist();continue;}
     if((read.state?.nodes?.length||0)>=2000){stopWith(item,'IMPORT_CAPACITY_LIMIT',false);persist();break;}
     const op={action:'add',galaxy:item.galaxy,title:item.title,content:item.content,source:item.source,kind:item.memory_kind,tags:item.tags};
     const reviewed=await bridge.preview(op);if(state.scope_revoked)break;if(!reviewed.ok){stopWith(item,reviewed.code||'PIPELINE_PREVIEW_REJECTED',true);persist();break;}
     if(closed||state.phase!=='running'||item.status!=='pending')break;
     if(!canWrite()){state.phase='paused';state.last_error='PIPELINE_WAITING_FOR_WRITE_COORDINATION';persist();break;}
     if(sourceDigest(item.filename)!==item.source_sha256){stopWith(item,'PIPELINE_SOURCE_CHANGED',false);persist();break;}
     item.status='in_progress';item.attempted_at=new Date().toISOString();item.error=null;persist();
     let result;try{result=await bridge.commit({previewId:reviewed.previewId});}catch{stopWith(item,'PIPELINE_COMMIT_OUTCOME_UNKNOWN',false,true);persist();break;}
     if(result.write_outcome==='UNKNOWN'){stopWith(item,result.code||'PIPELINE_COMMIT_OUTCOME_UNKNOWN',false,true);persist();break;}
     const receipt=result.last_write;
     if(receipt?.action==='add'&&ID.test(receipt.memory_id)){
      item.memory_id=receipt.memory_id;item.status='saved';item.retryable=false;item.receipt={memory_id:receipt.memory_id,writer_pid:receipt.writer_pid||null,status:receipt.status||'draft'};
      state.history[item.id]={memory_id:receipt.memory_id,content_hash:item.content_hash,source_key:item.source_key};
      persist();onChange({kind:'pipeline_memory_saved',memory_id:item.memory_id});
      if(result.state)await analyze(result.state);
      if(!result.ok){state.phase='paused';state.last_error='PIPELINE_SAVED_READBACK_BLOCKED';persist();break;}
      if(state.scope_revoked)break;
      try{await recordImportedClassification(item,result.state?.nodes?.find(n=>n.id===item.memory_id));if(state.phase!=='running')break;}
      catch(e){state.phase='paused';state.automatic=false;state.last_error=/^[A-Z0-9_]+$/.test(e.message)?e.message:'PIPELINE_CLASSIFICATION_LEDGER_BLOCKED';persist();break;}
     }else if(result.ok){stopWith(item,'PIPELINE_RECEIPT_UNKNOWN',false,true);persist();break;}
     else {stopWith(item,result.code||'PIPELINE_COMMIT_REJECTED',true);persist();break;}
    }catch(e){const unknown=item.status==='in_progress';stopWith(item,unknown?'PIPELINE_PERSISTENCE_OR_COMMIT_UNKNOWN':e.message, !unknown&&e.message!=='PIPELINE_SOURCE_CHANGED',unknown);try{persist();}catch{}break;}
   }
   if(state.phase==='running'){state.phase='completed';state.last_error=null;agentPhase('import','completed');agentPhase('relationships','completed',{model_used:state.model_used===true});persist();}
   if(!closed){try{const r=await bridge.refresh();if(r.ok){await analyze(r.state);persist();}}catch{}}
  })().finally(()=>{work=null;});
  return work;
 }
 async function start(token,options={}){try{if(work||closed)fail('PIPELINE_BUSY');if(state.items.some(i=>['pending','in_progress','unknown'].includes(i.status)))fail('PIPELINE_CURRENT_JOB_NOT_CLOSED');if(!canWrite())fail('PIPELINE_WRITES_BLOCKED');const engine=options.engine||'rules';if(!['rules','local_model'].includes(engine))fail('PIPELINE_ENGINE_INVALID');if(engine==='local_model'&&(!Tasks.adapterAvailability(adapter).available||options.modelApproved!==true))fail(Tasks.adapterAvailability(adapter).available?'MODEL_APPROVAL_REQUIRED':'MODEL_NOT_CONFIGURED');const p=take(token);
   if(engine==='local_model'){if(options.automatic===true&&(!p.scope.folder||options.continuousModelApproved!==true))fail('MODEL_CONTINUOUS_SOURCE_APPROVAL_REQUIRED');const plan=Tasks.modelPlan(p.units),a=adapter.status(),now=Date.now();p.modelConsent={format:Tasks.FORMATS.consent,approved:true,provider_id:a.provider.id,provider_digest:a.provider_digest,model:a.provider.model,model_version:a.provider.version,request_digest:Tasks.requestDigest(plan.request),purpose:'selected_source_memory_analysis',approved_at:new Date(now).toISOString(),expires_at:new Date(now+120000).toISOString()};p.modelScopeApproval={provider_digest:a.provider_digest,provider_id:a.provider.id,model:a.provider.model,model_version:a.provider.version,folder:p.scope.folder,project:p.scope.project,continuous:options.automatic===true&&options.continuousModelApproved===true,approved_at:new Date(now).toISOString()};}
   for(const s of p.sources)if(sourceDigest(s.filename)!==s.sha256)fail('PIPELINE_SOURCE_CHANGED');
   if(state.items.length)archive();state.items=p.units;state.sources=p.sources;state.importedRelations=p.importedRelations;state.scope=p.scope;state.scope_revoked=false;state.job_id=crypto.randomUUID();state.requested_engine=engine;state.engine=engine==='local_model'?'local_model_pending':'local_rules_v1';state.model_used=false;state.agents=Tasks.stages(engine);agentPhase('import','running');for(const id of ['extraction','classification'])agentPhase(id,engine==='rules'?'completed':'idle');state.model_analysis_phase=engine==='local_model'?'pending':null;state.model_pending_units=engine==='local_model'?clone(p.units):null;state.model_source_history={};state.model_consent=p.modelConsent||null;state.model_scope_approval=p.modelScopeApproval||null;state.model_relationships=[];state.automatic=options.automatic===true;state.resume_automatic=false;state.phase='running';state.last_error=null;persist();void pump();return status();
  }catch(e){return error(e);}}
 async function pause(){try{abortModel?.abort();state.resume_automatic=state.automatic||state.resume_automatic===true;state.automatic=false;if(state.phase==='running'||state.phase==='completed'){state.phase='paused';state.last_error='PAUSED_BY_USER';}persist();return status();}catch(e){return error(e);}}
 async function quiesce(){const r=await pause();if(work)await work;return r.ok?status():r;}
 async function resume(){try{if(state.scope_revoked)fail('IMPORT_SCOPE_CHANGED');if(work||closed)fail('PIPELINE_BUSY');if(state.requested_engine==='local_model'&&state.model_analysis_phase!=='completed')fail('MODEL_NEW_APPROVAL_REQUIRED');const s=status().pipeline;if(!s.can_resume)fail(s.has_unknown?'PIPELINE_UNKNOWN_REQUIRES_REVIEW':'PIPELINE_NOT_RESUMABLE');state.automatic=state.resume_automatic===true;state.resume_automatic=false;state.phase='running';state.last_error=null;persist();void pump();return status();}catch(e){return error(e);}}
 async function cancel(){try{abortModel?.abort();state.automatic=false;state.resume_automatic=false;state.phase='cancelled';state.last_error='CANCELLED_BY_USER';for(const i of state.items)if(i.status==='pending')i.status='cancelled';persist();return status();}catch(e){return error(e);}}
 async function retry(){try{if(state.scope_revoked)fail('IMPORT_SCOPE_CHANGED');if(work||closed)fail('PIPELINE_BUSY');if(!status().pipeline.can_retry)fail('PIPELINE_NOT_RETRYABLE');for(const i of state.items)if(i.status==='failed'){if(!i.retryable)fail('PIPELINE_FAILED_ITEM_REQUIRES_NEW_PREVIEW');if(sourceDigest(i.filename)!==i.source_sha256)fail('PIPELINE_SOURCE_CHANGED');}
   for(const i of state.items)if(i.status==='failed'){i.status='pending';i.error=null;i.retryable=false;}state.phase='running';state.last_error=null;persist();void pump();return status();}catch(e){return error(e);}}
 async function clearForReset(nextGeneration,options={}){try{const kept=options.preserveToken?previews.get(options.preserveToken):null;if(options.preserveToken){const valid=validatePreview(options.preserveToken);if(!valid.ok)fail(valid.code);}const paused=await quiesce();if(!paused.ok)fail(paused.code);if(work)fail('PIPELINE_BUSY');if(fs.existsSync(pendingFile))fail('PIPELINE_STATE_RECOVERY_REQUIRED');const name=archive();storeGeneration=String(nextGeneration);corrections.setGeneration(String(nextGeneration));state=empty();state.phase='paused';previews.clear();if(kept)previews.set(options.preserveToken,kept);persist();return response('PIPELINE_RESET_STATE_READY',{archived_state:name,source_preview_preserved:!!kept});}catch(e){return error(e);}}
 async function rememberCorrection(memoryId,correction){try{if(memoryId&&typeof memoryId==='object'){const r=corrections.remember(memoryId,correction);if(!r.ok)return r;const item=state.items.find(i=>i.memory_id===memoryId.id);if(item){item.memory_kind=correction.kind;item.tags=typeof correction.tags==='string'?JSON.parse(correction.tags):correction.tags;item.galaxy=correction.galaxy;item.classification={...item.classification,classification_status:'user_corrected',engine:'user_correction',kind:item.memory_kind,tags:item.tags,project:item.galaxy};persist();}return r;}if(!ID.test(memoryId)||work)fail('PIPELINE_CORRECTION_BLOCKED');const item=state.items.find(i=>i.memory_id===memoryId);if(!item)fail('PIPELINE_MEMORY_NOT_IN_JOB');if(!['fact','decision','task','hypothesis'].includes(correction.kind)||!Array.isArray(correction.tags)||correction.tags.length>18||correction.tags.some(t=>typeof t!=='string'||!t.trim()||t.length>60||/[,\r\n]/.test(t)))fail('PIPELINE_CORRECTION_INVALID');
   const project=boundedProject(correction.project||item.galaxy);state.corrections[hash(Buffer.from(JSON.stringify([item.filename,item.galaxy,item.content_hash])))]={kind:correction.kind,tags:[...correction.tags],project};item.memory_kind=correction.kind;item.tags=[...correction.tags];item.galaxy=project;item.classification={...item.classification,kind:correction.kind,tags:[...correction.tags],project,classification_status:'user_corrected',engine:'user_correction'};persist();return response('PIPELINE_CORRECTION_RECORDED');}catch(e){return error(e);}}
 async function reorganize(nodes){try{if(work||closed)fail('PIPELINE_BUSY');if(!Array.isArray(nodes)||nodes.length<1||nodes.length>100)fail('CLASSIFICATION_SCOPE_REQUIRED');const proposals=[];for(const n of nodes){const rules=classifyUnit(n.content,{project:n.galaxy}),proposal=Tasks.classificationSuggestion(n,{kind:rules.kind,project:n.galaxy,tags:rules.tags});if(proposal)proposals.push(proposal);}state.classification_proposals=proposals;state.suggestions=[...state.suggestions.filter(s=>s.type!=='classification'),...proposals].slice(0,60);state.agents??=Tasks.stages();agentPhase('classification','completed',{mode:'rules',model_used:false,error:null});persist();onChange({kind:'classification_suggestions_ready'});return status();}catch(e){return error(e);}}
 async function scanNow(){try{if(closed||work||!state.automatic||state.phase==='outcome_unknown')return status();const model=state.requested_engine==='local_model';
   if(model){const approval=state.model_scope_approval,a=adapter.status();if(!approval?.continuous||!state.scope?.folder||approval.folder!==state.scope.folder||approval.project!==state.scope.project)fail('MODEL_CONTINUOUS_SOURCE_APPROVAL_REQUIRED');if(!a.configured||a.provider_digest!==approval.provider_digest)fail('MODEL_CONTINUOUS_PROVIDER_CHANGED');}
   const job=state.job_id,p=await prepare({...(state.scope?.folder?{folder:state.scope.folder}:{files:state.sources.map(s=>s.filename)}),project:state.scope?.project||''});if(!state.automatic||job!==state.job_id||closed)return status();let extra=p.units.filter(i=>!state.history[i.id]&&!(model&&state.model_source_history?.[i.id])&&!state.items.some(old=>old.id===i.id&&['pending','in_progress','saved','skipped','unknown'].includes(old.status)));if(!extra.length)return status();
   if(model){extra=extra.slice(0,32);const plan=Tasks.modelPlan(extra),a=adapter.status(),now=Date.now();state.model_pending_units=clone(extra);state.model_analysis_phase='pending';state.model_used=false;state.model_consent={format:Tasks.FORMATS.consent,approved:true,provider_id:a.provider.id,provider_digest:a.provider_digest,model:a.provider.model,model_version:a.provider.version,request_digest:Tasks.requestDigest(plan.request),purpose:'selected_source_memory_analysis',approved_at:new Date(now).toISOString(),expires_at:new Date(now+120000).toISOString()};state.agents=Tasks.stages('local_model');agentPhase('import','running');}
   state.items=[...state.items.filter(i=>i.status!=='cancelled'),...extra].slice(-2000);state.sources=p.sources;state.phase='running';state.last_error=null;persist();void pump();return status();}catch(e){state.automatic=false;state.phase='failed';state.last_error=e.message;try{persist();}catch{}return error(e);}}
 function shutdown(){closed=true;abortModel?.abort();clearInterval(timer);timer=null;previews.clear();if(state.phase==='running'){state.phase='paused';state.last_error='HOST_SHUTDOWN';try{persist();}catch{}}return (work||Promise.resolve()).then(()=>adapter.shutdown());}
 timer=setInterval(()=>{void scanNow();},Math.max(250,scanIntervalMs));timer.unref?.();
 return Object.freeze({invalidateImportScope,preview,validatePreview,start,status,reorganize,pause,resume,cancel,retry,quiesce,clearForReset,scanNow,rememberCorrection,shutdown,isBusy:()=>!!work,waitForIdle:async()=>{if(work)await work;return status();}});
}
module.exports={createKnowledgePipeline,classifyUnit,extractUnits};
