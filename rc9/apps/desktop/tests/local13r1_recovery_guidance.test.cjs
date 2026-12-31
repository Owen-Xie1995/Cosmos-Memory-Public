'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const runtime=require('../user_runtime.cjs'),{createBridge}=require('../bridge.cjs'),{inspectWriteOutcome}=require('../user_outcome_inspection.cjs');
const ROOT=path.resolve(__dirname,'../../..'),PYTHON=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12';
function fixture(t,count=1){
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-r1-outcome-')));fs.chmodSync(dir,0o700);t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const code="import json,sys;sys.path[:0]=[sys.argv[1],sys.argv[2]];from user_store import initialize;from agent_memory import execute;c=initialize({'directory':sys.argv[3],'project':'Synthetic R1 outcome','approved':True});rs=[]\nfor i in range(int(sys.argv[4])):\n r=execute(c['database'],'Synthetic R1 outcome',{'action':'save_draft','store_binding':{'store_id':c['store_id'],'generation':1},'request_id':'synthetic-'+str(i),'memory':{'title':'Synthetic '+str(i),'content':'A sourced synthetic memory '+str(i),'source':'synthetic:r1/outcome/'+str(i),'kind':'fact'}});assert r['ok'],r;rs.append(r['record'])\nprint(json.dumps({'created':c,'records':rs}))";
 const value=JSON.parse(execFileSync(PYTHON,['-I','-S','-B','-c',code,path.join(ROOT,'cosmos-memory/scripts'),path.join(ROOT,'cosmos-memory/adapters'),path.join(dir,'store'),String(count)],{encoding:'utf8'}));
 const control=runtime.openControl(path.join(dir,'profile')),binding=runtime.bind(control,value.created,PYTHON),storage=runtime.storage(control,binding);
 const oldBinding=process.env.COSMOS_MEMORY_BINDING,oldExpected=process.env.COSMOS_MEMORY_EXPECTED_USER_STORE;process.env.COSMOS_MEMORY_BINDING=control.binding;process.env.COSMOS_MEMORY_EXPECTED_USER_STORE=JSON.stringify({store_id:value.created.store_id,generation:1});
 const bridge=createBridge({root:path.dirname(binding.database),database:binding.database,python:PYTHON,worker:path.join(ROOT,'cosmos-memory/adapters/local_memory.py'),cwd:ROOT});
 if(oldBinding===undefined)delete process.env.COSMOS_MEMORY_BINDING;else process.env.COSMOS_MEMORY_BINDING=oldBinding;if(oldExpected===undefined)delete process.env.COSMOS_MEMORY_EXPECTED_USER_STORE;else process.env.COSMOS_MEMORY_EXPECTED_USER_STORE=oldExpected;
 t.after(()=>bridge.shutdown());return{...value,dir,control,binding,storage,bridge};
}
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('UNKNOWN inspection reads actual Core IDs sources and versions without replay or release, including restart',async t=>{
 const f=fixture(t),record=f.records[0];f.storage.markUncertain({action:'classify',memory_ids:[record.id]});
 const runtimePath=runtime.runtimeStatePath(f.control,f.created.store_id),before={db:hash(f.binding.database),hold:hash(runtimePath)};
 const result=await inspectWriteOutcome({storage:f.storage,readSnapshot:()=>f.bridge.refresh()});
 assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.readonly,true);assert.equal(result.further_writes_blocked,true);assert.equal(result.hold_released,false);assert.equal(result.operation_replayed,false);
 assert.equal(result.records.length,1);assert.equal(result.records[0].id,record.id);assert.equal(result.records[0].source,record.source);assert.equal(result.records[0].row_version,record.row_version);assert.equal(result.correlation,'known_memory_ids_only');
 assert.deepEqual({db:hash(f.binding.database),hold:hash(runtimePath)},before);assert.throws(()=>f.storage.guard(true),/WRITE_OUTCOME_UNKNOWN/);
 const reopened=runtime.storage(runtime.openControl(f.control.root),f.binding);assert.equal(reopened.readWriteHold().uncertain_operation.memory_ids[0],record.id);assert.throws(()=>reopened.guard(true),/WRITE_OUTCOME_UNKNOWN/);
});

