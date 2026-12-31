'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../renderer/memory_center.js'),'utf8');
const moduleURL='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
test('Destructive controls need explicit managed enablement and preserve snapshot counts when unavailable',async()=>{
 const {managementView}=await import(moduleURL),snapshot={nodes:[{galaxy:'A'},{galaxy:'A'},{galaxy:'B'}],links:[{}]};
 assert.equal(managementView(null,snapshot).enabled,false);
 assert.deepEqual(managementView({ok:false,enabled:true},snapshot).counts,{memories:3,projects:2,relations:1});
 assert.equal(managementView({ok:true,status:'READY',management_enabled:true},snapshot).enabled,true);
 const recovery=managementView({ok:true,management:{enabled:true,phase:'RECOVERY_REQUIRED',counts:{memories:9,projects:1,relations:2},backups:[{id:'b1'},null,{path:'/not-a-backup-id'}]}},snapshot);
 assert.equal(recovery.requiresRecovery,true);assert.equal(recovery.backups.length,1);assert.equal(recovery.counts.memories,9);
 assert.equal(managementView({ok:true,management:{enabled:true,phase:'PREPARED'}}).requiresRecovery,true);
 assert.equal(managementView({ok:true,management:{enabled:true,phase:'READY',recovery_required:true}}).requiresRecovery,true);
});
test('Queue display cannot turn UNKNOWN into a retry or invent recent memory IDs',async()=>{
 const {pipelineView}=await import(moduleURL);
 const p=pipelineView({ok:true,pipeline:{phase:'OUTCOME_UNKNOWN',can_retry:true,progress:{processed:1,total:5,imported:1,skipped:0,failed:1},recent_ids:['star-000000000001','../../private.sqlite3','star-000000000001'],engine:'deterministic_local_rules'}});
 assert.equal(p.canRetry,false);assert.deepEqual(p.recentIds,['star-000000000001']);assert.equal(p.phase,'outcome_unknown');assert.equal(p.modelUsed,false);
 const backend=pipelineView({ok:true,pipeline:{state:'paused',counts:{saved:3,skipped:2,failed:1,total:8},items:[{memory_id:'star-000000000002'}],engine:'local_rules_v1'}});
 assert.equal(backend.imported,3);assert.equal(backend.processed,6);assert.deepEqual(backend.recentIds,['star-000000000002']);
});
test('An active cooperative lease is BUSY, not an interrupted transition to recover',async()=>{
 const {managementView}=await import(moduleURL),m=managementView({ok:true,management:{enabled:true,phase:'BUSY',recovery_required:false}}, {nodes:[{galaxy:'A'}],links:[]});
 assert.equal(m.enabled,true);assert.equal(m.phase,'BUSY');assert.equal(m.requiresRecovery,false);assert.equal(m.counts.memories,1);
});

// Exercise the renderer's selection callbacks, buttons and preview IPC with
// synthetic rows. No Electron profile, worker or persistent store is used.
async function draftFixture(first_project='Empty',options={}){
 const {Universe,storedLink,versionComponent}=await import('../renderer/universe.js');
 const {startupProject}=await import('../renderer/user_settings.js');
 const {Document}=require('./helpers/minidom.cjs'),{runInNewContext}=require('node:vm');
 const {applyGlobalBusy}=await import('../renderer/recovery_guidance.js');
 const viewModesMod=options.withUIExtensions?await import('../renderer/view_modes.js'):null;
 const centerMod=options.withRealCenter?await import('../renderer/memory_center.js'):null;
 const cmdMod=options.withUIExtensions?await import('../renderer/natural_commands.js'):null;
 const document=new Document(),create=document.createElement.bind(document);
 document.createElement=tag=>{
  const el=create(tag);el.appendChild=child=>el.append(child);
  el.classList={add(){},toggle(){}};
  if(String(tag).toLowerCase()==='dialog'){el.showModal=()=>{el.open=true;};el.close=()=>{el.open=false;};}
  return el;
 };
 let restoreGlobalDoc;
 if(options.withRealCenter){
  const prevDoc=global.document;
  global.document=document;
  restoreGlobalDoc=()=>{if(prevDoc===undefined)delete global.document;else global.document=prevDoc;};
 }
 const keyEvents=create('div');
 document.addEventListener=(...args)=>keyEvents.addEventListener(...args);document.documentElement={};
 const ids=new Map(),get=id=>ids.get(id);
 const html=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8');
 for(const [,tag,id] of html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)){
  const el=document.createElement(tag);el.id=id;document.body.append(el);ids.set(id,el);
 }
 if(options.withUIExtensions){
  const panel=get('handoff-panel');
  for(const childId of ['handoff-summary-label','handoff-scope-hint','handoff-prompt-text','handoff-copy','handoff-load','handoff-copy-feedback','handoff-topic-hint','handoff-topic-input','handoff-topic-run','handoff-clear','handoff-results','handoff-next']){
   if(get(childId))panel.append(get(childId));
  }
 }
 document.getElementById=get;
 const dialog=get('approval-dialog');
 dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
 const nodes=['a','b','c','d'].map((key,i)=>({
  id:'star-'+key.repeat(12),galaxy:i===2?'Beta':'Alpha',status:i===3?'confirmed':'draft',
  title:'Same title',source:'synthetic:'+key,content:'Body '+key,row_version:key.repeat(64)
 }));
 const requests=[],cancelled=[],callbacks={};
 const api={
  getState:async()=>({ok:true,state:{snapshot_id:'test-snapshot',nodes,links:[],timeline:[]}}),
  preview:async operation=>{
   requests.push({...operation});
   const {galaxy,row_version}=nodes.find(row=>row.id===operation.memoryId);
   return {ok:true,previewId:'synthetic-review',operation,summary:{galaxy,row_version}};
  },
  cancelPreview:()=>cancelled.push(true),
  ...(options.api||{})
 };
 class Panel{
  update(){} setVisible(){} setSelected(){} syncControls(){} noteView(){} render(){} load(){}
  setProject(project){this.project=project;return true;}
 }
 const events=document.createElement('div');
 events.cosmos=api;
 get('memory-project').defaultValue=get('memory-project').value='cosmos-memory-project';
 const scope={
  document,storedLink,versionComponent,window:events,localStorage:{getItem:()=>null,setItem(){}},
  CustomEvent:class{constructor(type,{detail}={}){Object.assign(this,{type,detail});}},
  clearInterval,requestAnimationFrame(){},matchMedia:()=>({matches:false}),
  setTimeout,clearTimeout,setInterval,
  applyGlobalBusy,RecoveryGuidance:Panel,Workbench:Panel,
  MemoryCenter:centerMod?class extends centerMod.MemoryCenter{constructor(root,actions){super(root,actions);callbacks.center=this;}}:Panel,
  ClientSetup:class extends Panel{constructor(root,actions){super();callbacks.modelSetup=actions?.modelSetup;callbacks.organize=actions?.organize;}},
  ManagementJourney:Panel,
  MemoryOrganizer:class extends Panel{openModels(){callbacks.openModels=(callbacks.openModels||0)+1;}},
  ...(cmdMod?{parseNaturalCommand:cmdMod.parseNaturalCommand}:{}),
  ...(viewModesMod?{RecallHandoffController:viewModesMod.RecallHandoffController,buildVersionDiffModel:viewModesMod.buildVersionDiffModel,renderVersionDiff:viewModesMod.renderVersionDiff}:{}),
  ViewModes:class extends Panel{constructor({select,navigate}){super();this.mode='general';this.area='memories';this.organizeTab='sources';callbacks.card=select;callbacks.nav=navigate;callbacks.viewModes=this;}
   navigate(area){this.area=area;(callbacks.navigated||=[]).push(area);callbacks.nav?.(area==='connect'||area==='organize'?'manage':area);return true;}
   setOrganizeTab(tab){this.organizeTab=tab;(callbacks.orgTabs||=[]).push(tab);}
   update(snapshot,language,selected,rows){callbacks.cards=rows.map(row=>row.id);}
  },
  Universe:class extends Panel{
   constructor(canvas,select){super();callbacks.star=select;}
   setData(nodes){this.nodes=nodes;callbacks.visible=()=>nodes.filter(row=>this.matches(row)).map(row=>row.id);}
   setQuery(...args){Universe.prototype.setQuery.apply(this,args);}
   matches(node){return Universe.prototype.matches.call(this,node);}
   invalidate(){} setTimeCutoff(){} setVersionChain(){return true;} focus(){} setReducedMotion(){}
  },
  startupProject,mountUserSettings(api,projects){
   queueMicrotask(async()=>{
    await events.dispatchEvent({type:'cosmos-user-store-ready'});
    projects.bind({store_id:'synthetic',generation:1,first_project});
   });
  },
  attachWebGLUniverse:()=>({setMode(){}})
 };
 const app=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
 runInNewContext(app.replace(/^import\s+.*$/gm,''),scope,{filename:'renderer/app.js'});
 await new Promise(resolve=>setImmediate(resolve));
 return {get,callbacks,nodes,requests,api,dialog,cancelled,keyEvents,events,render:scope.render,receive:scope.publicState,cleanup:()=>{restoreGlobalDoc?.();}};
}

