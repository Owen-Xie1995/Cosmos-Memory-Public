'use strict';
// Contract injection only: malformed worker receipts must remain rejected.
// Real Core/renderer scale coverage is in local13r1_capacity_gui.cjs.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createBridge}=require('../bridge.cjs');
const PYTHON=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12';

test('A post-start worker error still requires shutdown and a close receipt',async()=>{
 const {EventEmitter}=require('node:events'),{runInNewContext}=require('node:vm');
 const file=require.resolve('../bridge.cjs'),child=new EventEmitter(),module={exports:{}};
 let closed=false,settled=false;
 child.pid=123;child.stdout=new EventEmitter();child.stderr=new EventEmitter();
 child.stdin=new EventEmitter();child.stdin.end=()=>{};
 runInNewContext(fs.readFileSync(file,'utf8'),{
  module,require:name=>name==='node:child_process'?{spawn:()=>child}:require(name),
  Buffer,setTimeout,clearTimeout,process:{platform:'darwin',kill:()=>{}},
 });
 const worker=module.exports.runWorker({
  python:'/synthetic/python',worker:'/synthetic/worker',command:'writer',payload:{},
  cwd:'/synthetic',environment:{},onClose:()=>{closed=true;},
 }).then(result=>{settled=true;return result;});
 try{
  child.emit('error',Error('synthetic process error'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,false);assert.equal(settled,false);
 }finally{child.emit('close',null,'SIGTERM');}
 const result=await worker;
 assert.equal(result.code,'CORE_PROCESS_ERROR');assert.equal(result.process.pid,123);
 assert.equal(result.process.reaped,true);assert.equal(result.write_outcome,undefined);assert.equal(closed,true);
});

function fixture(t,mode='valid'){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-r1-snapshot-contract-')));fs.chmodSync(root,0o700);
 const database=path.join(root,'memory.sqlite3');fs.writeFileSync(database,'synthetic contract bytes, not a real database');
 const worker=path.join(root,'receipt.py');
 const program=`import hashlib,json,os,sys\nr=json.loads(sys.stdin.read());text='Synthetic long body. '*500\nn={'id':'star-aaaaaaaaaaaa','galaxy':'Synthetic contract','privacy':'private','status':'draft','row_version':'a'*64,'title':'Synthetic','content':text,'source':'synthetic:r1/snapshot'}\nn2={**n,'id':'star-bbbbbbbbbbbb'}\ndrafts=[dict(n),dict(n2)]\nmode=${JSON.stringify(mode)}\nif mode=='changed':drafts[0]['content']='wrong body'\nif mode=='foreign':drafts[0]['id']='star-cccccccccccc'\nif mode=='duplicate':drafts[1]=dict(drafts[0])\nnodes=[n,n2]\nif mode=='duplicate-node':nodes[1]=dict(n)\nv={'ok':True,'format':'cosmos-local-memory-v1','permissions':{'network':False,'model':False,'write':False},'reader_pid':os.getpid(),'snapshot_id':'snapshot','context_snapshot_id':'snapshot','graph_snapshot_id':'snapshot','timeline_snapshot_id':'snapshot','nodes':nodes,'drafts':drafts,'links':[],'timeline':[],'scope':{'galaxies':['Synthetic contract'],'privacy':['public','internal','private'],'statuses':['draft','confirmed']},'context':{'can_answer':False,'text':'','characters':0},'source_sha256':hashlib.sha256(open(r['database'],'rb').read()).hexdigest()}\nprint(json.dumps(v))\n`;
 // Use the exact production permission keys, not a permissive fixture schema.
 const {FLAGS}=require('../bridge.cjs');
 fs.writeFileSync(worker,program.replace("{'network':False,'model':False,'write':False}",JSON.stringify(FLAGS).replaceAll('false','False')));
 const bridge=createBridge({root,database,python:PYTHON,worker,cwd:root});
 t.after(async()=>{await bridge.shutdown();fs.rmSync(root,{recursive:true,force:true});});return bridge;
}

test('validated long Draft objects share node storage through structured clone',async t=>{
 const result=await fixture(t).refresh();assert.equal(result.ok,true,JSON.stringify(result));
 assert.equal(result.state.drafts[0],result.state.nodes[0]);assert.equal(result.state.drafts[1],result.state.nodes[1]);
 const copied=structuredClone(result.state);assert.equal(copied.drafts[0],copied.nodes[0]);
 assert.equal(copied.drafts[0].content,'Synthetic long body. '.repeat(500));
});

test('dedup never accepts changed, out-of-scope or duplicate Draft receipts',async t=>{
 for(const mode of ['changed','foreign','duplicate','duplicate-node']){
  const result=await fixture(t,mode).refresh();assert.equal(result.ok,false,mode);assert.equal(result.code,'CORE_OUTPUT_CONTRACT_MISMATCH',mode);assert.equal(result.state,undefined);
 }
});

test('confirm preview identifies the selected draft and its actual project',async t=>{
 const bridge=fixture(t), result=await bridge.refresh();
 assert.equal(result.ok,true);
 const draft=result.state.drafts[1];
 const preview=await bridge.preview({action:'confirm',memoryId:draft.id});
 assert.equal(preview.ok,true,preview.code);
 assert.equal(preview.operation.memoryId,draft.id);
 assert.equal(preview.summary.galaxy,draft.galaxy);
 assert.equal(preview.summary.row_version,draft.row_version);
});