test('unknown new-memory ID delivers at most five recent records and never calls them the operation result',async t=>{
 const f=fixture(t,7);f.storage.markUncertain();const before=hash(f.binding.database);
 const result=await inspectWriteOutcome({storage:f.storage,readSnapshot:()=>f.bridge.getState()});
 assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.records.length,5);assert.equal(result.correlation,'recent_records_not_proof_of_operation');assert.equal(result.requires_developer_review,true);assert.deepEqual(result.expected_memory_ids,[]);assert.equal(hash(f.binding.database),before);
});

test('generation changing during a read discards results without releasing UNKNOWN or attempting writes',async t=>{
 const f=fixture(t);f.storage.markUncertain();const management=path.join(path.dirname(f.binding.database),'.cosmos-user-management/state.json'),state=runtime.jsonFile(management,1024*1024);
 const result=await inspectWriteOutcome({storage:f.storage,readSnapshot:async()=>{const r=await f.bridge.refresh();runtime.durable(management,{...state,generation:2});return r;}});
 assert.equal(result.ok,false);assert.match(result.code,/GENERATION_CHANGED/);assert.equal(result.hold_released,false);assert.equal(result.further_writes_blocked,true);assert.deepEqual(result.records,[]);assert.equal(f.storage.readWriteHold().write_state,'UNKNOWN');
});

test('bounded UNKNOWN metadata excludes body, source paths, invalid IDs and arbitrary actions',t=>{
 const f=fixture(t);f.storage.markUncertain({action:'not a trusted/action',memory_ids:[f.records[0].id,'/private/fixture','star-invalid'],content:'DO_NOT_PERSIST_BODY',source:'/private/source'});
 const stored=f.storage.readWriteHold();assert.equal(stored.uncertain_operation.action,'write');assert.deepEqual(stored.uncertain_operation.memory_ids,[f.records[0].id]);assert(!JSON.stringify(stored).includes('DO_NOT_PERSIST_BODY'));assert(!JSON.stringify(stored).includes('/private/source'));
});

test('general-mode guidance has no unlock or replay action and a successful read cannot clear the hold',async()=>{
 const {RecoveryGuidance}=await import(require('node:url').pathToFileURL(path.join(ROOT,'apps/desktop/renderer/recovery_guidance.js')).href);let reads=0;
 class Headless extends RecoveryGuidance{render(){}}
 const ui=new Headless(null,{api:{inspectWriteOutcome:async()=>{reads++;return{ok:true,records:[{id:'star-aaaaaaaaaaaa'}],hold_released:false};},commit(){throw Error('not allowed');}}});
 ui.update(true);await ui.inspect();ui.update(false);assert.equal(ui.held,true);assert.equal(reads,1);assert.equal(ui.result.hold_released,false);
 const module=fs.readFileSync(path.join(ROOT,'apps/desktop/renderer/recovery_guidance.js'),'utf8');assert(!module.includes('api.commit'));assert(!module.includes('api.preview'));assert(module.includes('Memory ID'));
});

test('only known pre-dispatch BUSY reads wait, with four attempts maximum and no UNKNOWN retry',async()=>{
 const {readOnlyAfterBusy}=await import(require('node:url').pathToFileURL(path.join(ROOT,'apps/desktop/renderer/recovery_guidance.js')).href);
 const pause=async()=>{};let calls=0;
 const ready=await readOnlyAfterBusy(async()=>++calls<4?{ok:false,code:'BUSY'}:{ok:true,readonly:true,hold_released:false},{pause});
 assert.equal(calls,4);assert.equal(ready.ok,true);assert.equal(ready.hold_released,false);
 calls=0;const stopped=await readOnlyAfterBusy(async()=>{calls++;return{ok:false,code:'BUSY'};},{pause});assert.equal(calls,4);assert.equal(stopped.code,'BUSY');
 calls=0;const unknown=await readOnlyAfterBusy(async()=>{calls++;return{ok:false,code:'BUSY',write_outcome:'UNKNOWN'};},{pause});assert.equal(calls,1);assert.equal(unknown.write_outcome,'UNKNOWN');
});

test('a completed background refresh cannot enable pending backup or inspection controls',async()=>{
 const {applyGlobalBusy}=await import(require('node:url').pathToFileURL(path.join(ROOT,'apps/desktop/renderer/recovery_guidance.js')).href);
 const button=(owner,disabled,id='')=>({id,disabled,closest(selector){return owner&&selector.split(',').map(x=>x.trim()).includes(owner)?{}:null;}});
 const backup=button('#user-store-settings',true),inspection=button('#write-outcome-guidance',true),ordinary=button(null,true),language=button(null,false,'language');
 const document={querySelectorAll:()=>[backup,inspection,ordinary,language]};
 applyGlobalBusy(document,false);assert.equal(backup.disabled,true);assert.equal(inspection.disabled,true);assert.equal(ordinary.disabled,false);
 inspection.disabled=false;applyGlobalBusy(document,true);assert.equal(inspection.disabled,false);assert.equal(backup.disabled,true);assert.equal(ordinary.disabled,true);assert.equal(language.disabled,false);
});

