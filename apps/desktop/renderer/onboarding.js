'use strict';
const $=id=>document.getElementById(id);let selected=false,busy=false,blocked=false,recoveryUnknown=false;
function controls(){ $('pick').disabled=busy||blocked;$('create').disabled=busy||blocked||!selected||!$('approval').checked||!$('project').value.trim();}
async function request(value){try{return await window.firstUse.request(value);}catch{return {ok:false,code:'RESULT_UNKNOWN_DO_NOT_RETRY'};}}
$('pick').onclick=async()=>{busy=true;controls();const r=await request({action:'pick'});if(r.ok&&r.location){selected=!r.exists;$('approval').checked=false;$('location').textContent=r.location;$('status').textContent=r.exists?'這個位置已存在。為保護原資料，不能覆寫；請選另一個父資料夾。':'';}busy=false;controls();};
$('project').oninput=controls;$('approval').onchange=controls;
$('create').onclick=async()=>{busy=true;controls();$('status').textContent='正在建立與核對記憶庫…';try{const r=await request({action:'create',project:$('project').value.trim(),approved:$('approval').checked});if(!r.ok){if(r.write_outcome==='NOT_WRITTEN'){$('status').textContent='未建立記憶庫，請調整設定後再試。\n'+r.code;}else{blocked=true;$('status').textContent='建立已停止。請保留現有檔案並檢查；不會盲目重試。\n'+r.code;$('pending-setup').hidden=false;}}}finally{busy=false;controls();}};
const recoveryApproval=$('recover-approval'),recoverButton=$('recover');
function recoveryControls(){
 recoveryApproval.disabled=busy||recoveryUnknown;
 recoverButton.disabled=busy||recoveryUnknown||!recoveryApproval.checked;
}
recoveryApproval.onchange=recoveryControls;
recoverButton.onclick=async()=>{
 if(busy||recoveryUnknown||!recoveryApproval.checked)return;
 busy=true;recoveryControls();
 try{
  const r=await request({action:'recover',approved:true});
  recoveryUnknown=r.write_outcome==='UNKNOWN'||r.code==='RESULT_UNKNOWN_DO_NOT_RETRY';
  $('status').textContent=r.ok?'已核對現況，正在開啟；UNKNOWN 寫入仍需人工檢查。':
   (recoveryUnknown?'復原結果不明。請保留原資料並核對目前狀態，請勿重送。':'復原已停止，原資料保留。')+'\n'+r.code;
 }finally{busy=false;recoveryApproval.checked=false;recoveryControls();}
};
$('pending-approval').onchange=()=>{$('inspect-pending').disabled=busy||!$('pending-approval').checked;};
$('inspect-pending').onclick=async()=>{if(busy)return;busy=true;$('inspect-pending').disabled=true;try{const r=await request({action:'inspect_pending',approved:$('pending-approval').checked});$('status').textContent=r.ok?'已核對原記憶庫，正在開啟。':'尚無可安全開啟的完成記憶庫；原檔保留，不重新初始化。\n'+r.code;}finally{busy=false;$('inspect-pending').disabled=!$('pending-approval').checked;}};
request({action:'status'}).then(r=>{if(r.blocked){blocked=true;$('location').textContent=r.location;$('status').textContent=r.pending_location?'上次初始化的結果需要讀回核對。資料保留；不會重送建立或覆寫。':'原記憶庫需要檢查，沒有建立替代庫。請保留原檔及備份；開發者可依故障復原指南檢查。';$('recovery').hidden=!r.can_recover;$('pending-setup').hidden=!r.pending_location;}controls();});
