'use strict';
// Real Core writes and a deterministic local stdio protocol fixture only.
// The fixture is explicitly NOT a generative model or semantic quality test.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {createKnowledgePipeline}=require('../knowledge_pipeline.cjs');
const Tasks=require('../agent_tasks.cjs');
const {createBridge}=require('../bridge.cjs');
const {createLocalModelAdapter,FORMATS,FLAGS}=require('../local_model_adapter.cjs');
const ROOT=path.resolve(__dirname,'../../..'),PY=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12',hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function fixture(mode=null){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-agent-pipeline-')));fs.chmodSync(root,0o700);
 const store=path.join(root,'store'),state=path.join(root,'state'),sources=path.join(root,'sources');for(const p of [store,state,sources])fs.mkdirSync(p,{mode:0o700});
 const database=path.join(store,'memory.sqlite3'),binding=path.join(root,'binding.json');
 const init=spawnSync(PY,['-I','-S','-B',path.join(ROOT,'cosmos-memory/scripts/cosmos.py'),'--db',database,'init'],{encoding:'utf8',timeout:10000});assert.equal(init.status,0,init.stderr);fs.chmodSync(database,0o600);
 fs.writeFileSync(binding,JSON.stringify({format:'cosmos-daily-binding-v1',database,galaxy:'cosmos-memory-project',index:path.join(store,'unused-index.sqlite3'),python:PY}),{mode:0o600});
 const previous=process.env.COSMOS_MEMORY_BINDING;process.env.COSMOS_MEMORY_BINDING=binding;const bridge=createBridge({root:store,database,python:PY,worker:path.join(ROOT,'cosmos-memory/adapters/local_memory.py'),cwd:root});if(previous===undefined)delete process.env.COSMOS_MEMORY_BINDING;else process.env.COSMOS_MEMORY_BINDING=previous;
 const source=path.join(sources,'policy.md');fs.writeFileSync(source,'舊決策：使用藍色信標。\n\n新決策：取代舊版，改用琥珀色信標。');
 let adapter,marker,script;
 if(mode){script=path.join(root,'protocol.cjs');marker=path.join(root,'calls');fs.writeFileSync(script,`'use strict';const fs=require('node:fs');let b=[];process.stdin.on('data',x=>b.push(x));process.stdin.on('end',()=>{fs.appendFileSync(process.argv[3],'called\\n');const mode=process.argv[2],i=JSON.parse(Buffer.concat(b)),r=i.request;if(mode==='hang'){setInterval(()=>{},1000);return;}const finish=()=>{const c={domains:['工程'],topics:['版本政策','決策'],subtopics:['信標']},out={format:'cosmos-local-analysis-response-v1',request_digest:i.request_digest,extractions:r.sources.map((s,n)=>({id:'proposal-'+n,source_id:s.id,start:0,end:s.text.length,content:mode==='invalid'?'invented':s.text,title:n?'Current beacon decision':'Prior beacon decision',kind:'decision',classification:{...c,project:'AI proposal synthetic project'}})),classifications:[],relationships:r.sources.length>=2?[{from_ref:'proposal-1',to_ref:'proposal-0',relation:'supersedes',reason:'Proposal only: inspect the replacing source.',evidence:[{source_id:r.sources[1].id,start:0,end:r.sources[1].text.length,quote:r.sources[1].text}]}]:[]};process.stdout.write(JSON.stringify(out)+'\\n');};if(mode==='delay')setTimeout(finish,300);else finish();});`,{mode:0o600});
  const exe=fs.realpathSync(process.execPath),provider={format:FORMATS.provider,id:'synthetic-protocol',model:'not-a-model',version:'1',kind:'synthetic_protocol_fixture',executable:exe,executable_sha256:hash(fs.readFileSync(exe)),argv:[script,mode,marker],resources:[{path:script,sha256:hash(fs.readFileSync(script))}],cwd:root};adapter=createLocalModelAdapter({provider,authorize:async()=>true,limits:{timeoutMs:3000}});
 }
 const p=createKnowledgePipeline({bridge,stateDirectory:state,storeGeneration:'synthetic-1',scanIntervalMs:60000,modelAdapter:adapter});
 return{root,store,state,source,database,binding,bridge,p,adapter,calls:()=>marker&&fs.existsSync(marker)?fs.readFileSync(marker,'utf8').trim().split('\n').length:0,close:async()=>{await p.shutdown();await bridge.shutdown();fs.rmSync(root,{recursive:true,force:true});}};
}
async function preview(x){const r=await x.p.preview({files:[x.source],project:'Selected synthetic project'});assert.equal(r.ok,true,r.code);return r.preview.token;}
async function idle(x){for(let i=0;i<500;i++){const s=x.p.status().pipeline;if(!x.p.isBusy()&&!x.bridge.isBusy())return s;await new Promise(r=>setTimeout(r,10));}assert.fail('Pipeline never became idle');}
async function rows(x){await idle(x);const r=await x.bridge.refresh();assert.equal(r.ok,true,r.code);return r.state;}

