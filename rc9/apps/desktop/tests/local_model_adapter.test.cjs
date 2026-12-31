'use strict';
// This helper protocol is a deterministic subprocess fixture, NOT a model.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createLocalModelAdapter,requestDigest,providerDigest,FORMATS,FLAGS}=require('../local_model_adapter.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(mode='valid'){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-model-protocol-'))),script=path.join(root,'provider.cjs'),marker=path.join(root,'calls');fs.chmodSync(root,0o700);
 fs.writeFileSync(script,`'use strict';const fs=require('node:fs');let chunks=[];process.stdin.on('data',x=>chunks.push(x));process.stdin.on('end',()=>{fs.appendFileSync(process.argv[3],'called\\n');const v=JSON.parse(Buffer.concat(chunks).toString('utf8')),r=v.request,s=r.sources[0],m=process.argv[2];if(m==='hang'){setInterval(()=>{},1000);return;}if(m==='stdout'){process.stdout.write('x'.repeat(32768));return;}if(m==='stderr'){process.stderr.write('x'.repeat(32768));return;}if(m==='badutf8'){process.stdout.write(Buffer.from([255,254]));return;}if(m==='exit'){process.exitCode=7;return;}const labels={domains:['軟體工程'],topics:['版本決策','來源治理'],subtopics:['發布信標']};const out={format:'cosmos-local-analysis-response-v1',request_digest:v.request_digest,extractions:r.tasks.includes('extract')?[{id:'proposal-current',source_id:s.id,start:0,end:s.text.length,content:s.text,title:'Model proposal / 合成協定',kind:'decision',classification:labels}]:[],classifications:r.tasks.includes('classify')&&r.memories.length?[{memory_id:r.memories[0].id,row_version:r.memories[0].row_version,kind:'decision',classification:labels}]:[],relationships:r.tasks.includes('relate')?[{from_ref:'proposal-current',to_ref:r.memories[0].id,relation:'supersedes',reason:'Source text proposes replacing the prior decision; human review required.',evidence:[{source_id:s.id,start:0,end:s.text.length,quote:s.text}]}]:[]};if(m==='invented-source')out.extractions[0].source_id='not-provided';if(m==='wrong-span')out.extractions[0].content='fabricated';if(m==='authority')out.adoption_allowed=true;if(m==='wrong-version')out.classifications[0].row_version='f'.repeat(64);if(m==='invented-memory')out.relationships[0].to_ref='star-ffffffffffff';if(m==='duplicate')out.extractions.push(out.extractions[0]);process.stdout.write(JSON.stringify(out)+'\\n');});`,{mode:0o600});
 const exe=fs.realpathSync(process.execPath),provider={format:FORMATS.provider,id:'synthetic-provider',model:'protocol-only-not-ai',version:'1',kind:'synthetic_protocol_fixture',executable:exe,executable_sha256:hash(fs.readFileSync(exe)),argv:[script,mode,marker],resources:[{path:script,sha256:hash(fs.readFileSync(script))}],cwd:root};
 const body='決策：🚀 新版使用琥珀色信標，取代舊版藍色信標。';
 const request={format:FORMATS.request,tasks:['extract','classify','relate'],sources:[{id:'source-one',sha256:hash(Buffer.from(body)),text:body,source:'synthetic://local-model/source#part=1'}],memories:[{id:'star-000000000001',row_version:'a'.repeat(64),title:'Prior decision',content:'舊版使用藍色信標。',source:'synthetic://local-model/r1',kind:'decision',tags:['classification:manual','topic:使用者主題'],galaxy:'Synthetic project',status:'confirmed'}]};
 const consent=()=>({format:FORMATS.consent,approved:true,provider_id:provider.id,provider_digest:providerDigest(provider),model:provider.model,model_version:provider.version,request_digest:requestDigest(request),purpose:'selected_source_memory_analysis',approved_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString()});
 return {root,script,marker,provider,request,consent,calls:()=>fs.existsSync(marker)?fs.readFileSync(marker,'utf8').trim().split('\n').length:0,close:()=>fs.rmSync(root,{recursive:true,force:true})};
}

