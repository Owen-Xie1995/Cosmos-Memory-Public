import {memoryScope, exactProject} from './memory_center.js';
/** Navigation only: no storage, client configuration or model actions. */
export const JOURNEY_STEPS = Object.freeze([
 {id:'store',target:'setup-store',zh:'選記憶庫',en:'Memory store'},
 {id:'project',target:'client-project',zh:'選專案',en:'Project'},
 {id:'clients',target:'setup-clients',zh:'連接 AI',en:'Connect AI'},
 {id:'handoff',target:'setup-handoff',zh:'接續工作',en:'Continue work'},
 {id:'organize',target:'memory-organizer',zh:'整理記憶',en:'Organize'},
 {id:'universe',target:'universe-view',zh:'3D 宇宙',en:'3D universe'}
]);
const append=(p,tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);if(cls)n.className=cls;p.append(n);return n;};

// Cards are re-rendered from real Core state. Keep the reader's disclosure
// choices, without carrying approval checkboxes or editable content forward.
export function rememberDetails(root){
 const state=new Map();
 const canonical=value=>Object.entries(EN).find(([,translation])=>translation===value)?.[0]||value;
 const key=n=>`${n.id||n.className||''}|${canonical(n.querySelector('summary')?.textContent||'')}|${n.closest('[data-proposal-id]')?.dataset.proposalId||''}`;
 for(const n of root.querySelectorAll('details'))state.set(key(n),n.open);
 return ()=>{for(const n of root.querySelectorAll('details'))if(state.has(key(n)))n.open=state.get(key(n));};
}

