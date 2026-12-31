'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createKnowledgePipeline,classifyUnit,extractUnits}=require('../knowledge_pipeline.cjs');
const {textFile}=require('../import_manager.cjs');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function fixture(){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-pipeline-'))),source=path.join(root,'sources'),state=path.join(root,'state');
 fs.mkdirSync(source,{mode:0o700});fs.mkdirSync(state,{mode:0o700});const nodes=[],calls=[];let pending,sequence=0,unknown=false,previewFail=false,hold=null;
 const bridge={async refresh(){return{ok:true,state:{nodes:[...nodes],links:[]}};},async preview(op){if(previewFail)return{ok:false,code:'BUSY'};pending=op;return{ok:true,previewId:'p'};},async commit(){if(hold)await hold;if(unknown)return{ok:false,code:'PROCESS_TIMEOUT',write_outcome:'UNKNOWN'};const op=pending,id='star-'+(++sequence).toString(16).padStart(12,'0');calls.push(op);const row={...op,id,kind:op.kind,status:'draft',privacy:'private',tags:JSON.stringify(op.tags),row_version:hash(JSON.stringify(op)),updated_at:new Date().toISOString()};nodes.push(row);return{ok:true,last_write:{action:'add',memory_id:id,status:'draft',writer_pid:123},state:{nodes:[...nodes],links:[]}};}};
 return{root,source,state,nodes,calls,bridge,options:{bridge,stateDirectory:state,storeGeneration:'generation-1',scanIntervalMs:60000},setUnknown:v=>unknown=v,setPreviewFail:v=>previewFail=v,setHold:v=>hold=v};
}
async function run(p,files,project='Synthetic project',automatic=false){const preview=await p.preview({files,project});assert.equal(preview.ok,true,preview.code);const started=await p.start(preview.preview.token,{automatic});assert.equal(started.ok,true,started.code);await p.waitForIdle();return p.status();}

test('Local extraction preserves exact source slices and classifies multiple topics without claiming model understanding',()=>{
 const x=fixture(),file=path.join(x.source,'release.md'),text='決策：新版記憶介面採用 WebGL 測試流程。\n\n下一步：完成發布檢查。\n\n假設：此方案可能適合研究資料。';fs.writeFileSync(file,text);
 const f=textFile(file,'Synthetic project'),units=extractUnits(f);assert.equal(units.length,3);
 assert.deepEqual(units.map(x=>x.memory_kind),['decision','task','hypothesis']);
 for(const u of units){assert.equal(u.content,f.parts[u.locator.part-1].slice(u.locator.start,u.locator.end));assert.match(u.source,/sha256=[a-f0-9]{64}/);assert.equal(u.classification.model_used,false);assert.equal(u.classification.classification_status,'suggested');assert.equal(u.classification.status,'draft');}
 assert.ok(units[0].tags.filter(t=>t.startsWith('topic:')).length>=2);assert.equal(classifyUnit('未知政策').kind,'hypothesis');
});

test('Persistent queue saves Drafts through the Core bridge, skips unchanged units and only grows for new content',async()=>{
 const x=fixture(),file=path.join(x.source,'notes.md');fs.writeFileSync(file,'決策：採用琥珀色信標。\n\n下一步：完成記憶版本檢查。');let notifications=0;
 const p=createKnowledgePipeline({...x.options,onChange:()=>notifications++});
 try{let s=await run(p,[file]);assert.equal(s.pipeline.phase,'completed');assert.equal(s.pipeline.counts.saved,2);assert.equal(x.calls.length,2);assert.equal(notifications,2);assert.ok(x.calls.every(c=>c.action==='add'&&c.source&&c.tags.includes('classification:local-rule-v1')));
  s=await run(p,[file]);assert.equal(s.pipeline.counts.skipped,2);assert.equal(x.calls.length,2);
  fs.appendFileSync(file,'\n\n事實：來源仍保留原始位置。');s=await run(p,[file]);assert.equal(s.pipeline.counts.saved,1);assert.equal(s.pipeline.counts.skipped,2);assert.equal(x.calls.length,3);assert.equal(s.pipeline.items.filter(i=>i.memory_id).length,3);
  assert.ok(fs.readdirSync(x.state).some(n=>n.startsWith('knowledge-pipeline-before-')));assert.equal(s.permissions.model_use_allowed,false);
 }finally{await p.shutdown();}
});