test('An unconfigured adapter remains explicit rules mode and cannot start a process',async()=>{
 const adapter=createLocalModelAdapter();assert.equal(adapter.status().mode,'rules');assert.equal(adapter.status().phase,'not_configured');const r=await adapter.analyze({});assert.equal(r.code,'MODEL_NOT_CONFIGURED');assert.deepEqual(r.permissions,FLAGS);assert.equal(r.model_used,false);await adapter.shutdown();
});

test('Exact selected data yields source-bound Draft extraction, classifications and unsaved directed relationships through a real stdio subprocess',async()=>{
 const x=fixture(),events=[];const a=createLocalModelAdapter({provider:x.provider,authorize:async()=>true,onState:s=>events.push(s.phase)});
 try{const r=await a.analyze(x.request,{consent:x.consent()});assert.equal(r.ok,true,r.code);assert.equal(r.code,'PROTOCOL_SIMULATION_PROPOSALS_READY');assert.equal(r.model_used,false);assert.equal(x.calls(),1);assert.equal(r.proposals.extractions[0].content,x.request.sources[0].text);assert.equal(r.proposals.extractions[0].status,'draft');assert.equal(r.proposals.extractions[0].evidence_state,'Unassessed');assert.equal(r.proposals.extractions[0].source,x.request.sources[0].source);assert.deepEqual(r.proposals.classifications[0].classification.topics,['版本決策','來源治理']);assert.equal(r.proposals.classifications[0].automatically_persisted,false);const edge=r.proposals.relationships[0];assert.equal(edge.from_ref,'proposal-current');assert.equal(edge.to_ref,x.request.memories[0].id);assert.equal(edge.relation,'supersedes');assert.equal(edge.needs_review,true);assert.equal(edge.automatically_persisted,false);assert.equal(r.process.reaped,true);assert.equal(r.process.exit_code,0);assert.equal(r.process.stderr_bytes,0);assert.equal(r.capture.stderr.length,0);assert.equal(hash(r.capture.stdout),r.process.stdout_sha256);assert.equal(r.process.stdout_bytes,r.capture.stdout.length);assert.deepEqual(r.permissions,FLAGS);assert.deepEqual(events,['awaiting_approval','running','completed']);assert.equal(a.status().mode,'protocol_simulation');assert.equal(a.status().phase,'completed');assert.equal(a.status().model_used,false);
 }finally{await a.shutdown();x.close();}
});

test('No consent, wrong request/provider bindings, expired consent and independent controller refusal all stop before process execution',async()=>{
 const x=fixture(),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>true});try{
  for(const consent of [undefined,{...x.consent(),request_digest:'f'.repeat(64)},{...x.consent(),provider_digest:'f'.repeat(64)},{...x.consent(),expires_at:new Date(Date.now()-200).toISOString()}]){const r=await a.analyze(x.request,{consent});assert.equal(r.ok,false);assert.equal(r.code,'MODEL_APPROVAL_REQUIRED');}
  const refused=createLocalModelAdapter({provider:x.provider});assert.equal((await refused.analyze(x.request,{consent:x.consent()})).code,'MODEL_APPROVAL_REQUIRED');assert.equal(x.calls(),0);await refused.shutdown();
 }finally{await a.shutdown();x.close();}
});

test('Provider resource pinning and source digests are checked again immediately before the one execution',async()=>{
 const x=fixture(),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>true});try{
  const changed=JSON.parse(JSON.stringify(x.request));changed.sources[0].text+=' changed';assert.equal((await a.analyze(changed,{consent:x.consent()})).code,'MODEL_SOURCE_INVALID');fs.appendFileSync(x.script,'\n// changed');assert.equal((await a.analyze(x.request,{consent:x.consent()})).code,'MODEL_PROVIDER_FILE_CHANGED');assert.equal(x.calls(),0);
 }finally{await a.shutdown();x.close();}
});

test('Invented sources, changed quotes, authority fields, stale row versions and foreign endpoints reject the whole result',async()=>{
 for(const mode of ['invented-source','wrong-span','authority','wrong-version','invented-memory','duplicate']){const x=fixture(mode),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>true});try{const r=await a.analyze(x.request,{consent:x.consent()});assert.equal(r.ok,false,mode);assert.equal(r.proposals,undefined);assert.equal(x.calls(),1);assert.equal(r.process.reaped,true);assert.equal(r.model_used,false);assert.deepEqual(r.permissions,FLAGS);}finally{await a.shutdown();x.close();}}
});

