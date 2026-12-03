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
