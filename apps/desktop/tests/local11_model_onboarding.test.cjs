'use strict';
// These HTTP services are protocol fixtures. They are not installed AI models
// and no test result here is a real-model semantic acceptance claim.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {createNativeModelProviders,consentFor}=require('../native_model_providers.cjs');
const {inventoryLocalModels}=require('../local_model_inventory.cjs');
const {FORMATS}=require('../local_model_adapter.cjs');
function temporary(t){const p=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-model-onboarding-fixture-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
async function fixture(t,handler){const calls=[];const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;const body=raw?JSON.parse(raw):null;calls.push({url:req.url,body});handler(req,res,body);});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));return {origin:'http://127.0.0.1:'+server.address().port,calls};}
const reply=(res,v)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};
const memory={id:'star-abcdef123456',row_version:'a'.repeat(64),title:'Synthetic archive decision',content:'Retain the amber archive.',source:'synthetic:local11-onboarding',kind:'decision',tags:[],galaxy:'Synthetic',status:'draft'};

test('metadata inventory distinguishes BERT cache from usable generation and never launches discovered executables',t=>{
 const home=temporary(t),bin=path.join(home,'bin');fs.mkdirSync(bin);const sentinel=path.join(home,'runner-was-started');fs.writeFileSync(path.join(bin,'ollama'),'#!/bin/sh\ntouch '+sentinel+'\n',{mode:0o700});
 const cache=path.join(home,'.cache/huggingface/hub/models--bert-base-cased/snapshots/v1');fs.mkdirSync(cache,{recursive:true});fs.writeFileSync(path.join(cache,'config.json'),JSON.stringify({architectures:['BertForQuestionAnswering'],model_type:'bert'}));
 const inventory=inventoryLocalModels({home,pathEntries:[bin],applicationsRoot:path.join(home,'Applications'),runtimes:[]});
 assert.equal(inventory.runners.find(r=>r.id==='ollama').installed,true);assert.equal(inventory.models[0].kind,'embedding_or_qa');assert.equal(inventory.models[0].usable,false);assert.equal(inventory.ready,false);assert.equal(inventory.processes_started,false);assert.equal(inventory.downloads_started,false);assert.equal(fs.existsSync(sentinel),false);
 assert.equal(inventory.next_steps.some(s=>s.runtime==='custom'),true);
});

test('custom compatible loopback services discover exact model IDs, exclude embeddings and bind simple memory refs to Core versions',async t=>{
 const f=await fixture(t,(req,res,body)=>{if(req.url==='/v1/models')return reply(res,{data:[{id:'text-embedding-fixture'},{id:'synthetic-chat-fixture'}]});if(req.url==='/api/tags')return reply(res,{models:[]});const q=JSON.parse(body.messages[1].content);assert.equal(q.request.memories[0].ref,'memory-1');reply(res,{choices:[{message:{content:JSON.stringify({proposals:[{memory_ref:'memory-1',classification:{kind:'decision',topic:'Archives'},evidence:[{memory_ref:'memory-1',excerpt:'amber archive'}],relations:[]}]})}}]});});
 const p=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>p.shutdown());
 assert.equal(p.configureRuntime({id:'custom',endpoint:'http://external.invalid:9090'}).code,'LOCAL_LOOPBACK_ENDPOINT_REQUIRED');
 assert.equal(p.configureRuntime({id:'custom',endpoint:f.origin,label:'My trusted local runner'}).ok,true);await p.discover();
 assert.equal(p.select({runtime:'custom',model:'text-embedding-fixture'}).code,'GENERATIVE_MODEL_REQUIRED');assert.equal(p.select({runtime:'custom',model:'synthetic-chat-fixture'}).ok,true);
 const result=await p.classifyMemories([memory],{approved:true});assert.equal(result.ok,true);assert.equal(result.proposals[0].row_version,memory.row_version);assert.equal(result.proposals[0].analyzer.name,'My trusted local runner');assert.equal(result.proposals[0].evidence[0].memory_id,memory.id);assert.equal(f.calls.at(-1).url,'/v1/chat/completions');
});

