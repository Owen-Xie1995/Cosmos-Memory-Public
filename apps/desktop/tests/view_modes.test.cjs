'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../renderer/view_modes.js'),'utf8');
const modulePromise=import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
test('first launch and invalid/unreadable preferences use general mode',async()=>{
 const {readMode,normalizeMode}=await modulePromise;
 assert.equal(readMode({getItem:()=>null}),'general');assert.equal(readMode({getItem:()=>{throw Error('unavailable');}}),'general');
 assert.equal(normalizeMode('anything'),'general');assert.equal(readMode({getItem:()=> 'developer'}),'developer');
});
test('mode switching preserves shared state and pending work and calls no backend',async()=>{
 const {ViewModes}=await modulePromise,store={database:'synthetic/memory.sqlite3'},snapshot={nodes:[{id:'star-synthetic'}]},pending={previewId:'synthetic-review',approved:true},draft={text:'unfinished classification'};
 const writes=[],routes=[],events=[];let nav=0;
 global.CustomEvent??=class{constructor(type,options){this.type=type;this.detail=options.detail;}};
 const state={mode:'general',view:'settings',area:'settings',snapshot,store,pending,draft,project:'Starport',api:new Proxy({}, {get(){throw Error('Mode switch must not access backend');}}),
 storage:{setItem:(...v)=>writes.push(v)},presentView:v=>routes.push(v),navigateView:()=>nav++,apply(){},addTrace(){},document:{defaultView:{dispatchEvent:e=>events.push(e.detail)}}};
 ViewModes.prototype.setMode.call(state,'developer');ViewModes.prototype.setMode.call(state,'general');
 assert.equal(state.snapshot,snapshot);assert.equal(state.store,store);assert.equal(state.pending,pending);assert.equal(state.pending.approved,true);assert.equal(state.draft,draft);assert.equal(state.project,'Starport');assert.deepEqual(routes,[]);assert.equal(nav,0);assert.equal(events.length,2);assert.deepEqual(writes.map(v=>v[1]),['developer','general']);
});
test('developer-only view maps to a usable general area without invoking navigation or data work',async()=>{
 const {ViewModes,generalViewFor}=await modulePromise;
 assert.equal(generalViewFor('manage','organize'),'organize');assert.equal(generalViewFor('universe'),'universe');
 for(const view of ['context','timeline','work']){
  const routes=[],state={mode:'developer',view,area:'settings',storage:null,presentView:v=>routes.push(v),apply(){},addTrace(){},document:{defaultView:null}};
  ViewModes.prototype.setMode.call(state,'general');assert.equal(state.view,'memories');assert.equal(state.area,'memories');assert.deepEqual(routes,['memories']);
 }
});