const {Document:OnboardingDocument}=require('./helpers/minidom.cjs');
const vm=require('node:vm');

function mountOnboarding(t,handler,{initialLanguage='zh-TW'}={}){
 const doc=new OnboardingDocument();
 doc.documentElement={lang:'zh-Hant'};
 doc.title='';
 const make=(tag,id,parent=doc.body)=>{const el=doc.createElement(tag);if(id)el.id=id;el.hidden=false;parent.append(el);return el;};
 make('button','language');
 make('h1','page-title');make('p','page-intro');make('div','page-notice');
 const createFlow=make('div','create-flow');
 make('h2','step1-title',createFlow);make('button','pick',createFlow);make('p','location',createFlow);
 make('h2','step2-title',createFlow);make('label','project-label',createFlow);make('input','project',createFlow);
 make('input','approval',createFlow);make('span','approval-text',createFlow);make('button','create',createFlow);
 const existing=make('section','existing-store');existing.hidden=true;
 make('span','existing-badge',existing);make('h2','existing-title',existing);make('p','existing-summary',existing);
 make('ul','existing-steps',existing);make('div','existing-location-wrap',existing);make('code','existing-location',existing);
 make('div','existing-code-wrap',existing);make('code','existing-code',existing);
 const recheckArea=make('div','recheck-area',existing);recheckArea.hidden=true;
 const recheckBtn=make('button','recheck',recheckArea);recheckBtn.disabled=true;
 make('p','recheck-note',recheckArea);
 const pending=make('section','pending-setup');pending.hidden=true;
 make('h2','pending-title',pending);make('p','pending-intro',pending);make('code','pending-location',pending);
 make('input','pending-approval',pending);make('span','pending-approval-text',pending);
 const inspectBtn=make('button','inspect-pending',pending);inspectBtn.disabled=true;
 const recovery=make('section','recovery');recovery.hidden=true;
 make('h2','recovery-title',recovery);make('p','recovery-intro',recovery);
 make('input','recover-approval',recovery);make('span','recover-approval-text',recovery);
 const recoverBtn=make('button','recover',recovery);recoverBtn.disabled=true;
 make('p','status');make('small','page-footer');

 const calls=[],timers=new Map(),store=new Map();
 if(initialLanguage)store.set('cosmos-language',initialLanguage);
 let nextTimer=1;
 const setTimeoutFn=(fn,ms)=>{const id=nextTimer++;timers.set(id,{fn,ms});return id;};
 const clearTimeoutFn=id=>{timers.delete(id);};
 const winListeners=new Map();
 const win={
  firstUse:{async request(payload){calls.push(structuredClone(payload));return handler(payload,calls.length);}},
  addEventListener(type,fn){const list=winListeners.get(type)||[];list.push(fn);winListeners.set(type,list);},
  dispatch(type){for(const fn of winListeners.get(type)||[])fn();}
 };
 const storage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v))};
 const code=fs.readFileSync(path.join(ROOT,'apps/desktop/renderer/onboarding.js'),'utf8');
 const sandbox={document:doc,window:win,localStorage:storage,setTimeout:setTimeoutFn,clearTimeout:clearTimeoutFn,console};
 sandbox.globalThis=sandbox;
 vm.runInNewContext(code,sandbox,{filename:'onboarding.js'});
 t.after(()=>{win.dispatch('beforeunload');timers.clear();});
 const flush=async()=>{for(let i=0;i<6;i++)await Promise.resolve();};
 const runNextTimer=async()=>{
  const entry=[...timers.entries()][0];
  assert.ok(entry,'expected a scheduled timer');
  timers.delete(entry[0]);
  await entry[1].fn();
  await flush();
  return entry[1].ms;
 };
 return {doc,win,calls,timers,flush,runNextTimer,storage};
}

