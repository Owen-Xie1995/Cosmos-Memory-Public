'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const labelURL='data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer/universe_labels.js'),'utf8')).toString('base64');
const moduleURL=name=>'data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer',name),'utf8').replaceAll('./universe_labels.js',labelURL)).toString('base64');
function globals(){
  global.ResizeObserver=class{observe(){}};
  global.requestAnimationFrame=()=>1;
  global.window={devicePixelRatio:2};
  global.document={hidden:false,documentElement:{lang:'en'}};
}
function canvas(){return {width:0,height:0,style:{},getContext(){return {setTransform(){}};},addEventListener(){},getBoundingClientRect(){return {width:900,height:600};}};}
test('WebGL fibers require real saved Snapshot links and preserve supersedes direction',async()=>{
  globals();
  const [{Universe},{buildWebGLScene}]=await Promise.all([import(moduleURL('universe.js')),import(moduleURL('universe_webgl.js'))]);
  const u=new Universe(canvas(),()=>{}),nodes=[
    {id:'v2',galaxy:'Project',topic:'Policy',source:'source:r2',title:'New decision',status:'confirmed',created_at:'2026-10-02T00:00:00Z'},
    {id:'v1',galaxy:'Project',topic:'Policy',source:'source:r1',title:'Old decision',status:'confirmed',created_at:'2026-10-01T00:00:00Z'},
    {id:'nearby',galaxy:'Project',topic:'Policy',source:'source:other',title:'Nearby but unrelated',status:'draft',created_at:'2026-10-03T00:00:00Z'}
  ],saved={from_id:'v2',to_id:'v1',relation:'supersedes',created_at:'2026-10-02T00:00:00Z'};
  u.setData(nodes,[saved,{from_id:'v2',to_id:'nearby',relation:'related',suggested:true}]);
  const scene=buildWebGLScene(u,performance.now());
  assert.equal(scene.visible.length,3);
  assert.deepEqual(scene.shownLinks,[saved]);
  assert.ok(scene.fibers.length>0);
  for(let i=0;i<3;i++)assert.ok(Math.abs(scene.fibers[i]-u.nodeMap.get('v2').position[i])<1e-4);
  assert.equal(u.links.length,1);
  u.setVersionChain('v2');
  const versions=buildWebGLScene(u,performance.now());
  assert.deepEqual(versions.visible.map(n=>n.id).sort(),['v1','v2']);
  assert.deepEqual(versions.shownLinks.map(x=>x.relation),['supersedes']);
  u.setVersionChain(null);
  u.setTimeCutoff('2026-10-01T00:00:00Z');
  const history=buildWebGLScene(u,performance.now());
  assert.deepEqual(history.visible.map(n=>n.id),['v1']);
  assert.equal(history.shownLinks.length,0);
});

test('GPU scene growth is sourced from the existing Universe birth and saved-link maps',async()=>{
  globals();
  const [{Universe},{buildWebGLScene}]=await Promise.all([import(moduleURL('universe.js')),import(moduleURL('universe_webgl.js'))]);
  const u=new Universe(canvas(),()=>{}),first={id:'first',galaxy:'P',title:'A',source:'synthetic:a',status:'draft'},
    next={id:'next',galaxy:'P',title:'B',source:'synthetic:b',status:'confirmed'},
    link={from_id:'next',to_id:'first',relation:'supports'};
  u.setReducedMotion(false);u.setData([first],[]);u.setData([first,next],[link]);
  const born=u.births.get('next'),linked=u.linkBirths.get(JSON.stringify(['next','first','supports']));
  assert.ok(Number.isFinite(born));assert.ok(Number.isFinite(linked));
  const initial=buildWebGLScene(u,Math.max(born,linked));
  assert.equal(initial.shownLinks.length,1);
  assert.equal(initial.fibers.length,0);
  const progressing=buildWebGLScene(u,Math.max(born,linked)+500);
  assert.ok(progressing.fibers.length>0);
  assert.ok(progressing.cores.length>0);
  u.setReducedMotion(true);
  const staticScene=buildWebGLScene(u,performance.now());
  assert.ok(staticScene.fibers.length>0);
  assert.equal(staticScene.pulses.length,0);
});

test('Dense version graphs retain data while GPU links and decorative volumes stay bounded',async t=>{
  globals();
  const [{Universe},{buildWebGLScene}]=await Promise.all([import(moduleURL('universe.js')),import(moduleURL('universe_webgl.js'))]);
  const u=new Universe(canvas(),()=>{}),nodes=Array.from({length:2000},(_,i)=>({
    id:'m'+i,galaxy:'Synthetic dense',topic:'Topic '+Math.floor(i/2),source:'synthetic:'+i,
    title:'Memory '+i,status:'confirmed',created_at:'2026-10-01T00:00:00Z'
  })),links=nodes.slice(1).map((n,i)=>({from_id:n.id,to_id:nodes[i].id,relation:'supersedes'}));
  u.setData(nodes,links);u.setVersionChain('m1999');
  const start=performance.now(),scene=buildWebGLScene(u,performance.now()),elapsed=performance.now()-start;
  assert.equal(u.nodes.length,2000);assert.equal(u.links.length,1999);
  assert.equal(scene.visible.length,2000);assert.equal(scene.shownLinks.length,180);
  assert.equal(scene.omittedLinks,1819);assert.ok(scene.shownLinks.some(l=>l.from_id==='m1999'));
  assert.ok(scene.nebula.length/8<=24+160*12);
  assert.ok(scene.fibers.length/8<=180*24);
  t.diagnostic('2,000-node scene preparation: '+elapsed.toFixed(2)+' ms (local measurement, not a frame-rate guarantee)');
});

test('Keyboard camera pitch is clamped to [-1.4, 1.4] and Workbench tolerates malformed localStorage',async()=>{
  globals();
  const listeners={};
  const c={...canvas(),addEventListener(name,fn){listeners[name]=fn;}};
  const [{Universe}]=await Promise.all([import(moduleURL('universe.js'))]);
  const u=new Universe(c,()=>{});
  for(let i=0;i<30;i++)listeners.keydown({key:'ArrowUp',preventDefault(){}});
  assert.ok(u.pitch>=-1.4&&u.pitch<=1.4);
  for(let i=0;i<60;i++)listeners.keydown({key:'ArrowDown',preventDefault(){}});
  assert.ok(u.pitch>=-1.4&&u.pitch<=1.4);
  const prevStorage=global.localStorage;
  global.localStorage={getItem:()=>'{"not":"an-array"}'};
  try{
    const {pathToFileURL}=require('node:url');
    const {Workbench}=await import(pathToFileURL(path.resolve(__dirname,'../renderer/workbench.js')).href);
    const wb=new Workbench({replaceChildren(){}},{});
    assert.equal(wb.dismissed.size,0);
  }finally{
    if(prevStorage===undefined)delete global.localStorage;else global.localStorage=prevStorage;
  }
});
