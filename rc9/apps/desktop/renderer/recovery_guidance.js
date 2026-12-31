// This view never provides a retry or an unlock control.
// BUSY is a known pre-dispatch refusal. Only callers performing read-only
// checks use this bounded wait; UNKNOWN and every other result stop immediately.
export async function readOnlyAfterBusy(read,{pause=()=>new Promise(resolve=>setTimeout(resolve,150))}={}){
 for(let attempt=0;attempt<4;attempt++){
  const result=await read();
  if(result?.code!=='BUSY'||result?.write_outcome==='UNKNOWN'||result?.may_have_committed===true||attempt===3)return result;
  await pause();
 }
}
// Independently managed controls own their pending/approval/hold state. A
// background snapshot completing must not enable one of their pending buttons.
export function applyGlobalBusy(document,value){
 for(const button of document.querySelectorAll('button')){
  if(button.closest('#memory-center, #client-setup, #memory-organizer, #user-store-settings, #write-outcome-guidance')||['language','cancel-operation'].includes(button.id))continue;
  button.disabled=value;
 }
}
const messages={
 'zh-TW':{title:'寫入回覆未確認，先保留現況',intro:'剛才的操作可能已保存，但 App 無法確定結果。後續寫入已停止；請勿重複提交，也不要刪除回執或管理檔。',inspect:'唯讀核對目前結果',busy:'正在唯讀核對…',scope:'以下是可讀取的目前來源與版本，僅供比對，不能證明未知操作成功或失敗。',recent:'原操作沒有可對照的 Memory ID，以下只顯示最近五筆；不能據此推定是哪一筆操作結果。',next:'請保留原操作回執，交由開發者核對 Memory ID、來源與版本。這次檢查不會重送操作、解除停止狀態或重新授權寫入。',failed:'目前無法安全讀取，請保留原檔並請開發者協助。沒有重試寫入。',none:'沒有找到可核對的記憶；這也不能證明原操作尚未保存。',source:'來源',version:'目前版本',checked:'檢查時間'},
 en:{title:'Write acknowledgement unconfirmed: preserve the current state',intro:'The operation may have been saved, but its result is unknown. Further writes are stopped. Do not submit it again or remove receipts or management files.',inspect:'Inspect current results (read only)',busy:'Inspecting read only…',scope:'These are readable current sources and versions for comparison. They do not prove whether the unknown operation succeeded.',recent:'No Memory ID was available for correlation. Only the five most recent records are shown; they do not identify the unknown operation.',next:'Preserve the original receipt and ask a developer to reconcile Memory IDs, sources and versions. Inspection does not replay, unlock or reauthorize writes.',failed:'A safe read was unavailable. Preserve the original files and ask a developer for help. No write was retried.',none:'No matching record was found. This does not prove that the operation was not saved.',source:'Source',version:'Current version',checked:'Checked'}
};
export class RecoveryGuidance{
 constructor(root,{api={},language='zh-TW'}={}){this.root=root;this.api=api;this.language=language;this.held=false;this.busy=false;this.result=null;this.render();}
 update(held,language=this.language){this.held=this.held||held===true;this.language=language;this.render();}
 async inspect(){if(this.busy)return;this.busy=true;this.render();try{this.result=typeof this.api.inspectWriteOutcome==='function'?await readOnlyAfterBusy(()=>this.api.inspectWriteOutcome()):{ok:false};}catch{this.result={ok:false};}finally{this.busy=false;this.render();}return this.result;}
 render(){
  if(!this.root)return;this.root.hidden=!this.held;this.root.replaceChildren();if(!this.held)return;
  const m=messages[this.language]||messages['zh-TW'];
  const node=(tag,value,parent=this.root)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;parent.append(n);return n;};
  node('h3',m.title);node('p',m.intro);const actions=node('div');actions.className='settings-actions';const button=node('button',this.busy?m.busy:m.inspect,actions);button.type='button';button.disabled=this.busy;button.dataset.inspectWriteOutcome='';button.onclick=()=>this.inspect();
  if(this.result){const box=node('section');box.dataset.outcomeInspection='';
   if(!this.result.ok)node('p',m.failed,box);
   else{node('p',m.scope,box);if(this.result.correlation==='recent_records_not_proof_of_operation')node('p',m.recent,box);if(this.result.checked_at)node('p',`${m.checked}: ${this.result.checked_at}`,box);if(!this.result.records?.length)node('p',m.none,box);
    for(const r of this.result.records||[]){const item=node('article',undefined,box);node('strong',r.title||r.id,item);const dl=node('dl',undefined,item);for(const [label,value]of [['Memory ID',r.id],[m.source,r.source],[m.version,r.row_version]]){node('dt',label,dl);node('dd',value||'—',dl);}}
   }
  }
  node('p',m.next);
 }
}
