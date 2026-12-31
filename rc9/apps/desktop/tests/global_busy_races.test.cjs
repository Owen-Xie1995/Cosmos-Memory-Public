'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {Document}=require('./helpers/minidom.cjs');
const renderer=name=>pathToFileURL(path.join(__dirname,'../renderer',name)).href;
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const PROJECT='Synthetic busy race',MID='star-aaaaaaaaaaaa',PID='synthetic-proposal';
const row={id:MID,galaxy:PROJECT,title:'Synthetic state race',content:'Synthetic evidence only.',source:'synthetic:pr5/ui-race',kind:'fact',tags:[],row_version:'a'.repeat(64)};
const proposal={proposal_id:PID,memory_id:MID,row_version:row.row_version,status:'suggested',classification:{kind:'fact'},evidence:[],analyzer:{engine:'rules',name:'Synthetic test, no model'}};
const clientStatus=(extra={})=>({ok:true,code:'CLIENT_CONNECTION_STATUS',store:{ok:true,project:PROJECT},clients:[{id:'codex',installed:true},{id:'claude',installed:false}],...extra});
const organizerStatus=(extra={})=>({ok:true,code:'ORGANIZER_STATUS',records:[row],proposals:[proposal],availability:{rules:{available:true}},...extra});
const tick=()=>new Promise(r=>setImmediate(r));
function button(root,label){const b=root.querySelectorAll('button').find(n=>n.textContent===label);assert(b,'button exists: '+label);return b;}
function mask(root){return root.querySelectorAll('button').map(b=>[b.id,b.textContent,b.disabled]);}
async function fixture(t,{client=async()=>clientStatus(),organize=async()=>organizerStatus()}={}){
 const oldDocument=global.document,oldWindow=global.window,oldCustom=global.CustomEvent;
 const document=new Document();global.document=document;global.window={dispatchEvent(){}};global.CustomEvent=class{constructor(type,values){this.type=type;Object.assign(this,values);}};
 t.after(()=>{if(oldDocument===undefined)delete global.document;else global.document=oldDocument;if(oldWindow===undefined)delete global.window;else global.window=oldWindow;if(oldCustom===undefined)delete global.CustomEvent;else global.CustomEvent=oldCustom;});
 const root=id=>{const n=document.createElement('div');n.id=id;document.body.append(n);return n;};
 const setupRoot=root('client-setup'),organizerRoot=root('memory-organizer'),ordinary=document.createElement('button');ordinary.id='main-refresh';document.body.append(ordinary);
 const [{ClientSetup},{MemoryOrganizer},{applyGlobalBusy}]=await Promise.all([import(renderer('client_setup.js')),import(renderer('organizer.js')),import(renderer('recovery_guidance.js'))]);
 const setup=new ClientSetup(setupRoot,{api:{clientConnections:client}});setup.project=PROJECT;setup.data=clientStatus();setup.render();
 const organizer=new MemoryOrganizer(organizerRoot,{api:{organizer:organize}});organizer.project=PROJECT;organizer.data=organizerStatus();organizer.snapshot={nodes:[row]};organizer.render();
 t.after(()=>{setup.dispose();organizer.dispose();});
 return{document,setup,organizer,setupRoot,organizerRoot,ordinary,globalBusy:value=>applyGlobalBusy(document,value)};
}

// Real renderer classes and real render methods; APIs are explicitly controlled
// fixtures. No client config, SQLite, local model or native AI session is used.
test('global busy transitions preserve both unapproved controls and unavailable client choices',async t=>{
 let calls=0;const f=await fixture(t,{client:async()=>{calls++;return clientStatus();},organize:async()=>{calls++;return organizerStatus();}});
 f.setup.preview={preview_id:'synthetic-preview',operation:'connect',project:PROJECT,client:'codex'};f.setup.render();
 const apply=f.setupRoot.querySelector('#client-connection-apply'),approve=button(f.organizerRoot,'批准保存並核對實際結果'),unavailable=f.setupRoot.querySelector('[data-connect-client="claude"]');
 assert.equal(apply.disabled,true);assert.equal(approve.disabled,true);assert.equal(unavailable.disabled,true);
 for(const value of [true,false,true,false]){const a=mask(f.setupRoot),b=mask(f.organizerRoot);f.globalBusy(value);assert.deepEqual(mask(f.setupRoot),a);assert.deepEqual(mask(f.organizerRoot),b);assert.equal(f.ordinary.disabled,value);}
 await apply.click();await approve.click();await unavailable.click();assert.equal(calls,0);
});

