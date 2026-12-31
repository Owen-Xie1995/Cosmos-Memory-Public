'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const runtime=require('../user_runtime.cjs'),root=path.resolve(__dirname,'../../..');
const pythonExecutable=process.env.COSMOS_TEST_PYTHON||'python3';
function fixture(t){const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'cosmos-user-runtime-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const control=runtime.openControl(path.join(dir,'profile'));return{dir,control};}
function initialized(dir){const target=path.join(dir,'store');return JSON.parse(execFileSync(pythonExecutable,['-I','-S','-B',path.join(root,'cosmos-memory/adapters/user_store_adapter.py')],{input:JSON.stringify({action:'initialize',directory:target,project:'Synthetic user project',approved:true}),encoding:'utf8'}));}
test('First use waits for the active directory picker before accepting a create request',async t=>{
 const {dir}=fixture(t),{runInNewContext}=require('node:vm'),{pathToFileURL}=require('node:url');
 const entry=require.resolve('../user_main.cjs'),desktop=path.dirname(entry);
 let register,finishPicker,browser,pickCount=0;
 const registered=new Promise(resolve=>{register=resolve;});
 const pendingPicker=new Promise(resolve=>{finishPicker=resolve;});
 class BrowserWindow{
  constructor(){
   browser=this;
   this.webContents={
    mainFrame:{url:pathToFileURL(path.join(desktop,'renderer/onboarding.html')).href},
    setWindowOpenHandler(){},on(){},
   };
  }
  isDestroyed(){return false;}
  async loadFile(){}
 }
 const electronic={
  app:{
   enableSandbox(){},setName(){},setPath(){},on(){},whenReady:async()=>{},getPath:()=>dir,
   requestSingleInstanceLock:()=>true,exit(code){assert.fail('First-use entry exited '+code);},
  },
  BrowserWindow,ipcMain:{handle(_name,handler){register(handler);}},
  session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},
  dialog:{
   async showOpenDialog(){
    if(++pickCount===1)return {canceled:false,filePaths:[dir]};
    return pendingPicker;
   },
   showErrorBox(_title,message){assert.fail(message);},
  },
 };
 runInNewContext(fs.readFileSync(entry,'utf8'),{
  __dirname:desktop,process:{env:{COSMOS_MEMORY_DEV_PYTHON:process.execPath},argv:['synthetic']},
  require:id=>id==='electron'?electronic:id==='./user_runtime.cjs'?runtime:require(id),
 });
 const invoke=await registered,event={sender:browser.webContents,senderFrame:browser.webContents.mainFrame};
 const picked=await invoke(event,{action:'pick'});assert.equal(picked.ok,true);
 const selecting=invoke(event,{action:'pick'});
 try{
  assert.equal((await invoke(event,{action:'create',project:'Synthetic',approved:true})).code,'BUSY');
  assert.equal((await invoke(event,{action:'pick'})).code,'BUSY');
 }finally{finishPicker({canceled:true,filePaths:[]});await selecting;}
 assert.equal(fs.existsSync(path.join(dir,'Cosmos Memory')),false);
});

