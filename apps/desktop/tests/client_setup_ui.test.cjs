'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {Document}=require('./helpers/minidom.cjs');
const setupURL=pathToFileURL(path.join(__dirname,'../renderer/client_setup.js')).href;
const centerURL=pathToFileURL(path.join(__dirname,'../renderer/memory_center.js')).href;

test('client setup keeps configured, connected and native demonstration states separate',async()=>{
 const {clientProgress}=await import(setupURL);
 const states=clientProgress({installed:true,configured:true,connected:false,demonstrated:false});
 assert.deepEqual(states.map(s=>s.done),[true,true,false,false,false]);
 assert.equal(states[2].state,'尚未確認');assert.equal(states[4].state,'尚未驗證');
});
test('connection preview cannot apply until the explicit approval control was selected',async()=>{
 const {ClientSetup}=await import(setupURL);const writes=[];
 class HeadlessSetup extends ClientSetup{render(){}}
 const ui=new HeadlessSetup({}, {api:{clientConnections:async request=>{if(request.action==='apply')writes.push(request);return {ok:true,clients:[],store:{ok:true}};}}});
 ui.preview={preview_id:'synthetic-preview',operation:'connect'};
 await ui.apply();assert.equal(writes.length,0);
 ui.approval=true;await ui.apply();assert.deepEqual(writes,[{action:'apply',preview_id:'synthetic-preview',approved:true}]);
 assert.equal(ui.preview,null);
});
test('an unknown external setting result stops further apply attempts',async()=>{
 const {ClientSetup}=await import(setupURL);let calls=0;
 class HeadlessSetup extends ClientSetup{render(){}}
 const ui=new HeadlessSetup({}, {api:{clientConnections:async()=>{calls++;return {ok:false,code:'CLIENT_CONFIG_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'};}}});
 ui.preview={preview_id:'synthetic-preview',operation:'connect'};ui.approval=true;
 await ui.apply();assert.equal(ui.blocked,true);assert.equal(calls,1);
 ui.approval=true;await ui.apply();assert.equal(calls,1);
});
test('an unknown shared-store selection stops further attempts after the controls re-render',async t=>{
 const {ClientSetup}=await import(setupURL);
 const priorDocument=global.document,document=new Document();
 global.document=document;
 t.after(()=>{if(priorDocument===undefined)delete global.document;else global.document=priorDocument;});
 const root=document.createElement('div');document.body.append(root);
 let calls=0;
 const ui=new ClientSetup(root,{api:{sharedStore:async()=>{
  calls++;
  return {ok:false,code:'STORE_SELECTION_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'};
 }}});
 ui.store={preview:{token:'synthetic',target_database:'/synthetic/next/memory.sqlite3'}};
 ui.render();
 async function approve(){
  const card=root.querySelector('#setup-store .setup-preview');
  const check=card.querySelector('input'),button=card.querySelector('button');
  check.checked=true;await check.dispatchEvent({type:'change'});
  return button;
 }
 await (await approve()).click();
 assert.equal(calls,1);assert.equal(ui.blocked,true);
 const retry=await approve();assert.equal(retry.disabled,true);
 await retry.click();
 assert.equal(calls,1);
});
test('first-use recovery requires readback when its result is unknown',async t=>{
 const previousDocument=global.document,previousWindow=global.window,document=new Document();
 global.document=document;
 t.after(()=>{
  if(previousDocument===undefined)delete global.document;else global.document=previousDocument;
  if(previousWindow===undefined)delete global.window;else global.window=previousWindow;
 });
 for(const id of ['pick','create','approval','project','location','status','pending-setup','recover-approval','recover','pending-approval','inspect-pending','recovery']){
  const node=document.createElement('div');node.id=id;document.body.append(node);
 }
 let calls=0;
 global.window={firstUse:{async request({action}){
  if(action==='status')return {blocked:true,can_recover:true};
  calls++;
  return {ok:false,code:'SYNTHETIC_UNKNOWN',write_outcome:'UNKNOWN'};
 }}};
 await import(pathToFileURL(path.join(__dirname,'../renderer/onboarding.js')).href);
 const approval=document.getElementById('recover-approval'),button=document.getElementById('recover');
 approval.checked=true;approval.onchange();assert.equal(button.disabled,false);
 await button.onclick();
 assert.equal(calls,1);assert.equal(approval.checked,false);assert.equal(approval.disabled,true);
 approval.checked=true;approval.onchange();assert.equal(button.disabled,true);
 await button.onclick();
 assert.equal(calls,1);
});
test('a selected local model becoming unavailable never changes the user choice to rules',async()=>{
 const {MemoryCenter}=await import(centerURL);
 class HeadlessCenter extends MemoryCenter{render(){}}
 const center=new HeadlessCenter({}, {api:{memoryCenterStatus:async()=>({ok:true,enabled:true,phase:'READY'}),pipelineStatus:async()=>({ok:true,pipeline:{phase:'idle',model_adapter:{available:false}}})}});
 center.engine='local_model';center.sourceApproved=true;await center.load();
 assert.equal(center.engine,'local_model');assert.equal(center.sourceApproved,false);
});

