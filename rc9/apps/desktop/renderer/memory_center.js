// Thin UI over the fixed main-process memory controller. Paths, SQL, Core argv
// and trust decisions never originate in this renderer.
const TEXT={
 'zh-TW':{title:'記憶管理中心',intro:'備份、清空、從指定來源重建，以及還原，都在同一個流程完成。',refresh:'更新狀態',memories:'記憶',projects:'專案',relations:'已存關聯',scope:'影響範圍',scopeDefault:'目前作用中的本機記憶庫',generation:'記憶庫世代',synthetic:'隔離合成開發記憶庫',unavailable:'這個記憶庫尚未啟用受控管理；沒有執行清空或還原。',recovery:'有未完成的切換紀錄。請保留現況，完成診斷前不會重新重置或派送。',empty:'尚未取得記憶庫狀態。',reset:'清空記憶',resetIntro:'先建立一致性備份，再切換至經驗證的空白資料庫；來源檔與歷史封存保留。',resetPreview:'預覽清空範圍',rebuild:'重新建立記憶宇宙',rebuildIntro:'先選來源，再確認重置與批次重建。新增內容保存為可編輯 Draft，建議關係不自動成為事實。',files:'選文件／對話匯出',folder:'選資料夾',database:'選相容記憶庫',project:'專案（選填）',projectHint:'留白時由來源建議',sourceSelected:'本次明確選取的來源',noSource:'尚未選來源',start:'整理所選來源',sourceApprove:'我同意將這次選定的來源批次保存為本機 Draft。',rebuildPreview:'預覽重置並重建',restore:'還原記憶',restoreIntro:'只使用重置前保存的本機備份。還原前也保留目前作用中資料；不把備份混入搜尋。',backup:'選擇備份',noBackup:'目前沒有可還原的備份',restorePreview:'預覽還原',review:'核對本次操作',resetNote:'這會清空目前作用中的記憶、關係、分類與匯入／衍生索引狀態。重置前的資料保留於獨立備份，不會加入新搜尋。',rebuildNote:'這會先備份並清空目前記憶，再從本次選定來源重建。來源原件保留，匯入維持 Draft。',restoreNote:'這會將指定備份恢復為作用中記憶，並保留目前資料的獨立備份。',typed:'請輸入',approve:'我已核對筆數、影響範圍與備份，批准這一項本機操作。',confirm:'確認執行',cancel:'取消',stale:'資料已變更，這次預覽已失效。請取消並重新核對。',done:'操作已完成，正在重新讀取作用中記憶。',failed:'操作未完成',noRetry:'結果不明；請保留現況，不要直接重送。',queue:'來源整理工作佇列',rule:'本機規則整理 · 沒有使用 AI 模型',engineUnknown:'整理引擎未確認',ruleMeaning:'依來源原文、標題與標籤萃取、分類及建議。這不代表模型已理解語意，也不自動裁決矛盾或取代決策。',pause:'暫停',resume:'繼續',stop:'取消剩餘工作',retry:'重試明確失敗項',progress:'已處理',imported:'新記憶',skipped:'略過',errors:'錯誤',recent:'最近加入的星體',locate:'定位',history:'工作項目',noQueue:'目前沒有整理工作。',details:'進階狀態',classification:'分類修正由使用者決定；規則建議與正式保存的關係保持區分。',init:'尚未開始',running:'整理中',queued:'等待中',paused:'已暫停',completed:'已完成',cancelled:'已取消剩餘工作',failedPhase:'已停止：發生錯誤',unknown:'結果不明',preparing:'準備中',pending:'待核對',sourceInvalid:'來源預覽不可用；沒有開始匯入。'},
 en:{title:'Memory management',intro:'Back up, reset, rebuild from selected sources and restore in one flow.',refresh:'Refresh status',memories:'Memories',projects:'Projects',relations:'Stored links',scope:'Impact scope',scopeDefault:'The active local memory store',generation:'Store generation',synthetic:'Isolated synthetic development store',unavailable:'Controlled management is not enabled for this store. No reset or restore was performed.',recovery:'An unfinished store transition exists. Preserve it; no reset or delivery is retried automatically.',empty:'Store status has not been read.',reset:'Clear memories',resetIntro:'Create a consistent backup, then switch to a validated empty database. Source files and historical archives remain.',resetPreview:'Review reset scope',rebuild:'Rebuild the memory universe',rebuildIntro:'Choose sources first, then approve reset and batch rebuilding. New content remains editable Draft; suggested links are not automatically accepted as facts.',files:'Choose files / chat exports',folder:'Choose a folder',database:'Choose a compatible store',project:'Project (optional)',projectHint:'Leave blank for source-based suggestions',sourceSelected:'Sources explicitly chosen for this operation',noSource:'No source selected',start:'Organize selected sources',sourceApprove:'I approve saving these selected sources as local Draft memories.',rebuildPreview:'Review reset and rebuild',restore:'Restore memories',restoreIntro:'Use a local pre-reset backup. The current store is also preserved before restoration; backups are excluded from search.',backup:'Choose a backup',noBackup:'No restore backup is available',restorePreview:'Review restore',review:'Review this operation',resetNote:'This resets active memories, links, classification and import/derived-index state. Prior data remains in a separate backup excluded from new searches.',rebuildNote:'This backs up and resets the current store, then rebuilds from the selected sources. Originals remain unchanged and imports remain Draft.',restoreNote:'This restores the selected backup as active memory while preserving the current data in a separate backup.',typed:'Type',approve:'I reviewed the counts, scope and backup and approve this single local operation.',confirm:'Confirm operation',cancel:'Cancel',stale:'The data changed. Cancel this expired preview and review it again.',done:'Operation complete. Reloading the active memory store.',failed:'Operation did not complete',noRetry:'Outcome unknown. Preserve the current state and do not resend.',queue:'Source organization queue',rule:'Local rules · no AI model used',engineUnknown:'Organization engine is unconfirmed',ruleMeaning:'Extraction, classification and suggestions use source text, headings and tags. This does not establish semantic understanding, settle conflicts or replace decisions automatically.',pause:'Pause',resume:'Continue',stop:'Cancel remaining work',retry:'Retry known failed items',progress:'Processed',imported:'New memories',skipped:'Skipped',errors:'Errors',recent:'Recently added stars',locate:'Locate',history:'Work items',noQueue:'No organization job yet.',details:'Advanced status',classification:'Users control classification changes. Suggestions remain separate from stored links.',init:'Not started',running:'Organizing',queued:'Queued',paused:'Paused',completed:'Completed',cancelled:'Remaining work cancelled',failedPhase:'Stopped after an error',unknown:'Outcome unknown',preparing:'Preparing',pending:'Awaiting review',sourceInvalid:'Source preview unavailable. No import started.'}
};
const ID=/^star-[0-9a-f]{12}$/;
Object.assign(TEXT['zh-TW'],{recoverPreview:'核對中斷狀態',recoverNote:'只核對既有切換日誌與已保存的新／舊資料，必要時允許 SQLite 自身的交易復原。不重新執行切換、不重新開始匯入，也不重送工作。',storeBusy:'其他本機操作正在使用記憶庫；等待完成後再清空或還原。',automatic:'持續監看本次選定資料夾，更新內容自動保存為 Draft。'});
Object.assign(TEXT.en,{recoverPreview:'Review interrupted state',recoverNote:'Checks the existing transition journal and persisted old/new data, allowing SQLite’s own transaction recovery when necessary. Never replays a switch, restarts imports or resends work.',storeBusy:'Another local operation is using the store. Wait before resetting or restoring.',automatic:'Watch this selected folder and save changed content automatically as Draft.'});
Object.assign(TEXT['zh-TW'],{agentHeading:'記憶整理 Agents',processingMode:'整理模式',modelApprovalRequired:'請先核對指定本地模型，並勾選這次來源的模型分析批准。',rulesMode:'本機規則模式',modelMode:'本地 AI 模型模式',simulationMode:'介面模擬驗證 · 不是 AI 模型',modelUnavailable:'尚未設定並批准可用的本地模型。目前使用本機規則，不會偷偷呼叫外部服務。',modelReady:'本次可選的本機模型',modelPending:'本地模型模式 · 尚未取得模型結果',modelMeaning:'模型只提出有來源的萃取、分類與關聯建議；新增內容保持 Draft，推測不會自動升格為事實或正式關係。',simulationMeaning:'此為合成接口回應測試，不代表真實 AI 的語意分類品質。',modelSourceApprove:'我批准將這次已選來源交給上方指定本地模型分析；內容只保存為 Draft，關係仍需核對。',agentImport:'來源匯入',agentExtraction:'記憶萃取',agentClassification:'領域與主題分類',agentRelationships:'關聯與版本建議',agentIdle:'尚未開始',agentRunning:'執行中',agentCompleted:'已完成',agentFailed:'失敗',agentCancelled:'已取消',agentPaused:'已暫停',agentUnknown:'未回報／尚未確定',classificationPreview:'查看來源分段與分類線索',modelPreviewPending:'這是尚未送入模型的來源預覽；模型分析只會在你批准後開始。',domain:'領域',topic:'主題',subtopic:'子主題',noClassification:'尚無分類',manualPreserved:'使用者分類已保留',kindFact:'知識／事實紀錄',kindTask:'任務',kindDecision:'決策',kindHypothesis:'假設'});
Object.assign(TEXT.en,{agentHeading:'Memory organization agents',processingMode:'Processing mode',modelApprovalRequired:'Review the named local model and approve model analysis of these selected sources first.',rulesMode:'Local rules',modelMode:'Local AI model',simulationMode:'Protocol simulation · not an AI model',modelUnavailable:'No available local model has been configured and approved. Local rules remain available; no external service is called silently.',modelReady:'Local model available for this operation',modelPending:'Local model mode · no model result yet',modelMeaning:'Models propose sourced extraction, classification and links. New content remains Draft; inferences never become facts or stored links automatically.',simulationMeaning:'These are synthetic protocol responses, not evidence of real model classification quality.',modelSourceApprove:'I approve analysis of these selected sources by the named local model. Content remains Draft and links require review.',agentImport:'Source import',agentExtraction:'Memory extraction',agentClassification:'Domain and topic classification',agentRelationships:'Relationships and versions',agentIdle:'Not started',agentRunning:'Running',agentCompleted:'Completed',agentFailed:'Failed',agentCancelled:'Cancelled',agentPaused:'Paused',agentUnknown:'Unreported / unresolved',classificationPreview:'Inspect source units and classification clues',modelPreviewPending:'This source preview has not been sent to a model. Model analysis begins only after your approval.',domain:'Domain',topic:'Topic',subtopic:'Subtopic',noClassification:'Unclassified',manualPreserved:'User classification preserved',kindFact:'Knowledge / factual record',kindTask:'Task',kindDecision:'Decision',kindHypothesis:'Hypothesis'});
const text=(p,tag,value,cls='')=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);if(cls)n.className=cls;p.append(n);return n;};
Object.assign(TEXT['zh-TW'],{title:'整理來源與工作進度',intro:'選一份來源，交給你選定的整理方式。新增記憶會在同一個 3D 宇宙成長，不需要先清空記憶庫。',rebuild:'整理一份來源',rebuildIntro:'文件、對話匯出或指定資料夾，先預覽範圍，再啟動萃取、分類與關係建議。',modelUnavailable:'還沒有就緒的生成式模型。你可以先到上方接入信任的模型，或明確選擇本地規則整理。沒有使用 AI。',agentHeading:'這次來源整理的四個步驟'});
Object.assign(TEXT.en,{title:'Organize sources and follow progress',intro:'Choose a source and your organizer. New memories grow in the same universe; no reset is needed.',rebuild:'Organize a source',rebuildIntro:'Preview files, chat exports or a selected folder, then begin extraction, classification and relationship suggestions.',modelUnavailable:'No generative model is ready. Connect a trusted model above, or explicitly choose local rules. AI has not been used.',agentHeading:'Four stages of this source job'});
const rememberDisclosures=root=>{const key=n=>(n.id||n.className||'')+'|'+(n.querySelector('summary')?.textContent||''),state=new Map([...root.querySelectorAll('details')].map(n=>[key(n),n.open]));return ()=>{for(const n of root.querySelectorAll('details'))if(state.has(key(n)))n.open=state.get(key(n));};};
Object.assign(TEXT['zh-TW'],{maintenance:'維護與復原',maintenanceIntro:'清空、重置重建與還原需要逐次預覽及批准。日常新增來源不必清空記憶。',resetRebuild:'清空後重新建立',resetRebuildIntro:'先在上方選定來源，再核對清空與重建範圍。',scopeDetails:'記憶庫範圍與世代',jobDetails:'處理階段與技術狀態',jobStopped:'工作已停止；請核對狀態與來源後處理。',statusCode:'查看狀態代碼'});
Object.assign(TEXT.en,{maintenance:'Maintenance and recovery',maintenanceIntro:'Reset, rebuild and restore each require a preview and approval. Normal source import does not require a reset.',resetRebuild:'Reset and rebuild',resetRebuildIntro:'Choose sources above, then review the reset and rebuilding scope.',scopeDetails:'Store scope and generation',jobDetails:'Processing stages and technical status',jobStopped:'The job stopped. Review its state and source before proceeding.',statusCode:'Inspect status code'});
const number=v=>Number.isSafeInteger(v)&&v>=0?v:0;
const shortName=value=>String(value||'').split(/[\\/]/).pop();
const container=(value,keys)=>keys.map(k=>value?.[k]).find(v=>v&&typeof v==='object'&&!Array.isArray(v))||(value&&typeof value==='object'?value:{});
// Always compare the current project with the same complete Desktop snapshot.
// Search hits, the import destination and asynchronously refreshed health counts
// each have a different scope and must not be combined here.
export const exactProject=value=>typeof value==='string'&&value.trim().length>0?value:'';
export const displayProjectName=value=>{
 const name=exactProject(value);
 if(!name)return '';
 return name!==name.trim()?JSON.stringify(name).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029'):name;
};
export function memoryScope(snapshot, project, language) {
 const en=language==='en';
 if(!snapshot?.snapshot_id||!Array.isArray(snapshot.nodes))
  return {summary:en?'Store not loaded yet':'尚未讀取記憶庫',totals:null};
 const rows=snapshot.nodes;
 const name=exactProject(project);
 const totals={
  memories:rows.length,
  projects:new Set(rows.map(row=>row.galaxy)).size,
  relations:Array.isArray(snapshot.links)?snapshot.links.length:null
 };
 const store=en?`${rows.length} in store`:`全庫 ${rows.length} 筆`;
 let selected=en?'No project selected':'尚未選擇專案';
 if(name){
  const count=rows.reduce((n,row)=>n+Number(row.galaxy===name),0);
  const label=displayProjectName(name);
  selected=en?`${count} in ${label}`:`${label} 專案 ${count} 筆`;
 }
 return {summary:store+' · '+selected,totals};
}

