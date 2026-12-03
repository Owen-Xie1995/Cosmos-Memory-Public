'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const {createSharedStoreSelection}=require('../shared_store_selection.cjs');
const ROOT=path.resolve(__dirname,'../../..'),PYTHON=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12';
function fixture(t){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-store-select-')));fs.chmodSync(base,0o700);t.after(()=>fs.rmSync(base,{force:true,recursive:true}));
 function store(name,{marker=true}={}){const dir=path.join(base,name);fs.mkdirSync(dir,{mode:0o700});const db=path.join(dir,'memory.sqlite3');execFileSync(PYTHON,['-I','-S','-B',path.join(ROOT,'cosmos-memory/scripts/cosmos.py'),'--db',db,'init']);fs.chmodSync(db,0o600);if(marker)fs.writeFileSync(path.join(dir,'synthetic-origin-v1.json'),JSON.stringify({format:'cosmos-synthetic-store-v1',database:'memory.sqlite3',synthetic:true}),{mode:0o600});return db;}
 const current=store('current'),target=store('target'),unmarked=store('unmarked',{marker:false}),binding=path.join(base,'binding.json'),state=path.join(base,'state');fs.mkdirSync(state,{mode:0o700});
 fs.writeFileSync(binding,JSON.stringify({format:'cosmos-daily-binding-v1',database:current,galaxy:'cosmos-memory-project',index:path.join(path.dirname(current),'unused-index.sqlite3'),python:PYTHON})+'\n',{mode:0o600});
 let selected=target,applied=0,unknown=0;
 const options={bindingPath:binding,workspace:ROOT,python:PYTHON,stateDirectory:state,dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[selected]})},onApply:()=>applied++,onUnknown:()=>unknown++};
 return {base,current,target,unmarked,binding,state,options,select:v=>selected=v,service:createSharedStoreSelection(options),get applied(){return applied;},get unknown(){return unknown;}};
}
test('native picked synthetic store is previewed, explicitly approved and rebound without modifying either DB',async t=>{
 const f=fixture(t),before=fs.readFileSync(f.binding),oldDB=fs.readFileSync(f.current),newDB=fs.readFileSync(f.target);
 const status=await f.service.action({action:'status'});assert(status.ok);assert.equal(status.health.synthetic,true);
 const pick=await f.service.action({action:'pick'});assert(pick.ok);assert.equal(pick.filename,f.target);
 assert.equal((await f.service.action({action:'preview',token:pick.token})).code,'SYNTHETIC_SCOPE_CONFIRMATION_REQUIRED');
 const p=await f.service.action({action:'preview',token:pick.token,confirmed_synthetic:true});assert(p.ok);assert.equal(p.preview.target_database,f.target);assert.equal(p.preview.client_configs_require_new_preview,true);assert.deepEqual(fs.readFileSync(f.binding),before);
 assert.equal((await f.service.action({action:'apply',token:pick.token,confirmed_synthetic:true})).code,'STORE_SELECTION_APPROVAL_REQUIRED');
 const a=await f.service.action({action:'apply',token:pick.token,confirmed_synthetic:true,approved:true});assert(a.ok);assert.equal(a.requires_restart,true);assert.equal(f.applied,1);assert.equal(JSON.parse(fs.readFileSync(f.binding)).database,f.target);assert.deepEqual(fs.readFileSync(f.current),oldDB);assert.deepEqual(fs.readFileSync(f.target),newDB);
 const backup=JSON.parse(fs.readFileSync(path.join(f.state,'shared-store-selections',a.backup_id+'.json')));assert.equal(backup.before,before.toString('utf8'));assert.equal(backup.after.database,f.target);
});
test('unmarked databases and arbitrary Renderer filenames cannot become active stores',async t=>{
 const f=fixture(t),before=fs.readFileSync(f.binding);f.select(f.unmarked);const p=await f.service.action({action:'pick'});const r=await f.service.action({action:'preview',token:p.token,confirmed_synthetic:true});assert.equal(r.code,'SYNTHETIC_STORE_MARKER_REQUIRED');assert.equal((await f.service.action({action:'preview',token:'not-picked',filename:f.target,confirmed_synthetic:true})).code,'STORE_SELECTION_EXPIRED');assert.deepEqual(fs.readFileSync(f.binding),before);
});
test('binding or selected database changes invalidate approval before rebinding',async t=>{
 const f=fixture(t);let pick=await f.service.action({action:'pick'});assert((await f.service.action({action:'preview',token:pick.token,confirmed_synthetic:true})).ok);fs.appendFileSync(f.binding,' ');assert.equal((await f.service.action({action:'apply',token:pick.token,confirmed_synthetic:true,approved:true})).code,'BINDING_CHANGED_REVIEW_AGAIN');
 pick=await f.service.action({action:'pick'});assert((await f.service.action({action:'preview',token:pick.token,confirmed_synthetic:true})).ok);execFileSync(PYTHON,['-I','-S','-B',path.join(ROOT,'cosmos-memory/scripts/cosmos.py'),'--db',f.target,'add','--title','Synthetic changed row','--content','Changed after preview','--source','synthetic:selection','--galaxy','Synthetic','--kind','fact']);assert.equal((await f.service.action({action:'apply',token:pick.token,confirmed_synthetic:true,approved:true})).code,'STORE_CHANGED_REVIEW_AGAIN');assert.equal(JSON.parse(fs.readFileSync(f.binding)).database,f.current);
});
test('pending binding transition blocks a restarted selector instead of repeating a write',async t=>{
 const f=fixture(t);fs.writeFileSync(path.join(f.state,'shared-store-selections/pending.json'),'{}',{mode:0o600});const restarted=createSharedStoreSelection(f.options);const s=await restarted.action({action:'status'});assert(s.ok);assert.equal(s.blocked,true);assert.equal((await restarted.action({action:'pick'})).code,'STORE_SELECTION_OUTCOME_UNKNOWN');assert.equal(JSON.parse(fs.readFileSync(f.binding)).database,f.current);
});
