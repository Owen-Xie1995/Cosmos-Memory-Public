'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createOrganizer}=require('../organizer.cjs');
const id='star-abcdef123456',version='a'.repeat(64),after='b'.repeat(64);
const node={id,memory_id:id,galaxy:'Synthetic',row_version:version,title:'Synthetic decision',content:'Use local storage.',source:'synthetic:organizer',kind:'decision',tags:[]};
const proposal={memory_id:id,row_version:version,classification:{kind:'decision',domain:'Computing',topic:'Storage'},evidence:[{memory_id:id,row_version:version,excerpt:'Use local storage.'}],analyzer:{engine:'agent',name:'Synthetic test agent'},relations:[]};
function setup(invoke,extra={}){return createOrganizer({python:'/usr/bin/python3',adapter:__filename,database:'/private/tmp/synthetic.sqlite3',workspace:'/private/tmp',invoke,...extra});}
test('apply returns verified actual memory and marks explicit user approval',async()=>{
 const calls=[];const organizer=setup(async(project,payload)=>{calls.push(payload);return payload.action==='apply'?{ok:true,code:'CLASSIFICATION_SAVED',receipt:{memory_id:id,row_version:after}}:{ok:true,record:{...node,row_version:after}};});
 const result=await organizer.action({action:'apply',project:'Synthetic',proposal_id:'classification-1'});
 assert.equal(result.ok,true);assert.equal(result.verified_record.id,id);assert.equal(calls[0].approved,true);assert.deepEqual(calls.map(c=>c.action),['apply','show']);
});
test('saved but unverifiable result stops later writes and never resends apply',async()=>{
 let calls=0,unknown=0;const organizer=setup(async(project,payload)=>{calls++;return payload.action==='apply'?{ok:true,receipt:{memory_id:id,row_version:after}}:{ok:true,record:node};},{onUnknown:()=>unknown++});
 const r=await organizer.action({action:'apply',project:'Synthetic',proposal_id:'classification-1'});
 assert.equal(r.write_outcome,'UNKNOWN');assert.equal(unknown,1);
 assert.equal((await organizer.action({action:'apply',project:'Synthetic',proposal_id:'classification-1'})).code,'ORGANIZER_OUTCOME_UNKNOWN');assert.equal(calls,2);
});
test('computer use requires explicit app, scope, missing structured tools and session',async()=>{
 const organizer=setup(async()=>({ok:true,record:node}));const cu={...proposal,analyzer:{engine:'computer_use',name:'Agent'}};
 assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'cu1',proposals:[cu]})).code,'COMPUTER_SCOPE_REQUIRED');
 const request={action:'computer_scope',enabled:true,app_name:'Cosmos Memory local.11',project:'Synthetic',memory_ids:[id],active_authorized_session:true,session_name:'Official session'};
 assert.equal((await organizer.action(request)).code,'EXPLICIT_COMPUTER_SESSION_REQUIRED');
 assert.equal((await organizer.action({...request,structured_tools_unavailable:true})).ok,true);
 const status=await organizer.action({action:'status',project:'Synthetic'});assert.equal(status.computer_scope.declared_by_user,true);assert.equal(status.availability.computer_use.available,true);
 assert.equal((await organizer.action({...request,app_name:'Another AI App',structured_tools_unavailable:true})).ok,false);
});
test('agent proposal does not call any local model and keeps request ID',async()=>{
 let analyzed=0,submitted;const organizer=setup(async(project,payload)=>{submitted=payload;return {ok:true,code:'CLASSIFICATION_SUGGESTED'};},{providers:{classifyMemories:async()=>{analyzed++;},status:()=>({configured:false})}});
 assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'agent-dedupe',proposals:[proposal]})).ok,true);assert.equal(analyzed,0);assert.equal(submitted.request_id,'agent-dedupe');
});
test('computer use cannot submit evidence or relation targets outside declared IDs',async()=>{
 let submissions=0;const organizer=setup(async(project,payload)=>{if(payload.action==='submit')submissions++;return {ok:true,record:node};});
 await organizer.action({action:'computer_scope',enabled:true,app_name:'Cosmos Memory local.11',project:'Synthetic',memory_ids:[id],active_authorized_session:true,structured_tools_unavailable:true,session_name:'Official session'});
 const cu={...proposal,analyzer:{engine:'computer_use',name:'Agent'}},other='star-123456abcdef';
 const evidenceEscape={...cu,evidence:[...cu.evidence,{memory_id:other,row_version:version,excerpt:'Outside scope'}]};
 const relationEscape={...cu,relations:[{to_id:other,to_row_version:version,relation:'related'}]};
 for(const value of [evidenceEscape,relationEscape])assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'scope-escape',proposals:[value]})).code,'COMPUTER_SCOPE_ESCAPE');
 assert.equal(submissions,0);
 assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'inside-scope',proposals:[cu]})).ok,true);assert.equal(submissions,1);
});
test('provider protocol output submits same sourced classification structure after scope approval',async()=>{
 let modelCalls=0,submission;const organizer=setup(async(project,payload)=>{if(payload.action==='show')return {ok:true,record:node};submission=payload;return {ok:true,code:'CLASSIFICATION_SUGGESTED'};},{providers:{classifyMemories:async(nodes,options)=>{modelCalls++;assert.deepEqual(nodes,[node]);assert.equal(options.approved,true);return {ok:true,model_used:true,proposals:[{...proposal,analyzer:{engine:'local_model',name:'Fixture protocol; not real AI',model:'fixture'}}]};}}});
 assert.equal((await organizer.action({action:'local_analyze',project:'Synthetic',memory_ids:[id]})).code,'SELECTED_MODEL_SCOPE_APPROVAL_REQUIRED');
 assert.equal((await organizer.action({action:'local_analyze',project:'Synthetic',memory_ids:[id],approved:true,request_id:'model-dedupe'})).model_used,true);assert.equal(modelCalls,1);assert.equal(submission.request_id,'model-dedupe');assert.equal(submission.proposals[0].analyzer.engine,'local_model');
});
test('bounded GUI batches pause, resume and reject cross-scope work',async()=>{
 let calls=0;const organizer=setup(async()=>{calls++;return {ok:true};});
 assert.equal((await organizer.action({action:'submit',project:'',request_id:'none',proposals:[proposal]})).code,'EXPLICIT_PROJECT_REQUIRED');
 assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'six',proposals:Array(6).fill(proposal)})).code,'SMALL_BATCH_REQUIRED');
 await organizer.action({action:'pause'});assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'paused',proposals:[proposal]})).code,'ORGANIZER_PAUSED');
 await organizer.action({action:'resume'});assert.equal((await organizer.action({action:'submit',project:'Synthetic',request_id:'resumed',proposals:[proposal]})).ok,true);assert.equal(calls,1);
});