test('opening local model onboarding does not run inventory or trigger inference',async()=>{
 const {MemoryOrganizer}=await import(pathToFileURL(path.join(__dirname,'../renderer/organizer.js')).href);
 let calls=0,scrolled=false;
 class HeadlessOrganizer extends MemoryOrganizer{render(){}}
 const panel={open:false,scrollIntoView(){scrolled=true;}};
 const organizer=new HeadlessOrganizer({querySelector:()=>panel},{api:{organizer:async()=>{calls++;return {ok:true};}}});
 await organizer.openModels();
 assert.equal(organizer.modelsOpen,true);assert.equal(panel.open,true);assert.equal(scrolled,true);assert.equal(calls,0);
});

test('background management refresh reads real state while retaining an active input',async()=>{
 const {MemoryCenter}=await import(centerURL);
 let renders=0,editing=true;
 class HeadlessCenter extends MemoryCenter{render(){renders++;}}
 const originalDocument=global.document;
 global.document={activeElement:{matches:()=>editing}};
 try{
  const center=new HeadlessCenter({contains:()=>true},{api:{memoryCenterStatus:async()=>({ok:true,enabled:true,phase:'READY',counts:{memories:7}}),pipelineStatus:async()=>({ok:true,pipeline:{phase:'idle'}})}});
  const initial=renders;center.project='Synthetic project being typed';await center.load();
  assert.equal(center.management.counts.memories,7);assert.equal(center.project,'Synthetic project being typed');assert.equal(renders,initial);
  editing=false;await center.load();assert.equal(renders,initial+1);
 }finally{if(originalDocument===undefined)delete global.document;else global.document=originalDocument;}
});

test('workflow navigation only selects destinations and never writes settings or memories',async()=>{
 const {ManagementJourney,JOURNEY_STEPS}=await import(pathToFileURL(path.join(__dirname,'../renderer/manage_journey.js')).href);
 let universe=0,focused=0,scrolled=0;
 const target={parentElement:null,matches:()=>false,scrollIntoView:()=>scrolled++,focus:()=>focused++};
 class HeadlessJourney extends ManagementJourney{render(){}}
 const originalWindow=global.window,originalDocument=global.document;
 global.window={addEventListener(){},removeEventListener(){}};global.document={getElementById:id=>id==='setup-clients'?target:null};
 try{
  const journey=new HeadlessJourney({}, {universe:()=>universe++});
  assert.deepEqual(JOURNEY_STEPS.map(s=>s.id),['store','project','clients','handoff','organize','universe']);
  assert.equal(journey.go('clients'),true);assert.equal(scrolled,1);assert.equal(focused,1);
  assert.equal(journey.go('universe'),true);assert.equal(universe,1);
  assert.equal(journey.go('delete-private-store'),false);assert.equal(universe,1);
  journey.dispose();
 }finally{if(originalWindow===undefined)delete global.window;else global.window=originalWindow;if(originalDocument===undefined)delete global.document;else global.document=originalDocument;}
});