// Existing modules contain Chinese copy. Translate product labels only, leaving
// source excerpts, model output, IDs, code, inputs and project names untouched.
const EN={
 '已切換專案，請核對此專案的記憶與分類。':'Project changed. Review the memories and classifications in this project.',
 '請先完成目前操作，再切換專案。這批工作的原始範圍已保留。':'Finish the current operation before changing projects. The current scope has been preserved.',
 '本機規則：可在下方管理中心匯入來源，或到「工作接續」提出關鍵詞分類建議。沒有使用 AI。':'Local rules use no AI. Import sources in the memory center below or use Continue work for keyword suggestions.',
 '把不同 AI，接到同一份記憶':'Connect your AI to the same memories',
 '選擇記憶庫與專案，連接 AI 客戶端；由你決定誰可以讀取與整理。':'Choose a store, project and AI client. You control access and organization.',
 '先確認共用記憶庫，再連接你想使用的 AI。設定會先預覽，經你批准才套用。':'Confirm the shared store, then connect your AI. Settings are previewed and require approval.',
 '已讀取連接狀態；設定完成與原生對話驗證會分別顯示。':'Connection status loaded. Configuration and native verification are shown separately.',
 '1　選擇共用記憶庫':'1  Choose a shared memory store','2　選擇這次共用的專案':'2  Choose the shared project','3　連接 AI 客戶端':'3  Connect an AI client','4　開啟新對話，接續工作':'4  Continue in a new conversation',
 '目前記憶庫可以讀取':'Memory store is readable','記憶庫狀態待檢查':'Memory store needs checking','這個開發候選只操作你明確選定的合成記憶。其他聊天與私人資料庫不會被掃描。':'This candidate uses explicitly selected synthetic memories. Other chats and private stores are not scanned.',
 '查看記憶庫位置':'Inspect store location','選擇另一份合成記憶庫':'Choose another synthetic store','這次共用的專案':'Shared project','先選定專案，後續接續卡與整理範圍會使用相同名稱。':'Choose a project for the handoff card and organization scope.',
 '重新檢查':'Check again','應用程式':'Application','已安裝':'Installed','未找到':'Not found','連接設定':'Configuration','已加入':'Added','尚未加入':'Not added','MCP 連線':'MCP connection','最近已確認':'Recently verified','當次握手已驗證':'Handshake verified','尚未確認':'Unconfirmed','原生新對話':'Native conversation','已驗證':'Verified','尚未驗證':'Unverified',
 '已設定 · 開啟新對話接續':'Configured · continue in a new conversation','等待連接設定':'Configuration needed','已加入其他範圍，請核對':'Configured for another scope; review required','查看連接與驗證詳情':'Connection and verification details','目前 App 正在運作；連接與新對話的驗證狀態如下。':'The app is running. Connection and conversation status are shown below.','目前 App 正在運作；套用設定後仍需由你重新啟動。':'The app is running. Restart it after applying the configuration.','已完成原生接續驗證；這不表示目前仍保持連線。':'Native handoff was verified. This does not imply a current live connection.',
 '先看變更，再批准；會保留可還原的設定副本。':'Review changes before approval. A restorable copy is kept.',
 '請在已連接的 AI 開啟全新對話，貼上接續卡。App 不會自行傳訊或喚醒 AI。':'Open a new conversation in your connected AI and paste the handoff card. This app does not send messages or wake an AI.',
 '選取接續卡文字':'Select handoff text','複製唯讀接續卡':'Copy read-only handoff card','填寫專案後，這裡會產生可直接貼到新對話的接續卡。':'Choose a project to generate a handoff card.','填寫專案後，這裡會產生可直接貼到新對話的唯讀接續卡。':'Choose a project to generate a read-only handoff card.',
 '下一步：整理這個專案':'Next: organize this project','選擇本地 AI 整理模型':'Choose a local model','還原這次 AI 連接設定':'Restore AI connection settings','預覽還原':'Preview restore',
 '核對還原內容':'Review restore','核對本次連接變更':'Review connection changes','只修改這個 Cosmos 連接項目；其他客戶端設定原樣保留。':'Only this Cosmos entry changes. Other client settings are preserved.','查看設定位置與內容':'Inspect configuration path and content','目前的連接項目':'Current entry','套用後的連接項目':'Proposed entry','我已核對上述內容，批准還原這次客戶端設定。':'I reviewed these changes and approve restoring the settings.','我已核對共用記憶庫、專案與上述變更，批准加入這個客戶端連接。':'I reviewed the store, project and changes and approve this connection.','批准還原設定':'Approve restore','批准套用連接設定':'Approve configuration','取消這次預覽':'Cancel preview',
 '記憶整理方式':'5  Organize memories','選擇整理方式，再核對來源與建議。批准後，分類與關係才會更新宇宙。':'Choose an organizer and review sources and suggestions. Approved classifications and links update the universe.',
 '專案範圍':'Project scope','請明確選擇專案':'Choose a project','整理方式':'Organizer','使用目前 AI Agent（Skill／MCP）':'Current AI Agent (Skill / MCP)','使用指定本地 AI 模型':'Selected local AI model','使用指定本地 AI 模型（目前不可用）':'Selected local AI model (unavailable)','Computer Use 備援':'Computer Use fallback','本地規則模式':'Local rules',
 '重新讀取分類':'Reload classifications','中止／暫停':'Pause batch','繼續小批次':'Continue batch','可用性與原因':'Availability and details','可使用':'Available','目前不可使用':'Unavailable',
 '選擇專案與最多 5 筆記憶，讀取來源後再整理。':'Choose a project and up to five memories. Read sources before organizing.',
 '先看整理結果':'Review organization results','查看目前記憶與來源':'Inspect current memories and sources','目前畫面記憶與來源（每批最多 5 筆）':'Memories and sources (up to five per batch)','定位星體':'Locate star','讀取下一批記憶':'Read next batch','回到第一批':'Return to first batch',
 '整理結果與待審建議':'Results and suggestions','虛線框是推測建議，沒有成為宇宙連線；批准後才由 Core 保存分類與關係。':'Dashed cards are suggestions. Core saves classifications and links only after approval.','尚無此專案的分析回執。':'No analysis receipt for this project yet.',
 '批准保存並核對實際結果':'Approve, save and verify','拒絕建議':'Reject suggestion','我已核對 Memory ID、來源版本、分類與關係，批准這筆。':'I reviewed the memory ID, source version, classification and links and approve this item.',
 '選擇負責整理的本地 AI':'Local model connection and status','本輪不需要安裝本地模型。保留接入與狀態檢查；已有 AI Agent 或本地規則即可繼續使用。':'No local model installation is required in this release. Connection and status checks remain available; use an existing AI Agent or local rules.',
 '檢查這台電腦的模型與執行環境':'Check runners and models','其他已存在的模型資源':'Other existing model resources','如何接入你信任的模型':'Connect a model you trust','已啟動其他本機服務？':'Connect an existing local service','服務類型':'Service type','本機服務位址':'Local service address','檢查這個本機服務':'Check this local service','使用這個模型':'Select this model','開始整理一份來源':'Organize a source',
 '進階工具入口與接續說明（可略過）':'Advanced Agent tools (optional)','Computer Use 備援：明確限定 App 與範圍':'Computer Use fallback: explicit app and scope',
 '由勾選 ID 建立分類建議表單':'Advanced: create a classification form','提交分類建議（尚未保存分類）':'Submit suggestions for review','放棄未提交表單':'Discard unsent form','記憶類型':'Memory type','領域':'Domain','主題':'Topic','子主題':'Subtopic','決策':'Decision','待辦':'Task',
 '分析者與來源依據':'Analyzer and source evidence','查看技術識別資訊':'Inspect technical identifiers','查看狀態代碼':'Inspect status code','來源版本與證據':'Source versions and evidence',
 '分類建議已保存待審。核對後再批准正式分類與關係。':'Suggestions saved for review. Approve classifications and links after checking them.','分類已保存，正在核對實際結果。':'Classification saved. Verifying the result.','已拒絕這筆建議。':'Suggestion rejected.','已暫停這批整理。':'This batch is paused.','已恢復小批次操作。':'Small-batch operation resumed.',
 '此專案目前沒有可讀記憶，請先重新讀取。':'No readable memories in this project. Reload first.','操作未完成，請核對狀態詳情後再處理。':'Operation did not complete. Review the status details before proceeding.','操作未完成，請核對狀態詳情。':'Operation did not complete. Review the status details.','操作已完成，請核對實際結果。':'Operation complete. Verify the actual result.','無法讀取整理狀態。請重新讀取；尚未變更記憶。':'Organization status could not be read. Reload it; no memory was changed.'
};
export function localizeUI(root,language){
 if(language!=='en')return;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 let node;while((node=walker.nextNode())){
  const parent=node.parentElement;if(!parent||parent.closest('pre,code,textarea,input,datalist,[data-user-content],.organizer-content,.organizer-classification dd'))continue;
  const source=node.nodeValue,clean=source.trim();
  if(EN[clean])node.nodeValue=source.replace(clean,EN[clean]);
  else if(clean.startsWith('預覽連接 '))node.nodeValue='Preview connection: '+clean.slice(5);
 }
 for(const input of root.querySelectorAll('input[placeholder]'))if(input.placeholder==='例如：星港計畫')input.placeholder='For example: Starport';
}

