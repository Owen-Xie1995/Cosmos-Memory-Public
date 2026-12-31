import { rememberDetails, localizeUI } from './manage_journey.js';
import { exactProject, displayProjectName } from './memory_center.js';
const LABELS={agent:'使用目前 AI Agent（Skill／MCP）',local_model:'使用指定本地 AI 模型',computer_use:'Computer Use 備援',rules:'本地規則模式'};
const MESSAGES={LOCAL_MODEL_INVENTORY:'已完成這台電腦的模型與執行環境檢查。',LOCAL_RUNTIMES_DISCOVERED:'已檢查本機服務與實際模型清單。',LOCAL_RUNTIME_CONFIGURED:'已選定本機服務位置，請核對實際模型清單。',LOCAL_MODEL_SELECTED:'已選定這個模型。下一步可以整理來源或勾選記憶。',MODEL_NOT_CONFIGURED:'尚未選定可用的本地模型，沒有開始分析。',GENERATIVE_MODEL_REQUIRED:'請選擇生成式聊天模型；向量與問答模型不能用來整理。',MODEL_SOURCE_QUOTE_AMBIGUOUS:'模型引用片段在來源重複，無法確認位置。請縮小來源或要求更完整的原句。',MODEL_SOURCE_SPAN_INVALID:'模型引用與來源原文不符，尚未保存。',LOCAL_SERVICE_NOT_RUNNING:'尚未偵測到已運作的本機模型服務。',MODEL_TIMEOUT:'模型分析逾時，尚未提交新的分類結果。',CLASSIFICATION_SUGGESTED:'分類建議已保存待審。核對後再批准正式分類與關係。',CLASSIFICATION_SAVED:'分類已保存，正在核對實際結果。',CLASSIFICATION_REJECTED:'已拒絕這筆建議。',ORGANIZER_PAUSED:'已暫停這批整理。',ORGANIZER_RESUMED:'已恢復小批次操作。',MODEL_APPROVAL_REQUIRED:'請先核對模型與來源，批准本次分析。',COMPUTER_SCOPE_DECLARED:'本次備援工作階段與範圍已記錄。',COMPUTER_SCOPE_CLOSED:'已關閉這次 Computer Use 範圍。'};
function add(parent,tag,value,cls){const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);if(cls)n.className=cls;parent.append(n);return n;}
function tags(n){try{return Array.isArray(n.tags)?n.tags:JSON.parse(n.tags||'[]');}catch{return [];}}
export function proposedClassification(n,engine='user',name='Desktop user'){
 const current=tags(n),value=p=>current.find(t=>t.startsWith(p+':'))?.slice(p.length+1)||'';
 return {memory_id:n.id,row_version:n.row_version,classification:{kind:n.kind,domain:value('domain'),topic:value('topic'),subtopic:value('subtopic'),tags:current.filter(t=>!/^classification:|^(domain|topic|subtopic):/.test(t)),summary:'',decisions:[],tasks:[]},evidence:[{memory_id:n.id,row_version:n.row_version,excerpt:n.content.slice(0,400)}],analyzer:{engine,name},relations:[]};
}
export class MemoryOrganizer{
 constructor(root,{api,refresh=()=>{},focus=()=>{},sources=()=>{}}={}){Object.assign(this,{root,api,refreshMemory:refresh,focus,sources,language:'zh-TW',snapshot:{nodes:[]},data:null,project:'',cursor:0,scopeEpoch:0,mode:'rules',selected:new Set(),approved:new Set(),discovery:null,visible:false,busy:false,message:'選擇專案與最多 5 筆記憶，讀取來源後再整理。',pendingId:null,draft:''});this.render();}
 update(snapshot,language='zh-TW'){this.language=language==='en'?'en':'zh-TW';this.snapshot=snapshot||{nodes:[]};if(this.visible)this.render();}
 setProject(project){
  const next=exactProject(project);
  if(this.busy){this.message='請先完成目前操作，再切換專案。這批工作的原始範圍已保留。';this.render();return false;}
  if(next===this.project)return true;
  this.project=next;this.scopeEpoch++;this.cursor=0;this.selected.clear();this.approved.clear();this.draft='';this.pendingId=null;this.data=null;
  this.lastCode=null;
  this.message=next?'已切換專案，請核對此專案的記憶與分類。':'請明確選擇專案';
  this.render();
  if(this.visible)this.load();return true;
 }
 setVisible(value){this.visible=value;clearInterval(this.timer);if(value){this.render();this.load();}}
 async call(request){const r=await this.api?.organizer?.(request);if(!r)throw Error('ORGANIZER_UNAVAILABLE');return r;}
 async run(request){if(this.busy)return;this.busy=true;this.render();try{const r=await this.call(request);this.lastCode=r.code;this.message=MESSAGES[r.code]||(r.ok?'操作已完成，請核對實際結果。':'操作未完成，請核對狀態詳情。');if(r.write_outcome==='UNKNOWN')this.message+=' · 已停止寫入；核對實際結果後處理，不要重送。';if(r.verified_record)this.message+=' · 已重新讀取 '+r.verified_record.id;return r;}catch{this.message='無法確認結果，請先重新讀取，不要重複提交。';return {ok:false,code:'ORGANIZER_UNAVAILABLE'};}finally{this.busy=false;this.render();}}
 async load(silent=false){
  if(this.busy)return;
  if(this.loading){this.reloadRequested=true;return;}
  this.loading=true;const project=this.project,cursor=this.cursor,epoch=this.scopeEpoch;
  try{
   const result=await this.call({action:'status',project,cursor});
   if(epoch!==this.scopeEpoch||project!==this.project||cursor!==this.cursor){this.reloadRequested=true;return;}
   this.data=result;
   if(!result.ok&&!silent){this.lastCode=result.code;this.message='無法讀取整理狀態。請重新讀取；尚未變更記憶。';}
   for(const id of this.approved){const p=(result.proposals||[]).find(p=>p.proposal_id===id),n=(result.records||[]).find(n=>n.id===p?.memory_id);if(!p||p.status!=='suggested'||(n&&n.row_version!==p.row_version))this.approved.delete(id);}
   this.render();
  }catch{
   if(epoch!==this.scopeEpoch||project!==this.project||cursor!==this.cursor){this.reloadRequested=true;return;}
   if(!silent){this.lastCode='ORGANIZER_UNAVAILABLE';this.message='無法讀取整理狀態。請重新讀取；尚未變更記憶。';}this.render();
  }finally{
   this.loading=false;
   if(this.reloadRequested){this.reloadRequested=false;queueMicrotask(()=>this.load(silent));}
  }
 }
 onChanged(){if(!this.visible||this.busy||this.loading)return;if(this.draft||this.root.contains(document.activeElement)){const status=this.root.querySelector('#organizer-status');if(status)status.textContent='來源或分類有更新；保留目前編輯，完成後請重新讀取。';return;}this.load(true);}
 button(parent,title,fn,cls='quiet'){const b=add(parent,'button',title,cls);b.type='button';b.disabled=this.busy;b.addEventListener('click',fn);return b;}
 field(parent,label,value){const wrap=add(parent,'label',label),input=add(wrap,'input');input.value=value||'';return input;}
 async submit(){let proposals;try{proposals=JSON.parse(this.draft);}catch{this.message='JSON 格式無效；尚未提交。';this.render();return;}if(!Array.isArray(proposals)||proposals.length<1||proposals.length>5){this.message='每批需 1–5 筆分類建議。';this.render();return;}this.pendingId??=crypto.randomUUID();const r=await this.run({action:'submit',project:this.project,request_id:this.pendingId,proposals});if(r?.ok){this.pendingId=null;this.draft='';await this.load();}}
 render(){
  const restore=rememberDetails(this.root);this.root.replaceChildren();const s=add(this.root,'section',undefined,'organizer-panel management-section');s.dataset.organizer='';add(s,'span',this.language==='en'?'ORGANIZATION & PROPOSALS':'分類與待審建議','eyebrow');add(s,'h2','記憶整理方式');add(s,'p','選擇整理方式，再核對來源與建議。批准後，分類與關係才會更新宇宙。','muted');
  const bar=add(s,'div',undefined,'organizer-toolbar'),label=add(bar,'label','專案範圍'),projects=add(label,'select');projects.id='organizer-project';add(projects,'option','請明確選擇專案').value='';for(const p of [...new Set([...(this.snapshot.nodes||[]).map(n=>exactProject(n.galaxy)).filter(Boolean),...(this.project?[this.project]:[])])].sort())add(projects,'option',displayProjectName(p)).value=p;projects.value=this.project;projects.disabled=this.busy;projects.addEventListener('change',()=>{if(this.setProject(projects.value))window.dispatchEvent(new CustomEvent('cosmos-project-selected',{detail:{project:this.project}}));});
  const ml=add(bar,'label','整理方式'),mode=add(ml,'select');mode.id='organizer-mode';for(const [key,title]of Object.entries(LABELS))if(this.data?.availability?.[key]?.available||key==='rules')add(mode,'option',title).value=key;if(![...mode.options].some(o=>o.value===this.mode)){const unavailable=add(mode,'option',LABELS[this.mode]+'（目前不可用）');unavailable.value=this.mode;unavailable.disabled=true;}mode.value=this.mode;mode.disabled=this.busy;mode.addEventListener('change',()=>{this.mode=mode.value;this.draft='';this.pendingId=null;this.render();});this.button(bar,'重新讀取分類',()=>this.load());const pause=this.button(bar,this.data?.paused?'繼續小批次':'中止／暫停',async()=>{const r=await this.call({action:this.data?.paused?'resume':'pause'});this.message=r.code;if(!this.busy)await this.load();else this.render();});pause.disabled=false;
  const status=add(s,'p',this.message,'notice');status.id='organizer-status';status.setAttribute('role','status');if(this.lastCode){const details=add(s,'details',undefined,'organizer-status-details');add(details,'summary','查看狀態代碼');add(details,'code',this.lastCode);}if(this.data?.blocked)add(s,'p','寫入結果不明，後續寫入已停止。請保留現況並核對 Core 回執。','danger-note');
  const unavailable=add(s,'details');add(unavailable,'summary','可用性與原因');for(const [key,title]of Object.entries(LABELS))add(unavailable,'p',title+'：'+(this.data?.availability?.[key]?.available?'可使用':'目前不可使用')+' · '+(this.data?.availability?.[key]?.reason||'NOT_CHECKED'));add(unavailable,'p','Agent 入口可用表示工具已備妥；App 不會偵測、喚醒或控制未連接的 Codex／Claude。');
  if(this.mode==='agent')this.agent(s);if(this.mode==='rules')add(s,'p','本機規則：可在下方管理中心匯入來源，或到「工作接續」提出關鍵詞分類建議。沒有使用 AI。','notice');
  this.proposals(s);if(this.project)this.scope(s);this.models(s);this.computer(s);restore();localizeUI(this.root,this.language);
 }
 agent(root){const a=add(root,'details',undefined,'organizer-tools');add(a,'summary','進階工具入口與接續說明（可略過）');add(a,'p','一般使用者可以使用上方連接精靈，不必尋找 Python 或編輯設定檔。以下供既有 Agent／開發者核對工具。','muted');add(a,'p','已連接的 Codex／Claude 可讀取指定記憶，直接分析後提交 cosmos_submit_classifications；批准後使用 cosmos_apply_classification。App 不會要求第二個模型重做分析。');add(a,'p','Codex Skill：'+(this.data?.tool_entry?.skill||'未取得入口'));const config=add(a,'textarea');config.readOnly=true;config.rows=8;config.value=JSON.stringify({mcpServers:{'cosmos-memory':this.data?.tool_entry?.mcp||{}}},null,2);config.setAttribute('aria-label','MCP configuration');add(a,'p','此處僅顯示工具資訊；設定與還原請使用上方精靈。入口備妥不等於該 Agent 已連接。');}
 async openModels(){this.modelsOpen=true;this.render();const panel=this.root.querySelector('.organizer-models');if(panel){panel.open=true;panel.scrollIntoView({block:'start'});}}
 models(root){
  const a=add(root,'details',undefined,'organizer-models');a.open=this.modelsOpen||this.mode==='local_model';add(a,'summary','選擇負責整理的本地 AI');
  add(a,'p','本輪不需要安裝本地模型。保留接入與狀態檢查；已有 AI Agent 或本地規則即可繼續使用。','muted');
  this.button(a,'檢查這台電腦的模型與執行環境',async()=>{const r=await this.run({action:'inventory'});if(r?.ok){this.inventory=r;this.discovery={runtimes:r.runtimes||[]};}this.modelsOpen=true;this.render();});
  const reason=code=>({LOCAL_SERVICE_NOT_RUNNING:'服務尚未啟動',NO_INSTALLED_MODELS:'服務中尚無已安裝模型',LOCAL_SERVICE_UNREACHABLE:'目前無法連接服務',NO_GENERATIVE_MODELS:'只有非生成式模型，不能用來整理',LOCAL_MODEL_LIST_INVALID:'服務回傳的模型清單不可用',LOCAL_HTTP_404:'這個位置沒有相容的模型接口'})[code]||code||'尚未檢查';
  if(this.inventory){const group=add(a,'div',undefined,'model-readiness');for(const runner of this.inventory.runners||[]){const card=add(group,'article',undefined,'model-runner-card');add(card,'strong',runner.label||runner.id);add(card,'p',(runner.installed?'已找到執行環境':'未找到已安裝執行環境')+' · '+(runner.running_service?'服務正在運作':'服務尚未就緒'));if(runner.reason)add(card,'small',reason(runner.reason));}if(!this.inventory.ready)add(a,'p','還沒有可以使用的生成式模型。下方會保留接入入口，等你選定信任的模型並啟動本機服務，再重新檢查。沒有啟動任何模型、安裝或下載。','notice');
   const unusable=(this.inventory.models||[]).filter(m=>m.kind==='embedding_or_qa');if(unusable.length){const d=add(a,'details');add(d,'summary','其他已存在的模型資源');for(const m of unusable)add(d,'p',m.name+' · 嵌入／問答模型，不能當作生成式記憶整理模型。','muted');}
   const next=add(a,'details');add(next,'summary','如何接入你信任的模型');for(const step of this.inventory.next_steps||[]){add(next,'h4',step.title||step.runtime);add(next,'p',step.detail||'由你選擇並啟動本機模型服務，再回到此處檢查。');if(step.url)add(next,'small',step.url);}add(next,'p','Cosmos Memory 不會替你下載模型或執行安裝指令。模型與 Runner 由你選擇；本機服務準備好後就可接入。','muted');
  }
  for(const runtime of this.discovery?.runtimes||[]){const card=add(a,'article',undefined,'model-choice-card');add(card,'h4',runtime.label||runtime.id);add(card,'small',runtime.endpoint);if(!runtime.available)add(card,'p',reason(runtime.reason),'muted');for(const m of runtime.models||[]){if(m.usable===false){add(card,'small',(m.name||m.id)+' · 此模型不能用於生成式整理');continue;}const row=add(card,'div',undefined,'model-choice-row');add(row,'strong',m.name||m.id);this.button(row,'使用這個模型',async()=>{const r=await this.run({action:'select_model',selection:{runtime:runtime.id,model:m.id}});if(r?.ok){this.mode='local_model';this.modelsOpen=true;window.dispatchEvent(new CustomEvent('cosmos-model-selected'));}await this.load();},'primary');}}
  const p=this.data?.providers?.provider;if(p){add(a,'p','目前選擇：'+p.id+' / '+p.model,'notice');this.button(a,'開始整理一份來源',()=>this.sources(this.project),'primary');add(a,'p','下一步：選來源 → 核對指定模型與內容 → 開始整理 → 批准分類／關係。所有新記憶仍有來源與 Draft 狀態。','muted');}
  const custom=add(a,'details',undefined,'model-custom');add(custom,'summary','已啟動其他本機服務？');add(custom,'p','也能接入其他相容本機服務。只接受你指定的本機位址，不會連到雲端。','muted');const label=add(custom,'label','服務類型'),type=add(label,'select');for(const [id,name]of [['ollama','Ollama'],['llamacpp','llama.cpp'],['mlx','MLX'],['custom','其他相容服務']])add(type,'option',name).value=id;
  const port=this.field(custom,'本機服務位址','http://127.0.0.1:11434');port.placeholder='http://127.0.0.1:連接埠';type.addEventListener('change',()=>{port.value={ollama:'http://127.0.0.1:11434',llamacpp:'http://127.0.0.1:8080',mlx:'http://127.0.0.1:8081',custom:'http://127.0.0.1:1234'}[type.value];});this.button(custom,'檢查這個本機服務',async()=>{const r=await this.run({action:'configure_runtime',runtime:{id:type.value,endpoint:port.value.trim()}});if(r?.ok){const found=await this.run({action:'inventory'});if(found?.ok){this.inventory=found;this.discovery={runtimes:found.runtimes||[]};}}this.modelsOpen=true;await this.load();});
 }
 computer(root){const a=add(root,'details',undefined,'organizer-computer');if(this.mode==='computer_use')a.open=true;add(a,'summary','Computer Use 備援：明確限定 App 與範圍');add(a,'p','僅供已開啟官方 Computer Use 且正在運作的授權 Agent。同一操作已有 Skill／MCP 時，請優先使用結構化工具。App 不會自行啟動 Agent或操作其他 AI 客戶端。');add(a,'p','指定 App：'+(this.data?.app_name||'Cosmos Memory local.12')+' · 專案：'+(displayProjectName(this.project)||'尚未指定')+' · ID：'+([...this.selected].join(', ')||'尚未指定（最多 5 筆）'));const name=this.field(a,'目前授權 Agent／工作階段名稱','');name.id='computer-session-name';const label=add(a,'label',undefined,'center-check'),check=add(label,'input');check.type='checkbox';add(label,'span','我已開啟官方支援的 Computer Use 並授權目前工作階段；目前客戶端沒有同等 Skill／MCP 分類操作，且同意上述 App 與 ID 範圍。');this.button(a,'啟用本次明示範圍',async()=>{if(!check.checked){this.message='需要目前工作階段、App 與處理範圍的明確授權。';this.render();return;}await this.run({action:'computer_scope',enabled:true,app_name:this.data?.app_name,project:this.project,memory_ids:[...this.selected],session_name:name.value,active_authorized_session:true,structured_tools_unavailable:true});await this.load();});this.button(a,'關閉 Computer Use 範圍',async()=>{await this.run({action:'computer_scope',enabled:false});await this.load();});if(this.data?.computer_scope)add(a,'p','使用者聲明的工作階段：'+this.data.computer_scope.session_name+'。App 未驗證或建立外部 Agent 連線。');}
 scope(root){const a=add(root,'details',undefined,'organizer-sources');a.open=this.mode==='computer_use'||this.selected.size>0;add(a,'summary','目前畫面記憶與來源（每批最多 5 筆）');const rows=(this.data?.records||[]).filter(n=>n.galaxy===this.project);for(const n of rows){const card=add(a,'article',undefined,'organizer-memory');card.dataset.organizerMemoryId=n.id;const label=add(card,'label',undefined,'center-check'),check=add(label,'input');check.type='checkbox';check.checked=this.selected.has(n.id);check.disabled=this.busy||(!check.checked&&this.selected.size>=5);check.addEventListener('change',()=>{if(check.checked)this.selected.add(n.id);else this.selected.delete(n.id);this.draft='';this.pendingId=null;this.render();});const title=add(label,'strong',n.title);title.dataset.userContent='';add(card,'small',(this.language==='en'?'Source: ':'來源：')+n.source,'organizer-memory-source');const source=add(card,'details',undefined,'organizer-source-detail');add(source,'summary',this.language==='en'?'Read source and identifiers':'閱讀來源與識別資訊');add(source,'code','Memory ID: '+n.id+'\nRow Version: '+n.row_version);add(source,'p',n.content,'organizer-content');add(card,'p','保存分類：'+(tags(n).join(' · ')||'尚無分類'),'muted');if(tags(n).includes('classification:manual'))add(card,'p','人工修正鎖定：自動整理不會覆寫。','notice');if(n.analysis)this.provenance(card,n.analysis,n.analysis_current===false?'歷史分析（目前來源版本已變更）':'已保存分析');this.button(card,'定位星體',()=>this.focus(n.id));}if(!rows.length)add(a,'p','此專案目前沒有可讀記憶，請先重新讀取。');if(this.cursor>0)this.button(a,'回到第一批',()=>{this.cursor=0;this.selected.clear();this.draft='';this.load();});if(Number.isInteger(this.data?.next_cursor))this.button(a,'讀取下一批記憶',()=>{this.cursor=this.data.next_cursor;this.selected.clear();this.draft='';this.load();});
  if(this.mode==='local_model'){const label=add(a,'label',undefined,'center-check'),approve=add(label,'input');approve.type='checkbox';add(label,'span','批准將勾選的 1–5 筆記憶交給上方指定本地模型，結果保存為待審建議。');this.button(a,'分析勾選記憶',async()=>{if(!approve.checked){this.message='請先核對模型與範圍，批准這批分析。';this.render();return;}await this.run({action:'local_analyze',project:this.project,memory_ids:[...this.selected],approved:true,request_id:crypto.randomUUID()});await this.load();});}
  if(['agent','computer_use','rules'].includes(this.mode)){this.button(a,'由勾選 ID 建立分類建議表單',()=>{const chosen=rows.filter(n=>this.selected.has(n.id));if(!chosen.length){this.message='請先勾選 1–5 筆。';this.render();return;}this.pendingId=crypto.randomUUID();this.draft=JSON.stringify(chosen.map(n=>proposedClassification(n,this.mode==='computer_use'?'computer_use':this.mode==='agent'?'agent':'user',this.mode==='computer_use'?this.data?.computer_scope?.session_name||'':this.mode==='agent'?'Current connected Agent':'Desktop user')),null,2);this.render();});if(this.draft){add(a,'p','編輯分類、原文 evidence excerpt 與分析者。關係另列 relations（to_id、to_row_version、relation）；提交建議尚不會改變星圖。');const editor=add(a,'textarea');editor.id='organizer-proposal-editor';editor.rows=20;editor.value=this.draft;editor.addEventListener('input',()=>{this.draft=editor.value;});this.button(a,'提交分類建議（尚未保存分類）',()=>this.submit(),'primary');this.button(a,'放棄未提交表單',()=>{this.draft='';this.pendingId=null;this.render();});}}
 }
 classification(parent,c){const kinds={fact:'知識／事實紀錄',decision:'決策',task:'待辦',hypothesis:'假設'};const dl=add(parent,'dl',undefined,'organizer-classification');for(const [name,value]of [['記憶類型',kinds[c.kind]||c.kind],['領域',c.domain],['主題',c.topic],['子主題',c.subtopic]])if(value){add(dl,'dt',name);add(dl,'dd',value);}if(c.summary)add(parent,'p',c.summary).dataset.userContent='';if(c.decisions?.length){add(parent,'strong','決策');for(const item of c.decisions)add(parent,'p',item).dataset.userContent='';}if(c.tasks?.length){add(parent,'strong','待辦');const list=add(parent,'ul');for(const item of c.tasks)add(list,'li',item).dataset.userContent='';}if(c.tags?.length)add(parent,'small','標籤：'+c.tags.join(' · '));}
 provenance(parent,p,label){
  const a=p.analyzer||{},engine={agent:this.language==='en'?'AI Agent':'AI Agent',local_model:this.language==='en'?'Local model':'本地模型',rules:this.language==='en'?'Local rules':'本地規則',user:this.language==='en'?'User correction':'人工修正',computer_use:'Computer Use'}[a.engine]||a.engine||'Unknown';
  add(parent,'p',engine+' · '+(a.name||'Unknown')+(a.model?' / '+a.model:''),'muted');
  const details=add(parent,'details',undefined,'organizer-evidence');add(details,'summary','分析者與來源依據');
  add(details,'small',(this.language==='en'?'Analyzed: ':'分析時間：')+(p.created_at||p.analyzed_at||'—'));
  add(details,'code','Row Version: '+(p.row_version||p.source_row_version||'—'));
  for(const e of p.evidence||[]){const excerpt=add(details,'blockquote',e.excerpt);excerpt.dataset.userContent='';add(details,'code',e.memory_id+' · '+e.row_version);}
 }
 proposals(root){
  const list=add(root,'section',undefined,'organizer-proposals');list.id='organizer-results';add(list,'h3','整理結果與待審建議');add(list,'p','虛線框是推測建議，沒有成為宇宙連線；批准後才由 Core 保存分類與關係。','muted');
  for(const p of this.data?.proposals||[]){
   const card=add(list,'article',undefined,p.status==='suggested'?'organizer-proposal suggested':'organizer-proposal saved');card.dataset.proposalId=p.proposal_id;card.dataset.proposalStatus=p.status;
   const record=(this.data.records||[]).find(n=>n.id===p.memory_id)||(this.snapshot.nodes||[]).find(n=>n.id===p.memory_id);
   const title=add(card,'strong',record?.title||p.memory_id);title.dataset.userContent='';
   const state=add(card,'span',this.language==='en'?({suggested:'Awaiting approval',saved:'Saved',rejected:'Rejected'}[p.status]||p.status):({suggested:'待批准',saved:'已保存',rejected:'已拒絕'}[p.status]||p.status),'organizer-result-status');state.dataset.tone=p.status==='suggested'?'pending':p.status==='saved'?'success':'muted';
   this.classification(card,p.classification||{});this.provenance(card,p,'分析者');
   const technical=add(card,'details');add(technical,'summary','查看技術識別資訊');add(technical,'code','Memory ID: '+p.memory_id+'\nProposal ID: '+p.proposal_id);
   for(const r of p.relations||[])add(card,'p',(this.language==='en'?'Suggested link: ':'建議關係：')+p.memory_id+' → '+r.to_id+' / '+r.relation,'organizer-relation-suggestion');
   if(p.status==='suggested'){
    const label=add(card,'label',undefined,'center-check'),check=add(label,'input');check.type='checkbox';check.checked=this.approved.has(p.proposal_id);add(label,'span','我已核對 Memory ID、來源版本、分類與關係，批准這筆。');
    const approve=this.button(card,'批准保存並核對實際結果',async()=>{if(!check.checked)return;const result=await this.run({action:'apply',project:this.project,proposal_id:p.proposal_id});await this.load();if(result?.ok)await this.refreshMemory();},'primary');approve.disabled=this.busy||this.data?.blocked||this.data?.paused||!check.checked;
    check.addEventListener('change',()=>{if(check.checked)this.approved.add(p.proposal_id);else this.approved.delete(p.proposal_id);approve.disabled=this.busy||this.data?.blocked||this.data?.paused||!check.checked;});
    this.button(card,'拒絕建議',async()=>{await this.run({action:'reject',project:this.project,proposal_id:p.proposal_id});await this.load();});
   }
  }
  if(!this.data?.proposals?.length)add(list,'p','尚無此專案的分析回執。','muted');
 }
 dispose(){clearInterval(this.timer);}
}
