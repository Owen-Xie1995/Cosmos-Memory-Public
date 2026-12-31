'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const moduleURL='data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer/natural_commands.js'),'utf8')).toString('base64');
const id=n=>'star-'+n.toString(16).padStart(12,'0');
function node(n,overrides={}) {
  return {id:id(n),title:'星港決策 '+n,content:'信標顏色：藍色。',source:'synthetic://source/'+n,
    row_version:n.toString(16).padStart(64,'0'),galaxy:'Paper Harbor',kind:'decision',status:'confirmed',
    created_at:'2026-10-20T00:00:00Z',updated_at:'2026-10-2'+n+'T00:00:00Z',...overrides};
}
const link=(from,to)=>({from_id:from.id,to_id:to.id,relation:'supersedes',link_version:'a'.repeat(64)});
test('Remember only prepares a sourced local draft, and unsupported text is not invented as an intent',async()=>{
  const {parseNaturalCommand:parse}=await import(moduleURL);
  const r=parse('記住：這是新筆記。');
  assert.equal(r.status,'READY');assert.equal(r.intent,'remember');assert.equal(r.content,'這是新筆記。');
  assert.equal(r.requires_source,true);assert.equal(r.requires_existing_preview_and_approval,true);
  assert.equal(r.automatically_persisted,false);assert.equal(r.model_used,false);assert.equal(r.can_answer,false);
  assert.equal(parse('請你思考後自行決定如何處理。').status,'UNSUPPORTED');
  assert.equal(parse('記住：'+ 'x'.repeat(2001)).code,'COMMAND_TOO_LONG');
});
test('Decision recall uses stored supersedes new→old and never calls a timestamp the authoritative policy',async()=>{
  const {parseNaturalCommand:parse}=await import(moduleURL),old=node(1,{title:'舊政策'}),current=node(2,{title:'新政策',content:'信標顏色：琥珀色。'}),other=node(3,{galaxy:'Other',title:'隱藏專案決策'});
  const snapshot={snapshot_id:'snapshot-1',nodes:[old,current,other],links:[link(current,old)]};
  const r=parse('找回上次決策',snapshot,{project:'Paper Harbor'});
  assert.equal(r.status,'READY');assert.equal(r.intent,'recall_decisions');assert.deepEqual(r.candidates.map(x=>x.id),[current.id]);
  assert.equal(r.candidates[0].source,current.source);assert.equal(r.candidates[0].row_version,current.row_version);
  assert.equal(r.selected_as_latest,false);assert.equal(r.ordering,'last_modified_not_policy_authority');
  assert.equal(parse('找回上次決策？',snapshot,{project:'Paper Harbor'}).candidates[0].id,current.id);
  for(const phrase of ['find the latest decision','latest decision','recall decisions','show the last decision']){
    const alias=parse(phrase,snapshot,{project:'Paper Harbor'});
    assert.equal(alias.intent,'recall_decisions',phrase);assert.deepEqual(alias.candidates.map(x=>x.id),[current.id],phrase);
  }
  const withoutRelation=parse('找回上次決策',{nodes:[old,current],links:[]});
  assert.equal(withoutRelation.candidates.length,2);
  for(const proposed of [{suggested:true},{is_suggestion:true},{stored:false},{status:'suggested'},{status:'pending'},{origin:'suggestion'}]){
    const withProposal=parse('找回上次決策',{nodes:[old,current],links:[{...link(current,old),...proposed}]});
    assert.equal(withProposal.candidates.length,2,JSON.stringify(proposed));
  }
});
test('Task continuation lists bounded sourced candidates and never claims completion or runs the task',async()=>{
  const {parseNaturalCommand:parse}=await import(moduleURL),task=node(4,{kind:'task',title:'待辦工作'});
  const r=parse('接續未完成工作',{nodes:[task],links:[]});
  assert.equal(r.intent,'continue_tasks');assert.equal(r.candidates[0].id,task.id);
  assert.equal(r.task_not_executed,true);assert.equal(r.completion_not_inferred,true);
  assert.equal(parse('continue unfinished work',{nodes:[]}).code,'NO_SCOPED_TASK');
});
test('Locate and revision need one scoped genuine memory, with no automatic save or link',async()=>{
  const {parseNaturalCommand:parse}=await import(moduleURL),a=node(1,{title:'琥珀信標'}),b=node(2,{title:'琥珀信標副本'});
  const snapshot={nodes:[a,b],links:[]};
  const located=parse('定位 '+a.id,snapshot);
  assert.equal(located.status,'READY');assert.equal(located.intent,'locate');assert.equal(located.target.id,a.id);
  const revision=parse('將這項決策更新為新版本',snapshot,{selectedId:a.id});
  assert.equal(revision.status,'READY');assert.equal(revision.target.id,a.id);
  assert.equal(revision.supersedes_not_created,true);assert.equal(revision.requires_existing_preview_and_approval,true);
  for(const phrase of ['更新 '+a.id,'更新 '+a.id+' 為新版本','update '+a.id,'update '+a.id+' to a new version']){
    const alias=parse(phrase,snapshot);
    assert.equal(alias.intent,'prepare_revision',phrase);assert.equal(alias.target.id,a.id,phrase);
    assert.equal(alias.automatically_persisted,false,phrase);assert.equal(alias.supersedes_not_created,true,phrase);
  }
  assert.equal(parse('定位 琥珀',snapshot).status,'AMBIGUOUS');
  assert.equal(parse('將這項決策更新為新版本',snapshot).status,'NEEDS_INPUT');
  assert.equal(parse('在 3D 宇宙定位 '+a.id,snapshot).target.id,a.id);
});
test('Rule suggestions are only a UI request and invalid/duplicate source records are excluded',async()=>{
  const {parseNaturalCommand:parse}=await import(moduleURL),a=node(1,{title:'Alpha'}),duplicate={...a,content:'different'},invalid=node(2,{row_version:'unknown'});
  const snapshot={nodes:[a,duplicate,invalid],links:[]};
  const r=parse('找出可能衝突的知識',snapshot);
  assert.equal(r.intent,'suggest_conflict');assert.equal(r.relation_not_persisted,true);
  assert.deepEqual(r.ambiguous_ids_excluded,[a.id]);
  assert.equal(parse('定位 Alpha',snapshot).code,'NO_SCOPED_MATCH');
  assert.equal(parse('找出可能相關或衝突的知識',snapshot).intent,'suggest_both');
});
test('PR33 P1: parseNaturalCommand isolates " Atlas " from "Atlas" without trimming non-blank project scope',async()=>{
  const {parseNaturalCommand:parse}=await import(moduleURL);
  const padded=node(1,{galaxy:' Atlas ',title:'Padded Policy'});
  const plain=node(2,{galaxy:'Atlas',title:'Plain Policy'});
  const snapshot={snapshot_id:'snap-nc-ws',nodes:[padded,plain],links:[]};
  const rPadded=parse('找回上次決策',snapshot,{project:' Atlas '});
  assert.equal(rPadded.scope.project,' Atlas ');
  assert.deepEqual(rPadded.candidates.map(x=>x.id),[padded.id]);
  const rPlain=parse('找回上次決策',snapshot,{project:'Atlas'});
  assert.equal(rPlain.scope.project,'Atlas');
  assert.deepEqual(rPlain.candidates.map(x=>x.id),[plain.id]);
  const rBlank=parse('找回上次決策',snapshot,{project:'   '});
  assert.equal(rBlank.scope.project,null);
});