test('RC5 onboarding: checking polls status-only at ~500ms, never auto-rechecks, hides create form and updates on timeout',async t=>{
 let count=0;
 const m=mountOnboarding(t,async req=>{
  assert.equal(req.action,'status');
  count++;
  if(count===1)return {ok:true,selected:true,blocked:true,reason:'checking',code:'USER_STORE_CHECKING',location:'/synthetic/Documents/Cosmos Memory/memory.sqlite3',can_recheck:false,can_recover:false};
  return {ok:true,selected:true,blocked:true,reason:'timeout',code:'USER_STORE_CHECK_TIMEOUT',location:'/synthetic/Documents/Cosmos Memory/memory.sqlite3',can_recheck:true,can_recover:false};
 });
 await m.flush();
 assert.equal(m.doc.getElementById('create-flow').hidden,true);
 assert.equal(m.doc.getElementById('pick').disabled,true);
 assert.equal(m.doc.getElementById('create').disabled,true);
 assert.equal(m.doc.getElementById('existing-store').hidden,false);
 assert.equal(m.doc.getElementById('recheck-area').hidden,true);
 assert.equal(m.doc.getElementById('recovery').hidden,true);
 assert.match(m.doc.getElementById('existing-summary').textContent,/可能.*權限|macOS/);
 assert.equal(m.timers.size,1);
 const delay=await m.runNextTimer();
 assert.equal(delay,500);
 assert.equal(m.calls.length,2);
 assert.deepEqual(m.calls,[{action:'status'},{action:'status'}]);
 assert.equal(m.timers.size,0);
 assert.equal(m.doc.getElementById('recheck-area').hidden,false);
 assert.equal(m.doc.getElementById('recheck').disabled,false);
 assert.equal(m.doc.getElementById('recovery').hidden,true);
 assert.equal(m.doc.getElementById('create-flow').hidden,true);
 assert.equal(m.doc.getElementById('existing-code').textContent,'USER_STORE_CHECK_TIMEOUT');
});

test('RC5 onboarding: all 8 blocked reasons have distinct zh-TW/en guidance, safe error code rendering, and language toggle never resends IPC',async t=>{
 const cases=[
  {reason:'checking',code:'USER_STORE_CHECKING',can_recheck:false,can_recover:false},
  {reason:'timeout',code:'USER_STORE_CHECK_TIMEOUT',can_recheck:true,can_recover:false},
  {reason:'access',code:'USER_STORE_ACCESS_DENIED',can_recheck:true,can_recover:false},
  {reason:'busy',code:'USER_STORE_BUSY',can_recheck:true,can_recover:false},
  {reason:'recovery',code:'USER_STORE_RECOVERY_REQUIRED',can_recheck:true,can_recover:true},
  {reason:'invalid',code:'USER_STORE_MARKER_INVALID',can_recheck:true,can_recover:false},
  {reason:'unavailable',code:'USER_STORE_OPERATION_FAILED',can_recheck:true,can_recover:false},
  {reason:'identity',code:'USER_STORE_ID_CHANGED',can_recheck:true,can_recover:false},
 ];
 const zhTitles=new Set(),enTitles=new Set();
 for(const item of cases){
  const m=mountOnboarding(t,async()=>({ok:true,selected:true,blocked:true,location:'/synthetic/store/memory.sqlite3',...item}));
  await m.flush();
  assert.equal(m.doc.getElementById('create-flow').hidden,true,item.reason);
  assert.equal(m.doc.getElementById('existing-store').hidden,false,item.reason);
  assert.equal(m.doc.getElementById('recheck-area').hidden,!item.can_recheck,item.reason);
  assert.equal(m.doc.getElementById('recovery').hidden,!item.can_recover,item.reason);
  assert.equal(m.doc.getElementById('existing-code').textContent,item.code,item.reason);
  const zhTitle=m.doc.getElementById('existing-title').textContent;
  assert.ok(zhTitle.length>0,item.reason);
  zhTitles.add(zhTitle);
  const beforeCalls=m.calls.length;
  m.doc.getElementById('language').onclick();
  assert.equal(m.calls.length,beforeCalls,'language switch must never resend IPC');
  assert.equal(m.doc.documentElement.lang,'en');
  const enTitle=m.doc.getElementById('existing-title').textContent;
  assert.notEqual(enTitle,zhTitle,item.reason);
  enTitles.add(enTitle);
 }
 assert.equal(zhTitles.size,cases.length);
 assert.equal(enTitles.size,cases.length);
 const unsafe=mountOnboarding(t,async()=>({ok:true,selected:true,blocked:true,reason:'invalid',code:'<script>alert(1)</script>\n/Users/private',location:'/synthetic/store/memory.sqlite3',can_recheck:false,can_recover:false}));
 await unsafe.flush();
 const renderedCode=unsafe.doc.getElementById('existing-code').textContent;
 assert.equal(renderedCode.includes('<script>'),false);
 assert.equal(renderedCode.includes('/Users/private'),false);
 assert.match(renderedCode,/^[A-Z0-9_.:-]+$/);
});

