// Product-only lifecycle view. Requests carry bounded IDs, never SQL or paths.
import {readOnlyAfterBusy} from './recovery_guidance.js';
// Resolve a browsing preference only after both startup reads have succeeded.
// An empty return leaves the snapshot unfiltered and does not choose an AI scope.
export function startupProject(storage, choose) {
 const key = 'cosmos-last-project-v1';
 let binding, snapshot, explicit, resolved = false;
 function remember(project) {
  if (!binding?.store_id || !Number.isInteger(binding.generation)) return;
  try {
   storage.setItem(key, JSON.stringify({store_id:binding.store_id, generation:binding.generation, project}));
  } catch { /* The application can run without presentation preferences. */ }
 }
 function resolve() {
  if (resolved || !binding || !snapshot) return;
  resolved = true;
  let project = binding.first_project;
  try {
   const saved = JSON.parse(storage.getItem(key));
   if (saved && saved.store_id === binding.store_id && saved.generation === binding.generation
       && typeof saved.project === 'string') project = saved.project;
  } catch { /* Ignore malformed or inaccessible local preferences. */ }
  const rows = snapshot.nodes;
  snapshot = null;
  if (typeof project === 'string' && project.trim() && (rows.some(row => row.galaxy === project) ||
      (!rows.length && project === binding.first_project))) choose(project);
 }
 return {
  bind(status) {
   binding = {store_id:status.store_id, generation:status.generation, first_project:status.first_project};
   if (explicit !== undefined) remember(explicit);
   else resolve();
  },
  loaded(state) {
   if (!resolved && state?.snapshot_id && Array.isArray(state.nodes)) { snapshot = state; resolve(); }
  },
  selected(project) {
   resolved = true;
   snapshot = null;
   explicit = project;
   remember(project);
  }
 };
}

