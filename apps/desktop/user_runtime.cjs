'use strict';
// Product selection is explicit and separate from every synthetic preview.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const fail=code=>{throw Error(code);};
function defaultProfile(appData){
 if(typeof appData!=='string'||!path.isAbsolute(appData))fail('ABSOLUTE_PROFILE_REQUIRED');
 // An independent R1 candidate must never auto-adopt the retained local.13
 // selection or its UNKNOWN state. A store switch still needs its own preview.
 return path.join(appData,'org.cosmos-memory.local13r1-private');
}
function safe(p,{directory=false,missing=false,privateMode=true}={}){
 if(typeof p!=='string'||!path.isAbsolute(p))fail('ABSOLUTE_USER_PATH_REQUIRED');
 for(let x=p;;x=path.dirname(x)){try{if(fs.lstatSync(x).isSymbolicLink())fail('USER_PATH_ALIAS_REJECTED');}catch(e){if(e.code!=='ENOENT')throw e;}if(x===path.dirname(x))break;}
 if(missing&&!fs.existsSync(p))return null;
 const s=fs.lstatSync(p);if(s.uid!==process.getuid()||(directory?!s.isDirectory():!s.isFile()||s.nlink!==1)||(privateMode&&(s.mode&0o077)))fail('USER_PATH_UNSAFE');return s;
}
function jsonFile(p,maxBytes=32768){const s=safe(p);if(s.size>maxBytes)fail('USER_STATE_LIMIT');return JSON.parse(fs.readFileSync(p,'utf8'));}
function durable(p,v,{exclusive=false}={}){
 const data=JSON.stringify(v)+'\n';
 const tmp=exclusive?p:p+'.pending-'+crypto.randomUUID();const fd=fs.openSync(tmp,'wx',0o600);
 let wrote=false;
 try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);wrote=true;}finally{fs.closeSync(fd);if(!exclusive&&!wrote){try{fs.unlinkSync(tmp);}catch{}}}
 if(!exclusive)fs.renameSync(tmp,p);const dir=fs.openSync(path.dirname(p),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
}
function openControl(root){
 if(typeof root!=='string'||!path.isAbsolute(root))fail('ABSOLUTE_PROFILE_REQUIRED');safe(root,{directory:true,missing:true});
 if(!fs.existsSync(root)){safe(path.dirname(root),{directory:true,privateMode:false});fs.mkdirSync(root,{mode:0o700});}
 safe(root,{directory:true});const identity=path.join(root,'profile-v1.json');
 if(!fs.existsSync(identity)){if(fs.readdirSync(root).length)fail('USER_PROFILE_INCOMPLETE');durable(identity,{format:'cosmos-user-profile-v1',profile_id:crypto.randomUUID()}, {exclusive:true});}
 if(jsonFile(identity).format!=='cosmos-user-profile-v1')fail('USER_PROFILE_INVALID');
 for(const name of ['electron-profile','electron-session','diagnostics']){const p=path.join(root,name);if(!fs.existsSync(p))fs.mkdirSync(p,{mode:0o700});safe(p,{directory:true});}
 return {root,selection:path.join(root,'selection-v1.json'),binding:path.join(root,'binding-v1.json'),profile:path.join(root,'electron-profile'),session:path.join(root,'electron-session'),diagnostics:path.join(root,'diagnostics')};
}
function selection(control){if(!safe(control.selection,{missing:true}))return null;const v=jsonFile(control.selection);if(!v||v.format!=='cosmos-user-selection-v1'||typeof v.database!=='string'||!path.isAbsolute(v.database)||typeof v.store_id!=='string')fail('USER_SELECTION_INVALID');return v;}
function pendingInitialization(control){
 const p=path.join(control.root,'pending-initialization-v1.json');if(!safe(p,{missing:true}))return null;const v=jsonFile(p);
 if(!v||v.format!=='cosmos-pending-initialization-v1'||typeof v.directory!=='string'||!path.isAbsolute(v.directory)||v.database!==path.join(v.directory,'memory.sqlite3')||typeof v.project!=='string')fail('USER_PENDING_INITIALIZATION_INVALID');return v;
}
function stageInitialization(control,directory,project){
 if(pendingInitialization(control))fail('USER_INITIALIZATION_PENDING_REVIEW');
 safe(directory,{directory:true,missing:true});
 durable(path.join(control.root,'pending-initialization-v1.json'),{format:'cosmos-pending-initialization-v1',directory,database:path.join(directory,'memory.sqlite3'),project,created_at:new Date().toISOString()},{exclusive:true});
}
function bind(control,health,python){
 if(!health?.ok||health.state!=='READY'||typeof health.database!=='string'||!path.isAbsolute(health.database)||typeof health.store_id!=='string')fail('USER_STORE_NOT_READY');
 const current=selection(control);if(current&&(current.database!==health.database||current.store_id!==health.store_id))fail('USER_SELECTION_CHANGED');
 const value={format:'cosmos-daily-binding-v1',database:health.database,galaxy:'cosmos-memory-project',index:path.join(path.dirname(health.database),'unused-index.sqlite3'),python};
 if(!current)durable(control.selection,{format:'cosmos-user-selection-v1',database:health.database,store_id:health.store_id,first_project:health.first_project||health.project||'',approved_at:new Date().toISOString()},{exclusive:true});
 if(safe(control.binding,{missing:true})){const prior=jsonFile(control.binding);if(prior.database!==health.database||prior.format!==value.format)fail('USER_BINDING_CHANGED');}
 durable(control.binding,value);return value;
}
function storage(control,binding){
 const stat=safe(binding.database),identity=`${stat.dev}:${stat.ino}`;
 const digest=()=>crypto.createHash('sha256').update(fs.readFileSync(control.binding)).digest('hex');
 const initialSelection=selection(control);
 if(!initialSelection)fail('USER_SELECTION_INVALID');
 const storeId=initialSelection.store_id;
 if(!/^[a-f0-9-]{36}$/.test(storeId))fail('USER_STORE_ID_INVALID');
 const pinned=digest(),statePath=runtimeStatePath(control,storeId);
 const diagnostics=path.join(control.diagnostics,storeId);if(!fs.existsSync(diagnostics))fs.mkdirSync(diagnostics,{mode:0o700});safe(diagnostics,{directory:true});
 const management=path.join(path.dirname(binding.database),'.cosmos-user-management','state.json');
 const generation=()=>jsonFile(management,1024*1024).generation;
 const expectedGeneration=generation();
 if(!safe(statePath,{missing:true}))durable(statePath,{format:'cosmos-user-runtime-state-v1',store_id:storeId,write_state:'READY'},{exclusive:true});
 function readWriteHold(){const state=jsonFile(statePath);if(state.format!=='cosmos-user-runtime-state-v1'||state.store_id!==storeId||!['READY','UNKNOWN'].includes(state.write_state))fail('USER_RUNTIME_STATE_INVALID');return state;}
 function guard(writing=false){
  const current=safe(binding.database),state=jsonFile(statePath),selectedNow=selection(control);
  if(!selectedNow||selectedNow.store_id!==storeId)fail('USER_BINDING_CHANGED_RESTART_REQUIRED');
  if(state.format!=='cosmos-user-runtime-state-v1'||state.store_id!==storeId)fail('USER_RUNTIME_STATE_INVALID');
  if(`${current.dev}:${current.ino}`!==identity||digest()!==pinned)fail('USER_BINDING_CHANGED_RESTART_REQUIRED');
  if(generation()!==expectedGeneration)fail('USER_STORE_GENERATION_CHANGED_RESTART_REQUIRED');
  if(jsonFile(management,1024*1024).phase!=='READY')fail('USER_STORE_RECOVERY_REQUIRED');
  if(writing&&state.write_state!=='READY')fail('WRITE_OUTCOME_UNKNOWN');return state;
 }
 return {binding,paths:{database:binding.database,demoRoot:path.dirname(binding.database),root:control.root,profile:control.profile,session:control.session,diagnostics},guard,readWriteHold,
  markUncertain(context){const state=readWriteHold();const action=/^[a-z_]{1,40}$/.test(context?.action||'')?context.action:'write';const ids=[...new Set((Array.isArray(context?.memory_ids)?context.memory_ids:[]).filter(x=>/^star-[a-f0-9]{12}$/.test(x)))].slice(0,10);durable(statePath,{...state,write_state:'UNKNOWN',...(context?{uncertain_operation:{action,memory_ids:ids,observed_at:new Date().toISOString()}}:{})});},
  appendObservation(value){
   guard();const p=path.join(diagnostics,'desktop-observations.jsonl'),previous=path.join(diagnostics,'desktop-observations.previous.jsonl'),bytes=Buffer.from(JSON.stringify(value)+'\n');
   if(bytes.length>65536)fail('USER_DIAGNOSTIC_ENTRY_LIMIT');
   if(fs.existsSync(p)){
    const current=safe(p);if(current.size+bytes.length>2*1024*1024){if(fs.existsSync(previous))safe(previous);fs.renameSync(p,previous);const dir=fs.openSync(diagnostics,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}
   }
   const fd=fs.openSync(p,fs.constants.O_WRONLY|fs.constants.O_APPEND|fs.constants.O_CREAT|fs.constants.O_NOFOLLOW,0o600);
   try{const st=fs.fstatSync(fd);if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid()||(st.mode&0o077))fail('USER_DIAGNOSTIC_UNSAFE');fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
 };
}
function runtimeStatePath(control,storeId){if(!/^[a-f0-9-]{36}$/.test(storeId))fail('USER_STORE_ID_INVALID');return path.join(control.root,'runtime-state-'+storeId+'.json');}
module.exports={safe,jsonFile,durable,openControl,selection,bind,storage,pendingInitialization,stageInitialization,runtimeStatePath,defaultProfile};