test('Pause waits at a committed boundary, resume continues pending work, cancel never rewinds saved receipts',async()=>{
 const x=fixture(),file=path.join(x.source,'tasks.md');fs.writeFileSync(file,'下一步：檢查排程來源。\n\n待辦：核對介面版本。\n\n決策：保留來源引用。');let release;const hold=new Promise(r=>release=r);x.setHold(hold);
 const p=createKnowledgePipeline(x.options);
 try{const v=await p.preview({files:[file],project:'Synthetic project'});await p.start(v.preview.token);await new Promise(r=>setImmediate(r));assert.equal(p.status().pipeline.counts.in_progress,1);
  await p.pause();release();x.setHold(null);await p.waitForIdle();let s=p.status().pipeline;assert.equal(s.phase,'paused');assert.equal(s.counts.saved,1);assert.equal(s.counts.pending,2);assert.equal(s.can_resume,true);
  await p.resume();await p.waitForIdle();assert.equal(p.status().pipeline.counts.saved,3);
  fs.appendFileSync(file,'\n\n新的待辦：檢查還原流程。\n\n另項待辦：核對匯入分類。');let finish;const blocked=new Promise(r=>finish=r);x.setHold(blocked);const next=await p.preview({files:[file],project:'Synthetic project'});assert.equal(next.ok,true);await p.start(next.preview.token);
  for(let i=0;i<20&&p.status().pipeline.counts.in_progress!==1;i++)await new Promise(r=>setImmediate(r));assert.equal(p.status().pipeline.counts.in_progress,1);await p.cancel();finish();x.setHold(null);await p.waitForIdle();s=p.status().pipeline;assert.equal(s.phase,'cancelled');assert.equal(x.calls.length,4);assert.equal(s.counts.cancelled,1);assert.equal(s.counts.saved,1);
 }finally{release?.();await p.shutdown();}
});

test('Only a known pre-write failure can be explicitly retried; UNKNOWN survives restart and cannot be resumed',async()=>{
 const x=fixture(),file=path.join(x.source,'source.md');fs.writeFileSync(file,'決策：來源明確才保存草稿。');let p=createKnowledgePipeline(x.options);
 try{x.setPreviewFail(true);let s=await run(p,[file]);assert.equal(s.pipeline.phase,'failed');assert.equal(s.pipeline.can_retry,true);assert.equal(x.calls.length,0);
  x.setPreviewFail(false);assert.equal((await p.retry()).ok,true);await p.waitForIdle();assert.equal(x.calls.length,1);
  fs.appendFileSync(file,'\n\n下一步：測試未知回執不得重送。');x.setUnknown(true);s=await run(p,[file]);assert.equal(s.pipeline.phase,'outcome_unknown');assert.equal(s.pipeline.counts.unknown,1);assert.equal((await p.retry()).ok,false);assert.equal((await p.resume()).ok,false);
  await p.shutdown();p=createKnowledgePipeline(x.options);assert.equal(p.status().pipeline.has_unknown,true);assert.equal((await p.resume()).code,'PIPELINE_UNKNOWN_REQUIRES_REVIEW');assert.equal(x.calls.length,1);
 }finally{await p.shutdown();}
});

test('Interrupted write intent is UNKNOWN; generation reset archives state and prevents old import history from leaking into the new universe',async()=>{
 const x=fixture(),file=path.join(x.source,'source.md');fs.writeFileSync(file,'記憶系統的來源必須保留。');let p=createKnowledgePipeline(x.options);
 try{await run(p,[file]);await p.shutdown();const stateFile=path.join(x.state,'knowledge-pipeline-v1.json'),data=JSON.parse(fs.readFileSync(stateFile));data.items[0].status='in_progress';data.phase='running';fs.writeFileSync(stateFile,JSON.stringify(data)+'\n');
  p=createKnowledgePipeline(x.options);assert.equal(p.status().pipeline.counts.unknown,1);await p.shutdown();
  p=createKnowledgePipeline({...x.options,storeGeneration:'generation-2'});assert.equal(p.status().pipeline.counts.total,0);assert.equal(p.status().pipeline.phase,'paused');assert.equal(x.nodes.length,1);
  assert.equal((await p.clearForReset('generation-3')).ok,true);assert.equal(p.status().pipeline.generation,'generation-3');assert.ok(fs.readdirSync(x.state).filter(n=>n.startsWith('knowledge-pipeline-before-')).length>=2);
 }finally{await p.shutdown();}
});

