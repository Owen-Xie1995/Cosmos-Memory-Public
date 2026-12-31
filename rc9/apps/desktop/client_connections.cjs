'use strict';
// Config changes are prepared locally, hash-bound, explicitly approved, backed
// up and reversible. Discovery never starts a client or claims an AI session.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {TextDecoder}=require('node:util');
const NAME='cosmos_local11_synthetic',FORMAT='cosmos-client-connection-v1';
const LIMIT=512*1024,UUID=/^[0-9a-f-]{36}$/;
const fail=code=>{throw Error(code);};
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
// Preserve existing config receipts; a leading dash needs one argparse token.
const projectArgs=project=>typeof project==='string'&&project.startsWith('-')?['--project='+project]:['--project',project];
const validProject=v=>typeof v==='string'&&v.trim().length>0&&v.length<=160&&!/[\x00-\x1f]/.test(v);
function safeAncestors(filename){for(let p=filename;;p=path.dirname(p)){try{if(fs.lstatSync(p).isSymbolicLink())fail('CLIENT_PATH_ALIAS_REJECTED');}catch(e){if(e.code!=='ENOENT')throw e;}if(p===path.dirname(p))break;}}
function readFile(filename,maxBytes=LIMIT){
 safeAncestors(filename);let s;try{s=fs.lstatSync(filename);}catch(e){if(e.code==='ENOENT')return {exists:false,bytes:null,sha256:null,mode:0o600};throw e;}
 if(!s.isFile()||s.nlink!==1||s.size>maxBytes||(typeof process.getuid==='function'&&s.uid!==process.getuid()))fail('CLIENT_CONFIG_UNSAFE');
 const bytes=fs.readFileSync(filename);try{new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{fail('CLIENT_CONFIG_UTF8_REQUIRED');}return {exists:true,bytes,sha256:hash(bytes),mode:s.mode&0o777};
}
function durable(filename,bytes,mode=0o600){
 const temporary=filename+'.pending';const fd=fs.openSync(temporary,'wx',mode);try{fs.fchmodSync(fd,mode);fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 fs.renameSync(temporary,filename);const directory=fs.openSync(path.dirname(filename),'r');try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}
}
function createClientConnections({python,server,database,workspace,stateDirectory,home=os.homedir(),platform=process.platform,helper=path.join(path.dirname(server||''),'client_config_format.py'),checkStore=async()=>({ok:false,code:'CLIENT_STORE_CHECK_REQUIRED'}),installedClients=null,processProbe=null,verification=()=>({}),serverName=NAME,clientIdentityProbe=null}={}){
 if(typeof serverName!=='string'||!/^cosmos_[A-Za-z0-9_]{1,48}$/.test(serverName))fail('CLIENT_SERVER_NAME_INVALID');
 if(![python,server,database,workspace,stateDirectory,home,helper].every(v=>typeof v==='string'&&path.isAbsolute(v)))fail('CLIENT_FIXED_PATHS_REQUIRED');
 safeAncestors(stateDirectory);if(!fs.existsSync(stateDirectory))fs.mkdirSync(stateDirectory,{recursive:true,mode:0o700});
 const stat=fs.statSync(stateDirectory);if(!stat.isDirectory()||(stat.mode&0o077))fail('CLIENT_STATE_DIRECTORY_UNSAFE');
 const root=path.join(stateDirectory,'client-connections-v1');if(!fs.existsSync(root))fs.mkdirSync(root,{mode:0o700});safeAncestors(root);const rootStat=fs.statSync(root);if(!rootStat.isDirectory()||(rootStat.mode&0o077)||(typeof process.getuid==='function'&&rootStat.uid!==process.getuid()))fail('CLIENT_STATE_DIRECTORY_UNSAFE');
 const targets={codex:path.join(home,'.codex','config.toml'),claude:platform==='darwin'?path.join(home,'Library','Application Support','Claude','claude_desktop_config.json'):platform==='win32'?path.join(home,'AppData','Roaming','Claude','claude_desktop_config.json'):path.join(home,'.config','Claude','claude_desktop_config.json')};
 const labels={codex:'Codex',claude:'Claude Desktop'},expiresMs=10*60*1000;
 let busy=false;
 const entry=project=>({command:python,args:['-I','-S','-B',server,'--database',database,...projectArgs(project)]});
 const error=e=>({ok:false,code:/^[A-Z0-9_]{1,100}$/.test(e.message)?e.message:'CLIENT_CONNECTION_STOPPED',retry_automatically:false});
 const jsonFile=(prefix,id)=>{if(!UUID.test(id||''))fail('CLIENT_RECORD_ID_INVALID');return path.join(root,prefix+'-'+id+'.json');};
 function save(prefix,id,value){const filename=jsonFile(prefix,id);if(fs.existsSync(filename)||fs.existsSync(filename+'.pending'))fail('CLIENT_STATE_ALREADY_EXISTS');durable(filename,Buffer.from(JSON.stringify(value)+'\n'));}
 function load(prefix,id){const filename=jsonFile(prefix,id),f=readFile(filename,2*LIMIT);if(!f.exists)fail('CLIENT_RECORD_MISSING');const v=JSON.parse(f.bytes.toString('utf8'));if(v.format!==FORMAT)fail('CLIENT_RECORD_INVALID');return v;}
 function all(prefix){return fs.readdirSync(root).filter(n=>n.startsWith(prefix+'-')&&n.endsWith('.json')).map(n=>{try{return load(prefix,n.slice(prefix.length+1,-5));}catch{return null;}}).filter(Boolean);}
 function pending(){return fs.readdirSync(root).some(n=>n.endsWith('.pending')||n.startsWith('intent-')||n==='operation.lock');}
 function lock(){const filename=path.join(root,'operation.lock');let fd;try{fd=fs.openSync(filename,'wx',0o600);}catch(e){if(e.code==='EEXIST')fail('CLIENT_CONNECTION_LOCKED_REVIEW_REQUIRED');throw e;}return ()=>{fs.closeSync(fd);fs.unlinkSync(filename);};}
 async function format(client,current,wanted,operation=wanted?'connect':'inspect'){
  if(!fs.existsSync(python)||!fs.existsSync(helper))fail('CLIENT_RUNTIME_UNAVAILABLE');
  return new Promise(resolve=>{const child=spawn(python,['-I','-S','-B',helper],{cwd:workspace,env:{PATH:'/usr/bin:/bin',PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe'],shell:false});const chunks=[];let size=0,done=false;const finish=v=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};const timer=setTimeout(()=>{child.kill('SIGKILL');finish({ok:false,code:'CLIENT_FORMAT_TIMEOUT'});},8000);child.stdout.on('data',b=>{size+=b.length;if(size>2*LIMIT){child.kill('SIGKILL');finish({ok:false,code:'CLIENT_FORMAT_LIMIT'});}else chunks.push(b);});child.stderr.on('data',()=>{});child.on('error',()=>finish({ok:false,code:'CLIENT_FORMAT_UNAVAILABLE'}));child.on('close',()=>{try{finish(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{finish({ok:false,code:'CLIENT_FORMAT_FAILED'});}});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({client,server_name:serverName,operation,content:current.exists?current.bytes.toString('utf8'):null,...(wanted?{entry:wanted}:{})}));});
 }
 async function clientRunning(id){
  try{
   if(processProbe)return !!(await processProbe(id));
   if(platform!=='darwin')return null;
   return await new Promise(resolve=>execFile('/bin/ps',['-A','-o','comm='],{timeout:1500,maxBuffer:1024*1024},(err,out)=>resolve(err?null:id==='claude'?/\/Claude\.app\/Contents\/MacOS\/Claude(?:\n|$)/m.test(out):/\/ChatGPT\.app\/|\/Codex\.app\//m.test(out))));
  }catch{return null;}
 }
 function clientPaths(id){
  if(id==='claude')return platform==='darwin'?['/Applications/Claude.app/Contents/MacOS/Claude','/Applications/Claude.app/Contents/Info.plist']:[];
  const fixed=['/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex','/Applications/Codex.app/Contents/MacOS/Codex','/Applications/ChatGPT.app/Contents/MacOS/ChatGPT'];
  for(const directory of (process.env.PATH||'').split(path.delimiter).filter(v=>path.isAbsolute(v)))fixed.push(path.join(directory,platform==='win32'?'codex.exe':'codex'));
  return fixed;
 }
 function installed(id){if(installedClients)return installedClients[id]===true;return clientPaths(id).some(p=>fs.existsSync(p));}
 function fileIdentity(filename,content=false){
  try{const real=fs.realpathSync(filename),s=fs.statSync(real);if(!s.isFile())return null;return {real,device:s.dev,inode:s.ino,bytes:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs,...(content&&s.size<=LIMIT?{sha256:hash(fs.readFileSync(real))}:{})};}catch{return null;}
 }
 async function runtimeIdentity(id){
  let client;
  if(clientIdentityProbe)client=await clientIdentityProbe(id);
  else if(installedClients)client={injected_installed:installedClients[id]===true};
  else client=clientPaths(id).map(p=>fileIdentity(p)).filter(Boolean);
  return hash(Buffer.from(JSON.stringify({server_name:serverName,python:fileIdentity(python),server:fileIdentity(server,true),helper:fileIdentity(helper,true),client})));
 }
 function binding(value){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')==='generation,store_id'&&typeof value.store_id==='string'&&/^[0-9a-f-]{36}$/.test(value.store_id)&&Number.isSafeInteger(value.generation)&&value.generation>=1?{store_id:value.store_id,generation:value.generation}:null;}
 function storeScope(store){const value=binding(store?.store_binding);if(store?.private_user_store===true||store?.synthetic===false){if(!value)fail('CLIENT_USER_STORE_SCOPE_REQUIRED');}return value;}
 function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
 function latest(client){return [...all('receipt'),...all('restored')].filter(v=>v.client===client&&(v.server_name||NAME)===serverName).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0]||null;}
 function ownedEntry(current,client,project){
  const known=all('receipt').filter(v=>v.client===client&&(v.server_name||NAME)===serverName&&v.operation==='connect').sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  const found=known.find(v=>same(v.after_entry||entry(v.project),current));
  if(found)return {entry:current,project:found.project};
  if(validProject(project)&&same(current,entry(project)))return {entry:current,project};
  fail('CLIENT_OWNED_ENTRY_CHANGED_REVIEW_REQUIRED');
 }
 async function status(request={}){
  try{
   const project=validProject(request.project)?request.project:null,store=await checkStore({database,project});
   let scope=null,scopeError=null;try{scope=storeScope(store);}catch(e){scopeError=error(e).code;}
   const verified=await verification({database,project})||{},clients=[];
   const proofScope=verified.format==='cosmos-native-client-verification-v1'&&verified.database===database&&project!==null&&verified.project===project&&store?.ok===true&&!scopeError&&(!scope||same(binding(verified.store_binding),scope)&&verified.server_name===serverName);
   for(const id of ['codex','claude']){
    try{
     const current=readFile(targets[id]),f=await format(id,current);if(!f.ok)throw Error(f.code);
     const matches=!!project&&f.metadata.owned_entry_exact!==false&&same(f.owned_entry||{},entry(project));
     const process_running=await clientRunning(id),proof=verified.clients?.[id],identity=await runtimeIdentity(id),previous=latest(id);
     const runtime_changed=!!previous?.runtime_identity&&previous.runtime_identity!==identity;
     const expectedHash=previous?.restored_sha256??previous?.after_sha256;
     const configuration_changed=!!previous&&expectedHash!==current.sha256;
     const runtimeProof=scope?proof?.runtime_identity===identity:!proof?.runtime_identity||proof.runtime_identity===identity;
     const bound=proofScope&&matches&&proof&&proof.configuration_sha256===current.sha256&&runtimeProof&&!runtime_changed;
     const completed=Date.parse(proof?.completed_at),lastSeen=Date.parse(proof?.last_seen_at),now=Date.now();
     const hasSession=typeof proof?.session_id==='string'&&proof.session_id.trim().length>0&&proof.session_id.length<=200;
     const hasEvidence=typeof proof?.evidence==='string'?proof.evidence.trim().length>0:Array.isArray(proof?.evidence)?proof.evidence.length>0:proof?.evidence&&typeof proof.evidence==='object'&&Object.keys(proof.evidence).length>0;
     const settingsAt=Date.parse(previous?.created_at),freshAfterSettings=t=>!Number.isFinite(settingsAt)||t>=settingsAt;
     const demonstrated=!!(bound&&proof.demonstrated===true&&hasSession&&hasEvidence&&Number.isFinite(completed)&&completed<=now+5000&&freshAfterSettings(completed));
     const handshake_verified=!!(bound&&proof.handshake_verified===true&&Number.isFinite(lastSeen)&&lastSeen<=now+5000&&freshAfterSettings(lastSeen));
     const connected=!!(handshake_verified&&proof.connected===true&&process_running&&now-lastSeen<=90000);
     const revoked=previous?.operation==='revoke'&&!f.metadata.configured&&expectedHash===current.sha256;
     const revocation=proof?.revocation,revokedAt=Date.parse(revocation?.checked_at);
     const mcp_access_invalidated=!!(revoked&&proofScope&&revocation?.verified===true&&revocation.configuration_sha256===current.sha256&&revocation.runtime_identity===identity&&same(binding(revocation.store_binding),scope)&&Number.isFinite(revokedAt)&&revokedAt>=settingsAt&&revokedAt<=now+5000&&typeof revocation.session_id==='string'&&revocation.session_id.trim()&&typeof revocation.evidence==='string'&&revocation.evidence.trim());
     const reason=!installed(id)?'CLIENT_NOT_INSTALLED':scopeError||runtime_changed?'CLIENT_RUNTIME_OR_SCOPE_CHANGED_REVIEW_REQUIRED':revoked?'CLIENT_REVOKED_RESTART_REQUIRED':demonstrated?'NATIVE_DEMONSTRATION_RECORDED':connected?'NATIVE_HANDSHAKE_RECENT':handshake_verified?'NATIVE_HANDSHAKE_RECORDED':f.metadata.configured?(project&&!matches?'CONFIGURED_OTHER_SCOPE':'CLIENT_CONNECTION_NOT_VERIFIED'):'READY_TO_PREVIEW';
     clients.push({id,label:labels[id],installed:installed(id),process_running,process_probe_available:process_running!==null,config_path:targets[id],config_exists:current.exists,configured:f.metadata.configured,configuration_matches_scope:project?matches:null,server_name:serverName,connected,handshake_verified,demonstrated,
      installed_verified:installed(id),configuration_verified:matches,native_conversation_verified:demonstrated,current_connection_verified:connected,
      current_connection_state:connected?'verified_recently':'unverified',historical_native_record_present:!!proof?.demonstrated,
      configuration_removed:revoked,client_restart_required:revoked||!!f.metadata.configured&&!handshake_verified,
      client_stop_observed:process_running===false,mcp_access_invalidated,
      mcp_revocation_state:revoked?(mcp_access_invalidated?'verified_by_session_receipt':'unconfirmed_stop_or_restart_required'):'not_revoked',
      handshake_after_latest_setting:handshake_verified,new_session_verified:demonstrated,
      latest_settings_changed_at:previous?.created_at||null,
      ...(mcp_access_invalidated?{revocation_verified_at:revocation.checked_at}:{}),
      runtime_identity:identity,runtime_changed,configuration_changed_since_apply:configuration_changed,proof_matches_store_scope:!!proofScope,proof_matches_runtime:!!runtimeProof,
      connection_state:connected?'connected':demonstrated?'demonstrated':revoked?'revoked_restart_required':f.metadata.configured?'configured_restart_required':'not_configured',reason,existing_server_names:f.metadata.server_names,
      ...(demonstrated?{verification_completed_at:proof.completed_at,verification_session_id:proof.session_id}:{}),...(handshake_verified?{connection_last_seen_at:proof.last_seen_at}:{})});
    }catch(e){clients.push({id,label:labels[id],installed:installed(id),config_path:targets[id],configured:false,connected:false,handshake_verified:false,demonstrated:false,current_connection_verified:false,current_connection_state:'unverified',connection_state:'blocked',reason:error(e).code});}
   }
   const backups=all('receipt').filter(v=>['connect','revoke'].includes(v.operation)&&(v.server_name||NAME)===serverName).map(v=>{let restorable=false;try{restorable=readFile(targets[v.client]).sha256===v.after_sha256&&!fs.existsSync(jsonFile('restored',v.backup_id));}catch{}return {backup_id:v.backup_id,client:v.client,project:v.project,operation:v.operation,created_at:v.created_at,restorable};});
   return {ok:true,code:'CLIENT_CONNECTION_STATUS',checked_at:new Date().toISOString(),clients,store:{...store,database,project,...(scope?{store_binding:scope}:{})},runtime:{python_present:fs.existsSync(python),server_present:fs.existsSync(server),helper_present:fs.existsSync(helper)},backups,pending_outcome_unknown:pending(),external_config_changed:clients.some(c=>c.configuration_changed_since_apply),
    permission_boundary:'Configuration changes apply after the user restarts or stops the client. Existing client sessions cannot be observed or terminated here.'};
  }catch(e){return error(e);}
 }
 function publicPreview(v){return {preview_id:v.preview_id,client:v.client,config_path:v.config_path,server_name:serverName,project:v.project,operation:v.operation,before_sha256:v.before_sha256,after_sha256:v.after_sha256,before_entry:v.before_entry,after_entry:v.after_entry,before_text:v.before_text,after_text:v.after_text,store_binding:v.store_binding||null,runtime_identity:v.runtime_identity||null,expires_at:v.expires_at,requires_explicit_approval:true,...(v.backup_id?{backup_id:v.backup_id}:{})};}
 async function preview({client,project,operation='connect'}={}){
  try{
   if(!Object.hasOwn(targets,client))fail('CLIENT_INVALID');if(!['connect','revoke'].includes(operation))fail('CLIENT_PREVIEW_OPERATION_MISMATCH');if(operation==='connect'&&!validProject(project))fail('CLIENT_PROJECT_REQUIRED');if(pending())fail('CLIENT_PREVIOUS_OUTCOME_UNKNOWN');
   if(operation==='connect'&&!installed(client))fail('CLIENT_NOT_INSTALLED');if(!fs.existsSync(python)||!fs.existsSync(helper)||operation==='connect'&&!fs.existsSync(server))fail('CLIENT_RUNTIME_UNAVAILABLE');
   const health=await checkStore({database,project});if(operation==='connect'&&health?.ok!==true)fail(health?.code||'CLIENT_STORE_NOT_READY');
   const scope=operation==='connect'?storeScope(health):null,current=readFile(targets[client]);
   let wanted=entry(project);if(operation==='revoke'){const inspected=await format(client,current);if(!inspected.ok)fail(inspected.code);if(!inspected.metadata.configured)return {ok:true,code:'CLIENT_ALREADY_REVOKED',external_config_changed:false};const owned=ownedEntry(inspected.owned_entry,client,project);wanted=owned.entry;project=owned.project;}
   const f=await format(client,current,wanted,operation);if(!f.ok)fail(f.code);if(f.unchanged)return {ok:true,code:operation==='revoke'?'CLIENT_ALREADY_REVOKED':'CLIENT_ALREADY_CONFIGURED',configured:operation==='connect',connected:false,demonstrated:false,restart_may_be_required:true};
   const runtime_identity=await runtimeIdentity(client);
   const id=crypto.randomUUID(),v={format:FORMAT,preview_id:id,operation,client,project,server_name:serverName,store_binding:scope,runtime_identity,config_path:targets[client],before_sha256:current.sha256,after_sha256:hash(Buffer.from(f.proposed_content)),before_exists:current.exists,before_mode:current.mode,before_entry:f.before_entry,after_entry:f.after_entry,before_text:f.before_text,after_text:f.after_text,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+expiresMs).toISOString()};save('preview',id,v);
   return {ok:true,code:operation==='revoke'?'CLIENT_REVOKE_PREVIEW_READY':'CLIENT_CONNECTION_PREVIEW_READY',preview:publicPreview(v),external_config_changed:false};
  }catch(e){return error(e);}
 }
 async function apply({preview_id,approved}={}){
  let intent=null,attempted=false,unlock=null;
  try{
   if(approved!==true)fail('CLIENT_EXPLICIT_APPROVAL_REQUIRED');if(busy)fail('CLIENT_CONNECTION_BUSY');if(pending())fail('CLIENT_PREVIOUS_OUTCOME_UNKNOWN');unlock=lock();busy=true;
   const v=load('preview',preview_id);if(!['connect','revoke'].includes(v.operation)||(v.server_name||NAME)!==serverName)fail('CLIENT_PREVIEW_OPERATION_MISMATCH');if(Date.now()>Date.parse(v.expires_at))fail('CLIENT_PREVIEW_EXPIRED');if(fs.existsSync(jsonFile('receipt',preview_id)))fail('CLIENT_PREVIEW_ALREADY_USED');
   const current=readFile(targets[v.client]);if(current.sha256!==v.before_sha256||current.exists!==v.before_exists)fail('CLIENT_CONFIG_CHANGED_REVIEW_AGAIN');
   const health=await checkStore({database,project:v.project});if(v.operation==='connect'){if(health?.ok!==true)fail(health?.code||'CLIENT_STORE_NOT_READY');if(!same(storeScope(health),v.store_binding||null))fail('CLIENT_STORE_SCOPE_CHANGED_REVIEW_AGAIN');}if(v.runtime_identity&&await runtimeIdentity(v.client)!==v.runtime_identity)fail('CLIENT_RUNTIME_CHANGED_REVIEW_AGAIN');const f=await format(v.client,current,v.operation==='revoke'?v.before_entry:entry(v.project),v.operation);if(!f.ok)fail(f.code);const next=Buffer.from(f.proposed_content);if(hash(next)!==v.after_sha256)fail('CLIENT_PREVIEW_CHANGED_REVIEW_AGAIN');
   const backup={format:FORMAT,server_name:serverName,backup_id:preview_id,client:v.client,project:v.project,config_path:targets[v.client],before_sha256:v.before_sha256,after_sha256:v.after_sha256,before_exists:current.exists,before_mode:current.mode,created_at:new Date().toISOString(),original_base64:current.bytes?.toString('base64')??null};save('backup',preview_id,backup);
   intent={format:FORMAT,preview_id,client:v.client,operation:v.operation,before_sha256:v.before_sha256,after_sha256:v.after_sha256};save('intent',preview_id,intent);
   safeAncestors(path.dirname(targets[v.client]));fs.mkdirSync(path.dirname(targets[v.client]),{recursive:true,mode:0o700});
   if(readFile(targets[v.client]).sha256!==v.before_sha256)fail('CLIENT_CONFIG_CHANGED_REVIEW_AGAIN');
   attempted=true;durable(targets[v.client],next,current.exists?current.mode:0o600);
   if(readFile(targets[v.client]).sha256!==v.after_sha256)fail('CLIENT_CONFIG_READBACK_FAILED');
   const receipt={format:FORMAT,operation:v.operation,server_name:serverName,store_binding:v.store_binding||null,runtime_identity:v.runtime_identity,after_entry:v.after_entry,before_entry:v.before_entry,backup_id:preview_id,client:v.client,project:v.project,config_path:targets[v.client],before_sha256:v.before_sha256,after_sha256:v.after_sha256,created_at:new Date().toISOString(),restart_required:true,connected:false,demonstrated:false};save('receipt',preview_id,receipt);fs.unlinkSync(jsonFile('intent',preview_id));
   return {ok:true,code:v.operation==='revoke'?'CLIENT_CONFIGURATION_REVOKED':'CLIENT_CONFIGURATION_APPLIED',receipt,external_config_changed:true};
  }catch(e){if(attempted)return {...error(e),code:'CLIENT_CONFIG_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'};if(intent){try{fs.unlinkSync(jsonFile('intent',intent.preview_id));}catch{}}return error(e);}finally{if(unlock){try{unlock();}catch{/* A retained lock blocks subsequent writes for review. */}busy=false;}}
 }
 async function restorePreview({backup_id}={}){
  try{
   if(pending())fail('CLIENT_PREVIOUS_OUTCOME_UNKNOWN');const b=load('backup',backup_id);load('receipt',backup_id);
   if((b.server_name||NAME)!==serverName)fail('CLIENT_PREVIEW_OPERATION_MISMATCH');
   if(fs.existsSync(jsonFile('restored',backup_id)))fail('CLIENT_BACKUP_ALREADY_RESTORED');
   const current=readFile(targets[b.client]);if(current.sha256!==b.after_sha256)fail('CLIENT_CONFIG_CHANGED_CANNOT_RESTORE');
   const prior=b.before_exists?{exists:true,bytes:Buffer.from(b.original_base64,'base64')}: {exists:false,bytes:null};
   if(b.before_exists&&hash(prior.bytes)!==b.before_sha256)fail('CLIENT_BACKUP_CHANGED');
   const before=await format(b.client,current),after=await format(b.client,prior);if(!before.ok||!after.ok)fail('CLIENT_BACKUP_FORMAT_INVALID');
   const health=await checkStore({database,project:b.project}),scope=health?.ok===true?storeScope(health):null;
   const id=crypto.randomUUID(),v={format:FORMAT,server_name:serverName,preview_id:id,backup_id,operation:'restore',client:b.client,project:b.project,store_binding:scope,
    config_path:targets[b.client],before_sha256:b.after_sha256,after_sha256:b.before_sha256,before_entry:before.owned_entry||null,after_entry:after.owned_entry||null,
    before_text:JSON.stringify({[serverName]:before.owned_entry||null},null,2),after_text:JSON.stringify({[serverName]:after.owned_entry||null},null,2)+'\n'+(b.before_exists?'還原連接前原始設定位元組；其他設定保留。':'移除本次新建立的設定檔。'),created_at:new Date().toISOString(),expires_at:new Date(Date.now()+expiresMs).toISOString()};
   save('preview',id,v);return {ok:true,code:'CLIENT_RESTORE_PREVIEW_READY',preview:publicPreview(v),external_config_changed:false};
  }catch(e){return error(e);}
 }
 async function restore({preview_id,approved}={}){
  let attempted=false,intent=null,unlock=null;
  try{if(approved!==true)fail('CLIENT_EXPLICIT_APPROVAL_REQUIRED');if(busy)fail('CLIENT_CONNECTION_BUSY');if(pending())fail('CLIENT_PREVIOUS_OUTCOME_UNKNOWN');unlock=lock();busy=true;const v=load('preview',preview_id);if(v.operation!=='restore'||(v.server_name||NAME)!==serverName)fail('CLIENT_PREVIEW_OPERATION_MISMATCH');if(Date.now()>Date.parse(v.expires_at))fail('CLIENT_PREVIEW_EXPIRED');const b=load('backup',v.backup_id);if((b.server_name||NAME)!==serverName)fail('CLIENT_PREVIEW_OPERATION_MISMATCH');if(v.store_binding){const h=await checkStore({database,project:b.project});if(h?.ok!==true||!same(storeScope(h),v.store_binding))fail('CLIENT_STORE_SCOPE_CHANGED_REVIEW_AGAIN');}if(fs.existsSync(jsonFile('restored',b.backup_id)))fail('CLIENT_BACKUP_ALREADY_RESTORED');if(readFile(targets[b.client]).sha256!==b.after_sha256)fail('CLIENT_CONFIG_CHANGED_CANNOT_RESTORE');intent={format:FORMAT,preview_id,operation:'restore',client:b.client,backup_id:b.backup_id};save('intent',preview_id,intent);if(b.before_exists){const bytes=Buffer.from(b.original_base64,'base64');if(hash(bytes)!==b.before_sha256)fail('CLIENT_BACKUP_CHANGED');attempted=true;durable(targets[b.client],bytes,b.before_mode);}else {attempted=true;fs.unlinkSync(targets[b.client]);}if(readFile(targets[b.client]).sha256!==b.before_sha256)fail('CLIENT_RESTORE_READBACK_FAILED');const receipt={format:FORMAT,operation:'restore',server_name:serverName,backup_id:b.backup_id,client:b.client,created_at:new Date().toISOString(),restored_sha256:b.before_sha256,restart_required:true};save('restored',b.backup_id,receipt);fs.unlinkSync(jsonFile('intent',preview_id));return {ok:true,code:'CLIENT_CONFIGURATION_RESTORED',receipt,external_config_changed:true};}catch(e){if(attempted)return {...error(e),code:'CLIENT_CONFIG_OUTCOME_UNKNOWN',write_outcome:'UNKNOWN'};if(intent){try{fs.unlinkSync(jsonFile('intent',intent.preview_id));}catch{}}return error(e);}finally{if(unlock){try{unlock();}catch{/* A retained lock blocks subsequent writes for review. */}busy=false;}}
 }
 async function action(request={}){if(!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'CLIENT_REQUEST_INVALID'};if(request.action==='status')return status(request);if(request.action==='preview')return preview(request);if(request.action==='preview_revoke')return preview({...request,operation:'revoke'});if(request.action==='apply')return apply(request);if(request.action==='restore_preview')return restorePreview(request);if(request.action==='restore')return restore(request);return {ok:false,code:'CLIENT_ACTION_UNSUPPORTED'};}
 return Object.freeze({status,preview,apply,restorePreview,restore,action,isBusy:()=>busy});
}
module.exports={createClientConnections,NAME,projectArgs};