test('No configured model or no explicit model consent blocks before any Core write and does not consume the rules preview',async()=>{
 const x=fixture();try{const token=await preview(x),before=fs.readFileSync(x.database);const stopped=await x.p.start(token,{engine:'local_model',modelApproved:true});assert.equal(stopped.ok,false);assert.equal(stopped.code,'MODEL_NOT_CONFIGURED');assert.deepEqual(fs.readFileSync(x.database),before);assert.equal(x.p.status().pipeline.model_adapter.available,false);assert.equal(x.p.status().pipeline.model_used,false);assert.equal((await x.p.start(token,{engine:'rules'})).ok,true);await x.p.waitForIdle();assert.equal((await rows(x)).nodes.length,2);}finally{await x.close();}
 const y=fixture('valid');try{const token=await preview(y),stopped=await y.p.start(token,{engine:'local_model'});assert.equal(stopped.code,'MODEL_APPROVAL_REQUIRED');assert.equal(y.calls(),0);assert.equal((await rows(y)).nodes.length,0);}finally{await y.close();}
});

test('Rules mode records four truthful completed modules, real Draft IDs and no model invocation',async()=>{
 const x=fixture();try{const token=await preview(x),started=await x.p.start(token,{engine:'rules'});assert.equal(started.ok,true,started.code);await x.p.waitForIdle();const s=await idle(x),r=await rows(x);assert.equal(s.phase,'completed');assert.equal(s.engine,'local_rules_v1');assert.equal(s.model_used,false);assert.deepEqual(Object.keys(s.agents),['import','extraction','classification','relationships']);assert.ok(Object.values(s.agents).every(a=>a.phase==='completed'&&a.mode==='rules'&&a.model_used===false));assert.equal(r.nodes.length,2);assert.ok(r.nodes.every(n=>/^star-[0-9a-f]{12}$/.test(n.id)&&n.status==='draft'&&n.source.includes('sha256=')));assert.equal(r.links.length,0);assert.deepEqual(x.p.status().permissions,FLAGS);}finally{await x.close();}
});

test('Protocol responses become exact source-bound real Core records while temporary relation refs map only to unsaved actual Memory IDs',async()=>{
 const x=fixture('valid');try{const token=await preview(x);assert.equal((await x.p.start(token,{engine:'local_model',modelApproved:true})).ok,true);await x.p.waitForIdle();const s=await idle(x),r=await rows(x);assert.equal(s.phase,'completed',s.last_error);assert.equal(x.calls(),1);assert.equal(s.engine,'protocol_fixture_v1');assert.equal(s.model_used,false);assert.equal(s.requested_engine,'local_model');assert.equal(r.nodes.length,2);assert.ok(r.nodes.every(n=>n.status==='draft'&&n.source.startsWith('file://')&&n.source.includes('offset=utf16')&&JSON.parse(n.tags).includes('topic:版本政策')));const original=fs.readFileSync(x.source,'utf8');assert.ok(r.nodes.every(n=>original.includes(n.content)));const old=r.nodes.find(n=>n.title==='Prior beacon decision'),current=r.nodes.find(n=>n.title==='Current beacon decision');assert.ok(old&&current);assert.equal(r.links.length,0,'Model must not store a guessed supersedes edge');const suggestion=s.suggestions.find(v=>v.origin==='local_model_proposal'&&v.type==='supersedes');assert.ok(suggestion);assert.deepEqual(suggestion.source_ids,[current.id,old.id]);assert.equal(suggestion.source_versions[current.id],current.row_version);assert.equal(suggestion.source_versions[old.id],old.row_version);assert.equal(suggestion.automatically_persisted,false);assert.equal(suggestion.needs_review,true);assert.equal(suggestion.evidence_state,'Unassessed');assert.ok(!JSON.stringify(suggestion.source_ids).includes('proposal-'));assert.ok(fs.readdirSync(x.state).some(n=>n.endsWith('.stdout')));assert.ok(fs.readdirSync(x.state).some(n=>n.endsWith('.stderr')));assert.deepEqual(x.p.status().permissions,FLAGS);}finally{await x.close();}
});

