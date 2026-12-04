'use strict';
// A separate first-use entry. It never probes a legacy DB, chat, or account.
const {app,BrowserWindow,ipcMain,session,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const runtime=require('./user_runtime.cjs');
app.enableSandbox();app.setName('Cosmos Memory');
const development=path.basename(__dirname)==='desktop'&&path.basename(path.dirname(__dirname))==='apps';
const sourceRoot=development?path.resolve(__dirname,'../..'):path.join(process.resourcesPath,'core');
const python=development?process.env.COSMOS_MEMORY_DEV_PYTHON:path.join(process.resourcesPath,'python-runtime/bin/python3.12');
if(!python||!path.isAbsolute(python)||!fs.existsSync(python))throw Error('EXPLICIT_DEVELOPMENT_RUNTIME_REQUIRED');
const arg=process.argv.indexOf('--profile-directory');
// A caller-selected profile supports isolated tests. It is never an alternate
// database selector; a fresh profile still requires the normal approval flow.
const profile=arg>=0?process.argv[arg+1]:runtime.defaultProfile(app.getPath('appData'));
const control=runtime.openControl(profile);
app.setPath('userData',control.profile);app.setPath('sessionData',control.session);
if(!app.requestSingleInstanceLock()){app.exit(10);throw Error('USER_PROFILE_ALREADY_OPEN');}
const adapter=path.join(sourceRoot,'cosmos-memory/adapters/user_store_adapter.py');
function core(request){return new Promise(resolve=>{
 let out='',stopped=false;const child=spawn(python,['-I','-S','-B',adapter],{cwd:sourceRoot,shell:false,env:{PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe']});
 let bytes=0;child.stdout.setEncoding('utf8');
 const timer=setTimeout(()=>{stopped=true;child.kill('SIGKILL');},25000);child.stdout.on('data',b=>{bytes+=Buffer.byteLength(b);out+=b;if(bytes>262144){stopped=true;child.kill('SIGKILL');}});child.stderr.resume();child.stdin.on('error',()=>{});
 child.on('error',()=>{clearTimeout(timer);resolve({ok:false,code:'USER_CORE_START_FAILED'});});child.on('close',()=>{clearTimeout(timer);try{resolve(stopped?{ok:false,code:'USER_INITIALIZATION_UNKNOWN',write_outcome:'UNKNOWN',retry_automatically:false}:JSON.parse(out));}catch{resolve({ok:false,code:'USER_CORE_RESULT_UNKNOWN',write_outcome:'UNKNOWN',retry_automatically:false});}});child.stdin.end(JSON.stringify(request));
});}
let onboarding,launching=false,picked=null,busy=false,blockedHealth=null,recoveryUnknown=false;
const rendererRoot=path.join(__dirname,'renderer');
const page=path.join(rendererRoot,'onboarding.html'),url=pathToFileURL(page).href;
function valid(event){return Boolean(onboarding&&!onboarding.isDestroyed()&&event.sender===onboarding.webContents&&event.senderFrame&&event.senderFrame===onboarding.webContents.mainFrame&&event.senderFrame.url===url);}
function validProject(value){return typeof value==='string'&&value.trim().length>0&&value.length<=160&&!/[\x00-\x1f\x7f]/.test(value);}
function clearPending(directory){
 const p=path.join(control.root,'pending-initialization-v1.json');
 try{
  const current=runtime.pendingInitialization(control);
  if(current&&current.directory===directory){fs.unlinkSync(p);const fd=fs.openSync(control.root,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 }catch{}
}
async function launch(health){
 const binding=runtime.bind(control,health,python);process.env.COSMOS_MEMORY_BINDING=control.binding;
 const storeBinding=Object.freeze({store_id:health.store_id,generation:health.generation});
 process.env.COSMOS_MEMORY_EXPECTED_USER_STORE=JSON.stringify(storeBinding);
 const pending=runtime.pendingInitialization(control);if(pending){if(pending.database!==health.database)throw Error('USER_PENDING_SELECTION_MISMATCH');fs.unlinkSync(path.join(control.root,'pending-initialization-v1.json'));const fd=fs.openSync(control.root,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 globalThis[Symbol.for('cosmos.user-runtime13')]={control,sourceRoot,python,bindingPath:control.binding,firstProject:health.first_project||health.project||runtime.selection(control)?.first_project||'',storeId:health.store_id,storeBinding,invoke:core};
 launching=true;ipcMain.removeHandler('cosmos:first-use');
 app.once('browser-window-created',(_event,next)=>next.once('ready-to-show',()=>onboarding?.destroy()));
 require('./main.cjs');
}
app.whenReady().then(async()=>{
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 session.defaultSession.setPermissionCheckHandler(()=>false);
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{
  callback({cancel:!details.url.startsWith(pathToFileURL(rendererRoot+path.sep).href)});
 });
 const selected=runtime.selection(control);
 if(selected){const health=await core({action:'status',database:selected.database});if(health.ok&&health.state==='READY'){if(health.store_id!==selected.store_id)throw Error('USER_STORE_ID_CHANGED');return launch(health);}blockedHealth=health;}
 onboarding=new BrowserWindow({width:760,height:680,minWidth:560,minHeight:560,title:'Cosmos Memory — 第一次使用',backgroundColor:'#111421',webPreferences:{preload:path.join(__dirname,'onboarding_preload.cjs'),contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,devTools:false,spellcheck:false}});
 onboarding.webContents.setWindowOpenHandler(()=>({action:'deny'}));onboarding.webContents.on('will-navigate',(event,target)=>{if(target!==url)event.preventDefault();});onboarding.webContents.on('will-attach-webview',event=>event.preventDefault());
 ipcMain.handle('cosmos:first-use',async(event,request)=>{
  if(!valid(event)||!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'IPC_REJECTED'};
  if(busy)return {ok:false,code:'BUSY'};
  const pending=runtime.pendingInitialization(control);
  if(request.action==='status')return {ok:true,selected:!!selected,blocked:!!selected||!!pending,code:selected?'EXISTING_STORE_NEEDS_REVIEW':pending?'INITIALIZATION_REQUIRES_READBACK':'NEW_USER',location:selected?.database||pending?.database||null,pending_location:pending?.database||null,pending_project:pending?.project||null,can_recover:!recoveryUnknown&&blockedHealth?.state==='RECOVERY_REQUIRED'};
  if(request.action==='inspect_pending'&&pending&&!selected&&request.approved===true&&Object.keys(request).every(k=>['action','approved'].includes(k))){
   busy=true;try{const health=await core({action:'status',database:pending.database});if(health.ok&&health.state==='READY')await launch(health);return health;}finally{busy=false;}
  }
  if(request.action==='recover'&&selected&&blockedHealth?.state==='RECOVERY_REQUIRED'&&request.approved===true&&Object.keys(request).every(k=>['action','approved'].includes(k))){
    if(recoveryUnknown)return {ok:false,code:'USER_RECOVERY_OUTCOME_REVIEW_REQUIRED',write_outcome:'UNKNOWN',retry_automatically:false};
    busy=true;try{const r=await core({action:'recovery',database:selected.database,request:{action:'recover',approved:true}});
      if(r.write_outcome==='UNKNOWN'){
        recoveryUnknown=true;
        runtime.durable(runtime.runtimeStatePath(control,selected.store_id),{format:'cosmos-user-runtime-state-v1',store_id:selected.store_id,write_state:'UNKNOWN'});
      }
      if(r.ok){
        const health=await core({action:'status',database:selected.database});if(health.ok&&health.state==='READY')await launch(health);
      }return r;}finally{busy=false;}
  }
  // A selected damaged or interrupted store must not be replaced by clicking
  // create. Its original record and files remain available for explicit repair.
  if(selected)return {ok:false,code:'EXISTING_STORE_NEEDS_REVIEW'};
  if(pending)return {ok:false,code:'USER_INITIALIZATION_PENDING_REVIEW'};
  if(request.action==='pick'){
   busy=true;
   try{
    const choice=await dialog.showOpenDialog(onboarding,{title:'選擇新記憶庫的父資料夾',properties:['openDirectory']});
    if(choice.canceled||choice.filePaths.length!==1)return {ok:true,cancelled:true};
    const parent=fs.realpathSync(choice.filePaths[0]);picked=path.join(parent,'Cosmos Memory');
    return {ok:true,location:picked,exists:fs.existsSync(picked)};
   }finally{busy=false;}
  }
  if(request.action!=='create'||Object.keys(request).some(k=>!['action','project','approved'].includes(k))||!picked||request.approved!==true)return {ok:false,code:'EXPLICIT_INITIALIZATION_APPROVAL_REQUIRED'};
  if(!validProject(request.project))return {ok:false,code:'USER_STORE_PROJECT_REQUIRED',write_outcome:'NOT_WRITTEN'};
  const project=request.project.trim();
  runtime.stageInitialization(control,picked,project);
  busy=true;try{
   const result=await core({action:'initialize',directory:picked,project,approved:true});
   if(result.ok&&result.state==='READY')await launch(result);
   else if(!result.ok&&result.write_outcome==='NOT_WRITTEN')clearPending(picked);
   return result;
  }finally{busy=false;}
 });
 await onboarding.loadFile(page);
}).catch(error=>{dialog.showErrorBox('Cosmos Memory','記憶庫需要檢查；沒有自動重建或清除資料。\n'+(/^[A-Z0-9_]{1,80}$/.test(error.message)?error.message:'FIRST_USE_STOPPED'));app.exit(10);});
app.on('window-all-closed',()=>{if(!launching)app.quit();});