test('Automatic source scope stays selected, supports pause/continue and keeps exact user classification corrections',async()=>{
 const x=fixture(),file=path.join(x.source,'source.md'),outside=path.join(x.root,'outside.md');fs.writeFileSync(file,'待辦：檢查研究資料。');fs.writeFileSync(outside,'不得掃描此來源。');const p=createKnowledgePipeline(x.options);
 try{const v=await p.preview({folder:x.source,project:'Synthetic project'});assert.equal(v.ok,true);await p.start(v.preview.token,{automatic:true});await p.waitForIdle();assert.equal(x.calls.length,1);
  const id=p.status().pipeline.items[0].memory_id;assert.equal((await p.rememberCorrection(id,{kind:'fact',tags:['classification:manual','topic:使用者分類'],project:'Synthetic project'})).ok,true);
  await p.pause();fs.appendFileSync(file,'\n\n新的決策：保留來源版本。');await p.scanNow();assert.equal(x.calls.length,1);assert.equal((await p.resume()).ok,true);await p.waitForIdle();await p.scanNow();await p.waitForIdle();assert.equal(x.calls.length,2);assert.ok(!x.calls.some(c=>c.content.includes('不得掃描')));
  const sourceState=JSON.parse(fs.readFileSync(path.join(x.state,'knowledge-pipeline-v1.json')));assert.equal(Object.values(sourceState.corrections)[0].tags[1],'topic:使用者分類');assert.ok(!x.calls.some(c=>c.action!=='add'));
 }finally{await p.shutdown();}
});

test('Rebuild preserves only the selected source preview across generation reset, then revalidates bytes before any import',async()=>{
 const x=fixture(),old=path.join(x.source,'old.md'),chosen=path.join(x.source,'chosen.md');fs.writeFileSync(old,'原來的合成記憶。');fs.writeFileSync(chosen,'新宇宙的決策：保留來源。');const p=createKnowledgePipeline(x.options);
 try{await run(p,[old]);const oldId=x.nodes[0].id,v=await p.preview({files:[chosen],project:'Rebuilt project'});assert.equal(p.validatePreview(v.preview.token).ok,true);
  assert.equal((await p.clearForReset('generation-2',{preserveToken:v.preview.token})).ok,true);x.nodes.splice(0);assert.equal(p.status().pipeline.counts.total,0);assert.equal((await p.start(v.preview.token)).ok,true);await p.waitForIdle();assert.equal(x.nodes.length,1);assert.equal(x.nodes[0].galaxy,'Rebuilt project');assert.notEqual(x.nodes[0].id,oldId);
  const current=JSON.parse(fs.readFileSync(path.join(x.state,'knowledge-pipeline-v1.json')));assert.ok(!JSON.stringify(current.history).includes(oldId));
  const next=await p.preview({files:[chosen],project:'Rebuilt project'});await p.clearForReset('generation-3',{preserveToken:next.preview.token});x.nodes.splice(0);fs.appendFileSync(chosen,'\n來源已變更。');const stopped=await p.start(next.preview.token);assert.equal(stopped.code,'PIPELINE_SOURCE_CHANGED');assert.equal(x.nodes.length,0);assert.equal(p.status().pipeline.counts.total,0);
 }finally{await p.shutdown();}
});

test('Cancellation during a read or preview cannot initiate a later Core commit',async()=>{
 const x=fixture(),file=path.join(x.source,'cancel.md');fs.writeFileSync(file,'決策：取消後不得開始保存。');let release;const gate=new Promise(r=>release=r),read=x.bridge.refresh;x.bridge.refresh=async()=>{await gate;return read();};const p=createKnowledgePipeline(x.options);
 try{const v=await p.preview({files:[file],project:'Cancel project'});await p.start(v.preview.token);await p.cancel();release();await p.waitForIdle();assert.equal(x.calls.length,0);assert.equal(p.status().pipeline.phase,'cancelled');assert.equal(p.status().pipeline.counts.cancelled,1);
 }finally{release?.();await p.shutdown();}
});

