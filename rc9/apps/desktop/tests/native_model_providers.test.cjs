'use strict';
// HTTP servers below are protocol fixtures, not installed generative models.
// These tests verify transport, consent and validation, not AI quality.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {createNativeModelProviders,consentFor}=require('../native_model_providers.cjs');
const {FORMATS}=require('../local_model_adapter.cjs');
const node={id:'star-123456789abc',row_version:'a'.repeat(64),title:'Synthetic decision',content:'Decision: retain the blue archive.',source:'synthetic:local10-provider-test',kind:'decision',tags:[],galaxy:'synthetic-local10',status:'draft'};
async function fixture(t,handler){const calls=[];const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;let body;try{body=raw?JSON.parse(raw):null;}catch{}calls.push({url:req.url,body});handler(req,res,body);});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));return {origin:'http://127.0.0.1:'+server.address().port,calls};}
const answer=(res,value)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const proposalFor=q=>({request_digest:q.request_digest,proposals:[{memory_id:node.id,row_version:node.row_version,classification:{kind:'decision',domain:'Archives',topic:'Retention',summary:'Keep the blue archive.',decisions:['retain the blue archive']},evidence:[{memory_id:node.id,row_version:node.row_version,excerpt:'retain the blue archive'}],relations:[]}]});
test('discovery lists only advertised models; explicit selection and consent precede model POST',async t=>{
 const f=await fixture(t,(req,res,body)=>{if(req.url==='/api/tags')answer(res,{models:[{name:'fixture-model:1',digest:'fixture-digest'}]});else if(req.url==='/v1/models')answer(res,{data:[]});else answer(res,{message:{content:JSON.stringify(proposalFor(JSON.parse(body.messages[1].content)))}});});
 const a=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>a.shutdown());
 assert.equal(a.status().configured,false);const d=await a.discover();assert.equal(d.runtimes[0].available,true);assert.equal(d.runtimes[1].reason,'NO_INSTALLED_MODELS');
 assert.equal(a.select({runtime:'ollama',model:'invented'}).ok,false);assert.equal(a.select({runtime:'ollama',model:'fixture-model:1'}).ok,true);
 assert.equal((await a.classifyMemories([node])).code,'MODEL_APPROVAL_REQUIRED');assert.equal(f.calls.filter(c=>c.url==='/api/chat').length,0);
 const result=await a.classifyMemories([node],{approved:true});assert.equal(result.ok,true);assert.equal(result.proposals[0].analyzer.model,'fixture-model:1');assert.equal(result.proposals[0].analyzer.engine,'local_model');assert.equal(result.proposals[0].evidence[0].excerpt,'retain the blue archive');assert.equal(f.calls.at(-1).body.stream,false);
});
test('loopback only endpoints and redirects cannot forward memory data',async t=>{
 assert.throws(()=>createNativeModelProviders({endpoints:{ollama:'https://example.com'}}),/LOCAL_LOOPBACK/);
 assert.throws(()=>createNativeModelProviders({endpoints:{ollama:'http://127.0.0.1:11434/elsewhere'}}),/LOCAL_LOOPBACK/);
 const f=await fixture(t,(_req,res)=>{res.writeHead(302,{Location:'https://example.com'});res.end();});const a=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>a.shutdown());
 const d=await a.discover();assert.equal(d.runtimes[0].reason,'LOCAL_REDIRECT_REJECTED');assert.equal(a.status().configured,false);
});
test('OpenAI compatible llama.cpp and MLX adapters use actual selected id and reject fabricated evidence',async t=>{
 const f=await fixture(t,(req,res,body)=>{if(req.url==='/v1/models')answer(res,{data:[{id:'fixture.gguf',created:1}]});else if(req.url==='/api/tags')answer(res,{models:[]});else {const q=JSON.parse(body.messages[1].content),p=proposalFor(q);p.proposals[0].evidence[0].excerpt='invented quote';answer(res,{choices:[{message:{content:JSON.stringify(p)}}]});}});
 const a=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>a.shutdown());await a.discover();
 for(const runtime of ['llamacpp','mlx']){assert.equal(a.select({runtime,model:'fixture.gguf'}).ok,true);assert.equal((await a.classifyMemories([node],{approved:true})).code,'MODEL_EVIDENCE_INVALID');assert.equal(f.calls.at(-1).url,'/v1/chat/completions');assert.equal(f.calls.at(-1).body.model,'fixture.gguf');}
});
test('cancel/timeout has bounded response and does not downgrade to rules',async t=>{
 const f=await fixture(t,(req,res)=>{if(req.url==='/api/tags')answer(res,{models:[{name:'fixture-model:1'}]});else if(req.url==='/v1/models')answer(res,{data:[]});});
 const a=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin},timeoutMs:35});t.after(()=>a.shutdown());await a.discover();a.select({runtime:'ollama',model:'fixture-model:1'});
 assert.equal((await a.classifyMemories([node],{approved:true})).code,'MODEL_TIMEOUT');assert.equal(a.status().mode,'local_model');assert.equal(a.status().phase,'failed');
 const signal=new AbortController();signal.abort();assert.equal((await a.classifyMemories([node],{approved:true,signal:signal.signal})).code,'MODEL_CANCELLED');
});
test('legacy source pipeline request uses same validated extraction protocol and consent fingerprint',async t=>{
 const f=await fixture(t,(req,res,body)=>{if(req.url==='/api/tags')answer(res,{models:[{name:'fixture-model:1'}]});else if(req.url==='/v1/models')answer(res,{data:[]});else {const q=JSON.parse(body.messages[1].content);answer(res,{message:{content:JSON.stringify({format:FORMATS.response,request_digest:q.request_digest,extractions:[],classifications:[],relationships:[]})}});}});
 const a=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>a.shutdown());await a.discover();a.select({runtime:'ollama',model:'fixture-model:1'});const request={format:FORMATS.request,tasks:['classify'],sources:[],memories:[node]};
 assert.equal((await a.analyze(request)).code,'MODEL_APPROVAL_REQUIRED');assert.equal((await a.analyze(request,{consent:consentFor(request,a.status())})).ok,true);
});
test('shared Core limits reject reserved tags and relations lacking target evidence before submission',async t=>{
 let mode='reserved';const target={...node,id:'star-fedcba987654',content:'The silver archive depends on the blue archive.'};
 const f=await fixture(t,(req,res,body)=>{if(req.url==='/api/tags')answer(res,{models:[{name:'fixture-model:1'}]});else if(req.url==='/v1/models')answer(res,{data:[]});else {const q=JSON.parse(body.messages[1].content),p=proposalFor(q);if(mode==='reserved')p.proposals[0].classification.tags=['classification:manual'];if(mode==='too_many')p.proposals[0].classification.tags=Array.from({length:16},(_,i)=>'tag'+i);if(mode==='relation')p.proposals[0].relations=[{to_id:target.id,to_row_version:target.row_version,relation:'related'}];answer(res,{message:{content:JSON.stringify(p)}});}});
 const a=createNativeModelProviders({endpoints:{ollama:f.origin,llamacpp:f.origin,mlx:f.origin}});t.after(()=>a.shutdown());await a.discover();a.select({runtime:'ollama',model:'fixture-model:1'});
 assert.equal((await a.classifyMemories([node,target],{approved:true})).code,'MODEL_CLASSIFICATION_INVALID');mode='too_many';assert.equal((await a.classifyMemories([node,target],{approved:true})).code,'MODEL_CLASSIFICATION_INVALID');mode='relation';assert.equal((await a.classifyMemories([node,target],{approved:true})).code,'MODEL_RELATION_TARGET_EVIDENCE_REQUIRED');
});