test('Malformed model spans stop the whole analysis before a single memory or relation is written',async()=>{
 const x=fixture('invalid');try{const token=await preview(x),before=fs.readFileSync(x.database);await x.p.start(token,{engine:'local_model',modelApproved:true});await x.p.waitForIdle();const s=await idle(x);assert.equal(s.phase,'failed');assert.equal(s.last_error,'MODEL_SOURCE_SPAN_INVALID');assert.equal(s.counts.saved,0);assert.deepEqual(fs.readFileSync(x.database),before);assert.equal((await rows(x)).nodes.length,0);assert.equal(x.calls(),1);assert.ok(Object.values(s.agents).every(a=>a.phase!=='running'),'A terminal failure must not leave modules reporting running');assert.deepEqual(x.p.status().permissions,FLAGS);}finally{await x.close();}
});

test('Pausing model analysis cannot later resume as rules or bypass a new model approval',async()=>{
 const x=fixture('hang');try{const token=await preview(x),before=fs.readFileSync(x.database);await x.p.start(token,{engine:'local_model',modelApproved:true});for(let i=0;i<300&&!x.calls();i++)await new Promise(r=>setTimeout(r,5));assert.equal(x.calls(),1);await x.p.pause();await x.p.waitForIdle();const s=await idle(x);assert.equal(s.phase,'paused');assert.equal(s.requested_engine,'local_model');assert.equal(s.counts.saved,0);const resumed=await x.p.resume();assert.equal(resumed.ok,false,'A cancelled analysis requires explicit new review, not rules fallback');assert.equal(x.calls(),1);assert.deepEqual(fs.readFileSync(x.database),before);assert.equal((await rows(x)).nodes.length,0);}finally{await x.close();}
});

test('Changing a selected source during protocol analysis prevents all writes from the stale source snapshot',async()=>{
 const x=fixture('delay');try{const token=await preview(x),before=fs.readFileSync(x.database);await x.p.start(token,{engine:'local_model',modelApproved:true});for(let i=0;i<300&&!x.calls();i++)await new Promise(r=>setTimeout(r,5));assert.equal(x.calls(),1);fs.appendFileSync(x.source,'\n\nA separately changed source.');await x.p.waitForIdle();const s=await idle(x);assert.equal(s.phase,'failed');assert.equal(s.last_error,'PIPELINE_SOURCE_CHANGED');assert.equal(s.counts.saved,0);assert.deepEqual(fs.readFileSync(x.database),before);assert.equal((await rows(x)).nodes.length,0);}finally{await x.close();}
});

test('Direct task projection never invents endpoint Memory IDs and keeps classification changes as review proposals',()=>{
 const version='a'.repeat(64),node={id:'star-000000000001',row_version:version,title:'Saved fact',content:'Source content',source:'synthetic://tasks/source',galaxy:'Synthetic',kind:'fact',tags:'["topic:Original"]',status:'draft'};
 const next=Tasks.classificationSuggestion(node,{kind:'decision',project:'Synthetic',tags:['topic:New']});assert.equal(next.needs_review,true);assert.equal(next.automatically_persisted,false);assert.equal(next.action.memory_id,node.id);assert.equal(next.source_versions[node.id],version);
 const rel=Tasks.modelRelationshipSuggestions([{from_ref:'missing',to_ref:node.id,relation:'related',reason:'No real endpoint',evidence:[]}],[],{nodes:[node],links:[]});assert.deepEqual(rel,[]);
});

test('RC4: a provider classification cannot redirect a selected import project',async()=>{
 const x=fixture('valid');
 try{
  const token=await preview(x);
  const started=await x.p.start(token,{engine:'local_model',modelApproved:true});
  assert.ok(started.ok,started.code);
  await x.p.waitForIdle();
  assert.deepEqual((await rows(x)).nodes.map(n=>n.galaxy),Array(2).fill('Selected synthetic project'));
 }finally{await x.close();}
});