test('independent R1 default never auto-adopts or rewrites the retained local13 profile',t=>{
 const {dir}=fixture(t),legacy=runtime.openControl(path.join(dir,'org.cosmos-memory.local13-private'));
 runtime.bind(legacy,initialized(dir),pythonExecutable);
 const before=fs.readFileSync(legacy.selection),next=runtime.openControl(runtime.defaultProfile(dir));
 assert.notEqual(next.root,legacy.root);assert.equal(runtime.selection(next),null);assert(!fs.existsSync(next.binding));
 assert.deepEqual(fs.readFileSync(legacy.selection),before);assert.throws(()=>runtime.defaultProfile('relative'),/ABSOLUTE_PROFILE_REQUIRED/);
});
test('new profile discovers no store, cannot adopt an unknown existing profile, and rejects aliases',t=>{const {dir,control}=fixture(t);assert.equal(runtime.selection(control),null);assert.equal(fs.existsSync(control.binding),false);const partial=path.join(dir,'partial');fs.mkdirSync(partial,{mode:0o700});fs.writeFileSync(path.join(partial,'unexpected'),'',{mode:0o600});assert.throws(()=>runtime.openControl(partial),/USER_PROFILE_INCOMPLETE/);const alias=path.join(dir,'alias');fs.symlinkSync(control.root,alias);assert.throws(()=>runtime.openControl(alias),/USER_PATH_ALIAS_REJECTED/);});
test('explicit Core store binding survives restart and preserves database identity',t=>{const {dir,control}=fixture(t),health=initialized(dir);assert.equal(health.state,'READY');const python='/usr/bin/python3',binding=runtime.bind(control,health,python),bytes=fs.readFileSync(control.binding,'utf8');const store=runtime.storage(control,binding);assert.equal(store.guard(true).write_state,'READY');const identity=fs.statSync(binding.database).ino;runtime.bind(runtime.openControl(control.root),health,python);assert.equal(fs.readFileSync(control.binding,'utf8'),bytes);assert.equal(fs.statSync(binding.database).ino,identity);assert.equal(runtime.selection(control).first_project,'Synthetic user project');});
test('changed binding, store generation, and UNKNOWN each stop future writes',t=>{const {dir,control}=fixture(t),health=initialized(dir),binding=runtime.bind(control,health,'/usr/bin/python3'),store=runtime.storage(control,binding);store.markUncertain();assert.equal(store.guard().write_state,'UNKNOWN');assert.throws(()=>store.guard(true),/WRITE_OUTCOME_UNKNOWN/);const management=path.join(path.dirname(binding.database),'.cosmos-user-management/state.json'),state=runtime.jsonFile(management);runtime.durable(management,{...state,generation:2});assert.throws(()=>store.guard(),/GENERATION_CHANGED/);runtime.durable(management,state);runtime.durable(control.binding,{...binding,index:path.join(dir,'elsewhere.sqlite3')});assert.throws(()=>store.guard(),/BINDING_CHANGED/);});
test('preexisting different store selection is never silently replaced',t=>{const {dir,control}=fixture(t),health=initialized(dir);runtime.bind(control,health,'/usr/bin/python3');assert.throws(()=>runtime.bind(control,{...health,store_id:'different'},'/usr/bin/python3'),/USER_SELECTION_CHANGED/);const p=path.join(control.root,'unsafe');fs.writeFileSync(p,'x',{mode:0o644});assert.throws(()=>runtime.jsonFile(p),/USER_PATH_UNSAFE/);});
test('bounded per-store observation rotation preserves recent metadata and leaves Core data intact',t=>{const {dir,control}=fixture(t),health=initialized(dir),binding=runtime.bind(control,health,'/usr/bin/python3'),store=runtime.storage(control,binding),before=fs.readFileSync(binding.database);const log=path.join(store.paths.diagnostics,'desktop-observations.jsonl');fs.writeFileSync(log,' '.repeat(2*1024*1024),{mode:0o600});store.appendObservation({format:'cosmos-local-desktop-observation-v1',action:'read',code:'SNAPSHOT_READY',node_count:0});assert.equal(fs.statSync(path.join(store.paths.diagnostics,'desktop-observations.previous.jsonl')).size,2*1024*1024);assert.equal(JSON.parse(fs.readFileSync(log)).code,'SNAPSHOT_READY');assert.deepEqual(fs.readFileSync(binding.database),before);assert.equal(store.guard(true).write_state,'READY');assert.throws(()=>store.appendObservation({oversize:'x'.repeat(65536)}),/ENTRY_LIMIT/);});
test('valid management history above 32 KiB stays readable through the supported backup range',t=>{const {dir,control}=fixture(t),health=initialized(dir),binding=runtime.bind(control,health,'/usr/bin/python3'),store=runtime.storage(control,binding);const code="import sys;sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2]);from user_recovery import dispatch\nfor i in range(50):\n r=dispatch(sys.argv[3],{'action':'backup'});assert r['ok'],r\n";execFileSync(pythonExecutable,['-I','-S','-B','-c',code,path.join(root,'cosmos-memory/scripts'),path.join(root,'cosmos-memory/adapters'),binding.database]);assert.ok(fs.statSync(path.join(path.dirname(binding.database),'.cosmos-user-management/state.json')).size>32768);assert.equal(store.guard(true).write_state,'READY');const reopened=runtime.storage(runtime.openControl(control.root),binding);assert.equal(reopened.guard(true).write_state,'READY');});
test('UNKNOWN is persisted in its own store slot after recovery advances the generation',t=>{const {dir,control}=fixture(t),health=initialized(dir),binding=runtime.bind(control,health,'/usr/bin/python3'),store=runtime.storage(control,binding);const {spawnSync}=require('node:child_process');const prefix="import sys;sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2]);";const arguments_=[path.join(root,'cosmos-memory/scripts'),path.join(root,'cosmos-memory/adapters'),binding.database];const killed=spawnSync(pythonExecutable,['-I','-S','-B','-c',prefix+"import os;from memory_store_lock import user_exclusive_lease\nwith user_exclusive_lease(sys.argv[3]):os._exit(72)",...arguments_]);assert.equal(killed.status,72);const recovered=JSON.parse(execFileSync(pythonExecutable,['-I','-S','-B','-c',prefix+"import json;from user_recovery import dispatch;print(json.dumps(dispatch(sys.argv[3],{'action':'recover','approved':True})))",...arguments_],{encoding:'utf8'}));assert.equal(recovered.write_outcome,'UNKNOWN');assert.equal(recovered.generation,2);store.markUncertain();const reopened=runtime.storage(runtime.openControl(control.root),binding);assert.equal(reopened.guard().write_state,'UNKNOWN');assert.throws(()=>reopened.guard(true),/WRITE_OUTCOME_UNKNOWN/);});