test('source quote protocol yields validated extraction classifications and relation evidence without asking the model for offsets or hashes',async t=>{
 const source={id:'long-pipeline-source-reference',sha256:require('node:crypto').createHash('sha256').update('Old policy: keep JSON. New policy: use SQLite.').digest('hex'),text:'Old policy: keep JSON. New policy: use SQLite.',source:'synthetic:local11-source'};
 const f=await fixture(t,(req,res,body)=>{if(req.url==='/api/tags')return reply(res,{models:[{name:'synthetic-source-fixture'}]});if(req.url==='/v1/models')return reply(res,{data:[]});const q=JSON.parse(body.messages[1].content);assert.equal(q.request.sources[0].ref,'source-1');reply(res,{message:{content:JSON.stringify({format:'cosmos-source-analysis-v1',memories:[{ref:'old',source_ref:'source-1',quote:'Old policy: keep JSON.',title:'Prior storage',kind:'decision',classification:{domain:'Software',topic:'Storage'}},{ref:'new',source_ref:'source-1',quote:'New policy: use SQLite.',title:'Current storage',kind:'decision',classification:{domain:'Software',topic:'Storage'}}],classifications:[],relations:[{from_ref:'new',to_ref:'old',relation:'supersedes',reason:'Synthetic source explicitly identifies old and new policies.',evidence:[{source_ref:'source-1',quote:'Old policy: keep JSON.'},{source_ref:'source-1',quote:'New policy: use SQLite.'}]}]})}});});
 const p=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>p.shutdown());await p.discover();p.select({runtime:'ollama',model:'synthetic-source-fixture'});
 const request={format:FORMATS.request,tasks:['extract','classify','relate'],sources:[source],memories:[]};const result=await p.analyze(request,{consent:consentFor(request,p.status())});assert.equal(result.ok,true);assert.equal(result.proposals.extractions.length,2);assert.deepEqual(result.proposals.extractions[0].classification.topics,['Storage']);assert.equal(result.proposals.extractions[1].start,23);assert.equal(result.proposals.relationships[0].from_ref,'new');assert.equal(result.proposals.relationships[0].to_ref,'old');assert.equal(result.proposals.relationships[0].evidence[1].source_id,source.id);
});

test('ambiguous or fabricated source quote stops the batch without a guessed span or rule fallback',async t=>{
 const source={id:'repeat',sha256:require('node:crypto').createHash('sha256').update('amber amber').digest('hex'),text:'amber amber',source:'synthetic:ambiguous'};
 const f=await fixture(t,(req,res)=>{if(req.url==='/api/tags')return reply(res,{models:[{name:'synthetic-fixture'}]});if(req.url==='/v1/models')return reply(res,{data:[]});reply(res,{message:{content:JSON.stringify({format:'cosmos-source-analysis-v1',memories:[{ref:'m1',source_ref:'source-1',quote:'amber',title:'Ambiguous',kind:'fact',classification:{}}],classifications:[],relations:[]})}});});
 const p=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>p.shutdown());await p.discover();p.select({runtime:'ollama',model:'synthetic-fixture'});const request={format:FORMATS.request,tasks:['extract'],sources:[source],memories:[]};const result=await p.analyze(request,{consent:consentFor(request,p.status())});assert.equal(result.ok,false);assert.equal(result.code,'MODEL_SOURCE_QUOTE_AMBIGUOUS');assert.equal(result.proposals,undefined);assert.equal(p.status().phase,'failed');
});

test('inventory never promotes an advertised embedding-only service to a model ready for memory organization',async t=>{
 const home=temporary(t),f=await fixture(t,(req,res)=>req.url==='/api/tags'?reply(res,{models:[{name:'nomic-embed-text',details:{family:'bert'}}]}):reply(res,{data:[{id:'bge-m3'}]}));
 const p=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin},inventoryOptions:{home,pathEntries:[],applicationsRoot:path.join(home,'Applications')}});t.after(()=>p.shutdown());const inventory=await p.inventory();assert.equal(inventory.ready,false);assert.equal(inventory.runtimes.every(r=>r.reason==='NO_GENERATIVE_MODELS'),true);assert.equal(f.calls.some(c=>c.url.includes('chat')),false);assert.equal(inventory.models.every(m=>!m.usable),true);
});