test('Draft card, inspector and preview follow the same row across list, card, star and project changes',async()=>{
 const {get,callbacks,nodes:[a,b,c,confirmed],requests,dialog,render}=await draftFixture();
 await get('draft-list').querySelector('[data-draft-id="'+a.id+'"]').click();
 await get('memory-list').querySelector('[data-memory-id="'+b.id+'"]').click();
 for(const [select,row,button] of [[null,b,'confirm-draft'],[callbacks.star,a,'detail-confirm'],[callbacks.card,c,'confirm-draft']]){
  select?.(row.id);
  for(const panel of ['draft','detail']){
   assert.equal(get(panel+'-id').textContent,row.id);
   assert.equal(get(panel+'-version').textContent,row.row_version);
   assert.equal(get(panel+'-content').textContent,row.content);
  }
  await get(button).click();
  assert.deepEqual(requests.at(-1),{action:'confirm',memoryId:row.id});
  assert.equal(dialog.open,true);assert.equal(get('approve-operation').disabled,true);
  assert.ok(get('approval-summary').textContent.includes(row.source));
  await get('cancel-operation').click();
 }
 get('project-filter').value='Alpha';render();
 assert.equal(get('draft-count').textContent,'2');
 assert.equal(get('draft-list').querySelector('[data-draft-id="'+c.id+'"]'),null);
 assert.equal(get('draft-card').hidden,true);assert.equal(get('confirm-draft').disabled,true);
 callbacks.star(c.id);await get('detail-confirm').click();
 callbacks.card(a.id);callbacks.card(confirmed.id);
 assert.equal(get('draft-card').hidden,true);assert.equal(get('draft-id').textContent,'');
 await get('confirm-draft').click();assert.equal(requests.length,3);
});

test('Draft confirmation rejects a stale card, re-entry and mismatched preview receipts',async()=>{
 const {get,callbacks,nodes:[a,b],requests,dialog,cancelled,api}=await draftFixture();
 callbacks.star(a.id);
 get('draft-version').textContent=b.row_version;
 await get('confirm-draft').click();assert.equal(requests.length,0);
 for(const mismatch of ['id','version','project']){
  callbacks.card(a.id);
  let release;
  api.preview=operation=>new Promise(resolve=>{
   requests.push({...operation});
   release=()=>resolve({ok:true,previewId:'stale',operation:{...operation,memoryId:mismatch==='id'?b.id:a.id},
    summary:{row_version:mismatch==='version'?b.row_version:a.row_version,galaxy:mismatch==='project'?'Beta':a.galaxy}});
  });
  const pending=get('confirm-draft').click();
  assert.equal(get('detail-confirm').disabled,true);
  await get('detail-confirm').click();callbacks.star(b.id);
  assert.equal(get('draft-id').textContent,a.id);
  release();await pending;
  assert.equal(dialog.open,false);assert.equal(get('status-code').textContent,'SOURCE_CHANGED_REVIEW_AGAIN');
 }
 assert.equal(cancelled.length,3);assert.deepEqual(requests.map(r=>r.memoryId),[a.id,a.id,a.id]);
});

test('A refresh cannot substitute another Draft or bypass a stale read or write hold',async()=>{
 const {get,callbacks,nodes:[a,b],requests,receive}=await draftFixture();
 callbacks.card(a.id);
 receive({ok:true,state:{snapshot_id:'removed',nodes:[b]}});
 assert.equal(get('draft-card').hidden,true);assert.equal(get('confirm-draft').disabled,true);
 callbacks.star(b.id);
 receive({ok:false,code:'READ_FAILED'});
 assert.equal(get('detail-confirm').disabled,true);
 const changed={...b,row_version:'e'.repeat(64),content:'Revised synthetic body'};
 receive({ok:true,state:{snapshot_id:'changed',nodes:[changed]}});
 assert.equal(get('draft-version').textContent,changed.row_version);
 assert.equal(get('draft-content').textContent,changed.content);
 assert.equal(get('detail-confirm').disabled,false);
 receive({ok:true,further_writes_blocked:true,state:{snapshot_id:'held',nodes:[changed]}});
 assert.equal(get('confirm-draft').disabled,true);assert.equal(get('detail-confirm').disabled,true);
 await get('confirm-draft').click();assert.equal(requests.length,0);
});

test('An approved Draft uses its one reviewed preview and does not select the next Draft',async()=>{
 const {get,callbacks,nodes:[a,b],requests,api}=await draftFixture();
 const commits=[];
 api.commit=async request=>{
  commits.push({...request});
  return {ok:true,state:{snapshot_id:'confirmed',nodes:[a,{...b,status:'confirmed',row_version:'f'.repeat(64)}]}};
 };
 callbacks.star(b.id);await get('confirm-draft').click();
 assert.deepEqual(requests,[{action:'confirm',memoryId:b.id}]);
 assert.equal(commits.length,0);
 get('approval-check').checked=true;
 await get('approval-check').dispatchEvent({type:'change'});
 await get('approve-operation').click();
 assert.deepEqual(commits,[{previewId:'synthetic-review'}]);
 assert.equal(get('detail-id').textContent,b.id);
 assert.equal(get('draft-count').textContent,'1');
 assert.equal(get('draft-card').hidden,true);assert.equal(get('confirm-draft').disabled,true);
});

test('Renderer startup and search keep the current view and send the same filtered rows to cards, sidebar and stars',async()=>{
 const {get,nodes,callbacks}=await draftFixture();
 assert.equal(get('project-filter').value,'');
 assert.equal(get('memory-project').value,'');
 assert.equal(get('node-count').textContent,'4');
 async function check(query,expected){
  get('search').value=query;await get('search').dispatchEvent({type:'input'});
  assert.equal(get('memories-view').hidden,false);
  assert.equal(get('universe-view').hidden,true);
  assert.deepEqual(Array.from(callbacks.cards),expected);
  assert.deepEqual(Array.from(callbacks.visible()),expected);
  assert.deepEqual(get('memory-list').querySelectorAll('[data-memory-id]').map(b=>b.dataset.memoryId),expected);
 }
 callbacks.card(nodes[0].id);
 await check(' '+nodes[1].id.toUpperCase()+' ',[nodes[1].id]);
 assert.equal(get('draft-card').hidden,true);
 get('project-filter').value='Beta';await get('project-filter').dispatchEvent({type:'change'});
 await check(nodes[1].id,[]);
 await check('',[nodes[2].id]);
 get('status-filter').value='confirmed';
 await check('',[]);
 const second=await draftFixture('Alpha');
 assert.equal(second.get('project-filter').value,'Alpha');
 assert.equal(second.get('node-count').textContent,'3');
});

test('A project switch or replaced snapshot cancels the already open draft approval',async()=>{
 for(const change of ['project','snapshot']){
  const {get,callbacks,nodes,dialog,api,cancelled,receive}=await draftFixture();
  let commits=0;api.commit=async()=>{commits++;};
  callbacks.card(nodes[0].id);await get('confirm-draft').click();
  assert.equal(dialog.open,true);
  if(change==='project'){
   get('project-filter').value='Alpha';await get('project-filter').dispatchEvent({type:'change'});
  }else receive({ok:true,state:{nodes,snapshot_id:'different'}});
  assert.equal(dialog.open,false);
  assert.equal(cancelled.length,1);
  get('approval-check').checked=true;await get('approval-check').dispatchEvent({type:'change'});
  await get('approve-operation').click();
  assert.equal(commits,0);
 }
});