// The actual first-use entry and strict profile binding run against a disposable
// Core store. Only the Electron shell, clock and requested fault are substituted.
async function selectedStartup(t, faults=[]) {
 const {dir,control}=fixture(t), created=initialized(dir),python=fs.realpathSync(
  execFileSync(pythonExecutable,['-I','-S','-B','-c','import sys; print(sys.executable)'],{encoding:'utf8'}).trim());
 const health=JSON.parse(execFileSync(python,['-I','-S','-B',path.join(root,'cosmos-memory/adapters/user_store_adapter.py')],
  {input:JSON.stringify({action:'status',database:created.database}),encoding:'utf8'}));
 const binding=runtime.bind(control,health,python);
 const entry=require.resolve('../user_main.cjs'),desktop=path.dirname(entry);
 const {runInNewContext}=require('node:vm'),{pathToFileURL}=require('node:url');
 const cp=require('node:child_process'),{EventEmitter}=require('node:events');
 let handler,window,done,launched=0,closeSlow,unblock;
 const calls=[],timers=new Map(),startup=new Promise((yes,no)=>{done=yes;unblock=no;});
 const onExit=code=>unblock(Error('unexpected first-use exit '+code));
 class Window {
  constructor(){
   window=this;
   this.webContents={mainFrame:{url:pathToFileURL(path.join(desktop,'renderer/onboarding.html')).href},setWindowOpenHandler(){},on(){}};
  }
  isDestroyed(){return false;}
  async loadFile(){done();}
 }
 const electron={
  app:{enableSandbox(){},setName(){},setPath(){},on(){},once(){},whenReady:async()=>{},getPath:()=>dir,requestSingleInstanceLock:()=>true,exit:onExit},
  BrowserWindow:Window,ipcMain:{handle(_name,fn){handler=fn;},removeHandler(){}},
  session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},
  dialog:{showErrorBox(_title,message){unblock(Error(message));}}
 };
 function spawn(...args){
  const fault=faults.shift();
  if(fault==='throw')throw Error('PRIVATE_ERROR');
  if(!fault){
   const child=cp.spawn(...args),end=child.stdin.end.bind(child.stdin);
   child.stdin.end=raw=>{calls.push(JSON.parse(raw));return end(raw);};
   return child;
  }
  const child=new EventEmitter();
  for(const stream of ['stdin','stdout','stderr']) child[stream]=new EventEmitter();
  child.stdout.setEncoding=child.stderr.resume=()=>{};
  child.kill=()=>{if(fault!=='stuck')setImmediate(()=>child.emit('close',null,'SIGKILL'));};
  child.stdin.end=raw=>{
   calls.push(JSON.parse(raw));
   const respond=value=>{child.stdout.emit('data',typeof value==='string'?value:JSON.stringify(value));child.emit('close',value.ok?0:10,null);};
   if(['slow','timeout','stuck'].includes(fault)){
    closeSlow=()=>respond(health);
    // Advance through the real deadlines without sleeping on the CI runner.
    setImmediate(()=>{
     for(const [timer,ms] of [...timers].sort((a,b)=>a[1]-b[1])){
      if(ms<=1000 || fault!=='slow'){timers.delete(timer);timer();}
     }
    });
   } else if(fault==='late-error')setImmediate(()=>{child.emit('spawn');child.emit('error',Error('PRIVATE_ERROR'));});
   else if(fault==='spawn')setImmediate(()=>child.emit('error',Error('PRIVATE_ERROR')));
   else setImmediate(()=>respond(typeof fault==='function'?fault(health):fault));
  };
  return child;
 }
 const env={COSMOS_MEMORY_DEV_PYTHON:python};
 const sandbox={
  globalThis:{},__dirname:desktop,process:{env,argv:['synthetic','--profile-directory',control.root]},
  Buffer,setTimeout:(fn,ms)=>{timers.set(fn,ms);return fn;},clearTimeout:fn=>timers.delete(fn),
  require:id=>id==='electron'?electron:id==='node:child_process'?{spawn}:id==='./user_runtime.cjs'?runtime:
    id==='./main.cjs'?(launched++,done(),{}):require(id)
 };
 runInNewContext(fs.readFileSync(entry,'utf8'),sandbox);
 await startup;
 const invoke=req=>handler({sender:window.webContents,senderFrame:window.webContents.mainFrame},req);
 return {control,health,binding,calls,env,invoke,status:()=>invoke({action:'status'}),recheck:()=>invoke({action:'recheck'}),
   workspace:()=>sandbox.globalThis[Symbol.for('cosmos.user-runtime13')],finish:()=>closeSlow(),launched:()=>launched,timers,
   diagnostic:()=>runtime.jsonFile(path.join(control.diagnostics,'startup-v1.json'))};
}
const recoveryResult=({identity,store_id,generation})=>({ok:false,state:'RECOVERY_REQUIRED',code:'USER_STORE_RECOVERY_REQUIRED',identity,store_id,generation});
const faultResult=(code,state='CORRUPT')=>({ok:false,code,state});
test('selected startup preserves the cause and never replaces or automatically retries the store',async t=>{
 for(const [fault,reason,code] of [
  [faultResult('USER_STORE_BUSY','BUSY'),'busy','USER_STORE_BUSY'],
  [faultResult('USER_STORE_ACCESS_DENIED','ACCESS_DENIED'),'access','USER_STORE_ACCESS_DENIED'],
  [faultResult('STORE_PATH_MISSING'),'invalid','STORE_PATH_MISSING'],
  [faultResult('STORE_PERMISSIONS_INVALID'),'invalid','STORE_PERMISSIONS_INVALID'],
  [faultResult('USER_STORE_INTEGRITY_FAILED'),'invalid','USER_STORE_INTEGRITY_FAILED'],
  [recoveryResult,'recovery','USER_STORE_RECOVERY_REQUIRED'],
  [h=>({...recoveryResult(h),generation:h.generation+1}),'identity','USER_STORE_BINDING_STALE'],
  [faultResult('USER_STORE_MY_PRIVATE_PROJECT'),'unavailable','USER_CORE_RESULT_INVALID'],
  ['spawn','unavailable','USER_CORE_START_FAILED'],
  ['not-json','unavailable','USER_CORE_RESULT_INVALID'],
  [h=>({...h,store_id:'other'}),'identity','USER_STORE_ID_CHANGED'],
  [h=>({...h,generation:2}),'identity','USER_STORE_BINDING_STALE'],
  [h=>({...h,database:h.database+'.other'}),'identity','USER_STORE_ID_CHANGED']
 ])await t.test(code,async t=>{
  const f=await selectedStartup(t,[fault]),r=await f.status();
  assert.equal(r.reason,reason);assert.equal(r.code,code);assert.equal(r.can_recheck,true);
  assert.equal(r.can_recover,reason==='recovery');assert.equal(r.blocked,true);
  assert.equal((await f.status()).code,code);
  for(const bad of [{action:'pick'},{action:'create',approved:true},{action:'recheck',database:f.binding.database},{action:'recheck',approved:true}]){
   assert.equal((await f.invoke(bad)).ok,false);
  }
  assert.equal(f.calls.length,1);assert.equal(f.launched(),0);
  const diag=f.diagnostic();assert.equal(diag.last_failure.code,code);
  for(const secret of [f.health.store_id,f.binding.database,'PRIVATE_ERROR','not-json','Synthetic user project'])assert(!JSON.stringify(diag).includes(secret));
 });
});
test('slow macOS authorization shows checking while the single status request waits past 70 seconds',async t=>{
 const f=await selectedStartup(t,['slow']),status=await f.status();
 assert.equal(status.reason,'checking');assert.equal(status.can_recheck,false);assert.equal(status.can_recover,false);
 assert.equal((await f.recheck()).ok,false);assert.equal(f.calls.length,1);
 assert.ok([...f.timers.values()].some(ms=>ms>=90000&&ms<=180000));
 f.finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.launched(),1);assert.equal(f.calls.length,1);
});
test('timeout is read-only and explicit recheck opens the original store while preserving UNKNOWN',async t=>{
 const f=await selectedStartup(t,['timeout']);
 await new Promise(resolve=>setImmediate(resolve));
 const r=await f.status();
 assert.equal(r.reason,'timeout');assert.equal(r.code,'USER_STORE_CHECK_TIMEOUT');assert.equal(r.can_recover,false);
 const storage=runtime.storage(f.control,f.binding);storage.markUncertain({action:'write'});
 const before=fs.readFileSync(f.binding.database),selection=fs.readFileSync(f.control.selection);
 const first=f.recheck();assert.equal((await f.recheck()).ok,false);
 const ready=await first;assert.equal(ready.ok,true);assert.equal(ready.code,'USER_STORE_READY');
 assert.equal(f.launched(),1);assert.equal(f.calls.length,2);
 for(const req of f.calls)assert.deepEqual(req,{action:'status',database:f.binding.database});
 assert.equal(storage.readWriteHold().write_state,'UNKNOWN');
 assert.deepEqual(fs.readFileSync(f.binding.database),before);assert.deepEqual(fs.readFileSync(f.control.selection),selection);
 const d=f.diagnostic();assert.equal(d.last_failure.reason,'timeout');assert.equal(d.last.code,'USER_STORE_READY');
});
test('repeat reads refresh capabilities, pin selection, and reject a late READY response',async t=>{
 const f=await selectedStartup(t,[recoveryResult,faultResult('USER_STORE_BUSY','BUSY'),'slow']);
 const busy=await f.recheck();assert.equal(busy.ok,false);assert.equal(busy.reason,'busy');assert.equal(busy.can_recover,false);
 assert.equal((await f.invoke({action:'recover',approved:true})).ok,false);
 const late=f.recheck();fs.unlinkSync(f.control.selection);f.finish();
 assert.equal((await late).reason,'identity');assert.equal(f.launched(),0);
 assert.equal(fs.existsSync(f.control.selection),false);assert.equal(f.calls.length,3);
 assert.equal((await f.recheck()).ok,false);assert.equal(f.calls.length,3);
});