test('RC5 onboarding: manual recheck sends only {action:"recheck"}, blocks double-click, drops stale buttons and handles USER_STORE_READY',async t=>{
 let releaseRecheck;
 const pendingRecheck=new Promise(r=>{releaseRecheck=r;});
 const m=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:true,blocked:true,reason:'access',code:'USER_STORE_ACCESS_DENIED',location:'/synthetic/Documents/Cosmos Memory/memory.sqlite3',can_recheck:true,can_recover:false};
  if(req.action==='recheck')return pendingRecheck;
  throw new Error('unexpected '+req.action);
 });
 await m.flush();
 const recheckBtn=m.doc.getElementById('recheck');
 assert.equal(recheckBtn.disabled,false);
 const first=recheckBtn.onclick();
 assert.equal(recheckBtn.disabled,true);
 const second=recheckBtn.onclick();
 assert.equal(m.calls.filter(c=>c.action==='recheck').length,1);
 assert.deepEqual(m.calls[1],{action:'recheck'});
 releaseRecheck({ok:false,selected:true,blocked:true,reason:'recovery',code:'USER_STORE_RECOVERY_REQUIRED',location:'/synthetic/Documents/Cosmos Memory/memory.sqlite3',can_recheck:false,can_recover:true});
 await Promise.all([first,second]);
 assert.equal(m.doc.getElementById('recheck-area').hidden,true);
 assert.equal(recheckBtn.disabled,true);
 assert.equal(m.doc.getElementById('recovery').hidden,false);
 assert.equal(m.doc.getElementById('existing-code').textContent,'USER_STORE_RECOVERY_REQUIRED');

 const ready=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:true,blocked:true,reason:'busy',code:'USER_STORE_BUSY',location:'/synthetic/store/memory.sqlite3',can_recheck:true,can_recover:false};
  if(req.action==='recheck')return {ok:true,code:'USER_STORE_READY'};
  throw new Error('unexpected '+req.action);
 });
 await ready.flush();
 await ready.doc.getElementById('recheck').onclick();
 assert.equal(ready.doc.getElementById('recheck').disabled,true);
 assert.equal(ready.doc.getElementById('create-flow').hidden,true);
 assert.equal(ready.timers.size,0);
});

test('RC5 onboarding: status and recheck transport errors fail closed with no store creation and no auto-retry',async t=>{
 const statusFail=mountOnboarding(t,async()=>{throw new Error('ipc bridge down');});
 await statusFail.flush();
 assert.equal(statusFail.doc.getElementById('create-flow').hidden,true);
 assert.equal(statusFail.doc.getElementById('pick').disabled,true);
 assert.equal(statusFail.doc.getElementById('create').disabled,true);
 assert.equal(statusFail.doc.getElementById('recheck-area').hidden,true);
 assert.equal(statusFail.doc.getElementById('recovery').hidden,true);
 assert.equal(statusFail.doc.getElementById('existing-store').hidden,false);
 assert.equal(statusFail.timers.size,0);
 assert.equal(statusFail.doc.getElementById('existing-code').textContent,'RESULT_UNKNOWN_DO_NOT_RETRY');
 await statusFail.doc.getElementById('create').onclick();
 assert.equal(statusFail.calls.length,1);

 const recheckFail=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:true,blocked:true,reason:'timeout',code:'USER_STORE_CHECK_TIMEOUT',location:'/synthetic/store/memory.sqlite3',can_recheck:true,can_recover:false};
  throw new Error('recheck bridge dropped');
 });
 await recheckFail.flush();
 await recheckFail.doc.getElementById('recheck').onclick();
 assert.equal(recheckFail.doc.getElementById('create-flow').hidden,true);
 assert.equal(recheckFail.doc.getElementById('recheck-area').hidden,true);
 assert.equal(recheckFail.doc.getElementById('recheck').disabled,true);
 assert.equal(recheckFail.doc.getElementById('recovery').hidden,true);
 assert.equal(recheckFail.timers.size,0);
 assert.equal(recheckFail.doc.getElementById('existing-code').textContent,'RESULT_UNKNOWN_DO_NOT_RETRY');
 assert.equal(recheckFail.calls.length,2);
});

