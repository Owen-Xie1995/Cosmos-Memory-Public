'use strict';
// A bounded view of existing, metadata-only application observations. No
// renderer-selected path, shell, database mutation or permission switch.
const fs=require('node:fs'),path=require('node:path');
const HASH=/^[a-f0-9]{64}$/,ID=/^star-[a-f0-9]{12}$/,CODE=/^[A-Z0-9_]{1,80}$/;
function clean(entry){
 if(!entry||entry.format!=='cosmos-local-desktop-observation-v1')return null;
 const out={format:entry.format,action:/^[A-Za-z]{1,30}$/.test(entry.action||'')?entry.action:'unknown',code:CODE.test(entry.code||'')?entry.code:'UNKNOWN'};
 for(const key of ['app_pid','reader_pid','writer_pid','node_count','draft_count'])if(Number.isSafeInteger(entry[key])&&entry[key]>=0)out[key]=entry[key];
 for(const key of ['source_sha256','snapshot_id'])if(HASH.test(entry[key]||''))out[key]=entry[key];
 if(ID.test(entry.memory_id||''))out.memory_id=entry.memory_id;
 const ids=Array.isArray(entry.memory_ids)?entry.memory_ids.filter(v=>ID.test(v)):[];
 out.memory_ids=ids.slice(0,20);out.omitted_memory_ids=Math.max(0,ids.length-20);
 return out;
}
function readObservationTail(directory){
 const filename=path.join(directory,'desktop-observations.jsonl');let fd;
 try{
  const before=fs.lstatSync(filename);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>8*1024*1024||(before.mode&0o077)||before.uid!==process.getuid())throw Error('DIAGNOSTIC_LOG_UNSAFE');
  fd=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);const stat=fs.fstatSync(fd);
  if(stat.dev!==before.dev||stat.ino!==before.ino)throw Error('DIAGNOSTIC_LOG_CHANGED');
  const size=Math.min(64*1024,stat.size),start=stat.size-size,buffer=Buffer.alloc(size);
  const bytesRead=size?fs.readSync(fd,buffer,0,size,start):0;
  let lines=buffer.subarray(0,bytesRead).toString('utf8').split('\n');if(start)lines.shift();
  const records=lines.filter(Boolean).map(line=>{try{return clean(JSON.parse(line));}catch{return null;}}).filter(Boolean);
  return {available:true,source:'desktop-observations',scope:'metadata only; no content, credentials or arbitrary files',limit:40,truncated:start>0||records.length>40,entries:records.slice(-40)};
 }catch(error){return {available:false,code:error.code==='ENOENT'?'DIAGNOSTIC_LOG_NOT_CREATED':/^[A-Z0-9_]+$/.test(error.message)?error.message:'DIAGNOSTIC_LOG_UNAVAILABLE',entries:[]};}
 finally{if(fd!==undefined)fs.closeSync(fd);}
}
module.exports={readObservationTail};