test('a status deadline settles even if the OS delays child exit, without overlapping probes',async t=>{
 const f=await selectedStartup(t,['stuck']);
 assert.equal((await f.status()).reason,'timeout');
 assert.equal((await f.recheck()).ok,false);
 assert.equal(f.calls.length,1);
 f.finish();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.launched(),0);
 assert.equal((await f.recheck()).ok,true);
});
test('startup recovery refuses replaced files and unrecordable write holds before dispatch',async t=>{
 const required=recoveryResult;
 for(const changed of ['identity','slot']){
  const f=await selectedStartup(t,[required,faultResult('USER_STORE_BUSY','BUSY')]);
  if(changed==='identity'){
   const db=f.binding.database;
   fs.renameSync(db,db+'.prior');fs.copyFileSync(db+'.prior',db);
  }else{
   fs.mkdirSync(runtime.runtimeStatePath(f.control,f.health.store_id),{mode:0o700});
  }
  const r=await f.invoke({action:'recover',approved:true});
  assert.equal(r.ok,false);assert.equal(f.calls.length,1,changed);
 }
});
test('UNKNOWN recovery keeps the prior write evidence and cannot be replayed via recheck',async t=>{
 const required=recoveryResult;
 const f=await selectedStartup(t,[required,{ok:false,code:'USER_STORE_RECOVERY_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'}]);
 const storage=runtime.storage(f.control,f.binding);
 storage.markUncertain({action:'classify',memory_ids:['star-0123456789ab']});
 const before=storage.readWriteHold();
 assert.equal((await f.invoke({action:'recover',approved:true})).write_outcome,'UNKNOWN');
 assert.equal((await f.invoke({action:'recover',approved:true})).ok,false);
 assert.equal((await f.recheck()).code,'USER_STORE_READY');
 assert.deepEqual(f.calls.map(x=>x.action),['status','recovery','status']);
 assert.deepEqual(f.calls[1].request,{action:'recover',approved:true,expected_store_id:f.health.store_id,expected_generation:1});
 assert.deepEqual(storage.readWriteHold(),before);
});
test('only explicit, fully acknowledged recovery can release its own temporary hold',async t=>{
 const required=recoveryResult;
 for(const outcome of ['NOT_WRITTEN','SUCCEEDED','UNKNOWN']){
  let statePath;
  const f=await selectedStartup(t,[required,()=>{
   assert.equal(runtime.jsonFile(statePath).write_state,'UNKNOWN');
   return {ok:true,code:'USER_STORE_BACKUP_ABORTED_SOURCE_RETAINED',write_outcome:outcome};
  }]);
  statePath=runtime.runtimeStatePath(f.control,f.health.store_id);
  const r=await f.invoke({action:'recover',approved:true});
  assert.equal(r.write_outcome,outcome);assert.equal(f.launched(),1);
  assert.equal(runtime.jsonFile(statePath).write_state,outcome==='UNKNOWN'?'UNKNOWN':'READY');
 }
});
test('a missing selection is never recreated by an existing-store launch and stale diagnostics are sanitized',t=>{
 const {dir,control}=fixture(t),health=initialized(dir);
 assert.throws(()=>runtime.bind(control,health,'/usr/bin/python3',{requireSelection:true}),/USER_SELECTION_CHANGED/);
 assert(!fs.existsSync(control.selection));
 const receipt=path.join(control.diagnostics,'startup-v1.json');
 runtime.durable(receipt,{format:'cosmos-startup-v1',last_failure:{path:'SENSITIVE',code:'USER_STORE_MY_PRIVATE_PROJECT'}});
 runtime.recordStartup(control,{reason:'ready',trigger:'startup',code:'USER_STORE_READY',elapsed_ms:1});
 assert.equal(runtime.jsonFile(receipt).last_failure,null);
});
test('recovery releases its own write hold only when a process error proves it never started',async t=>{
 for(const fault of ['throw','spawn','late-error'])await t.test(fault,async t=>{
  const f=await selectedStartup(t,[recoveryResult,fault]);
  const r=await f.invoke({action:'recover',approved:true});
  assert.equal(r.ok,false);
  const started=fault==='late-error';
  assert.equal(r.write_outcome,started?'UNKNOWN':'NOT_WRITTEN');
  assert.equal(r.code,started?'USER_CORE_RESULT_UNKNOWN':'USER_CORE_START_FAILED');
  assert.equal(runtime.hasWriteHold(f.control,f.health.store_id),started);
  assert.equal(f.launched(),0);
 });
});