test('Related evidence is labeled as a relation, never a version or an implied direction',async()=>{
 const {get,callbacks,nodes,requests,receive}=await draftFixture();
 const [a,b,foreign]=nodes;
 const links=[
  {from_id:a.id,to_id:b.id,relation:'related'},
  {from_id:foreign.id,to_id:a.id,relation:'supersedes'},
  {from_id:a.id,to_id:b.id,relation:'supersedes',status:'suggested'},
  {from_id:a.id,to_id:'missing',relation:'supersedes'}];
 receive({ok:true,state:{snapshot_id:'related',nodes,links}});
 callbacks.card(a.id);
 assert.equal(get('relation-summary').textContent,'1 筆相關記憶，尚無前後版本');
 assert.equal(get('show-version-chain').hidden,true);
 const detail=get('detail-relations');
 assert.equal(detail.children.length,1);
 assert.equal(detail.children[0].dataset.relationDirection,undefined);
 assert.match(detail.textContent,/相關/);
 await get('show-version-chain').click();
 assert.equal(get('memories-view').hidden,false);
 assert.equal(get('version-banner').hidden,true);
 assert.doesNotMatch(get('status-text').textContent,/已聚焦/);
 await get('language').click();
 assert.match(get('relation-summary').textContent,/1 related memory.*no previous or next version/i);
 assert.deepEqual(requests,[]);
});

test('Chain focus counts filtered nodes, expands within one project and restores the previous search',async()=>{
 const {get,callbacks,nodes,requests,receive,keyEvents}=await draftFixture();
 const [a,b,foreign,d]=nodes;
 a.kind='decision';b.kind='fact';d.kind='decision';a.tags=['topic:A'];
 const links=[[b,a],[d,b],[d,foreign]].map(([from,to])=>({from_id:from.id,to_id:to.id,relation:'supersedes'}));
 receive({ok:true,state:{snapshot_id:'versions',nodes,links}});
 get('search').value=' '+a.id.toUpperCase()+' ';
 get('kind-filter').value='decision';get('status-filter').value='draft';get('classification-filter').value='topic:A';
 await get('search').dispatchEvent({type:'input'});
 callbacks.card(a.id);
 for(const exit of ['keyboard','button']){
  assert.equal(get('show-version-chain').hidden,false);
  await get('show-version-chain').click();
  assert.equal(get('universe-view').hidden,false);assert.equal(get('version-banner').hidden,false);
  assert.match(get('version-summary').textContent,/3.*2.*隱藏/);
  assert.deepEqual(callbacks.visible(),[a.id]);assert.equal(get('expand-version-chain').hidden,false);
  await get('expand-version-chain').click();
  assert.deepEqual(callbacks.visible(),[a.id,b.id,d.id]);
  assert.equal(get('expand-version-chain').hidden,true);
  assert.equal(get('project-filter').value,'');
  assert.equal(get('memory-project').value,'');
  assert.equal(get('search').value,'');
  callbacks.star(d.id);
  if(exit==='keyboard'){
   let handled=false;
   await keyEvents.dispatchEvent({type:'keydown',key:'Escape',preventDefault(){handled=true;}});
   assert.equal(handled,true);
  }
  else await get('clear-version-chain').click();
  assert.equal(get('version-banner').hidden,true);assert.equal(get('clear-version-chain').hidden,true);
  assert.equal(get('search').value,' '+a.id.toUpperCase()+' ');
  assert.equal(get('kind-filter').value,'decision');assert.equal(get('status-filter').value,'draft');
  assert.equal(get('classification-filter').value,'topic:A');
  assert.equal(get('detail-id').textContent,a.id);
  assert.deepEqual(callbacks.visible(),[a.id]);
 }
 await get('show-version-chain').click();
 await get('expand-version-chain').click();
 receive({ok:true,state:{snapshot_id:'removed',nodes,links:[]}});
 assert.equal(get('version-banner').hidden,true);assert.equal(get('show-version-chain').hidden,true);
 assert.deepEqual(callbacks.visible(),[a.id]);
 assert.deepEqual(requests,[]);
});

test('Clear removes only local search and facets, preserving project and write scope',async()=>{
 const {get,nodes,requests,receive,callbacks}=await draftFixture('Alpha');
 const [a,b,c]=nodes;
 receive({ok:true,state:{snapshot_id:'scope',nodes,links:[
  {from_id:a.id,to_id:b.id,relation:'related'},
  {from_id:c.id,to_id:a.id,relation:'supersedes'},
  {from_id:a.id,to_id:b.id,relation:'related',suggested:true}]}});
 assert.equal(get('clear-memory-filters').disabled,true);
 get('search').value=a.id;
 await get('search').dispatchEvent({type:'input'});
 assert.equal(get('clear-memory-filters').disabled,false);
 assert.equal(get('node-count').textContent,'1');
 assert.match(get('result-scope').textContent,/專案 3 筆/);
 await get('language').click();
 assert.match(get('result-scope').textContent,/3 in project/);
 await get('language').click();
 assert.match(get('hidden-relation-count').textContent,/1 條關係/);
 get('status-filter').value='draft';await get('status-filter').dispatchEvent({type:'change'});
 await get('clear-memory-filters').click();
 assert.equal(get('clear-memory-filters').disabled,true);
 assert.equal(get('status-filter').value,'');
 assert.equal(get('search').value,'');
 assert.equal(get('memory-project').value,'Alpha');
 assert.equal(get('project-filter').value,'Alpha');
 assert.equal(get('hidden-relation-count').hidden,true);
 assert.deepEqual(callbacks.cards,[a.id,b.id,nodes[3].id]);
 assert.deepEqual(requests,[]);
});

test('Inspector ID copy uses the current record, reports a denied clipboard and ignores late success',async()=>{
 const {get,nodes:[a,b],events,callbacks,requests}=await draftFixture();
 const copied=[];
 const copy=get('copy-memory-id'),panel=get('memory-inspector'),toggle=get('toggle-inspector');
 const feedback=get('copy-memory-feedback');
 callbacks.card(a.id);
 await toggle.click();assert.equal(toggle.getAttribute('aria-pressed'),'true');
 panel.scrollTop=240;
 events.navigator={clipboard:{writeText:async text=>{copied.push(text);}}};
 await copy.click();assert.deepEqual(copied,[a.id]);assert.match(feedback.textContent,/已複製/);
 callbacks.card(b.id);assert.equal(feedback.hidden,true);
 assert.equal(panel.scrollTop,0);
 let complete;
 events.navigator.clipboard.writeText=text=>new Promise(resolve=>{copied.push(text);complete=resolve;});
 const slow=copy.click();callbacks.card(a.id);complete();await slow;
 assert.equal(feedback.hidden,true);assert.deepEqual(copied,[a.id,b.id]);
 events.navigator.clipboard.writeText=()=>{throw Error('denied');};
 await copy.click();assert.match(feedback.textContent,/手動/);assert.equal(get('detail-id').textContent,a.id);
 await toggle.click();assert.equal(toggle.getAttribute('aria-pressed'),'false');
 assert.deepEqual(requests,[]);
});

test('Changing facets clears excluded actions but keeps matching draft selections',async()=>{
 const {get,nodes,receive,callbacks,requests}=await draftFixture('Alpha');
 const [a]=nodes;
 a.kind='decision';a.tags=['topic:A'];nodes[1].tags=['topic:B'];
 receive({ok:true,state:{snapshot_id:'facets',nodes,links:[]}});
 for(const [field,keep,exclude] of [['status-filter','draft','confirmed'],['kind-filter','decision','fact'],['classification-filter','topic:A','topic:B']]){
  callbacks.card(a.id);
  get(field).value=keep;
  await get(field).dispatchEvent({type:'change'});
  assert.equal(get('detail-id').textContent,a.id);
  get(field).value=exclude;
  await get(field).dispatchEvent({type:'change'});
  assert.equal(get('selection-detail').hidden,true);
  assert.equal(get('detail-id').textContent,'');
  assert.equal(get('confirm-draft').disabled,true);
  await get('confirm-draft').click();
  await get('clear-memory-filters').click();
 }
 assert.deepEqual(requests,[]);
});

