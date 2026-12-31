import { rememberDetails, localizeUI } from './manage_journey.js';
import { exactProject, displayProjectName } from './memory_center.js';
import { buildReadOnlyHandoffPrompt } from './view_modes.js';
const NAMES={codex:'Codex',claude:'Claude Desktop'};
const text=(p,t,v,c)=>{const n=document.createElement(t);if(v!==undefined)n.textContent=String(v);if(c)n.className=c;p.append(n);return n;};
const MESSAGE={CLIENT_CONNECTION_STATUS:'已讀取客戶端設定與共用記憶庫。',CLIENT_CONNECTION_PREVIEW_READY:'變更已備妥，核對後才會套用。',CLIENT_RESTORE_PREVIEW_READY:'還原內容已備妥，核對後才會套用。',CLIENT_REVOKE_PREVIEW_READY:'撤銷內容已備妥，只移除此 Cosmos 項目；核對後才會套用。',CLIENT_NAMESPACE_ALREADY_EXISTS_RESTORE_FIRST:'已存在不同範圍或舊環境的 Cosmos 項目。請先預覽撤銷或還原舊連接，再連接目前範圍。',CLIENT_CONFIG_CHANGED_REVIEW_AGAIN:'設定已被其他操作修改。本次不會寫入；請重新預覽與核對。',CLIENT_STORE_SCOPE_CHANGED_REVIEW_AGAIN:'記憶庫或世代已變更。本次不會套用；請重新核對範圍。',CLIENT_RUNTIME_CHANGED_REVIEW_AGAIN:'客戶端或執行環境已變更。本次不會套用；請重新預覽。',CLIENT_REVOKE_FORMAT_CHANGED_REVIEW_REQUIRED:'Cosmos 設定格式已被外部軟體改寫。為保護其他設定，撤銷已停止；請核對原始設定與本機備份。',CLIENT_CONFIGURATION_REVOKED:'已移除 Cosmos 連接設定。請自行停止或重新啟動客戶端；既有工作階段的存取尚未確認已停止。',CLIENT_CONFIGURATION_APPLIED:'設定已加入，請由你重新啟動該客戶端並開啟新對話。',CLIENT_CONFIGURATION_RESTORED:'已還原本次連接前的設定。',CLIENT_CONFIG_CHANGED:'客戶端設定已變更。請重新讀取，這次預覽不會套用。',CONFIG_CHANGED_SINCE_PREVIEW:'客戶端設定已變更。請重新讀取並重新核對。',CLIENT_EXPLICIT_APPROVAL_REQUIRED:'請先核對預覽並明確批准。',CLIENT_CONFIG_OUTCOME_UNKNOWN:'設定結果不明，後續操作已停止。請先核對客戶端實際設定，不要重複套用。',CLIENT_PREVIOUS_OUTCOME_UNKNOWN:'先前設定結果不明，請保留現況，不要重複套用。',STORE_SELECTION_SAVED:'已保存記憶庫選擇，正在重新開啟 App。'};

export function clientProgress(client={}){
 return [{label:'應用程式',state:client.installed?'已安裝':'未找到',done:client.installed===true},
  {label:'連接設定',state:client.configured?'已加入':'尚未加入',done:client.configured===true},
  {label:'MCP 握手',state:client.handshake_verified?'有範圍相符的握手紀錄':'尚未確認',done:client.handshake_verified===true},
  {label:'目前連線',state:client.connected?'最近已確認':'目前未確認',done:client.connected===true},
  {label:'原生對話紀錄',state:client.demonstrated?'已驗證（歷史）':'尚未驗證',done:client.demonstrated===true}];
}

export function clientRecoverySteps(client={}){
 const removed=client.configuration_removed===true;
 return [
  {label:'設定撤銷',state:removed?'Cosmos 設定已移除':'未確認已移除',done:removed},
  {label:'停止或重啟客戶端',state:removed?(client.client_stop_observed?'已觀察到客戶端未運作；仍需核對 MCP':'需要由你停止或重啟客戶端'):'連接變更後由你重新啟動',done:removed&&client.client_stop_observed===true},
  {label:'MCP 存取失效',state:client.mcp_access_invalidated?'已由範圍相符的新工作階段回執核對':'尚未確認；移除設定或停止 App 都不等於已終止 MCP',done:client.mcp_access_invalidated===true},
  {label:'重連後握手',state:client.handshake_after_latest_setting?'最新設定後已重新握手':'尚未取得最新設定後的握手',done:client.handshake_after_latest_setting===true},
  {label:'新工作階段實際驗證',state:client.new_session_verified?'最新設定後已有實際驗證回執（歷史）':'尚未完成；請開啟全新對話執行接續卡',done:client.new_session_verified===true}
 ];
}