test('RC5 onboarding: new user, pending initialization, recovery and UNKNOWN write protection remain intact',async t=>{
 const fresh=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:false,blocked:false,code:'NEW_USER',location:null,pending_location:null,can_recover:false};
  if(req.action==='pick')return {ok:true,location:'/synthetic/new/Cosmos Memory',exists:false};
  return {ok:false,code:'UNEXPECTED'};
 });
 await fresh.flush();
 assert.equal(fresh.doc.getElementById('create-flow').hidden,false);
 assert.equal(fresh.doc.getElementById('existing-store').hidden,true);
 await fresh.doc.getElementById('pick').onclick();
 fresh.doc.getElementById('project').value='Orion';
 fresh.doc.getElementById('project').oninput();
 fresh.doc.getElementById('approval').checked=true;
 fresh.doc.getElementById('approval').onchange();
 assert.equal(fresh.doc.getElementById('create').disabled,false);
 fresh.doc.getElementById('language').onclick();
 assert.equal(fresh.doc.getElementById('project').value,'Orion');
 assert.equal(fresh.calls.length,2);

 const pending=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:false,blocked:true,code:'INITIALIZATION_REQUIRES_READBACK',location:'/synthetic/p/memory.sqlite3',pending_location:'/synthetic/p/memory.sqlite3',pending_project:'Alpha',can_recover:false};
  if(req.action==='inspect_pending')return {ok:false,code:'PENDING_NOT_READY'};
  throw new Error('unexpected');
 });
 await pending.flush();
 assert.equal(pending.doc.getElementById('create-flow').hidden,true);
 assert.equal(pending.doc.getElementById('pending-setup').hidden,false);
 assert.equal(pending.doc.getElementById('existing-store').hidden,true);
 pending.doc.getElementById('pending-approval').checked=true;
 pending.doc.getElementById('pending-approval').onchange();
 await pending.doc.getElementById('inspect-pending').onclick();
 assert.deepEqual(pending.calls[1],{action:'inspect_pending',approved:true});

 const rec=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:true,blocked:true,reason:'recovery',code:'USER_STORE_RECOVERY_REQUIRED',location:'/synthetic/r/memory.sqlite3',can_recheck:false,can_recover:true};
  if(req.action==='recover')return {ok:false,code:'USER_RECOVERY_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'};
  throw new Error('unexpected');
 });
 await rec.flush();
 assert.equal(rec.doc.getElementById('recovery').hidden,false);
 rec.doc.getElementById('recover-approval').checked=true;
 rec.doc.getElementById('recover-approval').onchange();
 await rec.doc.getElementById('recover').onclick();
 assert.deepEqual(rec.calls[1],{action:'recover',approved:true});
 assert.equal(rec.doc.getElementById('recover-approval').disabled,true);
 assert.equal(rec.doc.getElementById('recover').disabled,true);
 rec.doc.getElementById('recover-approval').checked=true;
 rec.doc.getElementById('recover-approval').onchange();
 await rec.doc.getElementById('recover').onclick();
 assert.equal(rec.calls.length,2);
});