test('App wires read-only handoff/topic recall, 2D supersedes diff expand/restore and contextual inspector close',async()=>{
 const recallCalls=[];
 const {get,nodes,receive,callbacks,events,requests}=await draftFixture('Alpha',{
  withUIExtensions:true,
  api:{
   recallProject:async req=>{
    recallCalls.push(req);
    return {
     ok:true,
     records:[{id:nodes[0].id,title:'Recalled A',kind:'decision',status:'draft',source:'a.md',content:'Recalled content',version_state:'current',cautions:['draft']}],
     warnings:['draft_only'],matched_count:1,next_cursor:null,skipped_memory_ids:[]
    };
   }
  }
 });
 const [a,b,foreign,d]=nodes;
 a.title='V1 plan';a.content='Use option A';
 b.title='V2 plan';b.content='Use option B';
 receive({ok:true,state:{snapshot_id:'wired-snap',nodes,links:[
  {from_id:b.id,to_id:a.id,relation:'supersedes'},
  {from_id:b.id,to_id:d.id,relation:'related'},
  {from_id:b.id,to_id:foreign.id,relation:'supersedes'}
 ]}});

 // Explicit project handoff & topic recall via app.js listeners
 await get('handoff-load').click();
 assert.deepEqual(recallCalls[0],{project:'Alpha',snapshotId:'wired-snap',handoff:true});
 assert.match(get('handoff-results').textContent,/Recalled A/);
 get('handoff-topic-input').value='option';
 await get('handoff-topic-run').click();
 assert.deepEqual(recallCalls[1],{project:'Alpha',snapshotId:'wired-snap',query:'option'});
 // Switching project clears recall results
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 assert.doesNotMatch(get('handoff-results').textContent,/Recalled A/);
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});

 // Filter hides a.id, select b.id -> inline diff & 2D mode expand/restore preserves filters
 get('search').value='V2 plan';
 await get('search').dispatchEvent({type:'input'});
 callbacks.card(b.id);
 assert.equal(get('open-version-diff').hidden,false);
 assert.equal(get('inspector-version-diff').hidden,false);
 assert.match(get('inspector-version-diff').textContent,/Use option A/);
 assert.match(get('inspector-version-diff').textContent,/Use option B/);
 get('memory-inspector').scrollTop=260;
 await get('open-version-diff').click();
 assert.equal(get('universe-view').hidden,false);
 assert.equal(get('universe-3d-scene').hidden,true);
 assert.equal(get('universe-2d-view').hidden,false);
 // Center 2D view is the sole primary diff: inline inspector diff is retracted and inspector scroll resets
 assert.equal(get('memory-inspector').scrollTop,0);
 assert.equal(get('inspector-version-diff').hidden,true);
 assert.equal(get('inspector-version-diff').children.length,0);
 const view2d=get('universe-2d-view');
 assert.ok(view2d.children.findIndex(c=>c.className.includes('diff2d-panel'))<view2d.children.findIndex(c=>c.className.includes('diff2d-chain')));
 assert.match(view2d.textContent,/2 個版本.*1 筆/);
 assert.match(view2d.textContent,/相關 ↔/);
 // Expand temporarily from 2D diff (only one restore button exists), then restore original search filter
 await view2d.querySelector('[data-diff-expand]').click();
 assert.equal(get('search').value,'');
 assert.deepEqual(callbacks.visible(),[a.id,b.id]);
 assert.equal(get('inspector-version-diff').querySelectorAll('[data-diff-restore]').length,0);
 assert.equal(view2d.querySelectorAll('[data-diff-restore]').length,1);
 await view2d.querySelector('[data-diff-restore]').click();
 assert.equal(get('search').value,'V2 plan');
 assert.deepEqual(callbacks.visible(),[b.id]);
 // Switch back to 3D: inline diff restores, center 2D clears, selection stays intact
 await get('universe-mode-3d').click();
 assert.equal(get('universe-3d-scene').hidden,false);
 assert.equal(get('universe-2d-view').hidden,true);
 assert.equal(view2d.children.length,0);
 assert.equal(get('inspector-version-diff').hidden,false);
 assert.equal(get('detail-id').textContent,b.id);
 await get('close-inspector').click();
 assert.equal(get('selection-detail').hidden,true);
 assert.deepEqual(requests,[]);
});

