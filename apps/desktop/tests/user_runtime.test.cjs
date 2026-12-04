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