export function managementView(result,snapshot={}){
 const v=container(result,['management','managed_store','store','status']),c=v.counts||v.stats||{};
 const nodes=Array.isArray(snapshot.nodes)?snapshot.nodes:[];
 const enabled=result?.ok===true&&(v.enabled===true||v.management_enabled===true),phase=String(v.phase||(typeof v.status==='string'?v.status:'UNKNOWN')).toUpperCase();
 return {enabled,synthetic:v.synthetic_only===true||v.synthetic===true,
  phase,requiresRecovery:v.requires_recovery===true||v.recovery_required===true||enabled&&!['READY','BUSY'].includes(phase),
  generation:v.generation??v.generation_id??null,scopeLabel:v.scope_label||null,
  counts:{memories:Number.isSafeInteger(c.memories)?number(c.memories):Number.isSafeInteger(c.memory_count)?number(c.memory_count):nodes.length,
   projects:Number.isSafeInteger(c.projects)?number(c.projects):new Set(nodes.map(n=>n.galaxy)).size,
   relations:Number.isSafeInteger(c.relations)?number(c.relations):(snapshot.links||[]).length},
  backups:(Array.isArray(v.backups)?v.backups:[]).filter(b=>b&&typeof(b.id||b.backup_id)==='string').slice(0,100).map(b=>({...b,id:b.id||b.backup_id})),
  code:result?.code||null};
}
export function pipelineView(result){
 const v=container(result,['pipeline','job','status']),p=v.progress||v.counts||v;
 const phase=String(v.phase||v.state||(typeof v.status==='string'?v.status:null)||p.phase||'idle').toLowerCase();
 const rawAgents=v.agents&&typeof v.agents==='object'?v.agents:{},agents=['import','extraction','classification','relationships'].map(id=>{const a=Array.isArray(rawAgents)?rawAgents.find(x=>x?.id===id):rawAgents[id];return {id,reported:!!a,mode:['rules','local_model','simulation'].includes(a?.mode)?a.mode:'unknown',phase:['idle','running','completed','failed','cancelled','paused'].includes(a?.phase)?a.phase:'unreported',modelUsed:a?.model_used===true,error:typeof a?.error==='string'?a.error.slice(0,100):null};});
 const adapter=v.model_adapter&&typeof v.model_adapter==='object'?v.model_adapter:{};
 return {phase,jobId:v.job_id||v.id||null,engine:v.engine||v.mode||null,modelUsed:v.model_used===true,agents,modelAdapter:{available:adapter.available===true,provider:adapter.provider&&typeof adapter.provider==='object'?{id:String(adapter.provider.id||'').slice(0,120),model:String(adapter.provider.model||adapter.provider.model_id||'').slice(0,120),version:String(adapter.provider.version||'').slice(0,80)}:null},requestedEngine:v.requested_engine==='local_model'?'local_model':'rules',
  processed:Number.isSafeInteger(p.processed)?number(p.processed):number(p.saved)+number(p.skipped)+number(p.failed),total:Number.isSafeInteger(p.total)?number(p.total):(v.items||[]).length,imported:number(p.imported??p.saved??p.completed),skipped:number(p.skipped),failed:number(p.failed),
  canRetry:v.can_retry===true&&!/unknown/.test(phase),
  recentIds:[...new Set((v.recent_ids||v.recent_memory_ids||v.imported_ids||v.items||[]).map(x=>typeof x==='string'?x:x?.memory_id).filter(x=>ID.test(x)))].slice(-20),
  items:(Array.isArray(v.items)?v.items:Array.isArray(v.jobs)?v.jobs:[]).slice(-30),code:v.last_error||((result?.ok===false)?result.code:null)||null};
}
export class MemoryCenter {
 constructor(root,actions={}){this.root=root;this.actions=actions;this.api=actions.api||{};this.language='zh-TW';this.snapshot={nodes:[],links:[]};this.management=managementView(null);this.pipeline=pipelineView(null);this.source=null;this.sourceApproved=false;this.automaticChoice=false;this.engine='rules';this.selectedBackup='';this.project='';this.message=null;this.preview=null;this.busy=false;this.loading=false;this.visible=false;this.timer=null;this.disposed=false;this.importEpoch=0;this.statusEpoch=0;this.reloadAfterBusy=false;this.render();}
 t(k){return TEXT[this.language][k]||k;}
 button(p,label,fn,cls='quiet',id){const b=text(p,'button',this.t(label),cls);b.type='button';if(id)b.dataset.centerAction=id;b.disabled=this.busy;b.addEventListener('click',fn);return b;}
 editing(){const active=globalThis.document?.activeElement;return !!(active&&this.root.contains?.(active)&&active.matches?.('input,textarea,select'));}
 syncImportControlsInPlace(){
  if(!this.root?.querySelector)return;
  if(!this.source){
   const box=this.root.querySelector('.center-source');
   const parent=box?.parentElement;
   if(box){
    box.remove();
    if(parent&&!parent.querySelector('.center-no-source'))text(parent,'small',this.t('noSource'),'muted center-no-source');
   }
  }
  const m=this.management;
  const allowed=m.enabled&&m.phase==='READY'&&!m.requiresRecovery&&!this.busy;
  const rebuildBtn=this.root.querySelector('[data-center-action="rebuild-preview"]');
  if(rebuildBtn)rebuildBtn.disabled=!allowed||!this.source||!this.sourceApproved||(this.engine==='local_model'&&!this.pipeline.modelAdapter.available);
  if(!this.preview){
   const d=this.root.querySelector('[data-center-dialog]');
   if(d){if(d.open)d.close?.();d.remove();}
  }
 }
 invalidateImportScope({reason='',notify=true,keepInput=false}={}){
  this.importEpoch++;
  this.source=null;
  this.sourceApproved=false;
  this.automaticChoice=false;
  if(this.preview?.action==='rebuild'){
   const d=this.root?.querySelector?.('[data-center-dialog]');
   if(d?.open)d.close?.();
   this.preview=null;
  }
  if(reason==='project')this.statusEpoch++;
  if(notify){
   if(typeof this.actions.onImportScopeInvalidated==='function')this.actions.onImportScopeInvalidated(reason);
   else if(reason==='project')this.api.invalidateImportScope?.('project');
   else this.api.invalidateImportScope?.();
  }
  if(keepInput||this.editing())this.syncImportControlsInPlace();
  else this.render();
 }
 update(snapshot,language='zh-TW'){
  const changed=Boolean(this.snapshot?.snapshot_id&&snapshot?.snapshot_id!==this.snapshot.snapshot_id);
  this.snapshot=snapshot||{nodes:[],links:[]};
  this.language=TEXT[language]?language:'zh-TW';
  if(changed){
   this.invalidateImportScope({reason:'',notify:typeof this.actions.onImportScopeInvalidated!=='function',keepInput:true});
   if(this.preview&&this.preview.action!=='rebuild')this.preview.invalidated=true;
  }
  if(!this.editing()||this.preview)this.render();
  else{this.renderScope();this.syncImportControlsInPlace();}
 }
 setVisible(value){this.visible=!!value;if(this.visible){this.load();if(!this.timer)this.timer=setInterval(()=>{if(this.visible&&!this.preview&&!this.busy)this.load();},1000);}else{clearInterval(this.timer);this.timer=null;}}
 dispose(){this.disposed=true;clearInterval(this.timer);this.timer=null;this.preview=null;}
 async call(name,...args){const fn=this.api[name];if(typeof fn!=='function')return {ok:false,code:'FEATURE_UNAVAILABLE'};return fn(...args);}
 async load(){if(this.busy){this.reloadAfterBusy=true;return;}if(this.loading||this.preview||this.disposed)return;this.loading=true;const epoch=this.statusEpoch;try{const [m,p]=await Promise.all([this.call('memoryCenterStatus'),this.call('pipelineStatus')]);if(epoch!==this.statusEpoch||this.disposed)return;this.management=managementView(m,this.snapshot);this.pipeline=pipelineView(p);if(this.engine==='local_model'&&!this.pipeline.modelAdapter.available){this.sourceApproved=false;}if(!m?.ok)this.message={kind:'failed',code:m?.code||'MANAGEMENT_UNAVAILABLE'};if(!this.editing())this.render();}catch{if(epoch!==this.statusEpoch||this.disposed)return;this.message={kind:'failed',code:'STATUS_UNAVAILABLE'};this.render();}finally{this.loading=false;if(epoch!==this.statusEpoch&&!this.disposed&&this.visible&&!this.preview){if(this.busy)this.reloadAfterBusy=true;else queueMicrotask(()=>this.load());}}}
 async perform(fn){if(this.busy||this.disposed)return;this.busy=true;if(!this.editing())this.render();try{return await fn();}catch{this.message={kind:'failed',code:'LOCAL_OPERATION_UNAVAILABLE'};}finally{this.busy=false;if(!this.editing()||this.preview)this.render();else{this.renderScope();this.syncImportControlsInPlace();}if(this.reloadAfterBusy&&!this.disposed){this.reloadAfterBusy=false;queueMicrotask(()=>this.load());}}}
 async pick(kind){
  if(this.busy||this.disposed)return;
  const targetProject=exactProject(this.project),snapshot_id=this.snapshot?.snapshot_id||'';
  this.invalidateImportScope({reason:'',keepInput:this.editing()});
  const epoch=this.importEpoch;
  await this.perform(async()=>{
   try{
    const r=await this.call('pipelinePick',{kind,project:targetProject,snapshot_id});
    if(epoch!==this.importEpoch||targetProject!==exactProject(this.project)||snapshot_id!==(this.snapshot?.snapshot_id||'')){
     return;
    }
    if(!r?.ok){
     this.message={kind:r?.cancelled||r?.code==='CANCELLED'?'cancel':'failed',code:r?.code};
     this.invalidateImportScope({reason:'',keepInput:true});
     return;
    }
    const v=r.source_preview||r.source||r.selection||r;
    const token=v.token||r.token;
    if(typeof token!=='string'||!token){
     this.message={kind:'sourceInvalid',code:'SOURCE_TOKEN_MISSING'};
     this.invalidateImportScope({reason:'',keepInput:true});
     return;
    }
    this.source={...v,token,kind,project:targetProject,snapshot_id};
    this.sourceApproved=false;
    this.automaticChoice=false;
    this.message=null;
   }catch{
    if(epoch!==this.importEpoch||targetProject!==exactProject(this.project)||snapshot_id!==(this.snapshot?.snapshot_id||''))return;
    this.message={kind:'failed',code:'LOCAL_OPERATION_UNAVAILABLE'};
    this.invalidateImportScope({reason:'',keepInput:true});
   }
  });
 }
 async beginPreview(action){
  if(!this.management.enabled||this.busy||(action!=='recover'&&this.management.requiresRecovery)||(action==='recover'&&!this.management.requiresRecovery))return;
  if(action!=='recover'&&this.management.phase!=='READY')return;
  if(action==='rebuild'){
   if(!this.source||!this.sourceApproved)return;
   const approvedBox=this.root?.querySelector?.('[data-source-approved]');
   if(approvedBox&&!approvedBox.checked)return;
   if(this.engine==='local_model'&&!this.pipeline.modelAdapter.available){this.message={kind:'modelApprovalRequired'};this.render();return;}
   const targetProject=exactProject(this.project),snapshot_id=this.snapshot?.snapshot_id||'';
   if(this.source.project!==targetProject||this.source.snapshot_id!==snapshot_id){
    this.message={kind:'stale',code:'SOURCE_SCOPE_CHANGED'};
    this.invalidateImportScope({reason:''});
    return;
   }
   const epoch=this.importEpoch;
   const req={action:'rebuild',sourceToken:this.source.token,project:targetProject,snapshot_id,approved:true,automatic:this.source.kind==='folder'&&this.automaticChoice,...(this.engine==='local_model'?{engine:'local_model',modelApproved:true,continuousModelApproved:this.source.kind==='folder'&&this.automaticChoice}:{})};
   await this.perform(async()=>{
    try{
     const r=await this.call('memoryCenterPreview',req);
     if(epoch!==this.importEpoch||targetProject!==exactProject(this.project)||snapshot_id!==(this.snapshot?.snapshot_id||'')){
      return;
     }
     if(!r?.ok||typeof r.previewId!=='string'){
      this.message={kind:'failed',code:r?.code||'PREVIEW_UNAVAILABLE'};
      this.invalidateImportScope({reason:'',keepInput:true});
      return;
     }
     this.preview={...r,action,project:targetProject,snapshot_id,processingEngine:this.engine,provider:this.pipeline.modelAdapter.provider,phrase:'RESET',invalidated:false};
     this.message=null;
    }catch{
     if(epoch!==this.importEpoch||targetProject!==exactProject(this.project)||snapshot_id!==(this.snapshot?.snapshot_id||''))return;
     this.message={kind:'failed',code:'PREVIEW_UNAVAILABLE'};
     this.invalidateImportScope({reason:'',keepInput:true});
    }
   });
   return;
  }
  if(action==='restore'&&!this.selectedBackup)return;
  await this.perform(async()=>{
   const req={action,...(action==='restore'?{backupId:this.selectedBackup}:{})};
   const r=await this.call('memoryCenterPreview',req);
   if(!r?.ok||typeof r.previewId!=='string'){this.message={kind:'failed',code:r?.code||'PREVIEW_UNAVAILABLE'};return;}
   this.preview={...r,action,processingEngine:this.engine,provider:this.pipeline.modelAdapter.provider,phrase:action==='restore'?'RESTORE':action==='recover'?'RECOVER':'RESET',invalidated:false};
   this.message=null;
  });
 }
 async commit(){
  const dialog=this.root.querySelector('[data-center-dialog]');
  if(!this.preview||this.preview.invalidated||this.busy||!dialog)return;
  const checkbox=dialog.querySelector('[data-center-check]'),typed=dialog.querySelector('[data-center-typed]');
  if(!checkbox?.checked||typed?.value!==this.preview.phrase)return;
  const selected=this.preview;
  if(selected.action==='rebuild'){
   const targetProject=exactProject(this.project),snapshot_id=this.snapshot?.snapshot_id||'';
   if(selected.project!==targetProject||selected.snapshot_id!==snapshot_id){
    dialog.close();
    this.message={kind:'stale',code:'SOURCE_SCOPE_CHANGED'};
    this.invalidateImportScope({reason:''});
    return;
   }
  }
  const epoch=this.importEpoch;
  this.preview=null;dialog.close();
  await this.perform(async()=>{
   const payload=selected.action==='rebuild'
    ?{previewId:selected.previewId,confirmation:selected.phrase,project:selected.project,snapshot_id:selected.snapshot_id}
    :{previewId:selected.previewId,confirmation:selected.phrase};
   const r=await this.call('memoryCenterCommit',payload);
   if(!r?.ok){
    this.message={kind:r?.write_outcome==='UNKNOWN'||/UNKNOWN/.test(r?.code||'')?'noRetry':'failed',code:r?.code||'COMMIT_REJECTED'};
    if(selected.action==='rebuild'&&epoch===this.importEpoch)this.invalidateImportScope({reason:'',keepInput:true});
    return;
   }
   this.message={kind:'done',code:r.code};
   if(epoch===this.importEpoch){this.source=null;this.sourceApproved=false;this.automaticChoice=false;}
   await this.actions.refresh?.();
  });
  await this.load();
 }
 cancelPreview(){
  const wasRebuild=this.preview?.action==='rebuild';
  const d=this.root.querySelector('[data-center-dialog]');
  if(d?.open)d.close();
  this.preview=null;
  this.message={kind:'cancel'};
  if(wasRebuild)this.invalidateImportScope({reason:''});
  else this.render();
  this.load();
 }
 async startPipeline(){
  if(!this.source||this.busy||!this.sourceApproved)return;
  if(this.engine==='local_model'&&!this.pipeline.modelAdapter.available){this.message={kind:'modelApprovalRequired'};this.render();return;}
  const approved=this.root.querySelector('[data-source-approved]');
  if(!approved?.checked)return;
  const targetProject=exactProject(this.project),snapshot_id=this.snapshot?.snapshot_id||'';
  if(this.source.project!==targetProject||this.source.snapshot_id!==snapshot_id){
   this.message={kind:'stale',code:'SOURCE_SCOPE_CHANGED'};
   this.invalidateImportScope({reason:''});
   return;
  }
  const epoch=this.importEpoch;
  const req={token:this.source.token,project:targetProject,snapshot_id,approved:true,automatic:this.source.kind==='folder'&&this.automaticChoice,...(this.engine==='local_model'?{engine:'local_model',modelApproved:true,continuousModelApproved:this.source.kind==='folder'&&this.automaticChoice}:{})};
  await this.perform(async()=>{
   try{
    const r=await this.call('pipelineStart',req);
    if(epoch!==this.importEpoch)return;
    this.source=null;this.sourceApproved=false;this.automaticChoice=false;
    if(!r?.ok){
     this.message={kind:/UNKNOWN/.test(r?.code||'')?'noRetry':'failed',code:r?.code||'PIPELINE_START_REJECTED'};
     this.invalidateImportScope({reason:'',keepInput:true});
     return;
    }
    this.pipeline=pipelineView(r);this.message=null;
   }catch{
    if(epoch!==this.importEpoch)return;
    this.message={kind:'failed',code:'PIPELINE_START_REJECTED'};
    this.invalidateImportScope({reason:'',keepInput:true});
   }
  });
  await this.load();
 }
 async control(action){await this.perform(async()=>{const r=await this.call('pipelineControl',{action});if(!r?.ok)this.message={kind:/UNKNOWN/.test(r?.code||'')?'noRetry':'failed',code:r?.code||'QUEUE_CONTROL_REJECTED'};else{this.pipeline=pipelineView(r);this.message=null;}});await this.load();}
 renderScope(){
  const counts=this.root.querySelector?.('.center-counts');
  if(!counts)return;
  const filter=this.root.ownerDocument.getElementById('project-filter');
  const {summary,totals}=memoryScope(this.snapshot,filter?.value??this.project,this.language);
  this.root.querySelector('.center-memory-scope').textContent=summary;
  counts.replaceChildren();
  for(const key of ['memories','projects','relations']){
   const card=text(counts,'div');
   text(card,'strong',totals?.[key]??'—');
   text(card,'span',(this.language==='en'?'Store · ':'全庫 · ')+this.t(key));
  }
 }
 render(){
  const root=this.root,restoreDisclosures=rememberDisclosures(root);root.replaceChildren();const head=text(root,'div',undefined,'memory-center-heading');const titles=text(head,'div');text(titles,'span',this.language==='en'?'LOCAL MEMORY':'本機記憶','eyebrow');text(titles,'h2',this.t('title'));this.button(head,'refresh',()=>this.load(),'quiet','refresh');text(root,'p',this.t('intro'),'muted');
  const m=this.management;
  text(root,'p',undefined,'center-memory-scope').dataset.userContent='';
  text(root,'div',undefined,'center-counts');
  this.renderScope();
  const scopeInfo=text(root,'details',undefined,'center-scope-details');text(scopeInfo,'summary',this.t('scopeDetails'));text(scopeInfo,'p',`${this.t('scope')}: ${m.scopeLabel||this.t('scopeDefault')}${m.generation===null?'':` · ${this.t('generation')}: ${m.generation}`}`,'center-scope');if(m.synthetic)text(root,'span',this.t('synthetic'),'center-synthetic');if(!m.enabled)text(root,'p',this.t('unavailable'),'notice');if(m.requiresRecovery){text(root,'p',this.t('recovery'),'notice');this.button(root,'recoverPreview',()=>this.beginPreview('recover'),'quiet','recover-preview').disabled=!m.enabled||this.busy;}
  if(m.phase==='BUSY')text(root,'p',this.t('storeBusy'),'notice');
  if(this.message){const note=text(root,'div',undefined,'center-message');note.setAttribute('role','status');text(note,'p',this.t(this.message.kind));if(this.message.code){const d=text(note,'details');text(d,'summary',this.t('statusCode'));text(d,'code',this.message.code);}}
  const allowed=m.enabled&&m.phase==='READY'&&!m.requiresRecovery&&!this.busy,grid=text(root,'div',undefined,'center-actions');const maintenance=text(root,'details',undefined,'center-maintenance');text(maintenance,'summary',this.t('maintenance'));text(maintenance,'p',this.t('maintenanceIntro'),'muted');const maintenanceGrid=text(maintenance,'div',undefined,'center-maintenance-grid');
  const reset=text(maintenanceGrid,'section',undefined,'center-card center-reset');text(reset,'h3',this.t('reset'));text(reset,'p',this.t('resetIntro'));this.button(reset,'resetPreview',()=>this.beginPreview('reset'),'danger','reset-preview').disabled=!allowed;
  const rebuild=text(grid,'section',undefined,'center-card center-organize');text(rebuild,'h3',this.t('rebuild'));text(rebuild,'p',this.t('rebuildIntro'));const projectLabel=text(rebuild,'label',this.t('project')),project=text(projectLabel,'input');project.value=this.project;project.placeholder=this.t('projectHint');project.maxLength=160;project.dataset.centerProject='';project.addEventListener('input',()=>{const prev=exactProject(this.project);this.project=project.value;if(exactProject(this.project)!==prev)this.invalidateImportScope({reason:'project',keepInput:true});});
  const engineLabel=text(rebuild,'label',this.t('processingMode')),engine=text(engineLabel,'select');engine.dataset.agentEngine='';for(const [value,label]of [['rules','rulesMode'],['local_model','modelMode']]){const option=text(engine,'option',this.t(label));option.value=value;if(value==='local_model')option.disabled=!this.pipeline.modelAdapter.available;}engine.value=this.engine;engine.disabled=this.busy;engine.addEventListener('change',()=>{this.engine=engine.value==='local_model'&&this.pipeline.modelAdapter.available?'local_model':'rules';this.sourceApproved=false;if(this.engine==='local_model')this.automaticChoice=false;if(this.preview?.action==='rebuild'){const d=this.root.querySelector('[data-center-dialog]');if(d?.open)d.close();this.preview=null;}else if(this.preview)this.preview.invalidated=true;this.render();});if(!this.pipeline.modelAdapter.available)text(rebuild,'p',this.t('modelUnavailable'),'muted');else if(this.pipeline.modelAdapter.provider){const p=this.pipeline.modelAdapter.provider;text(rebuild,'p',this.t('modelReady')+': '+[p.id,p.model,p.version].filter(Boolean).join(' · '),'muted');}
  const picks=text(rebuild,'div',undefined,'center-buttons');for(const [kind,label]of [['files','files'],['folder','folder'],['database','database']])this.button(picks,label,()=>this.pick(kind),'quiet','pick-'+kind).disabled=this.busy;
  if(this.source){const selected=text(rebuild,'div',undefined,'center-source');text(selected,'strong',this.t('sourceSelected'));if(this.source.project)text(selected,'small',`${this.t('projects')}: ${displayProjectName(this.source.project)}`);const files=this.source.files||this.source.sources||[];if(files.length)for(const f of files.slice(0,20))text(selected,'small',shortName(f.name||f.label||f.filename||f));else text(selected,'small',this.source.source_label||this.source.label||this.source.kind||this.t('sourceSelected'));const amount=this.source.records_count??this.source.item_count??this.source.source_count;if(Number.isSafeInteger(amount))text(selected,'small',`${this.t('memories')}: ${amount}`);text(selected,'small',this.t(this.engine==='local_model'?'modelMode':'rulesMode'));if(this.engine==='local_model')text(selected,'p',this.t('modelPreviewPending'),'muted');if(Array.isArray(this.source.items)&&this.source.items.length){const sample=text(selected,'details');text(sample,'summary',this.t('classificationPreview'));for(const item of this.source.items.slice(0,8)){const card=text(sample,'article',undefined,'center-item');text(card,'strong',String(item.title||'').slice(0,160));this.renderClassification(card,item);}}if(this.source.kind==='folder'){const automatic=text(selected,'label',undefined,'center-check'),auto=text(automatic,'input');auto.type='checkbox';auto.checked=this.automaticChoice;auto.dataset.centerAutomatic='';text(automatic,'span',this.engine==='local_model'?(this.language==='zh-TW'?'批准持續使用上方指定本地模型整理這個已選資料夾；只分析新增／變更內容，模型變更即停止，可隨時暫停。':'Approve ongoing analysis of this selected folder by the named local model; stop on model changes and pause anytime.'):this.t('automatic'));auto.addEventListener('change',()=>{this.automaticChoice=auto.checked;});}const label=text(selected,'label',undefined,'center-check');const check=text(label,'input');check.type='checkbox';check.dataset.sourceApproved='';check.checked=this.sourceApproved;text(label,'span',this.t(this.engine==='local_model'?'modelSourceApprove':'sourceApprove'));const start=this.button(selected,'start',()=>this.startPipeline(),'primary','pipeline-start');start.disabled=!allowed||!this.sourceApproved||(this.engine==='local_model'&&!this.pipeline.modelAdapter.available);check.addEventListener('change',()=>{this.sourceApproved=check.checked;start.disabled=!allowed||!check.checked||(this.engine==='local_model'&&!this.pipeline.modelAdapter.available);const rebuild=this.root.querySelector('[data-center-action="rebuild-preview"]');if(rebuild)rebuild.disabled=!allowed||!this.source||!check.checked||(this.engine==='local_model'&&!this.pipeline.modelAdapter.available);});}
  else text(rebuild,'small',this.t('noSource'),'muted center-no-source');
  const resetRebuild=text(maintenanceGrid,'section',undefined,'center-card center-reset');text(resetRebuild,'h3',this.t('resetRebuild'));text(resetRebuild,'p',this.t('resetRebuildIntro'));this.button(resetRebuild,'rebuildPreview',()=>this.beginPreview('rebuild'),'danger','rebuild-preview').disabled=!allowed||!this.source||!this.sourceApproved||(this.engine==='local_model'&&!this.pipeline.modelAdapter.available);
  const restore=text(maintenanceGrid,'section',undefined,'center-card center-restore');text(restore,'h3',this.t('restore'));text(restore,'p',this.t('restoreIntro'));const backupLabel=text(restore,'label',this.t('backup')),select=text(backupLabel,'select');select.dataset.centerBackup='';text(select,'option',this.t('noBackup')).value='';for(const b of m.backups){const count=b.memories??b.counts?.memories;const option=text(select,'option',`${b.created_at||b.label||b.id}${Number.isSafeInteger(count)?' · '+count+' '+this.t('memories'):''}`);option.value=b.id;}if(m.backups.some(b=>b.id===this.selectedBackup))select.value=this.selectedBackup;else this.selectedBackup='';select.addEventListener('change',()=>{this.selectedBackup=select.value;this.render();});this.button(restore,'restorePreview',()=>this.beginPreview('restore'),'quiet','restore-preview').disabled=!allowed||!this.selectedBackup;
  this.renderPipeline(root);root.append(maintenance);if(this.preview)this.renderPreview(root);restoreDisclosures();
 }
 renderPipeline(root){const p=this.pipeline,section=text(root,'section',undefined,'center-pipeline');text(section,'h3',this.t('queue'));if(!p.total&&!p.jobId){text(section,'p',this.t('noQueue'),'muted');return;}const knownRule=!p.modelUsed&&['rules','rule','local_rules','deterministic_local_rules','rule_based','local-rule','local_rules_v1'].includes(p.engine);const simulation=p.engine==='protocol_fixture_v1'||p.agents.some(a=>a.mode==='simulation'),modelMode=p.engine==='local_model_v1'||p.requestedEngine==='local_model';text(section,'span',this.t(simulation?'simulationMode':knownRule?'rule':modelMode?(p.modelUsed?'modelMode':'modelPending'):'engineUnknown'),'center-engine');text(section,'p',this.t(simulation?'simulationMeaning':modelMode?'modelMeaning':'ruleMeaning'),'muted');const map={idle:'init',queued:'queued',running:'running',importing:'running',extracting:'running',classifying:'running',preparing:'preparing',paused:'paused',completed:'completed',cancelled:'cancelled',stopped:'cancelled',failed:'failedPhase',blocked:'failedPhase',outcome_unknown:'unknown',unknown:'unknown'};text(section,'strong',this.t(map[p.phase]||'unknown'));const progress=text(section,'progress');progress.max=Math.max(1,p.total);progress.value=Math.min(p.processed,progress.max);progress.setAttribute('aria-label',this.t('progress'));text(section,'p',`${this.t('progress')} ${p.processed}/${p.total} · ${this.t('imported')} ${p.imported} · ${this.t('skipped')} ${p.skipped} · ${this.t('errors')} ${p.failed}`,'center-progress-label');if(p.code){text(section,'p',this.t(/unknown/.test(p.phase)?'noRetry':'jobStopped'),'notice');const error=text(section,'details');text(error,'summary',this.t('statusCode'));text(error,'code',String(p.code));}const buttons=text(section,'div',undefined,'center-buttons');if(['running','importing','extracting','classifying','queued','preparing'].includes(p.phase))this.button(buttons,'pause',()=>this.control('pause'),'quiet','pipeline-pause');if(p.phase==='paused')this.button(buttons,'resume',()=>this.control('resume'),'primary','pipeline-resume');if(['running','importing','extracting','classifying','queued','preparing','paused'].includes(p.phase))this.button(buttons,'stop',()=>this.control('cancel'),'quiet','pipeline-cancel');if(p.canRetry)this.button(buttons,'retry',()=>this.control('retry'),'quiet','pipeline-retry');if(p.recentIds.length){text(section,'h4',this.t('recent'));const list=text(section,'div',undefined,'center-recent');for(const id of p.recentIds){const b=this.button(list,'locate',()=>this.actions.focus?.(id),'quiet','locate');b.textContent=id+' · '+this.t('locate');b.dataset.memoryId=id;}}if(p.items.length){const list=text(section,'details');text(list,'summary',this.t('history'));for(const item of p.items){const card=text(list,'article',undefined,'center-item');text(card,'p',`${shortName(item.name||item.source_name||item.label||item.id)} · ${item.phase||item.state||item.status||''}${item.error?' · '+item.error:''}`);this.renderClassification(card,item);}}const stages=text(section,'details',undefined,'center-job-details');text(stages,'summary',this.t('jobDetails'));this.renderAgents(stages);text(section,'p',this.t('classification'),'muted');}
 renderClassification(parent,item){const classification=item.classification||{},kind=classification.kind||item.kind;const kindText={fact:'kindFact',task:'kindTask',decision:'kindDecision',hypothesis:'kindHypothesis'}[kind];if(kindText)text(parent,'small',this.t(kindText));let tags=classification.tags||item.tags||[];try{if(typeof tags==='string')tags=JSON.parse(tags);}catch{tags=[];}if(!Array.isArray(tags))tags=[];let found=false;for(const [prefix,label]of [['domain:','domain'],['topic:','topic'],['subtopic:','subtopic']]){const values=tags.filter(t=>typeof t==='string'&&t.startsWith(prefix)).map(t=>t.slice(prefix.length)).slice(0,8);if(values.length){text(parent,'small',this.t(label)+': '+values.join(' · '));found=true;}}if(!found)text(parent,'small',this.t('noClassification'));if(classification.classification_status==='user_corrected'||tags.includes('classification:manual'))text(parent,'small',this.t('manualPreserved'),'center-manual-preserved');}
 renderAgents(parent){const section=text(parent,'section',undefined,'center-agent-section');text(section,'h4',this.t('agentHeading'));const cards=text(section,'div',undefined,'center-agent-grid');const labels={import:'agentImport',extraction:'agentExtraction',classification:'agentClassification',relationships:'agentRelationships'},states={idle:'agentIdle',running:'agentRunning',completed:'agentCompleted',failed:'agentFailed',cancelled:'agentCancelled',paused:'agentPaused',unreported:'agentUnknown'};for(const a of this.pipeline.agents){const card=text(cards,'article',undefined,'center-agent-card');card.dataset.agentId=a.id;card.dataset.agentPhase=a.phase;card.dataset.agentMode=a.mode;text(card,'strong',this.t(labels[a.id]));text(card,'span',this.t(a.mode==='rules'?'rulesMode':a.mode==='simulation'?'simulationMode':a.mode==='local_model'?(a.modelUsed?'modelMode':'modelPending'):'engineUnknown'));text(card,'small',this.t(states[a.phase]||'agentUnknown'));if(a.error)text(card,'small',a.error,'notice');}}
 renderPreview(root){const p=this.preview,dialog=text(root,'dialog',undefined,'center-dialog');dialog.dataset.centerDialog='';text(dialog,'h2',this.t('review'));text(dialog,'p',this.t(p.action==='recover'?'recoverNote':p.action==='restore'?'restoreNote':p.action==='rebuild'?'rebuildNote':'resetNote'),'notice');const summary=p.summary||p.impact||{},counts=summary.counts||summary.before||this.management.counts,dl=text(dialog,'dl',undefined,'approval-summary');for(const key of ['memories','projects','relations']){text(dl,'dt',this.t(key));text(dl,'dd',number(counts[key]));}if(summary.scope_label){text(dl,'dt',this.t('scope'));text(dl,'dd',summary.scope_label);}if(summary.backup_label||summary.backup_id){text(dl,'dt',this.t('backup'));text(dl,'dd',summary.backup_label||summary.backup_id);}if(p.action==='rebuild'&&this.source){if(p.project){text(dl,'dt',this.t('projects'));text(dl,'dd',displayProjectName(p.project));}text(dl,'dt',this.t('processingMode'));text(dl,'dd',this.t(p.processingEngine==='local_model'?'modelMode':'rulesMode'));if(p.processingEngine==='local_model'){text(dl,'dt',this.t('modelReady'));text(dl,'dd',[p.provider?.id,p.provider?.model,p.provider?.version].filter(Boolean).join(' · ')||this.t('engineUnknown'));text(dialog,'p',this.t('modelSourceApprove'),'notice');}text(dl,'dt',this.t('sourceSelected'));text(dl,'dd',this.source.source_label||this.source.label||this.source.files?.map(f=>f.name).join(', ')||this.t('sourceSelected'));if(this.automaticChoice&&this.source.kind==='folder')text(dl,'dd',this.t('automatic'));}if(p.invalidated)text(dialog,'p',this.t('stale'),'notice');const label=text(dialog,'label',`${this.t('typed')} ${p.phrase}`),typed=text(label,'input');typed.type='text';typed.autocomplete='off';typed.spellcheck=false;typed.dataset.centerTyped='';typed.setAttribute('aria-label',`${this.t('typed')} ${p.phrase}`);const checkLabel=text(dialog,'label',undefined,'center-check'),check=text(checkLabel,'input');check.type='checkbox';check.dataset.centerCheck='';text(checkLabel,'span',this.t('approve'));const buttons=text(dialog,'div',undefined,'dialog-actions');this.button(buttons,'cancel',()=>this.cancelPreview(),'quiet','preview-cancel');const commit=this.button(buttons,'confirm',()=>this.commit(),'primary','preview-commit');commit.disabled=true;const validate=()=>{commit.disabled=this.busy||p.invalidated||typed.value!==p.phrase||!check.checked;};typed.addEventListener('input',validate);check.addEventListener('change',validate);dialog.addEventListener('cancel',e=>{e.preventDefault();this.cancelPreview();});queueMicrotask(()=>{if(dialog.isConnected&&!dialog.open)dialog.showModal();});}
}