test('RC4: project/all switch, manual import project edit, snapshot change, failure and A->B->A invalidate both import UIs with exact IPC contracts',async t=>{
 const ipcLog=[],invalidations=[];
 const plain=v=>JSON.parse(JSON.stringify(v));
 let autoEnabledBackend=true,nextToken=0;
 let pickGate=null,autoPickGate=null,importPickGate=null,rebuildPrevGate=null,autoStatusGate=null;
 let pickOverride=null,refreshHandler=null;
 const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
 const f=await draftFixture('Alpha',{
  withUIExtensions:true,withRealCenter:true,
  api:{
   refresh:async()=>{if(refreshHandler)return refreshHandler();return {ok:true,state:{snapshot_id:'test-snapshot',nodes:f.nodes,links:[],timeline:[]}};},
   recallProject:async()=>({ok:true,records:[{id:f.nodes[0].id,title:'Live Recall Card',kind:'decision',status:'confirmed',source:'a.md',content:'Active recall content',version_state:'current',cautions:[]}],warnings:['partial'],matched_count:2,next_cursor:1,skipped_memory_ids:[]}),
   invalidateImportScope:(...args)=>{invalidations.push(plain(args));if(args[0]==='project')autoEnabledBackend=false;return Promise.resolve({ok:true});},
   memoryCenterStatus:async()=>({ok:true,management:{enabled:true,phase:'READY',counts:{memories:4,projects:2,relations:0}}}),
   pipelineStatus:async()=>({ok:true,pipeline:{phase:'idle'}}),
   autoStatus:async()=>{
    if(autoStatusGate){const g=autoStatusGate;autoStatusGate=null;return g.promise;}
    return {ok:true,auto_status:{enabled:autoEnabledBackend,folder_label:autoEnabledBackend?'AlphaDir':''}};
   },
   pipelinePick:async req=>{
    ipcLog.push(['pipelinePick',plain(req)]);
    if(pickOverride){const fn=pickOverride;pickOverride=null;return fn(req);}
    if(pickGate){const g=pickGate;pickGate=null;return g.promise;}
    return {ok:true,source_preview:{token:'pipe-tok-'+(++nextToken),label:'Folder '+nextToken}};
   },
   pipelineStart:async req=>{ipcLog.push(['pipelineStart',plain(req)]);return {ok:true,pipeline:{phase:'running',total:1,processed:0}};},
   memoryCenterPreview:async req=>{
    ipcLog.push(['memoryCenterPreview',plain(req)]);
    if(req.action==='rebuild'&&rebuildPrevGate){const g=rebuildPrevGate;rebuildPrevGate=null;return g.promise;}
    return {ok:true,previewId:'mc-prev-'+(++nextToken),summary:{counts:{memories:4,projects:2,relations:0}}};
   },
   memoryCenterCommit:async req=>{ipcLog.push(['memoryCenterCommit',plain(req)]);return {ok:true,code:'OK'};},
   autoPick:async req=>{
    ipcLog.push(['autoPick',plain(req)]);
    if(autoPickGate){const g=autoPickGate;autoPickGate=null;return g.promise;}
    return {ok:true,folder:{token:'auto-tok-'+(++nextToken),label:'AutoDir '+nextToken}};
   },
   autoEnable:async req=>{ipcLog.push(['autoEnable',plain(req)]);return {ok:true,code:'AUTO_ENABLED'};},
   importPick:async req=>{
    ipcLog.push(['importPick',plain(req)]);
    if(importPickGate){const g=importPickGate;importPickGate=null;return g.promise;}
    return {ok:true,import_preview:{token:'imp-tok-'+(++nextToken),records_count:1,files:[{name:'a.md'}]}};
   },
   importCommit:async req=>{ipcLog.push(['importCommit',plain(req)]);return {ok:true,code:'IMPORTED',state:{snapshot_id:'test-snapshot',nodes:f.nodes,links:[],timeline:[]}};},
   importExistingPreview:async req=>{ipcLog.push(['importExistingPreview',plain(req)]);return {ok:true,import_preview:{token:'ext-tok-'+(++nextToken),records_count:2}};},
   importExistingCommit:async req=>{ipcLog.push(['importExistingCommit',plain(req)]);return {ok:true,code:'IMPORTED',state:{snapshot_id:'test-snapshot',nodes:f.nodes,links:[],timeline:[]}};}
  }
 });
 t.after(()=>f.cleanup());
 const {get,callbacks,events,dialog,receive}=f;
 const center=callbacks.center;
 await center.load();

 // 1. Startup initial load must NOT call invalidateImportScope('project')
 assert.equal(invalidations.some(a=>a[0]==='project'),false);
 assert.equal(center.project,'Alpha');

 // 2a. Repro exact scenario: Alpha folder + automatic + approved in MemoryCenter, then switch sidebar to Beta
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 assert.deepEqual(ipcLog.at(-1),['pipelinePick',{kind:'folder',project:'Alpha',snapshot_id:'test-snapshot'}]);
 const autoChk=get('memory-center').querySelector('[data-center-automatic]');
 const appChk=get('memory-center').querySelector('[data-source-approved]');
 autoChk.checked=true;await autoChk.dispatchEvent({type:'change'});
 // In rules mode, rebuild-preview MUST stay disabled until sourceApproved is checked!
 assert.equal(get('memory-center').querySelector('[data-center-action="rebuild-preview"]').disabled,true);
 appChk.checked=true;await appChk.dispatchEvent({type:'change'});
 assert.equal(get('memory-center').querySelector('[data-center-action="rebuild-preview"]').disabled,false);
 assert.equal(get('memory-center').querySelector('[data-center-action="pipeline-start"]').disabled,false);
 invalidations.length=0;
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 assert.equal(center.source,null);
 assert.equal(center.sourceApproved,false);
 assert.equal(center.automaticChoice,false);
 assert.equal(get('memory-center').querySelector('[data-center-action="pipeline-start"]'),null);
 assert.equal(get('memory-center').querySelector('[data-center-action="rebuild-preview"]').disabled,true);
 assert.equal(ipcLog.some(([name])=>name==='pipelineStart'),false);

 // 2b. Rail autoFolder + slow pre-switch autoStatus -> switch Beta -> Alpha clears autoFolder & discards stale autoStatus
 await get('auto-pick').click();
 assert.deepEqual(ipcLog.at(-1),['autoPick',{project:'Beta',snapshot_id:'test-snapshot'}]);
 assert.equal(get('auto-enable').disabled,false);
 const staleAuto=deferred();autoStatusGate=staleAuto;
 const slowRefresh=get('auto-refresh').click();
 invalidations.length=0;
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 staleAuto.resolve({ok:true,auto_status:{enabled:true,folder_label:'StaleBetaDir'}});
 await slowRefresh;await new Promise(r=>setImmediate(r));
 assert.doesNotMatch(get('auto-folder').textContent,/StaleBetaDir/);
 assert.equal(get('auto-enable').disabled,true);
 assert.equal(ipcLog.some(([name])=>name==='autoEnable'),false);

 // 3. Switch to "All projects" ('') also calls invalidateImportScope('project') and clears both UIs
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 invalidations.length=0;
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:''}});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 assert.equal(center.source,null);
 assert.equal(center.project,'');

 // 4. Manual edits to [data-center-project] and #import-project call invalidateImportScope('project') and clear both UIs
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 const centerInput=get('memory-center').querySelector('[data-center-project]');
 centerInput.focus();centerInput.value='Gamma';
 invalidations.length=0;
 await centerInput.dispatchEvent({type:'input'});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 assert.equal(center.source,null);
 assert.equal(get('memory-center').querySelector('[data-center-project]'),centerInput);

 // Edit #import-project while a rail import approval dialog is open -> closes dialog & clears center too
 await get('import-files').click();
 assert.equal(dialog.open,true);
 invalidations.length=0;
 get('import-project').value='Delta';
 await get('import-project').dispatchEvent({type:'input'});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 assert.equal(dialog.open,false);
 assert.equal(center.source,null);

 // 5. Exact IPC contracts for all 10 calls (including approved:true on pipelineStart & rebuild preview; reset unchanged)
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 // pipelinePick + pipelineStart
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 const tokPipe=center.source.token;
 get('memory-center').querySelector('[data-center-automatic]').checked=true;
 await get('memory-center').querySelector('[data-center-automatic]').dispatchEvent({type:'change'});
 get('memory-center').querySelector('[data-source-approved]').checked=true;
 await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
 await get('memory-center').querySelector('[data-center-action="pipeline-start"]').click();
 assert.deepEqual(ipcLog.at(-1),['pipelineStart',{token:tokPipe,project:'Beta',snapshot_id:'test-snapshot',approved:true,automatic:true}]);

 // rebuild preview + commit (requires explicit checkbox) vs reset preview + commit (unchanged)
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 const tokRebuild=center.source.token;
 assert.equal(get('memory-center').querySelector('[data-center-action="rebuild-preview"]').disabled,true);
 get('memory-center').querySelector('[data-source-approved]').checked=true;
 await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
 await get('memory-center').querySelector('[data-center-action="rebuild-preview"]').click();
 assert.deepEqual(ipcLog.at(-1),['memoryCenterPreview',{action:'rebuild',sourceToken:tokRebuild,project:'Beta',snapshot_id:'test-snapshot',approved:true,automatic:false}]);
 const rebuildPrevId=center.preview.previewId;
 const mcDlg=get('memory-center').querySelector('[data-center-dialog]');
 mcDlg.querySelector('[data-center-typed]').value='RESET';
 mcDlg.querySelector('[data-center-check]').checked=true;
 await mcDlg.querySelector('[data-center-check]').dispatchEvent({type:'change'});
 await mcDlg.querySelector('[data-center-action="preview-commit"]').click();
 assert.deepEqual(ipcLog.at(-1),['memoryCenterCommit',{previewId:rebuildPrevId,confirmation:'RESET',project:'Beta',snapshot_id:'test-snapshot'}]);

 // General reset stays unchanged (no project/snapshot_id/approved)
 await get('memory-center').querySelector('[data-center-action="reset-preview"]').click();
 assert.deepEqual(ipcLog.at(-1),['memoryCenterPreview',{action:'reset'}]);
 const resetPrevId=center.preview.previewId;
 const resetDlg=get('memory-center').querySelector('[data-center-dialog]');
 resetDlg.querySelector('[data-center-typed]').value='RESET';
 resetDlg.querySelector('[data-center-check]').checked=true;
 await resetDlg.querySelector('[data-center-check]').dispatchEvent({type:'change'});
 await resetDlg.querySelector('[data-center-action="preview-commit"]').click();
 assert.deepEqual(ipcLog.at(-1),['memoryCenterCommit',{previewId:resetPrevId,confirmation:'RESET'}]);

 // importPick + importCommit
 await get('import-files').click();
 assert.deepEqual(ipcLog.at(-1),['importPick',{project:'Beta',snapshot_id:'test-snapshot'}]);
 get('approval-check').checked=true;await get('approval-check').dispatchEvent({type:'change'});
 await get('approve-operation').click();
 assert.equal(ipcLog.at(-1)[0],'importCommit');
 assert.deepEqual(Object.keys(ipcLog.at(-1)[1]).sort(),['project','snapshot_id','token']);
 assert.equal(ipcLog.at(-1)[1].project,'Beta');assert.equal(ipcLog.at(-1)[1].snapshot_id,'test-snapshot');

 // importExistingPreview + importExistingCommit
 await get('import-existing').click();
 assert.deepEqual(ipcLog.at(-1),['importExistingPreview',{project:'Beta',snapshot_id:'test-snapshot'}]);
 get('approval-check').checked=true;await get('approval-check').dispatchEvent({type:'change'});
 await get('approve-operation').click();
 assert.equal(ipcLog.at(-1)[0],'importExistingCommit');
 assert.equal(ipcLog.at(-1)[1].project,'Beta');assert.equal(ipcLog.at(-1)[1].snapshot_id,'test-snapshot');

 // autoPick + autoEnable
 await get('auto-pick').click();
 assert.deepEqual(ipcLog.at(-1),['autoPick',{project:'Beta',snapshot_id:'test-snapshot'}]);
 await get('auto-enable').click();
 get('approval-check').checked=true;await get('approval-check').dispatchEvent({type:'change'});
 await get('approve-operation').click();
 assert.equal(ipcLog.at(-1)[0],'autoEnable');
 assert.equal(ipcLog.at(-1)[1].project,'Beta');assert.equal(ipcLog.at(-1)[1].snapshot_id,'test-snapshot');

 // 6. Snapshot change uses invalidateImportScope() with NO args (does NOT pass 'project') and clears rebuild preview & source
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 get('memory-center').querySelector('[data-source-approved]').checked=true;
 await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
 await get('memory-center').querySelector('[data-center-action="rebuild-preview"]').click();
 assert.ok(center.preview);
 invalidations.length=0;
 receive({ok:true,state:{snapshot_id:'snap-2',nodes:f.nodes,links:[],timeline:[]}});
 assert.deepEqual(invalidations.at(-1),[]);
 assert.equal(center.source,null);
 assert.equal(center.preview,null);

 // 7. Source replacement + cancel & pick failure clear prior approved source with no-arg invalidateImportScope()
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 get('memory-center').querySelector('[data-source-approved]').checked=true;
 await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
 assert.ok(center.source);
 pickOverride=async()=>({ok:false,cancelled:true,code:'CANCELLED'});
 invalidations.length=0;
 await get('memory-center').querySelector('[data-center-action="pick-files"]').click();
 assert.equal(center.source,null);
 assert.equal(center.sourceApproved,false);
 assert.deepEqual(invalidations.at(-1),[]);

 // 8. A->B->A delayed pipelinePick, autoPick, importPick and rebuild preview are ALL silently discarded
 // WITHOUT calling invalidateImportScope() (so a newly picked source cannot be revoked by a late reply!)
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 const gatePipe=pickGate=deferred();
 const latePipe=get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 invalidations.length=0;
 gatePipe.resolve({ok:true,source_preview:{token:'stale-aba-token',label:'Stale ABA'}});
 await latePipe;
 assert.equal(center.source,null);
 assert.equal(invalidations.length,0);

 // Cross-path race: slow Alpha autoPick -> switch to Beta -> pick new valid Beta MemoryCenter source ->
 // slow Alpha autoPick arrives late -> must NOT call invalidateImportScope() or revoke Beta's new source!
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 const gateAuto=autoPickGate=deferred();
 const lateAutoPick=get('auto-pick').click();
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 const betaNewTok=center.source.token;
 assert.ok(betaNewTok);
 invalidations.length=0;
 gateAuto.resolve({ok:true,folder:{token:'stale-auto-aba',label:'Stale Auto ABA'}});
 await lateAutoPick;
 assert.equal(get('auto-enable').disabled,true);
 assert.equal(invalidations.length,0);
 assert.equal(center.source?.token,betaNewTok);

 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 const gateImp=importPickGate=deferred();
 const lateImp=get('import-files').click();
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 invalidations.length=0;
 gateImp.resolve({ok:true,import_preview:{token:'stale-imp-aba',records_count:1}});
 await lateImp;
 assert.equal(dialog.open,false);
 assert.equal(invalidations.length,0);

 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 get('memory-center').querySelector('[data-source-approved]').checked=true;
 await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
 const gateRebuild=rebuildPrevGate=deferred();
 const lateRebuildPrev=get('memory-center').querySelector('[data-center-action="rebuild-preview"]').click();
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Beta'}});
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 invalidations.length=0;
 gateRebuild.resolve({ok:true,previewId:'stale-rebuild-aba',summary:{counts:{memories:4,projects:2,relations:0}}});
 await lateRebuildPrev;
 assert.equal(center.preview,null);
 assert.equal(invalidations.length,0);

 // 9. Real-browser HTMLCollection compatibility: read-only non-Array children (no .filter, throws on set)
 // must NOT throw during direct project edit or snapshot change while editing!
 const lockHTMLCollection=el=>{
  const backing=el.children;
  Object.defineProperty(el,'children',{
   configurable:true,
   get(){
    const collection={length:backing.length,[Symbol.iterator](){return backing[Symbol.iterator]();}};
    for(let i=0;i<backing.length;i++)collection[i]=backing[i];
    return collection;
   },
   set(){throw TypeError('Cannot assign to read-only HTMLCollection property children');}
  });
  el.removeChild=child=>{const i=backing.indexOf(child);if(i>=0){backing.splice(i,1);child.parentElement=null;}return child;};
  el.append=(...nodes)=>{for(const n of nodes){if(n.parentElement)n.parentElement.removeChild(n);n.parentElement=el;backing.push(n);}};
 };
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 const organizeCard=get('memory-center').querySelector('.center-organize');
 const editInput=get('memory-center').querySelector('[data-center-project]');
 lockHTMLCollection(organizeCard);
 editInput.focus();editInput.value='Epsilon';
 await editInput.dispatchEvent({type:'input'});
 assert.equal(get('memory-center').querySelector('.center-source'),null);
 assert.equal(get('memory-center').querySelector('[data-center-project]'),editInput);
 // Snapshot change while editing with read-only HTMLCollection also removes source cleanly
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 const organizeCard2=get('memory-center').querySelector('.center-organize');
 const editInput2=get('memory-center').querySelector('[data-center-project]');
 lockHTMLCollection(organizeCard2);
 editInput2.focus();
 receive({ok:true,state:{snapshot_id:'snap-3',nodes:f.nodes,links:[],timeline:[]}});
 assert.equal(get('memory-center').querySelector('.center-source'),null);
 assert.equal(get('memory-center').querySelector('[data-center-project]'),editInput2);

 // 10. Real app.js #refresh failure ({ok:false}) AND transport throw (unchanged snapshot_id) must pass invalid snapshot
 // to recallHandoff (clearing old cards & disabling load/topic/next) AND clear source authorization!
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 for(const mode of ['read_failed','throw']){
  refreshHandler=async()=>({ok:true,state:{snapshot_id:'snap-3',nodes:f.nodes,links:[],timeline:[]}});
  await get('refresh').click();
  await get('handoff-load').click();
  assert.match(get('handoff-results').textContent,/Live Recall Card/);
  assert.equal(get('handoff-next').hidden,false);
  assert.equal(get('handoff-next').disabled,false);
  await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
  get('memory-center').querySelector('[data-source-approved]').checked=true;
  await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
  assert.equal(center.sourceApproved,true);
  invalidations.length=0;
  refreshHandler=mode==='throw'
   ?async()=>{throw Error('synthetic bridge transport failure');}
   :async()=>({ok:false,code:'READ_REJECTED'});
  await get('refresh').click();
  assert.doesNotMatch(get('handoff-results').textContent,/Live Recall Card/);
  assert.equal(get('handoff-next').hidden,true);
  assert.equal(get('handoff-load').disabled,true);
  assert.equal(get('handoff-topic-run').disabled,true);
  assert.equal(center.source,null);
  assert.equal(center.sourceApproved,false);
  assert.deepEqual(invalidations.at(-1),[]);
 }

 // 11. Direct #project-filter change (not sidebar) AND navigating to All ('') trigger invalidateImportScope('project')
 refreshHandler=async()=>({ok:true,state:{snapshot_id:'snap-3',nodes:f.nodes,links:[],timeline:[]}});
 await get('refresh').click();
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:'Alpha'}});
 // Even if both target inputs were manually set to Beta before changing #project-filter directly from Alpha -> Beta
 get('memory-center').querySelector('[data-center-project]').value='Beta';
 await get('memory-center').querySelector('[data-center-project]').dispatchEvent({type:'input'});
 get('import-project').value='Beta';
 await get('import-project').dispatchEvent({type:'input'});
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 assert.ok(center.source);
 invalidations.length=0;
 get('project-filter').value='Beta';
 await get('project-filter').dispatchEvent({type:'change'});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 assert.equal(center.source,null);

 // Direct #project-filter change to '' (All projects) also triggers invalidateImportScope('project')
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 invalidations.length=0;
 get('project-filter').value='';
 await get('project-filter').dispatchEvent({type:'change'});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(invalidations.at(-1),['project']);
 assert.equal(center.source,null);
});