test('Timeout, stdout/stderr overflow, invalid UTF8 and nonzero exit preserve actual capture receipts and never return partial success',async()=>{
 const expected={hang:'MODEL_TIMEOUT',stdout:'MODEL_STDOUT_LIMIT',stderr:'MODEL_STDERR_LIMIT',badutf8:'MODEL_RESPONSE_INVALID',exit:'MODEL_PROCESS_FAILED'};
 for(const mode of Object.keys(expected)){const x=fixture(mode),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>true,limits:{timeoutMs:mode==='hang'?150:30000,stdoutBytes:mode==='stdout'?1000:262144,stderrBytes:mode==='stderr'?1000:16384}});try{const r=await a.analyze(x.request,{consent:x.consent()});assert.equal(r.ok,false,mode);assert.equal(r.code,expected[mode]);assert.equal(r.proposals,undefined);assert.equal(r.process.reaped,true);assert.equal(x.calls(),1);assert.equal(r.model_used,false);if(mode==='stdout')assert.ok(r.process.stdout_bytes>1000);if(mode==='stderr')assert.ok(r.process.stderr_bytes>1000);}finally{await a.shutdown();x.close();}}
});

test('Cancellation before dispatch has no side effects; active cancellation reaps the subprocess without retry',async()=>{
 const x=fixture('hang'),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>true});try{const pre=new AbortController();pre.abort();assert.equal((await a.analyze(x.request,{consent:x.consent(),signal:pre.signal})).code,'MODEL_CANCELLED');assert.equal(x.calls(),0);const controller=new AbortController(),pending=a.analyze(x.request,{consent:x.consent(),signal:controller.signal});for(let i=0;i<100&&!x.calls();i++)await new Promise(r=>setTimeout(r,5));controller.abort();const r=await pending;assert.equal(r.code,'MODEL_CANCELLED');assert.equal(r.process.reaped,true);assert.equal(x.calls(),1);assert.equal(a.status().phase,'cancelled');}finally{await a.shutdown();x.close();}
});

test('Concurrent calls cannot race the asynchronous approval boundary into two provider invocations',async()=>{
 const x=fixture();let release;const gate=new Promise(r=>release=r),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>{await gate;return true;}});try{const first=a.analyze(x.request,{consent:x.consent()});const second=await a.analyze(x.request,{consent:x.consent()});assert.equal(second.code,'MODEL_BUSY');assert.equal(x.calls(),0);release();assert.equal((await first).ok,true);assert.equal(x.calls(),1);}finally{release?.();await a.shutdown();x.close();}
});

test('Source data and approval callback mutations cannot change the reviewed immutable input',async()=>{
 const x=fixture(),original=x.request.sources[0].text;let release;const gate=new Promise(r=>release=r);
 const a=createLocalModelAdapter({provider:x.provider,authorize:async({request})=>{request.sources[0].text='callback modification';await gate;return true;}});
 try{const pending=a.analyze(x.request,{consent:x.consent()});x.request.sources[0].text='caller modification';release();const r=await pending;assert.equal(r.ok,true,r.code);assert.equal(r.proposals.extractions[0].content,original);assert.equal(r.process.request_digest,r.proposals.request_digest);assert.equal(x.calls(),1);}finally{release?.();await a.shutdown();x.close();}
});

test('Approval expiry during asynchronous confirmation and shutdown before dispatch stop without invoking a provider',async()=>{
 const x=fixture();let release;const gate=new Promise(r=>release=r),a=createLocalModelAdapter({provider:x.provider,authorize:async()=>{await gate;return true;}});
 try{const pending=a.analyze(x.request,{consent:x.consent()});await a.shutdown();release();assert.equal((await pending).code,'MODEL_CANCELLED');assert.equal(x.calls(),0);assert.equal((await a.analyze(x.request,{consent:x.consent()})).code,'MODEL_ADAPTER_CLOSED');
  const b=createLocalModelAdapter({provider:x.provider,authorize:async()=>{await new Promise(r=>setTimeout(r,150));return true;}});const consent={...x.consent(),expires_at:new Date(Date.now()+100).toISOString()};const r=await b.analyze(x.request,{consent});assert.equal(r.code,'MODEL_APPROVAL_EXPIRED');assert.equal(x.calls(),0);await b.shutdown();
 }finally{release?.();await a.shutdown();x.close();}
});