export function mountUserSettings(api, projects){
 if(typeof api?.userStore!=='function')return;
 const root=document.createElement('section');root.className='settings-card';root.id='user-store-settings';root.hidden=true;
 document.getElementById('settings-view')?.prepend(root);
 let state=null,inventory=null,pending=null,cleanup=null,busy=false,error=null,message='',page=0;
 const selected=new Set(),PAGE=20;
 const node=(tag,value,parent=root,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;parent.append(n);return n;};
 const button=(label,fn,parent=root)=>{const b=node('button',label,parent);b.type='button';b.disabled=busy;b.addEventListener('click',fn);return b;};
 const actions=parent=>node('div',undefined,parent,'settings-actions');
 const bytes=n=>Number.isSafeInteger(n)?(n<1048576?`${Math.ceil(n/1024)} KiB`:`${(n/1048576).toFixed(1)} MiB`):'尚未確認';
 const isReadonly=action=>['status','backup_inventory','preview_cleanup'].includes(action);
 function notifyHold(r){if(r?.write_state==='UNKNOWN'||r?.write_outcome==='UNKNOWN'||r?.further_writes_blocked)window.dispatchEvent(new CustomEvent('cosmos-write-hold',{detail:{write_outcome:'UNKNOWN'}}));}
 async function call(request){
  if(busy)return;busy=true;render();let r;
  try{r=isReadonly(request.action)?await readOnlyAfterBusy(()=>api.userStore(request)):await api.userStore(request);}catch{r={ok:false,code:isReadonly(request.action)?'READ_ONLY_CHECK_UNAVAILABLE':'RESULT_UNKNOWN_DO_NOT_RETRY',...(isReadonly(request.action)?{}:{write_outcome:'UNKNOWN'})};}
  busy=false;notifyHold(r);
  if(r?.ok){error=null;
   if(request.action==='backup_inventory')inventory=r;
   else if(request.action==='preview_cleanup')cleanup=r;
   else if(request.action==='mark_backup')message='重要標記已保存；備份檔與記憶內容未修改。';
   else {state={...state,...r};if(request.action==='preview_restore')pending=r;if(request.action==='restore')pending=null;}
   if(request.action==='backup')message='完整備份已保存。';
  }else if(r?.code==='USER_STORE_UNAVAILABLE'){root.hidden=true;return r;}
  else{error=r?.code||'USER_STORE_STOPPED';if(r?.write_outcome==='UNKNOWN'||r?.write_state==='UNKNOWN'||r?.further_writes_blocked)state={...state,write_state:'UNKNOWN'};}
  root.hidden=false;render();return r;
 }
 async function loadInventory(ids){const r=await call({action:'backup_inventory',...(ids?{backup_ids:ids}:{})});if(r?.ok){cleanup=null;render();}return r;}
 async function mark(backup){const r=await call({action:'mark_backup',backup_id:backup.id,important:!backup.important,approved:true});if(r?.ok)await loadInventory();}
 function render(){
  root.replaceChildren();node('h2','私人記憶庫與備份');
  node('p','記憶只保存在你選定的位置。連接外部 AI 後，選定內容可能交給該服務處理；本機 SQLite 未加密。');
  if(state?.location)node('p',state.location).style.overflowWrap='anywhere';
  if(state?.counts)node('p',`${state.counts.memories} 筆記憶 · ${state.counts.relations} 條關係`);
  const held=state?.write_state==='UNKNOWN'||state?.further_writes_blocked;
  if(held){const p=node('p','先前操作可能已保存，但回覆無法確認。後續寫入仍停止；請勿重複提交。使用畫面上的「唯讀核對目前結果」，保留回執後請開發者協助比對。',root,'notice');p.role='status';}
  if(error){node('p','檢查或操作已停止。原始檔案保留，沒有自動重試。',root,'notice').role='status';const d=node('details',undefined,root,'developer-only');node('summary','診斷原因',d);node('code',error,d);}
  if(message)node('p',message,root,'muted').role='status';
  node('p','完整備份包含記憶、來源及分類，不會上傳或啟動模型。重要標記只修改此庫的本機管理資訊。');
  const controls=actions(root);button('重新檢查',async()=>{await call({action:'status'});await loadInventory();},controls);
  const create=button('建立完整備份',async()=>{const r=await call({action:'backup'});if(r?.ok)await loadInventory();},controls);create.disabled=busy||held||state?.recovery_required;
  button('查看備份空間與清單',()=>loadInventory(),controls);
  if(state?.recovery_required){const label=node('label',undefined,root,'center-check'),check=node('input',undefined,label);check.type='checkbox';node('span','我批准核對未完成操作；不重新執行未知寫入。',label);const b=button('核對故障狀態',()=>call({action:'recover',approved:check.checked}));b.disabled=true;check.onchange=()=>b.disabled=busy||!check.checked;}
  if(inventory){
   const s=inventory.space||{};node('h3','備份保留狀態');
   node('p',`${inventory.backup_count} / ${inventory.maximum_backups} 份 · 已知備份空間 ${bytes(s.known_backup_bytes)} · 可用空間 ${bytes(s.free_bytes_observed)}`);
   node('p',`下一份備份估計 ${bytes(s.next_backup_estimate_bytes)}；還原額外尖峰估計 ${bytes(s.restore_peak_additional_estimate_bytes)}。這是檢查當下估計，並非空間預留。`,root,'muted');
   const warnings={BACKUP_COUNT_NEAR_LIMIT:'備份數量接近 128 份上限，請先檢查需要保留的備份。',BACKUP_CAPACITY_REACHED:'已達備份上限；不會自動刪除。還原需要另一份保護性備份，目前無法繼續。',BACKUP_DISK_SPACE_LOW:'可用空間可能不足以建立備份或還原。請先處理磁碟空間。',BACKUP_SPACE_INCOMPLETE:'部分備份無法讀取，空間統計不完整。',BACKUP_INTEGRITY_FAILED:'有備份未通過完整性核對，請保留原檔並交由開發者檢查。'};
   for(const w of inventory.warnings||[])node('p',warnings[w]||'備份需要檢查。',root,'notice');
  }
  const backups=inventory?.backups||state?.backups||[];
  const ids=new Set(backups.map(b=>b.id));for(const id of selected)if(!ids.has(id))selected.delete(id);
  page=Math.min(page,Math.max(0,Math.ceil(backups.length/PAGE)-1));
  const list=node('div',undefined,root,'user-backup-list');
  for(const backup of backups.slice(page*PAGE,(page+1)*PAGE)){
   const item=node('article',undefined,list,'user-backup-item');item.dataset.backupId=backup.id;
   node('p',`${backup.important?'★ 重要 · ':''}${backup.created_at} · ${backup.counts?.memories??'?'} 筆記憶 · ${bytes(backup.bytes)}`,item);
   const states={verified:'完整性已核對（檢查當下）',not_checked:'尚未檢查完整性',failed:'完整性核對失敗，請保留原檔',unavailable:'檔案無法讀取'};
   node('p',states[backup.integrity]||'尚未檢查完整性',item,backup.integrity==='failed'?'notice':'muted');
   const label=node('label',undefined,item,'center-check'),check=node('input',undefined,label);check.type='checkbox';check.checked=selected.has(backup.id);check.disabled=busy;
   node('span','選取作唯讀檢查或清理預覽（每批最多 8 份）',label);check.onchange=()=>{if(check.checked)selected.add(backup.id);else selected.delete(backup.id);cleanup=null;render();};
   const buttons=actions(item);button('檢查這份備份',()=>loadInventory([backup.id]),buttons);
   const marker=button(backup.important?'取消重要標記':'標為重要',()=>mark(backup),buttons);marker.disabled=busy||held;
   const restore=button('預覽還原這份備份',()=>call({action:'preview_restore',backup_id:backup.id}),buttons);restore.disabled=busy||held;
  }
  if(backups.length>PAGE){const pager=actions(root);const prev=button('上一頁',()=>{page--;render();},pager);prev.disabled=busy||page===0;node('span',`${page+1} / ${Math.ceil(backups.length/PAGE)}`,pager);const next=button('下一頁',()=>{page++;render();},pager);next.disabled=busy||(page+1)*PAGE>=backups.length;}
  if(backups.length){
   const controls=actions(root),valid=selected.size>0&&selected.size<=8;
   const check=button(`唯讀核對所選備份（${selected.size}）`,()=>loadInventory([...selected]),controls);check.disabled=busy||!valid;
   const preview=button('預覽所選備份的清理邊界',()=>call({action:'preview_cleanup',backup_ids:[...selected]}),controls);preview.disabled=busy||!valid;
   node('p','這個候選不提供刪除功能。未知檔案不會被選取、檢查或清除；關閉預覽不會改動備份。',root,'muted');
  }
  if(cleanup){const box=node('section',undefined,root,'backup-cleanup-preview');node('h3','僅預覽：沒有刪除任何備份',box);node('p',`選取 ${cleanup.selected?.length||0} 份，可清理空間估計 ${bytes(cleanup.reclaimable_bytes_estimate)}。真正刪除流程仍需另行治理與明確批准。`,box);for(const b of cleanup.selected||[])node('p',`${b.created_at} · ${b.eligible_for_future_cleanup?'未受保護，可供未來清理評估':b.important?'重要備份受保護':b.protected_reasons?.includes('LATEST_BACKUP_PROTECTED')?'最新備份受保護':'完整性未確認，受保護'}`,box);button('關閉預覽',()=>{cleanup=null;render();},box);}
  if(pending){
   const box=node('section');node('h3','核對還原範圍',box);node('p','將使用這份備份還原同一記憶庫，保留還原前完整備份。完成後 App 重新啟動，AI 客戶端需重新核對世代。',box);
   const chosen=pending.restore_from||{};node('p',`備份時間：${chosen.created_at||'未知'} · 記憶 ${chosen.counts?.memories??'未知'} 筆 · 關係 ${chosen.counts?.relations??'未知'} 條`,box);
   const evidence=node('details',undefined,box,'developer-only');node('summary','備份來源版本與完整性證據',evidence);node('pre',JSON.stringify(chosen,null,2),evidence);
   const label=node('label',undefined,box,'center-check'),check=node('input',undefined,label);check.type='checkbox';node('span','我已核對備份時間與筆數，批准還原。',label);
   const b=button('批准還原',()=>call({action:'restore',preview_id:pending.preview_id,approved:check.checked}),box);b.disabled=true;check.onchange=()=>b.disabled=busy||held||!check.checked;
   button('取消',()=>{pending=null;render();},box);
  }
 }
 call({action:'status'}).then(r=>{if(r?.ok){window.dispatchEvent(new CustomEvent('cosmos-user-store-ready'));projects?.bind(r);}});
}