test('RC4: connect modelSetup switches to visible organize proposals view, 2D focusMemory restores 3D canvas, and IME composing Enter does not submit',async t=>{
 const recallCalls=[];
 const f=await draftFixture('Alpha',{
  withUIExtensions:true,
  api:{recallProject:async req=>{recallCalls.push(req);return {ok:true,records:[],warnings:[],matched_count:0,next_cursor:null,skipped_memory_ids:[]};}}
 });
 const {get,callbacks,nodes,receive}=f;
 // Connect page modelSetup switches area to organize + proposals tab + opens models
 callbacks.viewModes.area='connect';
 callbacks.modelSetup();
 assert.equal(callbacks.viewModes.area,'organize');
 assert.equal(callbacks.viewModes.organizeTab,'proposals');
 assert.equal(get('manage-view').hidden,false);
 assert.equal(callbacks.openModels,1);

 // 2D mode -> focusMemory (#focus-selected) restores 3D canvas
 const [a,b]=nodes;
 receive({ok:true,state:{snapshot_id:'s-3d',nodes,links:[{from_id:b.id,to_id:a.id,relation:'supersedes'}]}});
 callbacks.card(b.id);
 await get('open-version-diff').click();
 assert.equal(get('universe-3d-scene').hidden,true);
 assert.equal(get('universe-2d-view').hidden,false);
 await get('focus-selected').click();
 assert.equal(get('universe-3d-scene').hidden,false);
 assert.equal(get('universe-2d-view').hidden,true);

 // IME composition Enter must NOT submit handoff-topic-input or memory-command
 get('handoff-topic-input').value='中文查詢';
 for(const ime of [{key:'Enter',isComposing:true},{key:'Enter',keyCode:229},{key:'Process',isComposing:true}]){
  await get('handoff-topic-input').dispatchEvent({type:'keydown',preventDefault(){},...ime});
 }
 assert.equal(recallCalls.length,0);
 await get('handoff-topic-input').dispatchEvent({type:'keydown',key:'Enter',isComposing:false,preventDefault(){}});
 assert.equal(recallCalls.length,1);

 get('memory-command').value='找回上次決策';
 for(const ime of [{key:'Enter',isComposing:true},{key:'Enter',keyCode:229}]){
  await get('memory-command').dispatchEvent({type:'keydown',preventDefault(){},...ime});
 }
 assert.equal(get('command-result').hidden,true);
 await get('memory-command').dispatchEvent({type:'keydown',key:'Enter',isComposing:false,preventDefault(){}});
 assert.equal(get('command-result').hidden,false);
});

