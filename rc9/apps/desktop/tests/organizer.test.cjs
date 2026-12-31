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

test('project handoff requires the same snapshot, forbids arbitrary actions and rejects stale records', async()=>{
 const snapshot={snapshot_id:'snap',source_sha256:version,nodes:[node]};
 const request={project:'Synthetic',snapshotId:'snap',handoff:true};
 const calls=[];
 const organizer=setup(async(project,payload)=>{
  calls.push({project,payload});
  return {ok:true,scope:{project},strategy:'current_v2',records:[{...node,row_version:calls.length===2?after:version}],
          warnings:[],skipped_memory_ids:[],next_cursor:null,matched_count:1};
 });
 for(const override of [{project:''},{project:'Other'},{action:'submit'},{database:'/tmp/elsewhere'},
                        {snapshotId:'old'},{query:'mixed'},{cursor:-1},{cursor:0.5}]){
  assert.equal((await organizer.recallProject({...request,...override},snapshot)).ok,false);
 }
 assert.equal(calls.length,0);
 const page=await organizer.recallProject(request,snapshot);
 assert.equal(page.records[0].id,id);
 assert.deepEqual(calls[0].payload,{action:'recall',handoff:true,cursor:0,budget:6000,snapshot_sha256:version});
 const stale=await organizer.recallProject({project:'Synthetic',snapshotId:'snap',query:'policy'},snapshot);
 assert.equal(stale.code,'RECALL_SCOPE_MISMATCH');
 assert.equal(stale.records,undefined);
 assert.equal(organizer.isBusy(),false);
});

test('follow-up recall keeps question, explicit topic and page token intact and returns per-page clues',async()=>{
 const snapshot={snapshot_id:'snap',source_sha256:version,nodes:[node]};
 const query=' How much? ',topicHint=' 夜間票　',request={project:'Synthetic',snapshotId:'snap',query,topicHint};
 const calls=[];
 const organizer=setup(async(project,payload)=>{
  calls.push({project,payload});
  const next=payload.cursor===0;
  return {ok:true,scope:{project},strategy:'current_v2',records:[{...node,detail_match:!next}],
          detail_status:next?'related_only':'possible_match',warnings:next?['partial']:[],
          skipped_memory_ids:[],matched_count:2,next_cursor:next?1:null,...(next?{next_page_token:after}:{})};
 });
 const first=await organizer.recallProject(request,snapshot);
 assert.equal(first.ok,true);
 assert.equal(first.detail_status,'related_only');
 assert.equal(first.records[0].detail_match,false);
 assert.equal(first.next_page_token,after);
 const second=await organizer.recallProject({...request,cursor:first.next_cursor,pageToken:first.next_page_token},snapshot);
 assert.equal(second.detail_status,'possible_match');
 assert.equal(second.records[0].detail_match,true);
 assert.equal(second.next_page_token,undefined);
 const expected={action:'recall',budget:6000,snapshot_sha256:version,query,topic_hint:topicHint};
 assert.deepEqual(calls.map(c=>c.payload),[{...expected,cursor:0},{...expected,cursor:1,page_token:after}]);
 const fresh={project:'Synthetic',snapshotId:'snap',query:'new topic'};
 await organizer.recallProject(fresh,snapshot);
 assert.deepEqual(calls.at(-1).payload,{action:'recall',budget:6000,snapshot_sha256:version,query:'new topic',cursor:0});
});

test('explicit follow-up hints are bounded and cannot change snapshot, project or action',async()=>{
 const snapshot={snapshot_id:'snap',source_sha256:version,nodes:[node]};
 const scope={project:'Synthetic',snapshotId:'snap'},request={...scope,query:'Where is it?'};
 let calls=0;
 const organizer=setup(async(project,payload)=>{
  calls++;
  return {ok:true,scope:{project},strategy:'current_v2',records:[],skipped_memory_ids:[],next_cursor:null};
 });
 for(const bad of ['',null,42,[],{},' 　 ','new\nline','a\tb','x\x00','\ud800','🌙'.repeat(121)]){
  assert.equal((await organizer.recallProject({...request,topicHint:bad},snapshot)).ok,false);
 }
 for(const item of [{...scope,handoff:true},{...request,action:'list'},{...request,query:id.toUpperCase()},
                    {...request,project:'Other'},{...request,snapshotId:'stale'},{...request,topic_hint:'alias'},
                    {...request,pageToken:after},{...request,cursor:1,pageToken:'bad'}]){
  assert.equal((await organizer.recallProject({...item,topicHint:'festival'},snapshot)).ok,false);
 }
 assert.equal(calls,0);
 assert.equal((await organizer.recallProject({...request,topicHint:'🌙'.repeat(120)},snapshot)).ok,true);
 assert.equal(calls,1);
});