test('completing one component cannot unlock the other deferred operation or disable its pause control',async t=>{
 const client=deferred(),organize=deferred(),seen=[];
 const f=await fixture(t,{client:r=>{seen.push('client:'+r.action);return client.promise;},organize:r=>{seen.push('organizer:'+r.action);return organize.promise;}});
 const preparing=f.setup.prepare('codex'),running=f.organizer.run({action:'inventory'});
 assert.equal(f.setup.busy,true);assert.equal(f.organizer.busy,true);
 f.globalBusy(false);assert.equal(f.setupRoot.querySelector('[data-connect-client="codex"]').disabled,true);assert.equal(button(f.organizerRoot,'檢查這台電腦的模型與執行環境').disabled,true);
 f.globalBusy(true);assert.equal(button(f.organizerRoot,'中止／暫停').disabled,false);
 await f.setupRoot.querySelector('[data-connect-client="codex"]').click();await button(f.organizerRoot,'檢查這台電腦的模型與執行環境').click();assert.deepEqual(seen,['client:preview','organizer:inventory']);
 client.resolve({ok:true,code:'CLIENT_CONNECTION_PREVIEW_READY',preview:{preview_id:'deferred-preview',operation:'connect',project:PROJECT,client:'codex'}});await preparing;
 assert.equal(f.setup.busy,false);assert.equal(f.setup.approval,false);assert.equal(f.setupRoot.querySelector('#client-connection-apply').disabled,true);
 f.organizer.visible=true;f.organizer.update({nodes:[row]});f.globalBusy(false);assert.equal(f.organizer.busy,true);assert.equal(button(f.organizerRoot,'檢查這台電腦的模型與執行環境').disabled,true);
 organize.resolve({ok:true,code:'LOCAL_MODEL_INVENTORY'});await running;assert.equal(f.organizer.busy,false);assert.equal(button(f.organizerRoot,'檢查這台電腦的模型與執行環境').disabled,false);
 assert.equal(f.setupRoot.querySelector('#client-connection-apply').disabled,true);
});

test('status loads and their out-of-order completion retain owner controls without submitting any mutation',async t=>{
 const client=deferred(),organize=deferred(),seen=[];
 const f=await fixture(t,{client:r=>{seen.push(r.action);return client.promise;},organize:r=>{seen.push(r.action);return organize.promise;}});
 const loadingClient=f.setup.load(),loadingOrganizer=f.organizer.load();assert.equal(f.setup.loading,true);assert.equal(f.organizer.loading,true);
 const cm=mask(f.setupRoot),om=mask(f.organizerRoot);f.globalBusy(true);f.globalBusy(false);assert.deepEqual(mask(f.setupRoot),cm);assert.deepEqual(mask(f.organizerRoot),om);
 organize.resolve(organizerStatus({blocked:true}));await loadingOrganizer;assert.equal(f.organizer.loading,false);assert.equal(f.setup.loading,true);f.globalBusy(false);assert.equal(button(f.organizerRoot,'批准保存並核對實際結果').disabled,true);
 client.resolve(clientStatus());await loadingClient;assert.equal(f.setup.loading,false);assert.equal(f.setupRoot.querySelector('[data-connect-client="codex"]').disabled,false);assert.equal(f.setupRoot.querySelector('[data-connect-client="claude"]').disabled,true);assert.deepEqual(seen,['status','status']);
});

test('UNKNOWN from concurrent approved operations stays blocked after cross-component refreshes',async t=>{
 const client=deferred(),organize=deferred();let clientWrites=0,organizerWrites=0,blocked=false;
 const f=await fixture(t,{client:r=>r.action==='apply'?(clientWrites++,client.promise):clientStatus(),organize:r=>r.action==='apply'?(organizerWrites++,organize.promise):organizerStatus({blocked})});
 f.setup.preview={preview_id:'unknown-preview',operation:'connect',project:PROJECT,client:'codex'};f.setup.approval=true;f.setup.render();
 const check=f.organizerRoot.querySelector('.organizer-proposal input');check.checked=true;await check.dispatchEvent({type:'change'});
 const clientApply=f.setupRoot.querySelector('#client-connection-apply').click(),organizerApply=button(f.organizerRoot,'批准保存並核對實際結果').click();await tick();
 f.globalBusy(false);assert.equal(f.setupRoot.querySelector('#client-connection-apply').disabled,true);assert.equal(button(f.organizerRoot,'批准保存並核對實際結果').disabled,true);
 client.resolve({ok:false,code:'CLIENT_CONFIG_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'});await clientApply;
 blocked=true;organize.resolve({ok:false,code:'WRITE_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'});await organizerApply;
 assert.equal(f.setup.blocked,true);assert.equal(f.organizer.data.blocked,true);f.setup.approval=true;f.setup.render();
 for(const value of [true,false]){f.globalBusy(value);assert.equal(f.setupRoot.querySelector('#client-connection-apply').disabled,true);assert.equal(button(f.organizerRoot,'批准保存並核對實際結果').disabled,true);}
 await f.setupRoot.querySelector('#client-connection-apply').click();await button(f.organizerRoot,'批准保存並核對實際結果').click();assert.equal(clientWrites,1);assert.equal(organizerWrites,1);
});