test('PR33 P1+P2: app.js + MemoryCenter keep " Atlas " distinct from "Atlas" across select/import/auto/rebuild/add/classify/approval and unlock stale handoff on same-bytes refresh',async t=>{
 const padded=' Atlas ',plain='Atlas';
 const paddedNode={id:'star-000000000011',title:'Padded Note',content:'Padded body',source:'synthetic://p',galaxy:padded,kind:'decision',status:'confirmed',privacy:'private',tags:'[]',row_version:'1'.repeat(64),created_at:'2026-10-02T00:00:00Z',updated_at:'2026-10-02T00:00:00Z'};
 const paddedDraft={id:'star-000000000013',title:'Padded Draft',content:'Draft body',source:'synthetic://pd',galaxy:padded,kind:'decision',status:'draft',privacy:'private',tags:'[]',row_version:'3'.repeat(64),created_at:'2026-10-03T00:00:00Z',updated_at:'2026-10-03T00:00:00Z'};
 const plainNode={id:'star-000000000022',title:'Plain Note',content:'Plain body',source:'synthetic://q',galaxy:plain,kind:'decision',status:'confirmed',privacy:'private',tags:'[]',row_version:'2'.repeat(64),created_at:'2026-10-01T00:00:00Z',updated_at:'2026-10-01T00:00:00Z'};
 const snapObj=()=>({snapshot_id:'snap-p1',database_identity:'db-p1',source_sha256:'c'.repeat(64),nodes:[paddedNode,paddedDraft,plainNode],drafts:[paddedDraft],links:[],timeline:[]});

 const recorded={pick:[],start:[],preview:[],commit:[],importPick:[],autoPick:[],recall:[],invalidations:[]};
 let refreshHandler=async()=>({ok:true,state:snapObj()});
 let recallHandler=async req=>{
  recorded.recall.push(req);
  return {ok:true,records:[{id:paddedNode.id,title:paddedNode.title,kind:'decision',status:'confirmed',source:paddedNode.source,content:paddedNode.content,version_state:'current',cautions:[]}],warnings:[],matched_count:1,next_cursor:null,skipped_memory_ids:[]};
 };
 const f=await draftFixture(padded,{
  withUIExtensions:true,withRealCenter:true,
  api:{
   getState:async()=>refreshHandler(),
   refresh:async()=>refreshHandler(),
   recallProject:async req=>recallHandler(req),
   invalidateImportScope:async(...a)=>{recorded.invalidations.push(a);return {ok:true};},
   memoryCenterStatus:async()=>({ok:true,management:{enabled:true,phase:'READY',generation:1,counts:{memories:2,projects:2,relations:0},backups:[]}}),
   pipelineStatus:async()=>({ok:true,pipeline:{phase:'idle',engine:'local_rules_v1',model_used:false,agents:{},items:[],suggestions:[]}}),
   pipelinePick:async req=>{recorded.pick.push(req);return {ok:true,source_preview:{token:'tok-'+recorded.pick.length,kind:req.kind,label:'docs',records_count:1}};},
   pipelineStart:async req=>{recorded.start.push(req);return {ok:true,pipeline:{phase:'running',engine:'local_rules_v1',model_used:false,agents:{},items:[]}};},
   memoryCenterPreview:async req=>{recorded.preview.push(req);return {ok:true,previewId:'mc-prev-1',summary:{counts:{memories:2,projects:2,relations:0}}};},
   memoryCenterCommit:async req=>{recorded.commit.push(req);return {ok:true,code:'REBUILT'};},
   importPick:async req=>{recorded.importPick.push(req);return {ok:true,import_preview:{token:'imp-1',source_name:'notes.md',scope:req.project,records_count:1,files:[{name:'notes.md',bytes:12}]}};},
   autoPick:async req=>{recorded.autoPick.push(req);return {ok:true,folder:{token:'auto-1',label:'inbox'}};},
   preview:async req=>{
    recorded.preview.push(req);
    const summary=req.action==='confirm'
     ?{galaxy:paddedDraft.galaxy,row_version:paddedDraft.row_version}
     :{galaxy:req.galaxy};
    return {ok:true,previewId:'core-prev-1',operation:req,summary};
   },
   commit:async()=>({ok:true,state:snapObj()})
  }
 });
 t.after(()=>f.cleanup());
 const {get,events,callbacks,receive}=f;
 const center=callbacks.center;
 receive({ok:true,state:snapObj()});
 center.visible=true;await center.load();

 // 1. #project-filter preserves exact option values and renders distinguishable labels for " Atlas " vs "Atlas"
 const filterOpts=get('project-filter').querySelectorAll('option');
 assert.equal(filterOpts.find(o=>o.value===padded)?.textContent,'" Atlas "');
 assert.equal(filterOpts.find(o=>o.value===plain)?.textContent,'Atlas');

 // 2. Select " Atlas " -> handoff, memoryCenter, import-project, memory-project receive exact " Atlas "
 await events.dispatchEvent({type:'cosmos-project-selected',detail:{project:padded}});
 assert.equal(get('project-filter').value,padded);
 assert.equal(get('import-project').value,padded);
 assert.equal(center.project,padded);
 await get('handoff-load').click();
 assert.equal(recorded.recall.at(-1)?.project,padded);

 // 3. MemoryCenter pick/start/rebuild carry exact " Atlas ", and editing " Atlas " -> "Atlas" invalidates scope
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 assert.equal(recorded.pick.at(-1)?.project,padded);
 assert.match(get('memory-center').querySelector('.center-source').textContent,/" Atlas "/);
 get('memory-center').querySelector('[data-source-approved]').checked=true;
 await get('memory-center').querySelector('[data-source-approved]').dispatchEvent({type:'change'});
 await get('memory-center').querySelector('[data-center-action="rebuild-preview"]').click();
 assert.equal(recorded.preview.at(-1)?.project,padded);
 assert.match(get('memory-center').querySelector('[data-center-dialog]').textContent,/" Atlas "/);
 await get('memory-center').querySelector('[data-center-action="preview-cancel"]').click();

 // Re-pick on " Atlas ", then edit [data-center-project] from " Atlas " -> "Atlas" -> MUST invalidate!
 await get('memory-center').querySelector('[data-center-action="pick-folder"]').click();
 assert.ok(center.source);
 recorded.invalidations.length=0;
 const centerInput=get('memory-center').querySelector('[data-center-project]');
 centerInput.value=plain;
 await centerInput.dispatchEvent({type:'input'});
 assert.equal(center.source,null);
 assert.deepEqual(recorded.invalidations.at(-1),['project']);

 // 4. Sidebar #import-project pick & autoPick preserve " Atlas " and edit " Atlas " -> "Atlas" invalidates
 get('import-project').value=padded;
 await get('import-project').dispatchEvent({type:'input'});
 await get('auto-pick').click();
 assert.equal(recorded.autoPick.at(-1)?.project,padded);
 assert.equal(get('auto-enable').disabled,false);
 recorded.invalidations.length=0;
 get('import-project').value=plain;
 await get('import-project').dispatchEvent({type:'input'});
 assert.equal(get('auto-enable').disabled,true);
 assert.deepEqual(recorded.invalidations.at(-1),['project']);

 // 5. Add form & classification preserve exact " Atlas ", display '" Atlas "' in approval dialog, and reject whitespace-only
 get('memory-project').value='   ';
 get('memory-title').value='T';get('memory-content').value='C';get('memory-source').value='s://x';
 const previewsBeforeBlank=recorded.preview.length;
 await get('add-form').dispatchEvent({type:'submit',preventDefault(){}});
 assert.equal(recorded.preview.length,previewsBeforeBlank);

 get('memory-project').value=padded;
 await get('add-form').dispatchEvent({type:'submit',preventDefault(){}});
 await new Promise(r=>setImmediate(r));
 assert.equal(recorded.preview.at(-1)?.action,'add');
 assert.equal(recorded.preview.at(-1)?.galaxy,padded);
 assert.match(get('approval-summary').textContent,/" Atlas "/);
 await get('cancel-operation').click();

 f.callbacks.card(paddedNode.id);
 get('classification-project').value=padded;
 await get('save-classification').click();
 await new Promise(r=>setImmediate(r));
 assert.equal(recorded.preview.at(-1)?.action,'classify');
 assert.equal(recorded.preview.at(-1)?.galaxy,padded);
 assert.match(get('approval-summary').textContent,/" Atlas "/);
 await get('cancel-operation').click();

 // Confirming an existing draft in " Atlas " displays '" Atlas "' via generic summary.galaxy
 f.callbacks.card(paddedDraft.id);
 await get('detail-confirm').click();
 await new Promise(r=>setImmediate(r));
 assert.equal(recorded.preview.at(-1)?.action,'confirm');
 assert.match(get('approval-summary').textContent,/" Atlas "/);
 await get('cancel-operation').click();

 // 6. P2 end-to-end in app.js: SOURCE_CHANGED_REVIEW_AGAIN followed by same-bytes #refresh unlocks handoff!
 recallHandler=async req=>{recorded.recall.push(req);return {ok:false,code:'SOURCE_CHANGED_REVIEW_AGAIN'};};
 await get('handoff-load').click();
 assert.equal(get('handoff-load').disabled,true);
 assert.ok(get('handoff-results').querySelector('[data-recall-refresh]'));
 // Refresh returns a fresh response with IDENTICAL snapshot_id, database_identity & source_sha256
 await get('handoff-results').querySelector('[data-recall-refresh]').click();
 await new Promise(r=>setImmediate(r));
 assert.equal(get('handoff-load').disabled,false);
 recallHandler=async req=>{
  recorded.recall.push(req);
  return {ok:true,records:[{id:paddedNode.id,title:paddedNode.title,kind:'decision',status:'confirmed',source:paddedNode.source,content:paddedNode.content,version_state:'current',cautions:[]}],warnings:[],matched_count:1,next_cursor:null,skipped_memory_ids:[]};
 };
 await get('handoff-load').click();
 assert.match(get('handoff-results').textContent,/Padded Note/);
});