test('RC5 onboarding: copy says not modifying memory store (not all files), avoids intact claims before check, and guides USER_STORE_JOURNAL_UNSUPPORTED without deleting WAL',async t=>{
 const reasons=[
  {reason:'checking',code:'USER_STORE_CHECKING',can_recheck:false},
  {reason:'timeout',code:'USER_STORE_CHECK_TIMEOUT',can_recheck:true},
  {reason:'access',code:'USER_STORE_ACCESS_DENIED',can_recheck:true},
  {reason:'busy',code:'USER_STORE_BUSY',can_recheck:true},
  {reason:'unavailable',code:'USER_STORE_OPERATION_FAILED',can_recheck:true},
  {reason:'identity',code:'USER_STORE_ID_CHANGED',can_recheck:true},
 ];
 const forbidden=/不會修改任何檔案|未修改任何檔案|no files will be modified|without modifying any files|原記憶庫已完整保留|Your original files are preserved|Your files are preserved/i;
 for(const item of reasons){
  const m=mountOnboarding(t,async()=>({ok:true,selected:true,blocked:true,location:'/synthetic/store/memory.sqlite3',can_recover:false,...item}));
  await m.flush();
  const zhAll=[
   m.doc.getElementById('existing-summary').textContent,
   m.doc.getElementById('existing-steps').textContent,
   m.doc.getElementById('recheck-note').textContent,
   m.doc.getElementById('status').textContent,
  ].join('\n');
  assert.equal(forbidden.test(zhAll),false,`unexpected zh phrasing for ${item.reason}: ${zhAll}`);
  assert.match(zhAll,/不修改記憶庫/,`expected zh memory-store phrasing for ${item.reason}`);
  m.doc.getElementById('language').onclick();
  const enAll=[
   m.doc.getElementById('existing-summary').textContent,
   m.doc.getElementById('existing-steps').textContent,
   m.doc.getElementById('recheck-note').textContent,
   m.doc.getElementById('status').textContent,
  ].join('\n');
  assert.equal(forbidden.test(enAll),false,`unexpected en phrasing for ${item.reason}: ${enAll}`);
  assert.match(enAll,/memory store/i,`expected en memory-store phrasing for ${item.reason}`);
 }
 const wal=mountOnboarding(t,async()=>({ok:true,selected:true,blocked:true,reason:'invalid',code:'USER_STORE_JOURNAL_UNSUPPORTED',location:'/synthetic/store/memory.sqlite3',can_recheck:true,can_recover:false}));
 await wal.flush();
 assert.equal(wal.doc.getElementById('create-flow').hidden,true);
 assert.equal(wal.doc.getElementById('recovery').hidden,true);
 assert.equal(wal.doc.getElementById('existing-code').textContent,'USER_STORE_JOURNAL_UNSUPPORTED');
 const walZh=[wal.doc.getElementById('existing-title').textContent,wal.doc.getElementById('existing-summary').textContent,wal.doc.getElementById('existing-steps').textContent].join('\n');
 assert.match(walZh,/WAL/);
 assert.match(walZh,/請勿.*刪除.*-wal|不要.*刪除.*-wal/i);
 wal.doc.getElementById('language').onclick();
 const walEn=[wal.doc.getElementById('existing-title').textContent,wal.doc.getElementById('existing-summary').textContent,wal.doc.getElementById('existing-steps').textContent].join('\n');
 assert.match(walEn,/WAL/);
 assert.match(walEn,/Do not delete -wal/i);
});

test('RC5 onboarding: recovery with simultaneous can_recheck and can_recover clears checked recovery approval across recheck',async t=>{
 let releaseRecheck;
 const recheckPending=new Promise(r=>{releaseRecheck=r;});
 const m=mountOnboarding(t,async req=>{
  if(req.action==='status')return {ok:true,selected:true,blocked:true,reason:'recovery',code:'USER_STORE_RECOVERY_REQUIRED',location:'/synthetic/store/memory.sqlite3',can_recheck:true,can_recover:true};
  if(req.action==='recheck')return recheckPending;
  throw new Error('unexpected '+req.action);
 });
 await m.flush();
 const recoverApproval=m.doc.getElementById('recover-approval');
 const recoverBtn=m.doc.getElementById('recover');
 const recheckBtn=m.doc.getElementById('recheck');
 assert.equal(m.doc.getElementById('recheck-area').hidden,false);
 assert.equal(m.doc.getElementById('recovery').hidden,false);
 assert.equal(recheckBtn.disabled,false);
 recoverApproval.checked=true;
 recoverApproval.onchange();
 assert.equal(recoverBtn.disabled,false);

 const pending=recheckBtn.onclick();
 assert.equal(recoverApproval.checked,false,'checked recovery approval must clear immediately when recheck starts');
 assert.equal(recoverBtn.disabled,true);
 releaseRecheck({ok:false,selected:true,blocked:true,reason:'recovery',code:'USER_STORE_RECOVERY_REQUIRED',location:'/synthetic/store/memory.sqlite3',can_recheck:true,can_recover:true});
 await pending;

 assert.equal(m.doc.getElementById('recovery').hidden,false);
 assert.equal(m.doc.getElementById('recheck-area').hidden,false);
 assert.equal(recoverApproval.checked,false,'checked recovery approval must stay cleared after recheck returns recovery');
 assert.equal(recoverApproval.disabled,false);
 assert.equal(recoverBtn.disabled,true);
 await recoverBtn.onclick();
 assert.equal(m.calls.filter(c=>c.action==='recover').length,0);
});
