'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {readObservationTail}=require('../developer_diagnostics.cjs');
test('developer log view is bounded, metadata-only and leaves the source unchanged',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-diagnostics-')),file=path.join(dir,'desktop-observations.jsonl');
 try{
  const row={format:'cosmos-local-desktop-observation-v1',action:'refresh',code:'SNAPSHOT_READY',snapshot_id:'a'.repeat(64),memory_ids:['star-0123456789ab'],content:'DO NOT EXPOSE BODY',credential:'DO NOT EXPOSE SECRET'};
  fs.writeFileSync(file,Array.from({length:60},()=>JSON.stringify(row)).join('\n')+'\n',{mode:0o600});
  const before=fs.statSync(file),hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const result=readObservationTail(dir);assert.equal(result.available,true);assert.equal(result.entries.length,40);assert.equal(result.truncated,true);
  assert.equal(JSON.stringify(result).includes('DO NOT EXPOSE'),false);assert.equal(result.entries[0].snapshot_id,row.snapshot_id);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);assert.equal(fs.statSync(file).ino,before.ino);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('missing and aliased diagnostic files are reported without initialization or following them',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-diagnostics-')),file=path.join(dir,'desktop-observations.jsonl'),target=path.join(dir,'other');
 try{assert.equal(readObservationTail(dir).code,'DIAGNOSTIC_LOG_NOT_CREATED');assert.equal(fs.existsSync(file),false);fs.writeFileSync(target,'not a log',{mode:0o600});fs.symlinkSync(target,file);assert.equal(readObservationTail(dir).code,'DIAGNOSTIC_LOG_UNSAFE');assert.equal(fs.readFileSync(target,'utf8'),'not a log');}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
