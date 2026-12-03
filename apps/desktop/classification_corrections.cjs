'use strict';
// Local metadata cache only. Core rows/tags remain the source of truth; this
// module never writes a memory, confirms content or accepts a model relation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const FORMAT='cosmos-classification-corrections-v1';
const ID=/^star-[0-9a-f]{12}$/,SHA=/^[0-9a-f]{64}$/,KINDS=new Set(['fact','decision','task','hypothesis']);
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const clone=value=>JSON.parse(JSON.stringify(value));
const fail=code=>{throw Error(code);};
const cleanText=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\x00-\x1f]/.test(value);
function tagsOf(value){
 let tags=value;if(typeof tags==='string'){try{tags=JSON.parse(tags);}catch{fail('CLASSIFICATION_TAGS_INVALID');}}
 if(!Array.isArray(tags)||tags.length>20||tags.some(t=>!cleanText(t,60)||/[,\r\n]/.test(t)))fail('CLASSIFICATION_TAGS_INVALID');
 return [...new Set(tags)];
}
function metadata(value){
 const project=value?.project??value?.galaxy,kind=value?.kind,tags=tagsOf(value?.tags);
 if(!cleanText(project,160)||!KINDS.has(kind))fail('CLASSIFICATION_METADATA_INVALID');
 return {project,kind,tags};
}
function checkedNode(node){
 if(!node||!ID.test(node.id)||!SHA.test(node.row_version)||!cleanText(node.source,1000)||typeof node.content!=='string'||node.content.length>20000)fail('CLASSIFICATION_NODE_INVALID');
 metadata(node);return node;
}
function sourceIdentity(source){
 if(!cleanText(source,1000))fail('CLASSIFICATION_SOURCE_INVALID');
 const index=source.indexOf('#');if(index===-1)return source;
 const fragment=source.slice(index+1),params=new URLSearchParams(fragment);
 // These are locators produced by the existing importer. Preserve the exact
 // source and span, while allowing the source file's revision hash to change.
 if(!params.has('parsed_part')&&!params.has('original_memory_id'))return source;
 const names=['parsed_part','start','end','offset','original_memory_id'];
 return source.slice(0,index)+'#'+names.filter(k=>params.has(k)).map(k=>encodeURIComponent(k)+'='+encodeURIComponent(params.get(k))).join('&');
}
function correctionKey({source,content,project,galaxy}){
 if(typeof content!=='string'||content.length>20000||!cleanText(project??galaxy,160))fail('CLASSIFICATION_SCOPE_INVALID');
 return hash(Buffer.from(JSON.stringify([sourceIdentity(source),hash(Buffer.from(content)),project??galaxy])));
}
function safeDirectory(directory){
 if(typeof directory!=='string'||!path.isAbsolute(directory))fail('CORRECTIONS_DIRECTORY_INVALID');
 for(let p=directory;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())fail('CORRECTIONS_PATH_ALIAS');if(p===path.dirname(p))break;}
 const s=fs.statSync(directory);if(!s.isDirectory()||(s.mode&0o077)||(typeof process.getuid==='function'&&s.uid!==process.getuid()))fail('CORRECTIONS_DIRECTORY_UNSAFE');
}
function safeFile(filename){
 const s=fs.lstatSync(filename);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||(s.mode&0o077)||s.size>2*1024*1024||(typeof process.getuid==='function'&&s.uid!==process.getuid()))fail('CORRECTIONS_FILE_UNSAFE');
 return fs.readFileSync(filename);
}
function entry(filename){try{return fs.lstatSync(filename);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
function validGeneration(value){return typeof value==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(value);}
function protectClassification(node,proposal){
 checkedNode(node);const proposed=metadata(proposal);const manual=tagsOf(node.tags).includes('classification:manual');
 return {protected:manual,classification:manual?{...clone(proposal),...metadata(node),classification_status:'user_corrected',engine:'user_correction',manual_origin:{memory_id:node.id,row_version:node.row_version}}:{...clone(proposal),...proposed},proposed_classification:clone(proposed),reason:manual?'CORE_MANUAL_CLASSIFICATION_PRESERVED':'NO_MANUAL_CLASSIFICATION',memory_id:node.id,row_version:node.row_version};
}
function createClassificationCorrections({stateDirectory,generation='legacy'}){
 safeDirectory(stateDirectory);if(!validGeneration(generation))fail('CORRECTIONS_GENERATION_INVALID');
 const filename=path.join(stateDirectory,'classification-corrections-v1.json'),pending=filename+'.pending';
 let state,expectedHash=null;
 const empty=()=>({format:FORMAT,generation,records:{},updated_at:new Date().toISOString()});
 if(entry(pending))fail('CORRECTIONS_PENDING_REVIEW_REQUIRED');
 function validate(value){
  if(!value||value.format!==FORMAT||!validGeneration(value.generation)||!value.records||typeof value.records!=='object'||Array.isArray(value.records)||Object.keys(value.records).length>2000)fail('CORRECTIONS_STATE_INVALID');
  for(const [key,r]of Object.entries(value.records)){
   if(!SHA.test(key)||!r||r.scope_key!==key||!ID.test(r.memory_id)||!SHA.test(r.before_row_version)||!SHA.test(r.after_row_version)||!SHA.test(r.content_sha256)||!SHA.test(r.source_identity_sha256)||!validGeneration(r.generation)||r.generation!==value.generation)fail('CORRECTIONS_RECORD_INVALID');
   metadata(r.classification);if(!r.classification.tags.includes('classification:manual'))fail('CORRECTIONS_RECORD_INVALID');
  }
  return value;
 }
 if(entry(filename)){const bytes=safeFile(filename);state=validate(JSON.parse(bytes));expectedHash=hash(bytes);}else state=empty();
 function currentHash(){return entry(filename)?hash(safeFile(filename)):null;}
 function persist(next){
  validate(next);const bytes=Buffer.from(JSON.stringify(next)+'\n');if(bytes.length>2*1024*1024)fail('CORRECTIONS_STATE_LIMIT');
  if(currentHash()!==expectedHash)fail('CORRECTIONS_STATE_CHANGED');
  const fd=fs.openSync(pending,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.renameSync(pending,filename);const directory=fs.openSync(stateDirectory,'r');try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}state=next;expectedHash=hash(bytes);
 }
 function archive(){
  if(expectedHash===null)return null;if(currentHash()!==expectedHash)fail('CORRECTIONS_STATE_CHANGED');
  const name='classification-corrections-before-'+Date.now()+'-'+crypto.randomUUID()+'.json',target=path.join(stateDirectory,name);
  fs.copyFileSync(filename,target,fs.constants.COPYFILE_EXCL);const fd=fs.openSync(target,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return name;
 }
 function setGeneration(nextGeneration){
  if(!validGeneration(nextGeneration))fail('CORRECTIONS_GENERATION_INVALID');if(nextGeneration===state.generation){generation=nextGeneration;return {ok:true,code:'CORRECTIONS_GENERATION_UNCHANGED',generation};}
  const archived=archive();generation=nextGeneration;persist(empty());return {ok:true,code:'CORRECTIONS_GENERATION_RESET',generation,archived_state:archived};
 }
 if(state.generation!==generation)setGeneration(generation);
 function remember(before,after){
  try{
   checkedNode(before);checkedNode(after);
   if(before.id!==after.id||before.source!==after.source||before.content!==after.content)fail('CLASSIFICATION_SOURCE_OR_BODY_CHANGED');
   const classification=metadata(after);if(!classification.tags.includes('classification:manual'))fail('CLASSIFICATION_MANUAL_CORE_MARKER_REQUIRED');
   const key=correctionKey(before);if(!Object.hasOwn(state.records,key)&&Object.keys(state.records).length>=2000)fail('CORRECTIONS_RECORD_LIMIT');
   const record={scope_key:key,memory_id:after.id,before_row_version:before.row_version,after_row_version:after.row_version,content_sha256:hash(Buffer.from(after.content)),source_identity_sha256:hash(Buffer.from(sourceIdentity(after.source))),classification,generation,recorded_at:new Date().toISOString()};
   const next={...state,records:{...state.records,[key]:record},updated_at:new Date().toISOString()};persist(next);
   return {ok:true,code:'CLASSIFICATION_CORRECTION_RECORDED',memory_id:after.id,row_version:after.row_version};
  }catch(e){return {ok:false,code:/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'CLASSIFICATION_CORRECTION_FAILED',core_metadata_is_authoritative:true};}
 }
 function applyToUnit(unit){
  const key=correctionKey(unit),r=state.records[key];if(!r)return clone(unit);
  // New provenance still points at this source version. Only metadata is reused.
  return {...clone(unit),galaxy:r.classification.project,memory_kind:r.classification.kind,tags:clone(r.classification.tags),classification:{...clone(unit.classification||{}),...clone(r.classification),classification_status:'user_corrected',engine:'user_correction',manual_origin:{memory_id:r.memory_id,row_version:r.after_row_version},correction_scope:'same_source_span_content_and_original_project'}};
 }
 return Object.freeze({remember,applyToUnit,protect:protectClassification,setGeneration,status:()=>({format:FORMAT,generation:state.generation,record_count:Object.keys(state.records).length,core_metadata_is_authoritative:true})});
}
module.exports={createClassificationCorrections,protectClassification,correctionKey,sourceIdentity};
