'use strict';
// A native picker selects a real existing synthetic store. Rebinding changes
// only the external binding; the next launch derives an isolated runtime slot.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const fail=c=>{throw Error(c);};
function regular(filename,max=16384){
 for(let p=filename;;p=path.dirname(p)){if(fs.lstatSync(p).isSymbolicLink())fail('STORE_PATH_ALIAS_REJECTED');if(p===path.dirname(p))break;}
 const s=fs.statSync(filename);if(!s.isFile()||s.nlink!==1||s.size>max||(s.mode&0o077)||s.uid!==process.getuid())fail('STORE_SELECTION_FILE_UNSAFE');
 return fs.readFileSync(filename);
}
function durable(filename,value){
 const fd=fs.openSync(filename,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 const dir=fs.openSync(path.dirname(filename),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
}
function createSharedStoreSelection({bindingPath,workspace,python,healthWorker=path.join(workspace,'cosmos-memory/adapters/store_health.py'),dialog,getWindow=()=>null,stateDirectory,canOperate=()=>true,onApply=()=>{},onUnknown=()=>{},inspect,userStore=false}={}){
 const directory=path.join(stateDirectory,'shared-store-selections');
 for(let p=directory;;p=path.dirname(p)){try{if(fs.lstatSync(p).isSymbolicLink())fail('STORE_SELECTION_STATE_UNSAFE');}catch(e){if(e.code!=='ENOENT')throw e;}if(p===path.dirname(p))break;}
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 if((fs.statSync(directory).mode&0o077)||fs.statSync(directory).uid!==process.getuid())fail('STORE_SELECTION_STATE_UNSAFE');
 const selections=new Map(),pending=path.join(directory,'pending.json');let busy=false,blocked=fs.existsSync(pending);
 function binding(){const bytes=regular(bindingPath),value=JSON.parse(bytes);if(value.format!=='cosmos-daily-binding-v1'||!path.isAbsolute(value.database)||!path.isAbsolute(value.python))fail('BINDING_INVALID');return {bytes,value,digest:hash(bytes)};}
 async function health(database){
  if(inspect)return inspect(database);
  return new Promise(resolve=>execFile(python,['-I','-S','-B',healthWorker,'--database',database],{timeout:8000,maxBuffer:65536,env:{PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',PYTHONIOENCODING:'utf-8'}},(error,stdout)=>{
   try{resolve(JSON.parse(stdout));}catch{resolve({ok:false,code:error?.killed?'STORE_CHECK_TIMEOUT':'STORE_HEALTH_UNAVAILABLE'});}
  }));
 }
 function take(token){const value=selections.get(token);if(!value||Date.now()>value.expires)fail('STORE_SELECTION_EXPIRED');return value;}
 async function action(request={}){
  try{
   const operation=request.action;
   if(operation==='status'){const current=binding();return {ok:true,code:'SHARED_STORE_STATUS',database:current.value.database,health:await health(current.value.database),user_store_mode:userStore,blocked,requires_restart_after_change:true,client_settings_updated_automatically:false};}
   if(operation==='cancel'){selections.delete(request.token);return {ok:true,code:'STORE_SELECTION_CANCELLED'};}
   if(blocked)fail('STORE_SELECTION_OUTCOME_UNKNOWN');if(busy||!canOperate())fail('BUSY');
   if(operation==='pick'){
    for(const [k,v]of selections)if(Date.now()>v.expires)selections.delete(k);
    const result=await dialog.showOpenDialog(getWindow(),{title:userStore?'選擇已建立且明確授權的 Cosmos 私人記憶庫':'選擇已授權的合成記憶庫',properties:['openFile'],filters:[{name:'Cosmos SQLite',extensions:['sqlite3','sqlite','db']}]});
    if(result.canceled||result.filePaths?.length!==1)return {ok:true,code:'CANCELLED'};
    const filename=result.filePaths[0];if(!path.isAbsolute(filename))fail('EXPLICIT_DATABASE_REQUIRED');
    const token=crypto.randomUUID();selections.set(token,{filename,expires:Date.now()+300000});return {ok:true,code:'STORE_SELECTION_PICKED',token,filename};
   }
   if(!['preview','apply'].includes(operation))fail('STORE_SELECTION_OPERATION_INVALID');
   if(userStore?request.confirmed_user_store!==true:request.confirmed_synthetic!==true)fail(userStore?'USER_STORE_SCOPE_CONFIRMATION_REQUIRED':'SYNTHETIC_SCOPE_CONFIRMATION_REQUIRED');
   const selected=take(request.token);busy=true;
   try{
    const current=binding(),target=await health(selected.filename);if(!target.ok)return target;
    if(!/^[a-f0-9]{64}$/.test(target.sha256||''))fail('STORE_HEALTH_VERSION_REQUIRED');
    if(userStore&&(!/^[a-f0-9-]{36}$/.test(target.store_id||'')||!Number.isSafeInteger(target.generation)||target.generation<1))fail('USER_STORE_HEALTH_SCOPE_REQUIRED');
    if(operation==='preview'){
     if(current.value.database===target.database)return {ok:true,code:'SHARED_STORE_ALREADY_SELECTED',database:target.database};
     selected.before_hash=current.digest;selected.target_hash=target.sha256;selected.target_identity=target.identity;selected.previewed=true;
     if(userStore){selected.target_store_id=target.store_id;selected.target_generation=target.generation;}
     selected.after={...current.value,database:target.database,index:path.join(path.dirname(target.database),'unused-index.sqlite3')};
     return {ok:true,code:'STORE_SELECTION_PREVIEW',preview:{token:request.token,current_database:current.value.database,target_database:target.database,counts:target.counts,projects:target.projects,binding_changed:true,client_configs_require_new_preview:true,requires_restart:true}};
    }
    if(request.approved!==true||!selected.previewed)fail('STORE_SELECTION_APPROVAL_REQUIRED');
    if(current.digest!==selected.before_hash)fail('BINDING_CHANGED_REVIEW_AGAIN');
    if(target.sha256!==selected.target_hash||target.identity!==selected.target_identity||(userStore&&(target.store_id!==selected.target_store_id||target.generation!==selected.target_generation)))fail('STORE_CHANGED_REVIEW_AGAIN');
    if(!canOperate())fail('BUSY');
    const backup_id=crypto.randomUUID(),record={format:'cosmos-store-selection-backup-v1',backup_id,binding_path:bindingPath,before:current.bytes.toString('utf8'),before_hash:current.digest,after:selected.after,created_at:new Date().toISOString()};
    durable(path.join(directory,backup_id+'.json'),record);durable(pending,{backup_id,before_hash:current.digest,after_hash:hash(Buffer.from(JSON.stringify(selected.after)+'\n'))});
    try{
     const temp=bindingPath+'.local11-'+backup_id;durable(temp,selected.after);fs.renameSync(temp,bindingPath);
     const dir=fs.openSync(path.dirname(bindingPath),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
     if(hash(regular(bindingPath))!==hash(Buffer.from(JSON.stringify(selected.after)+'\n')))fail('STORE_BINDING_READBACK_MISMATCH');
     await onApply({database:target.database,store_id:target.store_id,first_project:target.first_project,generation:target.generation,user_store_mode:userStore});
     fs.unlinkSync(pending);selections.delete(request.token);
    }catch{blocked=true;onUnknown();return {ok:false,code:'STORE_SELECTION_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN',backup_id,retry_automatically:false};}
    return {ok:true,code:'STORE_SELECTION_SAVED',backup_id,database:target.database,requires_restart:true,client_configs_require_new_preview:true};
   }finally{busy=false;}
  }catch(e){return {ok:false,code:/^[A-Z0-9_]+$/.test(e.message)?e.message:'STORE_SELECTION_STOPPED',retry_automatically:false};}
 }
 return Object.freeze({action,isBusy:()=>busy,isBlocked:()=>blocked});
}
module.exports={createSharedStoreSelection};