test('RC7: app.js wires optional #handoff-topic-hint, pageToken pagination, input-edit invalidation, clear, and IME-safe Enter on both inputs',async t=>{
 const calls=[];
 const tok='d'.repeat(64);
 const f=await draftFixture('Alpha',{
  withUIExtensions:true,
  api:{
   recallProject:async req=>{
    calls.push(req);
    if(req.cursor===1){
     return {
      ok:true,detail_status:'possible_match',
      records:[{id:'star-dddddddddddd',title:'Night sail boarding',kind:'fact',status:'confirmed',source:'synthetic:d',content:'Boards at 7pm from South Pier.',version_state:'current',cautions:[],detail_match:true}],
      warnings:[],matched_count:2,next_cursor:null,skipped_memory_ids:[]
     };
    }
    return {
     ok:true,detail_status:'related_only',
     records:[{id:'star-aaaaaaaaaaaa',title:'Night sail plan',kind:'decision',status:'confirmed',source:'synthetic:a',content:'Meet at South Pier at 7pm.',version_state:'current',cautions:[],detail_match:false}],
     warnings:['partial'],matched_count:2,next_cursor:1,next_page_token:tok,skipped_memory_ids:[]
    };
   }
  }
 });
 t.after(()=>f.cleanup());
 const {get}=f;
 const hintInput=get('handoff-topic-hint');
 const topicInput=get('handoff-topic-input');
 assert.ok(hintInput);

 // 1. IME composition Enter on #handoff-topic-hint does NOT submit
 hintInput.value='星港夜航';
 topicInput.value='票價多少？';
 for(const ime of [{key:'Enter',isComposing:true},{key:'Enter',keyCode:229},{key:'Process',isComposing:true}]){
  await hintInput.dispatchEvent({type:'keydown',preventDefault(){},...ime});
 }
 assert.equal(calls.length,0);

 // 2. Real Enter on #handoff-topic-hint submits topic recall with topicHint (and no pageToken on page 1)
 await hintInput.dispatchEvent({type:'keydown',key:'Enter',isComposing:false,preventDefault(){}});
 await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,1);
 assert.equal(calls[0].query,'票價多少？');
 assert.equal(calls[0].topicHint,'星港夜航');
 assert.equal('pageToken' in calls[0],false);
 assert.ok(get('handoff-results').querySelector('[data-detail-status="related_only"]'));
 assert.equal(get('handoff-next').hidden,false);

 // 3. Clicking #handoff-next forwards cursor, pageToken, query & topicHint and upgrades banner
 await get('handoff-next').click();
 await new Promise(r=>setImmediate(r));
 assert.equal(calls.length,2);
 assert.equal(calls[1].cursor,1);
 assert.equal(calls[1].pageToken,tok);
 assert.equal(calls[1].query,'票價多少？');
 assert.equal(calls[1].topicHint,'星港夜航');
 assert.ok(get('handoff-results').querySelector('[data-detail-status="possible_match"]'));
 assert.equal(get('handoff-next').hidden,true);

 // 4. Editing #handoff-topic-input or #handoff-topic-hint clears stale results & hides #handoff-next without wiping edits
 await get('handoff-topic-run').click();
 await new Promise(r=>setImmediate(r));
 assert.equal(get('handoff-next').hidden,false);
 topicInput.value='幾點集合？';
 await topicInput.dispatchEvent({type:'input'});
 assert.equal(get('handoff-next').hidden,true);
 assert.equal(get('handoff-results').querySelector('[data-detail-status]'),null);
 assert.equal(topicInput.value,'幾點集合？');

 await get('handoff-topic-run').click();
 await new Promise(r=>setImmediate(r));
 assert.equal(get('handoff-next').hidden,false);
 hintInput.value='星港新航線';
 await hintInput.dispatchEvent({type:'input'});
 assert.equal(get('handoff-next').hidden,true);
 assert.equal(get('handoff-results').querySelector('[data-detail-status]'),null);
 assert.equal(hintInput.value,'星港新航線');

 // 5. #handoff-clear clears BOTH inputs and results; blank topicHint is omitted on next run
 await get('handoff-clear').click();
 assert.equal(topicInput.value,'');
 assert.equal(hintInput.value,'');
 topicInput.value='票價多少？';
 hintInput.value='   ';
 await get('handoff-topic-run').click();
 await new Promise(r=>setImmediate(r));
 assert.equal('topicHint' in calls.at(-1),false);
});

test('RC8: app.js highlights detail_span in long recall card and clicking card opens full original content in inspector',async t=>{
 const prefix='🌊航前事項說明。'.repeat(40);
 const clue='星港夜航改為晚上七點在南碼頭集合。';
 const suffix='現場紀念照每張 150 元。'.repeat(20);
 const fullText=prefix+clue+suffix;
 const spanStart=[...prefix].length;
 const spanEnd=spanStart+[...clue].length;
 const longNode={id:'star-eeeeeeeeeeee',galaxy:'Alpha',status:'confirmed',kind:'decision',title:'星港夜航決策',source:'notes/starport-v2.md',content:fullText,row_version:'e'.repeat(64)};

 const f=await draftFixture('Alpha',{
  withUIExtensions:true,
  api:{
   getState:async()=>({ok:true,state:{snapshot_id:'snap-rc8-app',source_sha256:'e'.repeat(64),nodes:[longNode],links:[],timeline:[]}}),
   recallProject:async()=>({
    ok:true,detail_status:'possible_match',
    records:[{id:longNode.id,title:longNode.title,kind:longNode.kind,status:longNode.status,source:longNode.source,content:fullText,version_state:'current',cautions:[],detail_match:true,detail_span:[spanStart,spanEnd]}],
    warnings:[],matched_count:1,next_cursor:null,skipped_memory_ids:[]
   })
  }
 });
 t.after(()=>f.cleanup());
 const {get}=f;
 get('handoff-topic-hint').value='星港夜航';
 get('handoff-topic-input').value='幾點集合？';
 await get('handoff-topic-run').click();
 await new Promise(r=>setImmediate(r));

 const mark=get('handoff-results').querySelector('mark.detail-span-highlight[data-detail-span]');
 assert.ok(mark);
 assert.equal(mark.dataset.detailSpan,`${spanStart}:${spanEnd}`);
 assert.equal(mark.textContent,clue);
 assert.ok(get('handoff-results').querySelector('[data-detail-span-hint]'));

 // Clicking the card opens full unclipped original text in inspector
 await get('handoff-results').querySelector(`[data-recall-memory-id="${longNode.id}"]`).click();
 assert.equal(get('detail-content').textContent,fullText);
});