// Exercise the production IPC handlers with a disposable profile. Keep the
// Electron ready event pending so no real window, monitor or importer starts.
function workspaceLifecycle(t,invoke){
 const {dir,control}=fixture(t),health=initialized(dir);
 const python=execFileSync(pythonExecutable,['-I','-S','-B','-c','import sys;print(sys.executable)'],{encoding:'utf8'}).trim();
 runtime.bind(control,health,python);
 const entry=require.resolve('../main.cjs'),desktop=path.dirname(entry);
 const localRequire=require('node:module').createRequire(entry),handlers=new Map();
 const electron={app:{on(){},whenReady:()=>new Promise(()=>{})},ipcMain:{handle:(key,fn)=>handlers.set(key,fn)}};
 const frame={url:require('node:url').pathToFileURL(path.join(desktop,'renderer/index.html')).href};
 const shell={isDestroyed:()=>false,webContents:{mainFrame:frame}};
 const context={control,sourceRoot:root,bindingPath:control.binding,firstProject:health.first_project,
  storeBinding:Object.freeze({store_id:health.store_id,generation:health.generation}),invoke};
 const vm=require('node:vm'),locations={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(desktop,'runtime_locations_d1.cjs'),'utf8'),{
  [Symbol.for('cosmos.user-runtime13')]:context,module:locations,require:localRequire,process:{getuid:process.getuid}
 });
 vm.runInNewContext(fs.readFileSync(entry,'utf8')+'\nwindow=shell;registerIPC();',{
  [Symbol.for('cosmos.user-runtime13')]:context,shell,__dirname:desktop,process:{env:{},argv:[]},
  require:id=>id==='electron'?electron:id==='./runtime_locations_d1.cjs'?locations.exports:localRequire(id)
 });
 const event={sender:shell.webContents,senderFrame:frame};
 return {dir,health,call:req=>handlers.get('cosmos:user-store')(event,req),backup:()=>handlers.get('cosmos:backup')(event)};
}

