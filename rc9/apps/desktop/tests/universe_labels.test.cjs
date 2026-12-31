'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../renderer/universe_labels.js'),'utf8');
const moduleURL='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const measure=(value,style={})=>Array.from(value).reduce((sum,char)=>sum+(/[\p{Script=Han}\p{Extended_Pictographic}]/u.test(char)?style.fontSize||11:(style.fontSize||11)*.55),0);
const intersects=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
function verifyBounds(placements,width,height){
  for(const [index,label]of placements.entries()){
    assert.ok(label.box.x>=9&&label.box.y>=9);
    assert.ok(label.box.x+label.box.width<=width-9+.001);
    assert.ok(label.box.y+label.box.height<=height-9+.001);
    for(const other of placements.slice(index+1))assert.equal(intersects(label.box,other.box),false);
  }
}
test('Crowded captions are stable, prioritize selected/hovered and omit lower-priority collisions',async()=>{
  const {layoutUniverseLabels}=await import(moduleURL);
  const candidates=Array.from({length:45},(_,index)=>({id:'memory-'+index,text:'Crowded memory '+index,x:180,y:110,fontSize:11,priority:50}));
  candidates.push({id:'selected',text:'Selected memory',x:180,y:110,fontSize:12,priority:300},{id:'hovered',text:'Hovered memory',x:180,y:110,fontSize:12,priority:250});
  const options={width:360,height:240,measure,maxWidth:135,reserved:[{x:0,y:200,width:360,height:40}]};
  const result=layoutUniverseLabels(candidates,options),reordered=layoutUniverseLabels([...candidates].reverse(),options);
  assert.equal(result[0].id,'selected');assert.equal(result[1].id,'hovered');
  assert.ok(result.length<candidates.length);assert.deepEqual(result,reordered);
  verifyBounds(result,360,240);
});
test('Long Chinese and emoji titles use measured ellipsis while the stored title stays complete',async()=>{
  const {layoutUniverseLabels,ellipsizeUniverseLabel}=await import(moduleURL);
  const title='星港記憶宇宙跨模型來源與版本保存🪐'.repeat(8),candidate={id:'long',text:title,x:22,y:100,fontSize:12,priority:300};
  const result=layoutUniverseLabels([candidate],{width:220,height:180,maxWidth:96,measure});
  assert.equal(result.length,1);assert.ok(result[0].text.endsWith('…'));assert.ok(measure(result[0].text,result[0])<=96);
  assert.equal(result[0].fullText,title);assert.equal(candidate.text,title);assert.equal(result[0].truncated,true);
  assert.equal(ellipsizeUniverseLabel('完整標題',100,measure,{fontSize:12}),'完整標題');
  assert.equal(ellipsizeUniverseLabel(title,1,measure,{fontSize:12}),'');
  verifyBounds(result,220,180);
});
test('Selected labels at scene edges stay inside and avoid the reserved footer without moving anchors',async()=>{
  const {layoutUniverseLabels}=await import(moduleURL);
  const candidates=[{id:'selected-edge',text:'Selected on lower edge',x:316,y:236,fontSize:12,priority:300},{id:'other',text:'Secondary label',x:310,y:170,fontSize:11,priority:50}],before=JSON.stringify(candidates);
  const footer={x:0,y:170,width:320,height:70},result=layoutUniverseLabels(candidates,{width:320,height:240,maxWidth:160,measure,reserved:[footer]});
  assert.equal(result[0].id,'selected-edge');assert.equal(JSON.stringify(candidates),before);
  assert.ok(result.every(label=>!intersects(label.box,footer)));verifyBounds(result,320,240);
  assert.deepEqual(layoutUniverseLabels(candidates,{width:0,height:0,measure}),[]);
});