test('follow-up IPC rejects malformed or inconsistent page clues before displaying any records',async()=>{
 const snapshot={snapshot_id:'snap',source_sha256:version,nodes:[node]};
 const request={project:'Synthetic',snapshotId:'snap',query:'Where is it?'};
 const page={ok:true,scope:{project:'Synthetic'},strategy:'current_v2',records:[node],skipped_memory_ids:[],next_cursor:null};
 for(const invalid of [{detail_status:'confirmed'}, {detail_status:'possible_match'},
                       {records:[{...node,detail_match:false}]},
                       {detail_status:'related_only',records:[{...node,detail_match:true}]},
                       {detail_status:'related_only',records:[{...node,detail_match:'false'}]},
                       {next_cursor:1,next_page_token:'bad'}, {next_page_token:after}]){
  const organizer=setup(async()=>({...page,...invalid}));
  const value=await organizer.recallProject(request,snapshot);
  assert.equal(value.ok,false);
  assert.equal(value.records,undefined);
 }
});

test('recall checks detail_span against the original content in Unicode code points',async()=>{
 const snapshot={snapshot_id:'snap',source_sha256:version,nodes:[node]};
 const request={project:'Synthetic',snapshotId:'snap',query:'Where is it?'};
 const row={...node,content:'🌌\nOn deck.',detail_match:true};
 const page={ok:true,scope:{project:'Synthetic'},strategy:'current_v2',detail_status:'possible_match',
             skipped_memory_ids:[],next_cursor:null};
 const read=(changes,meta={})=>setup(async()=>({...page,...meta,records:[{...row,...changes}]})).recallProject(request,snapshot);
 assert.deepEqual((await read({detail_span:[2,10]})).records[0].detail_span,[2,10]);
 for(const span of [[0,11],[2],[1,1],[2,1],[-1,2],[2.5,3],[0,2,3],['0',1],null,'On deck.']){
  assert.equal((await read({detail_span:span})).code,'RECALL_SCOPE_MISMATCH');
 }
 assert.equal((await read({detail_span:[0,241],content:'a'.repeat(241)})).ok,false);
 assert.equal((await read({detail_match:false,detail_span:[2,10]},{detail_status:'related_only'})).ok,false);
 assert.equal((await read({detail_match:undefined,detail_span:[2,10]},{detail_status:undefined})).ok,false);
});

test('RC9: recallProject rejects lone surrogates and C0 controls in query with QUERY_INVALID while preserving normal emoji, and rejects DEL/lone surrogates in topicHint with TOPIC_HINT_INVALID',async()=>{
 const snapshot={snapshot_id:'snap',source_sha256:version,nodes:[node]};
 const scope={project:'Synthetic',snapshotId:'snap'};
 const calls=[];
 const organizer=setup(async(project,payload)=>{
  calls.push({project,payload});
  return {ok:true,scope:{project},strategy:'current_v2',records:[],skipped_memory_ids:[],next_cursor:null};
 });

 for(const badQuery of ['','   ','\ud800','\udc00','Starport \ud800','🚢\ud800','\udc00\ud800','a\x00b','a\x07b','a\x1bb','🌙'.repeat(201)]){
  const res=await organizer.recallProject({...scope,query:badQuery},snapshot);
  assert.equal(res.ok,false);
  assert.equal(res.code,'QUERY_INVALID');
 }
 for(const badHint of ['Starport\x7fNight','\x7f','Starport\x80Night','Starport\x85Night','Starport\x9bNight','\x9f','\ud800','\udc00','🌙\ud800','\udc00\ud800','a\nb','a\tb','a\x00b','   ','🌙'.repeat(121)]){
  const res=await organizer.recallProject({...scope,query:'What time?',topicHint:badHint},snapshot);
  assert.equal(res.ok,false);
  assert.equal(res.code,'TOPIC_HINT_INVALID');
 }
 assert.equal((await organizer.recallProject({...scope,handoff:true,topicHint:'Starport'},snapshot)).code,'TOPIC_HINT_INVALID');
 assert.equal((await organizer.recallProject({...scope,query:id,topicHint:'Starport'},snapshot)).code,'TOPIC_HINT_INVALID');
 assert.equal(calls.length,0);

 // Valid normal emojis (including surrogate pairs, ZWJ, and boundary lengths) remain accepted
 const emojiQuery='⛵ 星港夜航 👨‍👩‍👧‍👦 幾點集合？';
 const emojiHint='🌙'.repeat(120);
 assert.equal((await organizer.recallProject({...scope,query:emojiQuery,topicHint:emojiHint},snapshot)).ok,true);
 assert.equal(calls.at(-1).payload.query,emojiQuery);
 assert.equal(calls.at(-1).payload.topic_hint,emojiHint);
 const maxEmojiQuery='🚢'.repeat(200);
 assert.equal((await organizer.recallProject({...scope,query:maxEmojiQuery},snapshot)).ok,true);
 assert.equal(calls.at(-1).payload.query,maxEmojiQuery);
});