test('workspace lifecycle pins every management request to the launched store and generation',async t=>{
 const calls=[];
 const f=workspaceLifecycle(t,async req=>{calls.push(req);return {ok:false,code:'TEST_STOPPED'};});
 for(const action of ['status','backup','backup_inventory','mark_backup','preview_cleanup','preview_restore','restore','recover']){
  await f.call({action});
 }
 await f.backup();
 assert.equal(calls.length,9);
 for(const req of calls){
  assert.equal(req.database,f.health.database);
  assert.equal(req.request.expected_generation,f.health.generation);
  assert.equal(req.request.expected_store_id,f.health.store_id,req.request.action);
 }
 assert.equal((await f.call({action:'status',expected_store_id:f.health.store_id})).code,'INVALID_USER_STORE_REQUEST');
 assert.equal(calls.length,9);
});

test('workspace lifecycle rejects read and approved recovery of a different store at the same path and generation',async t=>{
 const f=workspaceLifecycle(t,async request=>{
  const result=require('node:child_process').spawnSync(pythonExecutable,
   ['-I','-S','-B',path.join(root,'cosmos-memory/adapters/user_store_adapter.py')],
   {input:JSON.stringify(request),encoding:'utf8'});
  assert.ok([0,10].includes(result.status),result.stderr);
  return JSON.parse(result.stdout);
 });
 assert.equal((await f.call({action:'status'})).code,'USER_STORE_READY');
 const store=path.dirname(f.health.database);
 fs.renameSync(store,path.join(f.dir,'original'));
 const other=initialized(f.dir);
 assert.equal(other.generation,f.health.generation);
 assert.notEqual(other.store_id,f.health.store_id);
 const mgmt=path.join(store,'.cosmos-user-management'),lease=path.join(mgmt,'operation.lock');
 fs.mkdirSync(lease,{mode:0o700});
 fs.writeFileSync(path.join(lease,'owner.lock'),'1',{mode:0o600});
 const fingerprint=()=>fs.readdirSync(store,{recursive:true}).sort().map(name=>{
  const file=path.join(store,name),stat=fs.statSync(file);
  return [name,stat.ino,stat.isFile()?fs.readFileSync(file):null];
 });
 const before=fingerprint();
 const read=await f.call({action:'status'}),recovery=await f.call({action:'recover',approved:true});
 assert.deepEqual([read.code,recovery.code,recovery.write_outcome],
  ['USER_STORE_BINDING_STALE','USER_STORE_BINDING_STALE','NOT_WRITTEN']);
 assert.equal(read.store_id,undefined);
 assert.deepEqual(fingerprint(),before);
});

test('read-only workspace timeouts cannot create an uncertain write hold',async t=>{
 const f=await selectedStartup(t,[null,'timeout','timeout','timeout','timeout']);
 assert.equal(f.launched(),1);
 for(const action of ['status','backup_inventory','preview_cleanup','preview_restore']){
  const r=await f.workspace().invoke({action:'recovery',database:f.health.database,request:{action}});
  assert.equal(r.ok,false);
  if(action==='preview_restore'){
   // Previewing a restore publishes a control token, so a lost receipt is uncertain.
   assert.equal(r.write_outcome,'UNKNOWN');
  }else{
   assert.equal(r.write_outcome,undefined,action);
   assert.equal(r.code,'USER_STORE_CHECK_TIMEOUT');
  }
 }
});