export class ClientSetup {
 constructor(root,{api={},refresh=()=>{},modelSetup=()=>{},organize=()=>{}}={}){
  Object.assign(this,{root,api,refreshMemory:refresh,modelSetup,organize,language:'zh-TW',snapshot:{nodes:[]},project:'',data:null,store:null,preview:null,visible:false,busy:false,loading:false,message:'先確認共用記憶庫，再連接你想使用的 AI。設定會先預覽，經你批准才套用。',approval:false,blocked:false});this.render();
 }
 update(snapshot,language='zh-TW'){this.language=language==='en'?'en':'zh-TW';this.snapshot=snapshot||{nodes:[]};if(this.visible&&!this.preview&&!this.busy&&!this.root.contains(document.activeElement))this.render();}
 setVisible(value){this.visible=value;if(value)this.load();}
 async invoke(request){if(typeof this.api.clientConnections!=='function')return {ok:false,code:'CLIENT_CONNECTIONS_UNAVAILABLE'};return this.api.clientConnections(request);}
 async load(){if(this.busy||this.preview)return;if(this.loading){this.reloadRequested=true;return;}this.loading=true;const project=exactProject(this.project);try{const [data,store]=await Promise.all([this.invoke({action:'status',project:project||undefined}),this.api.sharedStore?this.api.sharedStore({action:'status'}):Promise.resolve(null)]);if(exactProject(this.project)!==project){this.reloadRequested=true;return;}this.data=data;this.lastCode=data?.code;this.lastActionFailed=data?.ok===false;this.store=store;this.blocked=this.blocked||data.pending_outcome_unknown===true;this.message=data.ok?'已讀取連接狀態；設定完成與原生對話驗證會分別顯示。':this.describe(data);this.render();}catch{this.message='無法讀取連接狀態。沒有變更任何客戶端設定。';this.render();}finally{this.loading=false;if(this.reloadRequested){this.reloadRequested=false;queueMicrotask(()=>this.load());}}}
 describe(result){const code=result?.code||'CLIENT_CONNECTIONS_UNAVAILABLE';return MESSAGE[code]||({CLIENT_ALREADY_CONFIGURED:'這個專案已使用相同連接設定。請開啟新的原生對話驗證。',CLIENT_NAMESPACE_COLLISION:'已存在另一份 Cosmos 連接。請先核對或還原舊連接，再新增。',LOCAL_STORE_SELECTION_PENDING:'新記憶庫已核對，重新開啟 App 後才切換。',SHARED_STORE_SELECTED:'已保存新記憶庫選擇，請重新開啟 App。'})[code]||'操作未完成，請核對狀態詳情後再處理。';}
 async run(request){if(this.busy)return null;this.busy=true;this.render();try{const r=await this.invoke(request);if(r?.write_outcome==='UNKNOWN'||r?.code==='CLIENT_PREVIOUS_OUTCOME_UNKNOWN'){this.blocked=true;this.approval=false;}this.lastCode=r?.code;this.lastActionFailed=r?.ok===false;this.message=this.describe(r);return r;}catch{if(['apply','restore'].includes(request.action)){this.blocked=true;this.approval=false;this.lastCode='CLIENT_CONFIG_OUTCOME_UNKNOWN';this.lastActionFailed=true;}this.message='設定結果無法確認。請先讀取實際設定，不要重複套用。';return null;}finally{this.busy=false;this.render();}}
 button(parent,label,action,cls='quiet'){const b=text(parent,'button',label,cls);b.type='button';b.disabled=this.busy;b.addEventListener('click',action);return b;}
 async prepare(client){if(this.blocked)return;const project=exactProject(this.project);if(!project){this.message='請先填寫這次共用的專案名稱。';this.render();return;}const r=await this.run({action:'preview',client,project});if(r?.ok&&r.preview){this.preview=r.preview;this.approval=false;this.render();}}
 async prepareRevoke(client){if(this.blocked)return;const project=exactProject(this.project);const r=await this.run({action:'preview',operation:'revoke',client,project:project||undefined});if(r?.ok&&r.preview){this.preview=r.preview;this.approval=false;this.render();}}
 async apply(){if(!this.preview||!this.approval||this.busy||this.blocked)return;const p=this.preview;if(p.operation==='connect'&&p.project&&p.project!==exactProject(this.project)){this.preview=null;this.approval=false;this.message='專案已變更，原連接預覽已取消。請重新預覽與核對目前專案。';this.render();return;}const r=await this.run({action:p.operation==='restore'?'restore':'apply',preview_id:p.preview_id,approved:true});if(r?.ok){this.preview=null;this.approval=false;await this.load();this.message=p.operation==='restore'?'設定已還原；請重新啟動客戶端以使用還原後的設定。':p.operation==='revoke'?'已移除 Cosmos 連接設定。請自行停止或重新啟動客戶端；App 不能確認既有工作階段已停止存取。':'連接設定已套用並保留還原副本。請重新啟動該客戶端，再使用下方接續卡開啟新對話。';this.render();}}
 async restore(backup){if(this.blocked)return;const r=await this.run({action:'restore_preview',backup_id:backup.backup_id});if(r?.ok&&r.preview){this.preview=r.preview;this.approval=false;this.render();}}
 render(){
  const restore=rememberDetails(this.root);this.root.replaceChildren();
  const panel=text(this.root,'section',undefined,'client-setup-panel');panel.dataset.clientSetup='';
  text(panel,'span',this.language==='en'?'CONNECTIONS':'共享與連接','eyebrow');
  text(panel,'h2','把不同 AI，接到同一份記憶');text(panel,'p','選擇記憶庫與專案，連接 AI 客戶端；由你決定誰可以讀取與整理。','setup-intro');
  const status=text(panel,'p',this.message,'setup-feedback');status.id='client-setup-status';status.setAttribute('role','status');if(this.lastCode&&(this.data?.ok===false||this.lastActionFailed)){const detail=text(panel,'details',undefined,'setup-status-details');text(detail,'summary','查看狀態代碼');text(detail,'code',this.lastCode);}
  if(this.blocked)text(panel,'p','設定結果不明，後續設定變更已停止。請保留現況並核對實際客戶端設定，不要重送。','danger-note');
  const storeCard=text(panel,'section',undefined,'setup-store-card management-section');storeCard.id='setup-store';
  text(storeCard,'h3','1　選擇共用記憶庫');
  const privateStore=this.store?.user_store_mode===true||this.data?.store?.private_user_store===true||!!this.data?.store?.store_binding;
  const store=(privateStore?this.data?.store:null)||this.store?.store||this.store||this.data?.store||{},database=store.database||store.current_database||this.data?.store?.database;
  const health=store.health||store.status||{},ready=store.health?store.health.ok===true:this.data?.store?.ok===true||health.ok===true;
  text(storeCard,'strong',ready?'目前記憶庫可以讀取':'記憶庫狀態待檢查',ready?'setup-ready':'');
  text(storeCard,'p',privateStore?'這是你明確建立並選定的私人記憶庫。不掃描其他聊天、檔案或帳號；連接外部 AI 後，所選內容可能交由該服務處理。':'這個開發候選只操作你明確選定的合成記憶。其他聊天與私人資料庫不會被掃描。','muted');
  if(database){const details=text(storeCard,'details');text(details,'summary','查看記憶庫位置');text(details,'code',database);}
  const counts=health.counts||store.counts;if(counts)text(storeCard,'p',this.language==='en'?`${counts.memories??counts.memory_count??0} memories · ${counts.projects??0} projects`:`${counts.memories??counts.memory_count??0} 筆記憶 · ${counts.projects??0} 個專案`,'muted');
  if(this.api.sharedStore)this.button(storeCard,privateStore?'選擇另一份私人記憶庫':'選擇另一份合成記憶庫',async()=>{if(this.busy)return;this.busy=true;try{const r=await this.api.sharedStore({action:'pick'});if(r?.ok){this.storeSelection=r;this.message=privateStore?'已選取檔案。請確認你批准讀取這份私人記憶庫的結構及筆數，再檢查相容性。':'已選取檔案。請先確認這是本次授權的合成記憶庫，再檢查相容性。';}else this.message=r?.cancelled?'已取消選擇。':this.describe(r);}finally{this.busy=false;this.render();}});
  if(this.storeSelection?.token&&!this.store?.preview){const selected=text(storeCard,'section',undefined,'setup-preview');text(selected,'p',this.storeSelection.filename||'已選定的記憶庫');const label=text(selected,'label',undefined,'center-check'),check=text(label,'input');check.type='checkbox';text(label,'span',privateStore?'這是我明確選定的私人記憶庫，批准讀取其結構與筆數來檢查相容性。':'這是本次授權的合成記憶庫，可以讀取其結構與筆數來檢查相容性。');const b=this.button(selected,privateStore?'檢查這份私人記憶庫':'檢查這份合成記憶庫',async()=>{if(this.busy||!check.checked)return;this.busy=true;this.render();try{const r=await this.api.sharedStore({action:'preview',token:this.storeSelection.token,...(privateStore?{confirmed_user_store:true}:{confirmed_synthetic:true})});if(r?.ok){this.store={...this.store,preview:r.preview};this.message='記憶庫檢查完成。請核對切換範圍，批准後重新開啟 App。';}else this.message=this.describe(r);}catch{this.message='無法檢查所選記憶庫。沒有變更任何設定。';}finally{this.busy=false;this.render();}});b.disabled=true;check.addEventListener('change',()=>{b.disabled=this.busy||!check.checked;});}
  if(this.store?.preview)this.renderStorePreview(storeCard,this.store.preview,privateStore);
  const scopeSection=text(panel,'section',undefined,'setup-project-section management-section');scopeSection.id='setup-project';text(scopeSection,'h3','2　選擇這次共用的專案');text(scopeSection,'p','先選定專案，後續接續卡與整理範圍會使用相同名稱。','muted');
  const activeProject=exactProject(this.project);
  const scope=text(scopeSection,'label','這次共用的專案','setup-project-label'),project=text(scope,'input');project.id='client-project';project.value=this.project;project.placeholder='例如：星港計畫';project.maxLength=160;project.setAttribute('list','client-project-options');project.disabled=this.busy||!!this.preview;
  const list=text(scope,'datalist');list.id='client-project-options';for(const name of [...new Set((this.snapshot.nodes||[]).map(n=>exactProject(n.galaxy)).filter(Boolean))].sort())text(list,'option',displayProjectName(name)).value=name;
  if(activeProject&&activeProject!==activeProject.trim())text(scopeSection,'small',this.language==='en'?`Exact project scope: ${displayProjectName(activeProject)} (edge whitespace preserved)`:`精確專案識別：${displayProjectName(activeProject)}（保留邊界空白）`,'muted').dataset.userContent='';
  project.addEventListener('input',()=>{this.project=project.value;this.approval=false;});
  project.addEventListener('change',()=>{this.project=exactProject(project.value);this.data=null;window.dispatchEvent(new CustomEvent('cosmos-project-selected',{detail:{project:this.project}}));this.load();});
  const clientSection=text(panel,'section',undefined,'management-section setup-clients-section');clientSection.id='setup-clients';
  const header=text(clientSection,'div',undefined,'setup-step-heading');text(header,'h3','3　連接 AI 客戶端');this.button(header,'重新檢查',()=>this.load());const grid=text(clientSection,'div',undefined,'setup-clients');
  if(this.data?.checked_at)text(clientSection,'p','檢查時間：'+new Date(this.data.checked_at).toLocaleString(this.language==='en'?'en':'zh-TW')+'。以下為檢查當下狀態，請用「重新檢查」更新。','muted');
  const sameProject=(this.data?.store?.project||'')===activeProject;
  const clients=(this.data?.clients||[{id:'codex',label:'Codex'},{id:'claude',label:'Claude Desktop'}]).map(c=>sameProject?c:{...c,configuration_matches_scope:false,connected:false,handshake_verified:false,demonstrated:false});
  for(const client of clients){
   const card=text(grid,'article',undefined,'setup-client-card');card.dataset.clientId=client.id;text(card,'h4',client.label||NAMES[client.id]||client.id);
   const summary=text(card,'p',client.configuration_removed?'設定已撤銷 · 既有 MCP 是否停止仍需核對':client.configured&&client.configuration_matches_scope?'已設定 · 開啟新對話接續':client.configured?'已加入其他範圍，請核對':'等待連接設定','setup-client-summary');summary.dataset.tone=client.configured&&client.configuration_matches_scope?'success':'pending';
   const health=text(card,'section',undefined,'setup-connection-health');
   const progress=text(health,'dl',undefined,'setup-client-progress');for(const item of clientProgress(client)){text(progress,'dt',item.label);text(progress,'dd',item.state,item.done?'setup-ready':'');}
   if(client.configuration_removed||client.client_restart_required||client.mcp_access_invalidated){const recovery=text(card,'section',undefined,'setup-recovery-guidance');text(recovery,'h4','撤銷與重新連接');const list=text(recovery,'dl',undefined,'setup-client-progress');for(const item of clientRecoverySteps(client)){text(list,'dt',item.label);text(list,'dd',item.state,item.done?'setup-ready':'');}text(recovery,'p','App 不會遠端關閉 AI 或 MCP 程序。重新連接仍須預覽、批准並保留可還原設定副本。','muted');}
   const details=text(card,'details',undefined,'setup-client-details');text(details,'summary','查看驗證依據與進階資訊');
   if(client.process_running)text(details,'p',client.configuration_matches_scope?'目前 App 正在運作；連接與新對話的驗證狀態如下。':'目前 App 正在運作；套用設定後仍需由你重新啟動。','muted');
   if(client.verification_completed_at)text(details,'small',(this.language==='en'?'Native conversation verified: ':'原生新對話驗證完成：')+client.verification_completed_at+(this.language==='en'?' (historical record)':'（歷史實測紀錄）'));
   if(client.demonstrated&&!client.connected)text(details,'small','已完成原生接續驗證；這不表示目前仍保持連線。');
   if(client.reason){const reason=text(details,'details');text(reason,'summary','查看狀態代碼');text(reason,'code',client.reason);}
   const b=this.button(card,'預覽連接 '+(NAMES[client.id]||client.id),()=>this.prepare(client.id),'primary');b.dataset.connectClient=client.id;b.disabled=this.busy||this.blocked||client.installed===false||!ready||!activeProject||this.data?.runtime?.python_present===false||this.data?.runtime?.server_present===false||this.data?.runtime?.helper_present===false;
   text(card,'p','先看變更，再批准；會保留可還原的設定副本。設定已加入不代表握手、目前連線或原生對話均已驗證。','muted');
   if(client.configured){const revoke=this.button(card,'預覽撤銷 Cosmos 連接',()=>this.prepareRevoke(client.id));revoke.dataset.revokeClient=client.id;revoke.disabled=this.busy||this.blocked;}
   if(client.runtime_changed)text(card,'p','客戶端或執行環境已變更，舊驗證已失效。請重新核對設定及連線。','notice');
   if(client.configuration_changed_since_apply)text(card,'p','客戶端設定已被其他操作修改；舊預覽與還原不能直接套用。','notice');
  }
  if(this.preview)this.renderPreview(clientSection);
  const flow=text(panel,'section',undefined,'setup-handoff management-section');flow.id='setup-handoff';text(flow,'h3','4　開啟新對話，接續工作');text(flow,'p','請在已連接的 AI 開啟全新對話，貼上接續卡。App 不會自行傳訊或喚醒 AI。','muted');
  if(activeProject){
   const storeKind=privateStore?'private':'synthetic';
   const prompt=text(flow,'textarea');prompt.id='client-handoff-prompt';prompt.rows=4;prompt.readOnly=true;
   prompt.value=buildReadOnlyHandoffPrompt(activeProject,this.language,{storeKind});
   prompt.setAttribute('aria-label',this.language==='en'?'New conversation read-only handoff card':'新對話唯讀接續卡');
   this.button(flow,'複製唯讀接續卡',async()=>{
    const projectAtCopy=exactProject(this.project),value=buildReadOnlyHandoffPrompt(projectAtCopy,this.language,{storeKind});
    if(!value)return;
    prompt.value=value;
    try{
     const clip=this.root?.ownerDocument?.defaultView?.navigator?.clipboard||globalThis.navigator?.clipboard;
     if(typeof clip?.writeText!=='function')throw Error('CLIPBOARD_UNAVAILABLE');
     await clip.writeText(value);
     if(exactProject(this.project)!==projectAtCopy)return;
     this.message=this.language==='en'?'Read-only handoff card copied. Paste it into your new conversation.':'唯讀接續卡已複製，可直接貼到新對話。';
    }catch{
     if(exactProject(this.project)!==projectAtCopy)return;
     prompt.focus();prompt.select();
     this.message=this.language==='en'?'Handoff text selected. Copy and paste it into your new conversation.':'接續卡文字已選取。複製後貼到你要使用的新對話。';
    }
    status.textContent=this.message;
   },'primary');
  }else text(flow,'p','填寫專案後，這裡會產生可直接貼到新對話的唯讀接續卡。','muted');
  const actions=text(flow,'div',undefined,'setup-action-row');this.button(actions,'下一步：整理這個專案',()=>this.organize(),'primary');this.button(actions,'選擇本地 AI 整理模型',()=>this.modelSetup());
  const backups=(this.data?.backups||[]).filter(b=>b.restorable);if(backups.length){const history=text(panel,'details',undefined,'setup-restore');text(history,'summary','還原這次 AI 連接設定');for(const b of backups){const row=text(history,'div',undefined,'setup-backup');text(row,'span',(NAMES[b.client]||b.client)+' · '+(b.created_at||b.backup_id));this.button(row,'預覽還原',()=>this.restore(b));}}
  restore();localizeUI(this.root,this.language);
 }
 renderPreview(parent){const p=this.preview,box=text(parent,'section',undefined,'setup-preview');box.id='client-connection-preview';text(box,'h3',p.operation==='restore'?'核對還原內容':p.operation==='revoke'?'核對撤銷內容':'核對本次連接變更');text(box,'p',(NAMES[p.client]||p.client)+' · '+displayProjectName(p.project||this.project)).dataset.userContent='';text(box,'small','只修改這個 Cosmos 連接項目；其他客戶端設定原樣保留。還原副本可能含原設定的敏感資訊，只存本機，請勿直接分享。');if(p.operation==='revoke')text(box,'p','套用後請自行停止或重新啟動該客戶端。既有 MCP 程序可能仍有存取能力；App 不會控制其他 AI 客戶端，也不能聲稱存取已立即停止。','notice');const details=text(box,'details',undefined,'setup-approved-content');details.open=true;text(details,'summary','查看設定位置與內容');text(details,'code',p.config_path||'');const grid=text(details,'div',undefined,'setup-config-diff');for(const [title,value]of [['目前的連接項目',p.before_text||'（尚無 Cosmos 連接項目）'],['套用後的連接項目',p.after_text||'（移除此連接項目）']]){const section=text(grid,'section');text(section,'h4',title);text(section,'pre',value);}const label=text(box,'label',undefined,'center-check'),check=text(label,'input');check.type='checkbox';check.id='client-connection-approval';check.checked=this.approval;check.disabled=this.busy;text(label,'span',p.operation==='restore'?'我已核對上述內容，批准還原這次客戶端設定。':p.operation==='revoke'?'我已核對這個 Cosmos 項目，批准移除其連接設定，並會自行停止或重新啟動客戶端。':'我已核對共用記憶庫、專案與上述變更，批准加入這個客戶端連接。');const apply=this.button(box,p.operation==='restore'?'批准還原設定':p.operation==='revoke'?'批准撤銷連接':'批准套用連接設定',()=>this.apply(),'primary');apply.id='client-connection-apply';apply.disabled=this.busy||this.blocked||!this.approval;check.addEventListener('change',()=>{this.approval=check.checked;apply.disabled=this.busy||this.blocked||!check.checked;});this.button(box,'取消這次預覽',()=>{this.preview=null;this.approval=false;this.message='預覽已取消，沒有套用設定。';this.render();});}
 renderStorePreview(parent,p,privateStore=false){const box=text(parent,'section',undefined,'setup-preview');text(box,'h4','核對新記憶庫');text(box,'small','目前：'+(p.current_database||'—'));text(box,'code',p.target_database||p.database||'');if(p.counts)text(box,'p',`${p.counts.memories??0} 筆記憶 · ${p.counts.projects??0} 個專案 · ${p.counts.relations??0} 條關係`);text(box,'p','不搬移、不清空資料。批准後會重新開啟 App 使用這份記憶庫；客戶端連接需重新預覽與批准。','muted');const label=text(box,'label',undefined,'center-check'),check=text(label,'input');check.type='checkbox';text(label,'span',privateStore?'我已核對這份私人記憶庫，批准保存選擇並重新開啟 App。':'我確認這是本次授權的合成記憶庫，批准保存選擇並重新開啟 App。');const b=this.button(box,'保存選擇並重新開啟 App',async()=>{if(this.busy||this.blocked||!check.checked)return;this.busy=true;this.render();try{const result=await this.api.sharedStore({action:'apply',token:p.token,approved:true,...(privateStore?{confirmed_user_store:true}:{confirmed_synthetic:true})});if(result?.write_outcome==='UNKNOWN'||result?.code==='STORE_SELECTION_OUTCOME_UNKNOWN')this.blocked=true;this.message=this.describe(result);if(result?.ok){this.store=result;this.storeSelection=null;}}catch{this.blocked=true;this.message='設定結果無法確認。請先讀取實際設定，不要重複套用。';}finally{this.busy=false;this.render();}},'primary');b.disabled=true;check.addEventListener('change',()=>{b.disabled=this.busy||this.blocked||!check.checked;});}
 dispose(){this.preview=null;}
}
