'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const knowledgeURL='data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer/knowledge_suggestions.js'),'utf8')).toString('base64');
const source=fs.readFileSync(path.join(__dirname,'../renderer/workbench.js'),'utf8').replace("'./knowledge_suggestions.js'",JSON.stringify(knowledgeURL));
const moduleURL='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const a={id:'star-000000000001',row_version:'a'.repeat(64),galaxy:'Synthetic A',status:'draft'},b={id:'star-000000000002',row_version:'b'.repeat(64),galaxy:'Synthetic A',status:'draft'};
const proposal=(relation='supports')=>({id:'proposal-'+relation,type:relation,status:'suggested',source_ids:[a.id,b.id],source_versions:{[a.id]:a.row_version,[b.id]:b.row_version},action:{kind:'relate',from_id:a.id,to_id:b.id,relation}});
test('Pipeline proposals preserve all five types as review-only and never require fact confirmation',async()=>{
 const {pendingPipelineSuggestions}=await import(moduleURL),types=['supports','depends_on','contradicts','supersedes','related'],input=types.map(proposal),before=JSON.stringify(input);
 const out=pendingPipelineSuggestions(input,[a,b]);assert.deepEqual(out.map(s=>s.action.relation),types);assert.ok(out.every(s=>s.needs_review&&s.pipeline&&s.automatically_persisted===false));assert.equal(JSON.stringify(input),before);
});
test('Expired, foreign, incomplete, reversed and already saved proposals are excluded',async()=>{
 const {pendingPipelineSuggestions}=await import(moduleURL),valid=proposal();
 for(const value of [{...valid,source_versions:{}},{...valid,source_ids:[a.id,'star-unknown']},{...valid,action:{...valid.action,from_id:b.id,to_id:a.id}},{...valid,action:{...valid.action,relation:'execute'}}])assert.deepEqual(pendingPipelineSuggestions([value],[a,b]),[]);
 assert.deepEqual(pendingPipelineSuggestions([valid],[a,b],[],'Other project'),[]);
 assert.deepEqual(pendingPipelineSuggestions([valid],[a,b],[{from_id:a.id,to_id:b.id,relation:'supports'}]),[]);
 assert.equal(pendingPipelineSuggestions([valid,{...valid,id:'second-id'}],[a,b]).length,1);
});

test('Classification proposals bind one real current row and never become an implicit save',async()=>{const {pendingClassifications}=await import(moduleURL),s={id:'classify-one',type:'classification',memory_id:a.id,source_ids:[a.id],source_versions:{[a.id]:a.row_version},classification:{project:'Synthetic A',kind:'decision',tags:['topic:Optics','domain:Research']},user_classification_protected:true};const out=pendingClassifications([s],[a,b]);assert.equal(out.length,1);assert.equal(out[0].needs_review,true);assert.equal(out[0].automatically_persisted,false);assert.equal(out[0].user_classification_protected,true);assert.deepEqual(pendingClassifications([{...s,source_versions:{}}],[a,b]),[]);assert.deepEqual(pendingClassifications([{...s,classification:{...s.classification,tags:['x,unbounded']}}],[a,b]),[]);});
