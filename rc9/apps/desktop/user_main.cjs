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
// A status probe can wait behind the macOS Documents consent sheet. Only this
// read gets a longer deadline. Never retry or reinterpret an uncertain write.
const READ_DEADLINE_MS=120000, OPERATION_DEADLINE_MS=25000, SHOW_CHECK_AFTER_MS=800;
let stoppingRead=null;
function core(request){
 const probing=request.action==='status';
 // A failed management read cannot have written. A restore preview, on the
 // other hand, publishes a token and must retain the uncertain-write guard.
 const reading=probing||(request.action==='recovery'&&
  ['status','backup_inventory','preview_cleanup'].includes(request.request?.action));
 const failed=code=>reading?{ok:false,code}:{ok:false,code,write_outcome:'UNKNOWN',retry_automatically:false};
 const notStarted=()=>({ok:false,code:'USER_CORE_START_FAILED',...(reading?{}:{write_outcome:'NOT_WRITTEN'})});
 return new Promise(resolve=>{
  let child,started=false;
  try{
   child=spawn(python,['-I','-S','-B',adapter],{cwd:sourceRoot,shell:false,
    env:{PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe']});
  }catch{return resolve(notStarted());}
  child.once('spawn',()=>{started=true;});
  let out='',stopped=null;
  function stop(code){
   if(stopped)return;
   stopped=reading?code:'USER_INITIALIZATION_UNKNOWN';
   if(probing){
    stoppingRead=child;
    clearTimeout(timer);
    resolve(failed(stopped));
   }
   child.kill('SIGKILL');
  }
  const timer=setTimeout(()=>stop('USER_STORE_CHECK_TIMEOUT'),probing?READ_DEADLINE_MS:OPERATION_DEADLINE_MS);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
   if(stopped)return;
   out+=chunk;
   if(Buffer.byteLength(out)>262144)stop('USER_CORE_OUTPUT_LIMIT');
  });
  child.stderr.resume();
  child.stdin.on('error',()=>{});
  child.on('error',()=>{
   clearTimeout(timer);
   if(stopped)return resolve(failed(stopped));
   // A pre-spawn error proves the operation did not run. Later failures
   // cannot rule out a write, even if no receipt reached this process.
   if(!started)return resolve(notStarted());
   resolve(failed(reading?'USER_CORE_RESULT_INVALID':'USER_CORE_RESULT_UNKNOWN'));
  });
  child.on('close',(exit,signal)=>{
   if(stoppingRead===child)stoppingRead=null;
   clearTimeout(timer);
   if(stopped)return resolve(failed(stopped));
   try{
    const value=JSON.parse(out);
    if(signal||!value||typeof value.ok!=='boolean'||(value.ok?exit!==0:exit!==10))throw Error();
    resolve(value);
   }catch{resolve(failed(reading?'USER_CORE_RESULT_INVALID':'USER_CORE_RESULT_UNKNOWN'));}
  });
  child.stdin.end(JSON.stringify(request));
 });
}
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
async function launch(health,requireSelection=false){
 const binding=runtime.bind(control,health,python,{requireSelection});process.env.COSMOS_MEMORY_BINDING=control.binding;
 const storeBinding=Object.freeze({store_id:health.store_id,generation:health.generation});
 process.env.COSMOS_MEMORY_EXPECTED_USER_STORE=JSON.stringify(storeBinding);
 const pending=runtime.pendingInitialization(control);if(pending){if(pending.database!==health.database)throw Error('USER_PENDING_SELECTION_MISMATCH');fs.unlinkSync(path.join(control.root,'pending-initialization-v1.json'));const fd=fs.openSync(control.root,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 globalThis[Symbol.for('cosmos.user-runtime13')]={control,sourceRoot,python,bindingPath:control.binding,firstProject:health.first_project||health.project||runtime.selection(control)?.first_project||'',storeId:health.store_id,storeBinding,invoke:core};
 launching=true;
 const detach=()=>ipcMain.removeHandler('cosmos:first-use');
 if(onboarding?.once)onboarding.once('closed',detach);else detach();
 app.once('browser-window-created',(_event,next)=>next.once('ready-to-show',()=>onboarding?.destroy()));
 require('./main.cjs');
}
const failureReasons=new Map([
 ['USER_STORE_BUSY','busy'],['USER_STORE_BUSY_OR_RECOVERY_REQUIRED','busy'],
 ['USER_STORE_ACCESS_DENIED','access'],['USER_STORE_CHECK_TIMEOUT','timeout'],
 ['USER_STORE_RECOVERY_REQUIRED','recovery'],['USER_STORE_INITIALIZATION_INCOMPLETE','invalid'],
 ['USER_STORE_BINDING_STALE','identity'],['USER_STORE_ID_CHANGED','identity'],
 ['USER_STORE_IDENTITY_CHANGED','identity'],['USER_SELECTION_CHANGED','identity'],
 ['USER_CORE_START_FAILED','unavailable'],['USER_CORE_RESULT_INVALID','unavailable'],
 ['USER_CORE_OUTPUT_LIMIT','unavailable'],['USER_STORE_OPERATION_FAILED','unavailable'],
 ['USER_STORE_NEW','unavailable'],['USER_STORE_UNREGISTERED','invalid']
]);
for(const suffix of [
 'DATABASE_INVALID','DATABASE_INVALID_OR_LIMIT','DATABASE_NAME_REQUIRED','EXPLICIT_PATH_REQUIRED',
 'INITIALIZATION_LIMIT','INTEGRITY_FAILED','JOURNAL_UNSUPPORTED','MANAGEMENT_CONFLICT','MANAGEMENT_MISSING',
 'MARKER_INVALID','MARKER_LIMIT','METADATA_INVALID','METADATA_LIMIT','OWNER_OR_LINK_INVALID','PATH_ALIAS_REJECTED',
 'PERMISSIONS_INVALID','PROJECT_REQUIRED','RELATION_INTEGRITY_FAILED','SCHEMA_INCOMPATIBLE','STATE_INVALID',
 'STATE_LIMIT','UNSAFE_FILE'
])failureReasons.set('USER_STORE_'+suffix,'invalid');
// The cooperative lock manager uses STORE_* codes for management paths.
for(const suffix of ['PATH_MISSING','PATH_ALIAS_REJECTED','OWNER_OR_LINK_INVALID','PERMISSIONS_INVALID','STATE_LIMIT']){
 failureReasons.set('STORE_'+suffix,'invalid');
}
failureReasons.set('USER_STORE_WRITE_HOLD_UNAVAILABLE','unavailable');
function failure(code){
 if(!failureReasons.has(code))code='USER_CORE_RESULT_INVALID';
 return {code,reason:failureReasons.get(code)};
}
function stillSelected(selected){
 try{
  const current=runtime.selection(control);
  return current?.database===selected.database&&current.store_id===selected.store_id;
 }catch{return false;}
}
function managedState(selected){
 const directory=path.dirname(selected.database);
 const state=runtime.jsonFile(path.join(directory,'.cosmos-user-management','state.json'),1024*1024);
 if(state.database!==selected.database||state.store_id!==selected.store_id||
    !Number.isSafeInteger(state.generation)||state.generation<1)throw Error('USER_STORE_BINDING_STALE');
 const file=runtime.safe(selected.database);
 if(file.dev!==state.identity?.device||file.ino!==state.identity?.inode)throw Error('USER_STORE_IDENTITY_CHANGED');
 return state;
}
function classify(selected,health){
 if(!stillSelected(selected))return failure('USER_SELECTION_CHANGED');
 try{
  if(!health.ok){
   const result=failure(health.code);
   if(result.reason==='recovery'&&health.state==='RECOVERY_REQUIRED'){
    // Scope even approved recovery to the generation actually presented.
    const state=managedState(selected);
    if(health.store_id!==selected.store_id||state.generation!==health.generation)return failure('USER_STORE_BINDING_STALE');
    if(health.identity?.device!==state.identity.device||health.identity?.inode!==state.identity.inode)return failure('USER_STORE_IDENTITY_CHANGED');
    result.recoveryGeneration=state.generation;
   }
   return result;
  }
  if(health.state!=='READY'||health.code!=='USER_STORE_READY')return failure('USER_CORE_RESULT_INVALID');
  if(health.store_id!==selected.store_id||health.database!==selected.database)return failure('USER_STORE_ID_CHANGED');
  const state=managedState(selected);
  if(state.generation!==health.generation)return failure('USER_STORE_BINDING_STALE');
  if(state.phase!=='READY'||state.pending!=null)return failure('USER_STORE_BUSY');
  if(health.identity?.device!==state.identity.device||health.identity?.inode!==state.identity.inode)return failure('USER_STORE_IDENTITY_CHANGED');
  if(recoveryUnknown&&!runtime.hasWriteHold(control,selected.store_id))return failure('USER_STORE_WRITE_HOLD_UNAVAILABLE');
  return {code:'USER_STORE_READY',reason:'ready'};
 }catch(error){
  if(['EPERM','EACCES'].includes(error.code))return failure('USER_STORE_ACCESS_DENIED');
  return failure(error.message==='USER_STORE_BINDING_STALE'?error.message:'USER_STORE_IDENTITY_CHANGED');
 }
}
let checking=false;
function view(selected,pending){
 const base={ok:true,selected:!!selected,blocked:!!selected||!!pending,
  location:selected?.database||pending?.database||null,pending_location:pending?.database||null,
  pending_project:pending?.project||null,can_recheck:false,can_recover:false};
 if(!selected)return {...base,code:pending?'INITIALIZATION_REQUIRES_READBACK':'NEW_USER'};
 if(checking||launching)return {...base,reason:'checking',code:'USER_STORE_CHECKING'};
 return {...base,reason:blockedHealth.reason,code:blockedHealth.code,
  can_recheck:!busy&&!pending,can_recover:!busy&&!pending&&!recoveryUnknown&&!!blockedHealth.recoveryGeneration};
}
async function checkSelected(selected,trigger){
 checking=true;
 const started=Date.now();
 try{
  const health=stillSelected(selected)?await core({action:'status',database:selected.database}):{ok:false,code:'USER_SELECTION_CHANGED'};
  let result=classify(selected,health);
  if(result.reason==='ready'){
   try{await launch(health,true);}
   catch(error){
    if(launching)throw error;
    result=failure(error.message==='USER_SELECTION_CHANGED'?error.message:'USER_STORE_BINDING_STALE');
   }
  }
  blockedHealth=result;
  runtime.recordStartup(control,{trigger,reason:result.reason,code:result.code,elapsed_ms:Math.max(0,Date.now()-started)},failureReasons);
  if(result.reason==='ready'){
   return {ok:true,code:'USER_STORE_READY'};
  }
 }finally{checking=false;}
 return {...view(selected,runtime.pendingInitialization(control)),ok:false};
}
app.whenReady().then(async()=>{
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 session.defaultSession.setPermissionCheckHandler(()=>false);
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{
  callback({cancel:!details.url.startsWith(pathToFileURL(rendererRoot+path.sep).href)});
 });
 const selected=runtime.selection(control);
 ipcMain.handle('cosmos:first-use',async(event,request)=>{
  if(!valid(event)||!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'IPC_REJECTED'};
  const pending=runtime.pendingInitialization(control);
  if(request.action==='status'&&Object.keys(request).length===1)return view(selected,pending);
  if(busy||checking||launching)return {ok:false,code:'BUSY'};
  if(request.action==='recheck'&&selected&&!pending&&Object.keys(request).length===1){
   if(stoppingRead)return {...view(selected,pending),ok:false};
   return checkSelected(selected,'recheck');
  }
  if(request.action==='inspect_pending'&&pending&&!selected&&request.approved===true&&Object.keys(request).every(k=>['action','approved'].includes(k))){
   busy=true;try{const health=await core({action:'status',database:pending.database});if(health.ok&&health.state==='READY')await launch(health);return health;}finally{busy=false;}
  }
  if(request.action==='recover'&&selected&&!pending&&blockedHealth?.recoveryGeneration&&stillSelected(selected)&&
     request.approved===true&&Object.keys(request).every(k=>['action','approved'].includes(k))){
   if(recoveryUnknown)return {ok:false,code:'USER_RECOVERY_OUTCOME_REVIEW_REQUIRED',write_outcome:'UNKNOWN',retry_automatically:false};
   let finishHold;
   try{
    if(managedState(selected).generation!==blockedHealth.recoveryGeneration)throw Error();
    finishHold=runtime.recoveryHold(control,selected.store_id);
   }catch{
    return {ok:false,code:'USER_RECOVERY_PREFLIGHT_FAILED',write_outcome:'NOT_WRITTEN'};
   }
   let result;
   busy=true;
   try{
    result=await core({action:'recovery',database:selected.database,request:{action:'recover',approved:true,
     expected_store_id:selected.store_id,expected_generation:blockedHealth.recoveryGeneration}});
    recoveryUnknown=!['SUCCEEDED','NOT_WRITTEN'].includes(result.write_outcome);
    finishHold(result.write_outcome);
   }catch{
    recoveryUnknown=true;
    return {ok:false,code:'USER_RECOVERY_OUTCOME_REVIEW_REQUIRED',write_outcome:'UNKNOWN',retry_automatically:false};
   }finally{busy=false;}
   if(!result.ok)return result;
   const after=await checkSelected(selected,'recovery');
   return after.ok?result:{...after,write_outcome:result.write_outcome};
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
  const project=request.project;
  runtime.stageInitialization(control,picked,project);
  busy=true;try{
   const result=await core({action:'initialize',directory:picked,project,approved:true});
   if(result.ok&&result.state==='READY')await launch(result);
   else if(!result.ok&&result.write_outcome==='NOT_WRITTEN')clearPending(picked);
   return result;
  }finally{busy=false;}
 });
 // Fast launches do not flash onboarding. A slow launch gets a status page
 // while the single existing read continues. Polls only read cached state.
 let initial;
 if(selected){
  let timer;
  initial=checkSelected(selected,'startup');
  try{
   await Promise.race([initial,new Promise(resolve=>{timer=setTimeout(resolve,SHOW_CHECK_AFTER_MS);})]);
  }finally{clearTimeout(timer);}
  if(launching)return;
 }
 onboarding=new BrowserWindow({width:760,height:680,minWidth:560,minHeight:560,title:'Cosmos Memory',backgroundColor:'#111421',webPreferences:{preload:path.join(__dirname,'onboarding_preload.cjs'),contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,devTools:false,spellcheck:false}});
 onboarding.webContents.setWindowOpenHandler(()=>({action:'deny'}));onboarding.webContents.on('will-navigate',(event,target)=>{if(target!==url)event.preventDefault();});onboarding.webContents.on('will-attach-webview',event=>event.preventDefault());
 try{await onboarding.loadFile(page);}catch(error){if(!launching||!onboarding.isDestroyed())throw error;}
 if(initial)await initial;
}).catch(error=>{dialog.showErrorBox('Cosmos Memory','記憶庫需要檢查；沒有自動重建或清除資料。\n'+(/^[A-Z0-9_]{1,80}$/.test(error.message)?error.message:'FIRST_USE_STOPPED'));app.exit(10);});
app.on('window-all-closed',()=>{if(!launching)app.quit();});
