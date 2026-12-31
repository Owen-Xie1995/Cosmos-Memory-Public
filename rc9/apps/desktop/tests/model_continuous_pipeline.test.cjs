'use strict';
// Synthetic bridge/provider fixtures test queue coordination; no actual AI is
// run or claimed by this file. Core persistence has separate integration tests.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createKnowledgePipeline}=require('../knowledge_pipeline.cjs');
function setup(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-local10-pipeline-')));fs.chmodSync(root,0o700);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const folder=path.join(root,'sources');fs.mkdirSync(folder,{mode:0o700});const source=path.join(folder,'decisions.txt');fs.writeFileSync(source,'Decision: keep the blue archive.');
 const nodes=[],proposals=[],pending=new Map();let writes=0,calls=0,version='fixture-v1',shouldFail=false;
 const snapshot=()=>({nodes:JSON.parse(JSON.stringify(nodes)),links:[]});
 const bridge={refresh:async()=>({ok:true,state:snapshot()}),preview:async op=>{const previewId='p'+writes;pending.set(previewId,op);return {ok:true,previewId};},commit:async({previewId})=>{const op=pending.get(previewId),id='star-'+(++writes).toString(16).padStart(12,'0');const n={id,content:op.content,title:op.title,source:op.source,galaxy:op.galaxy,kind:op.kind,tags:op.tags,status:'draft',row_version:String(writes).repeat(64).slice(0,64)};nodes.push(n);return {ok:true,last_write:{action:'add',memory_id:id,status:'draft'},state:snapshot()};}};
 const modelAdapter={status:()=>({configured:true,provider_digest:version,provider:{id:'fixture',model:'protocol-fixture-not-ai',version,kind:'synthetic_protocol_fixture'}}),analyze:async input=>{calls++;if(shouldFail)return {ok:false,code:'MODEL_TIMEOUT',model_used:false};return {ok:true,model_used:true,proposals:{extractions:input.sources.map((s,i)=>({id:'e'+i,source_id:s.id,start:0,end:s.text.length,content:s.text,title:s.text,kind:'decision',classification:{domains:['Archives'],topics:['Retention'],subtopics:[]}})),relationships:[]}};},shutdown:async()=>{}};
 const state=path.join(root,'state');fs.mkdirSync(state,{mode:0o700});
 const pipeline=createKnowledgePipeline({bridge,modelAdapter,stateDirectory:state,scanIntervalMs:60000,recordClassification:async entry=>{proposals.push(entry);return {ok:true,code:'PROPOSALS_SAVED'};}});t.after(()=>pipeline.shutdown());
 return {pipeline,source,folder,nodes,proposals,get calls(){return calls;},set version(v){version=v;},set fail(v){shouldFail=v;}};
}
async function start(f,extra={}){const p=await f.pipeline.preview({folder:f.folder,project:'synthetic-local10'});assert.equal(p.ok,true);return f.pipeline.start(p.preview.token,{engine:'local_model',modelApproved:true,automatic:true,continuousModelApproved:true,...extra});}
test('continuous selected folder requires explicit ongoing model approval',async t=>{const f=setup(t);assert.equal((await start(f,{continuousModelApproved:false})).code,'MODEL_CONTINUOUS_SOURCE_APPROVAL_REQUIRED');assert.equal(f.calls,0);});
test('continued source analysis is bounded, preserves prior memories, records common proposals and skips unchanged source',async t=>{
 const f=setup(t);assert.equal((await start(f)).ok,true);await f.pipeline.waitForIdle();assert.equal(f.calls,1);assert.equal(f.nodes.length,1);assert.equal(f.proposals.length,1);
 assert.equal(f.proposals[0].proposal.memory_id,f.nodes[0].id);assert.equal(f.proposals[0].proposal.classification.domain,'Archives');assert.equal(f.proposals[0].proposal.evidence[0].excerpt,f.nodes[0].content);
 await f.pipeline.scanNow();await f.pipeline.waitForIdle();assert.equal(f.calls,1);
 fs.appendFileSync(f.source,'\n\nDecision: retain the silver archive.');await f.pipeline.scanNow();await f.pipeline.waitForIdle();assert.equal(f.calls,2);assert.equal(f.nodes.length,2);assert.equal(f.pipeline.status().pipeline.counts.saved,2);
 await f.pipeline.scanNow();await f.pipeline.waitForIdle();assert.equal(f.calls,2);
});
test('changing selected provider stops continuous analysis without a rule fallback',async t=>{const f=setup(t);await start(f);await f.pipeline.waitForIdle();f.version='fixture-v2';fs.appendFileSync(f.source,'\n\nDecision: change model.');const r=await f.pipeline.scanNow();assert.equal(r.code,'MODEL_CONTINUOUS_PROVIDER_CHANGED');assert.equal(f.pipeline.status().pipeline.automatic,false);assert.equal(f.calls,1);assert.equal(f.nodes.length,1);});
test('model failure stops the watch and is never automatically retried',async t=>{const f=setup(t);await start(f);await f.pipeline.waitForIdle();f.fail=true;fs.appendFileSync(f.source,'\n\nDecision: do not guess.');await f.pipeline.scanNow();await f.pipeline.waitForIdle();assert.equal(f.calls,2);assert.equal(f.pipeline.status().pipeline.last_error,'MODEL_TIMEOUT');assert.equal(f.pipeline.status().pipeline.automatic,false);await f.pipeline.scanNow();assert.equal(f.calls,2);assert.equal(f.nodes.length,1);});