export class ManagementJourney {
 constructor(root,{universe=()=>{}}={}){this.root=root;this.universe=universe;this.language='zh-TW';this.snapshot={nodes:[]};this.current='store';this.visible=false;this.projectListener=e=>{this.project=exactProject(e.detail?.project);this.current=this.project?'clients':'project';this.render();};window.addEventListener('cosmos-project-selected',this.projectListener);this.render();}
 update(snapshot,language='zh-TW'){this.snapshot=snapshot||{nodes:[]};this.language=language==='en'?'en':'zh-TW';this.render();}
 setVisible(value){this.visible=!!value;}
 go(id){const step=JOURNEY_STEPS.find(s=>s.id===id);if(!step)return false;this.current=id;this.render();if(id==='universe'){this.universe();return true;}const target=document.getElementById(step.target);if(!target)return false;for(let p=target.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;target.scrollIntoView({block:'start',behavior:'auto'});if(target.matches('input,select,textarea,button'))target.focus({preventScroll:true});else{target.tabIndex=-1;target.focus({preventScroll:true});}return true;}
 render(){if(!this.root)return;this.root.replaceChildren();const en=this.language==='en',section=append(this.root,'section',undefined,'management-journey');append(section,'span','COSMOS MEMORY','eyebrow');append(section,'h2',en?'Your memory, connected.':'讓記憶，接上你的工作。');append(section,'p',en?'Choose a store and project, connect your AI, then continue and organize.':'選定記憶庫與專案，連接 AI；接續工作，再整理與探索。','journey-intro');const nav=append(section,'nav',undefined,'journey-steps');nav.setAttribute('aria-label',en?'Memory workflow':'記憶工作流程');for(const [i,step]of JOURNEY_STEPS.entries()){const button=append(nav,'button',undefined,'journey-step'+(this.current===step.id?' journey-step-current':''));button.type='button';button.dataset.journeyStep=step.id;button.setAttribute('aria-current',this.current===step.id?'step':'false');append(button,'span',i+1,'journey-number');append(button,'span',en?step.en:step.zh,'journey-label');button.addEventListener('click',()=>this.go(step.id));}
  const scope=memoryScope(this.snapshot,this.project,this.language);
  append(section,'p',scope.summary,'journey-meta').dataset.userContent='';
 }
 dispose(){window.removeEventListener('cosmos-project-selected',this.projectListener);}
}