test('Selected database relations retain actual imported endpoint mappings as review proposals, never automatic relationship writes',async()=>{
 const x=fixture(),file=path.join(x.source,'selected.sqlite3');fs.writeFileSync(file,'Synthetic compatible reader fixture');
 const rows=[{id:'original-r1',galaxy:'Source project',title:'Previous source decision',content:'決策：舊版使用藍色信標。',source:'synthetic://r1',kind:'decision',tags:'["topic:版本發布"]'},{id:'original-r2',galaxy:'Source project',title:'Current source decision',content:'決策：新版使用琥珀色信標。',source:'synthetic://r2',kind:'decision',tags:'["topic:版本發布"]'}],relations=['supports','contradicts','supersedes','related','depends_on'];
 const p=createKnowledgePipeline({...x.options,databaseReader:async()=>({source_sha256:hash(fs.readFileSync(file)),rows,links:relations.map(relation=>({from_id:'original-r2',to_id:'original-r1',relation}))})});
 try{await run(p,[file],'');assert.equal(x.calls.length,2);assert.ok(x.calls.every(op=>op.action==='add'));const suggestions=p.status().pipeline.suggestions.filter(s=>s.origin==='selected_database_relation_pending_import');assert.deepEqual(suggestions.map(s=>s.action.relation).sort(),relations.sort());
  for(const s of suggestions){assert.equal(s.automatically_persisted,false);assert.equal(s.action.from_id,x.nodes[1].id);assert.equal(s.action.to_id,x.nodes[0].id);assert.ok(s.source_versions[s.action.from_id]);assert.ok(s.evidence.every(e=>e.source.includes('imported_database_sha256=')));}
 }finally{await p.shutdown();}
});

test('RC4: switching projects revokes pending, paused and retryable jobs without replay',async()=>{
 for(const phase of ['paused','failed','automatic']){
  const x=fixture(),file=path.join(x.source,'alpha.md');
  fs.writeFileSync(file,'Synthetic scope test');
  const p=createKnowledgePipeline(x.options);
  try{
   const v=await p.preview({folder:x.source,project:'Alpha'});
   x.setPreviewFail(phase==='failed');
   await p.start(v.preview.token,{automatic:phase!=='paused'});
   if(phase==='paused')await p.pause();
   await p.waitForIdle();
   if(phase==='failed')assert.equal(p.status().pipeline.can_retry,true);
   const count=x.calls.length;
   p.invalidateImportScope('project');x.setPreviewFail(false);
   fs.appendFileSync(file,'\n\nNew note');
   assert.equal((await p.resume()).ok,false);
   assert.equal((await p.retry()).ok,false);
   await p.scanNow();await p.waitForIdle();
   assert.equal(x.calls.length,count);
   assert.equal(p.status().pipeline.automatic,false);
   assert.equal(p.status().pipeline.can_retry,false);
  }finally{await p.shutdown();fs.rmSync(x.root,{recursive:true});}
 }
});

test('RC6 exact project separates similar destinations throughout extraction and persistence',async t=>{
 const x=fixture(),file=path.join(x.source,'manifest.txt'),p=createKnowledgePipeline(x.options);
 t.after(async()=>{await p.shutdown();fs.rmSync(x.root,{recursive:true});});
 fs.writeFileSync(file,'Synthetic project destination');
 for(const project of [' Atlas ', 'Atlas']){
  const v=await p.preview({files:[file],project});
  assert.ok(v.ok,v.code);
  assert.equal(v.preview.scope.project,project);
  assert.ok((await p.start(v.preview.token,{})).ok);
  await p.waitForIdle();
 }
 assert.deepEqual(x.calls.map(x=>x.galaxy),[' Atlas ','Atlas']);
 assert.equal((await p.preview({files:[file],project:'   '})).ok,false);
});