test('known failures restore only owner readiness, while another component remains pending',async t=>{
 const failed=deferred(),pending=deferred();let calls=0;
 const f=await fixture(t,{client:()=>{calls++;return failed.promise;},organize:()=>pending.promise});
 const c=f.setup.prepare('codex'),o=f.organizer.run({action:'inventory'});failed.reject(Error('Controlled synthetic preview failure'));await c;
 assert.equal(f.setup.busy,false);assert.equal(f.setup.blocked,false);assert.equal(f.setupRoot.querySelector('[data-connect-client="codex"]').disabled,false);
 f.globalBusy(false);assert.equal(f.organizer.busy,true);assert.equal(button(f.organizerRoot,'檢查這台電腦的模型與執行環境').disabled,true);assert.equal(calls,1);
 pending.reject(Error('Controlled synthetic read failure'));await o;assert.equal(f.organizer.busy,false);assert.equal(button(f.organizerRoot,'檢查這台電腦的模型與執行環境').disabled,false);assert.equal(button(f.organizerRoot,'批准保存並核對實際結果').disabled,true);
 f.globalBusy(false);assert.equal(button(f.organizerRoot,'批准保存並核對實際結果').disabled,true);
});

// No persistent user settings, real databases or client processes.
test('startup resolves against the first good snapshot, never an empty project hiding saved records', async () => {
 const { startupProject } = await import(renderer('user_settings.js'));
 const data = new Map(), storage = {getItem:k=>data.get(k)??null, setItem:(k,v)=>data.set(k,v)};
 const store = {store_id:'test-store',generation:1,first_project:'Empty'};
 const snapshot = {snapshot_id:'s',nodes:[row,{...row,galaxy:'Other'}]};
 const applied = [];
 const create = () => startupProject(storage, project => applied.push(project));
 for (const order of ['store-first','snapshot-first']) {
  const choice=create();
  if(order==='store-first') choice.bind(store);
  choice.loaded(snapshot);
  if(order==='snapshot-first') choice.bind(store);
  assert.deepEqual(applied,[]); // browse all, no implicit AI/write project
 }
 const first=create();
 first.bind(store);first.loaded({snapshot_id:'initial',nodes:[]});
 assert.deepEqual(applied,['Empty']); // retain empty-store onboarding
 first.selected(PROJECT);
 const restart=create();
 restart.loaded(snapshot);restart.bind(store);restart.loaded(snapshot);
 assert.deepEqual(applied,['Empty',PROJECT]);
 for (const changed of [{generation:2},{store_id:'different'}]) {
  const choice=create();choice.bind({...store,...changed});choice.loaded(snapshot);
 }
 const manual=create();
 manual.selected('Other');manual.bind(store);manual.loaded(snapshot);
 assert.deepEqual(applied,['Empty',PROJECT]);
 const next=create();next.bind(store);next.loaded(snapshot);
 assert.equal(applied.at(-1),'Other');
 next.selected('');
 const all=create();all.bind({...store,first_project:PROJECT});all.loaded(snapshot);
 assert.deepEqual(applied,['Empty',PROJECT,'Other']);
 const denied=startupProject({getItem(){throw Error('denied')},setItem(){throw Error('denied')}},p=>applied.push(p));
 denied.bind({...store,first_project:PROJECT});denied.loaded(snapshot);denied.selected('Other');
 assert.equal(applied.at(-1),PROJECT);
});

test('same scoped matches drive general cards, pagination and 3D, including exact ID and mentions',async t=>{
 const {Universe}=await import(renderer('universe.js'));
 const {ViewModes}=await import(renderer('view_modes.js'));
 const doc=new Document(), previous=global.document;
 global.document=doc;t.after(()=>{global.document=previous});
 for(const id of ['general-memory-grid','general-memory-count','project-filter','search']){
  const e=doc.createElement('div');e.id=id;doc.body.append(e);
 }
 const grid=doc.getElementById('general-memory-grid');
 const view=Object.assign(Object.create(ViewModes.prototype),{document:doc,language:'zh-TW',markTechnical(){}});
 const u=Object.assign(Object.create(Universe.prototype),{invalidate(){},timeCutoff:null,nodes:[],groups:[],domains:[]});
 const mention={...row,id:'star-bbbbbbbbbbbb',content:'mentions '+MID,tags:['topic:安裝']};
 const all=[row,mention,...Array.from({length:101},(_,i)=>({...row,id:'test-'+i}))];
 function search(q,scoped=all) {
  doc.getElementById('search').value=q;
  u.nodes=scoped;u.setQuery(q);
  const match=scoped.filter(n=>u.matches(n));
  view.update({snapshot_id:'s',nodes:all},'zh-TW',null,match);
  assert.equal(doc.getElementById('general-memory-count').textContent,match.length+' 筆記憶');
  const ids=grid.children.map(n=>n.dataset.memoryCard).filter(Boolean);
  assert.deepEqual(ids,u.visibleEntities().map(n=>n.id).slice(0,100));
  return ids;
 }
 view.apply=()=>{};view.renderSettings=()=>{};view.project=()=>PROJECT;
 assert.deepEqual(search(' '+MID.toUpperCase()+' '),[MID]);
 assert.deepEqual(search(MID,[mention]),[]);
 assert.deepEqual(search('安裝'),[mention.id]);
 assert.deepEqual(search('unmatched'),[]);
 assert.equal(search('synthetic:pr5').length,100);
 await grid.children.at(-1).click();
 assert.equal(grid.children.filter(e=>e.dataset.memoryCard).length,103);
 assert.equal(search('').length,100);
});