test('a delayed response from the previous project cannot populate the new project',async()=>{
 const {MemoryOrganizer}=await import(pathToFileURL(path.join(__dirname,'../renderer/organizer.js')).href);
 const requests=[],pending=new Map();
 class HeadlessOrganizer extends MemoryOrganizer{render(){}}
 const organizer=new HeadlessOrganizer({}, {api:{organizer:request=>{requests.push(request);return new Promise(resolve=>pending.set(request.project,resolve));}}});
 organizer.project='Project A';organizer.visible=true;
 const first=organizer.load();
 organizer.selected.add('star-aaaaaaaaaaaa');organizer.approved.add('proposal-A');organizer.draft='unsent A';organizer.pendingId='request-A';organizer.data={records:[{galaxy:'Project A'}]};
 assert.equal(organizer.setProject('Project B'),true);
 assert.equal(organizer.data,null);assert.equal(organizer.selected.size,0);assert.equal(organizer.approved.size,0);assert.equal(organizer.draft,'');assert.equal(organizer.pendingId,null);
 pending.get('Project A')({ok:true,records:[{id:'star-aaaaaaaaaaaa',galaxy:'Project A'}],proposals:[]});
 await first;await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(requests.map(r=>r.project),['Project A','Project B']);assert.equal(organizer.data,null);
 pending.get('Project B')({ok:true,records:[{id:'star-bbbbbbbbbbbb',galaxy:'Project B'}],proposals:[]});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(organizer.data.records[0].galaxy,'Project B');assert.equal(organizer.loading,false);
 organizer.busy=true;assert.equal(organizer.setProject('Project A'),false);assert.equal(organizer.project,'Project B');
});

test('client revoke uses an explicit preview and cannot apply without renewed consent',async()=>{
 const {ClientSetup}=await import(setupURL),requests=[];
 class HeadlessSetup extends ClientSetup{render(){}}
 const ui=new HeadlessSetup({}, {api:{clientConnections:async r=>{requests.push(r);return r.action==='preview'?{ok:true,preview:{preview_id:'revoke-preview',operation:'revoke'}}:{ok:true,clients:[],store:{ok:true}};}}});
 ui.project='Synthetic';await ui.prepareRevoke('claude');assert.equal(ui.preview.operation,'revoke');assert.equal(ui.approval,false);await ui.apply();assert.equal(requests.length,1);
 ui.approval=true;await ui.apply();assert.deepEqual(requests[0],{action:'preview',operation:'revoke',client:'claude',project:'Synthetic'});assert.deepEqual(requests[1],{action:'apply',preview_id:'revoke-preview',approved:true});
});

test('a thrown client write transport error blocks further attempts instead of blindly retrying',async()=>{
 const {ClientSetup}=await import(setupURL);let calls=0;
 class HeadlessSetup extends ClientSetup{render(){}}
 const ui=new HeadlessSetup({}, {api:{clientConnections:async()=>{calls++;throw Error('controlled transport closure');}}});
 ui.preview={preview_id:'preview',operation:'connect'};ui.approval=true;await ui.apply();assert.equal(ui.blocked,true);assert.equal(ui.approval,false);await ui.apply();assert.equal(calls,1);
});

test('delayed client health from the old project cannot populate the new project',async()=>{
 const {ClientSetup}=await import(setupURL),pending=new Map(),seen=[];
 class HeadlessSetup extends ClientSetup{render(){}}
 const ui=new HeadlessSetup({}, {api:{clientConnections:r=>{seen.push(r.project);return new Promise(resolve=>pending.set(r.project,resolve));}}});
 ui.project='A';const first=ui.load();ui.project='B';ui.load();pending.get('A')({ok:true,clients:[{id:'codex',demonstrated:true}],store:{project:'A'}});await first;await new Promise(r=>setImmediate(r));assert.equal(ui.data,null);assert.deepEqual(seen,['A','B']);
 pending.get('B')({ok:true,clients:[{id:'codex',demonstrated:false}],store:{project:'B'}});await new Promise(r=>setImmediate(r));assert.equal(ui.data.store.project,'B');assert.equal(ui.data.clients[0].demonstrated,false);
});

test('changing project invalidates a previously approved connect preview before any write',async()=>{
 const {ClientSetup}=await import(setupURL);let writes=0;
 class HeadlessSetup extends ClientSetup{render(){}}
 const ui=new HeadlessSetup({}, {api:{clientConnections:async()=>{writes++;return {ok:true};}}});
 ui.project='B';ui.preview={preview_id:'old-project-preview',operation:'connect',project:'A'};ui.approval=true;
 await ui.apply();assert.equal(writes,0);assert.equal(ui.preview,null);assert.equal(ui.approval,false);
});

test('R1 recovery progress distinguishes setting removal from MCP invalidation and new-session proof',async()=>{
 const {clientRecoverySteps}=await import(setupURL);
 let steps=clientRecoverySteps({configuration_removed:true,client_stop_observed:true});assert.deepEqual(steps.map(x=>x.done),[true,true,false,false,false]);assert.match(steps[2].state,/不等於/);
 steps=clientRecoverySteps({handshake_after_latest_setting:true,new_session_verified:false});assert.equal(steps[3].done,true);assert.equal(steps[4].done,false);
});
