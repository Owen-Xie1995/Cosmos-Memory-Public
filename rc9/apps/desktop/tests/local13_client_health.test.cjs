'use strict';
// Configuration/health engineering fixtures only. No real client config, native
// conversation, network endpoint or user memory is read or changed.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {createClientConnections,NAME}=require('../client_connections.cjs');
const ROOT=path.resolve(__dirname,'../../..');
const PYTHON=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12';
function fixture(t,{codex='# existing preferences\nmodel="fixture"\n',claude='{"preferences":{"secret":"DO_NOT_SHARE_FIXTURE_SECRET"},"mcpServers":{"other":{"command":"/fixture/other"}}}\n',installed=true}={}){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-local13-client-health-')));fs.chmodSync(base,0o700);t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const home=path.join(base,'home'),state=path.join(base,'state');fs.mkdirSync(home,{mode:0o700});fs.mkdirSync(state,{mode:0o700});
 const paths={codex:path.join(home,'.codex/config.toml'),claude:path.join(home,'Library/Application Support/Claude/claude_desktop_config.json')};
 for(const [client,content]of Object.entries({codex,claude}))if(content!==undefined){fs.mkdirSync(path.dirname(paths[client]),{recursive:true,mode:0o700});fs.writeFileSync(paths[client],content,{mode:0o600});}
 const server=path.join(base,'mcp_server.py');fs.copyFileSync(path.join(ROOT,'cosmos-memory/adapters/mcp_server.py'),server);
 let generation=1,version='fixture-v1',running=true,proof={};
 const storeId=crypto.randomUUID();const scope=()=>({store_id:storeId,generation});
 const options={python:PYTHON,server,helper:path.join(ROOT,'cosmos-memory/adapters/client_config_format.py'),database:path.join(base,'synthetic.sqlite3'),workspace:ROOT,stateDirectory:state,home,platform:'darwin',serverName:'cosmos_memory',installedClients:{codex:installed,claude:installed},processProbe:async()=>running,clientIdentityProbe:async id=>({fixture:true,id,version}),checkStore:async()=>({ok:true,private_user_store:true,synthetic:false,store_binding:scope()}),verification:()=>proof};
 const service=createClientConnections(options);
 return {base,home,state,paths,server,service,options,scope,setGeneration:v=>{generation=v;},setVersion:v=>{version=v;},setRunning:v=>{running=v;},setProof:v=>{proof=v;}};
}
async function connect(f,client='codex',project='Synthetic'){
 const p=await f.service.preview({client,project});assert.equal(p.ok,true,JSON.stringify(p));const a=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert.equal(a.ok,true,JSON.stringify(a));return a;
}
function nativeProof(f,status,receipt,client='codex'){
 const current=status.clients.find(v=>v.id===client),time=new Date().toISOString();
 return {format:'cosmos-native-client-verification-v1',database:f.options.database,project:'Synthetic',server_name:'cosmos_memory',store_binding:f.scope(),clients:{[client]:{demonstrated:true,connected:true,handshake_verified:true,configuration_sha256:receipt.after_sha256,runtime_identity:current.runtime_identity,last_seen_at:time,completed_at:time,session_id:'synthetic-native-proof-fixture',evidence:['synthetic:local13/health/fixture']}}};
}

test('user health separates installed, configured, handshake, current connection and native history under exact generation/runtime proof',async t=>{
 const f=fixture(t),initial=await f.service.status({project:'Synthetic'}),a=await connect(f);
 assert.equal(initial.clients[0].installed,true);assert.equal(initial.clients[0].configured,false);assert.equal(initial.clients[0].connected,false);
 let status=await f.service.status({project:'Synthetic'});assert(status.checked_at);assert.equal(status.clients[0].configured,true);assert.equal(status.clients[0].handshake_verified,false);assert.equal(status.clients[0].demonstrated,false);
 const proof=nativeProof(f,status,a.receipt);f.setProof(proof);status=await f.service.status({project:'Synthetic'});assert(status.clients[0].handshake_verified);assert(status.clients[0].connected);assert(status.clients[0].demonstrated);
 f.setRunning(false);status=await f.service.status({project:'Synthetic'});assert(status.clients[0].handshake_verified);assert.equal(status.clients[0].connected,false);assert(status.clients[0].demonstrated);
 f.setRunning(true);f.setGeneration(2);status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].proof_matches_store_scope,false);assert.equal(status.clients[0].connected,false);assert.equal(status.clients[0].demonstrated,false);
 assert.equal((await f.service.status({project:'Other project'})).clients[0].demonstrated,false);
 f.setGeneration(1);delete proof.store_binding;assert.equal((await f.service.status({project:'Synthetic'})).clients[0].handshake_verified,false);
 proof.store_binding=f.scope();delete proof.clients.codex.runtime_identity;assert.equal((await f.service.status({project:'Synthetic'})).clients[0].demonstrated,false);
});

test('user connection preview pins store generation and runtime before any external write',async t=>{
 const f=fixture(t),before=fs.readFileSync(f.paths.codex,'utf8');
 const p=await f.service.preview({client:'codex',project:'Synthetic'});assert(p.ok);assert.deepEqual(p.preview.store_binding,f.scope());
 f.setGeneration(2);let a=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert.equal(a.code,'CLIENT_STORE_SCOPE_CHANGED_REVIEW_AGAIN');assert.equal(fs.readFileSync(f.paths.codex,'utf8'),before);
 const next=await f.service.preview({client:'codex',project:'Synthetic'});assert(next.ok);fs.appendFileSync(f.server,'\n# controlled fixture update\n');
 a=await f.service.apply({preview_id:next.preview.preview_id,approved:true});assert.equal(a.code,'CLIENT_RUNTIME_CHANGED_REVIEW_AGAIN');assert.equal(fs.readFileSync(f.paths.codex,'utf8'),before);
});

test('client or server update invalidates old handshake/native proof without rewriting settings',async t=>{
 const f=fixture(t),a=await connect(f);let status=await f.service.status({project:'Synthetic'});f.setProof(nativeProof(f,status,a.receipt));assert((await f.service.status({project:'Synthetic'})).clients[0].connected);
 const before=fs.readFileSync(f.paths.codex,'utf8');f.setVersion('fixture-v2');status=await f.service.status({project:'Synthetic'});assert(status.clients[0].runtime_changed);assert.equal(status.clients[0].connected,false);assert.equal(status.clients[0].demonstrated,false);assert.equal(fs.readFileSync(f.paths.codex,'utf8'),before);
 f.setVersion('fixture-v1');fs.appendFileSync(f.server,'\n# controlled server update\n');status=await f.service.status({project:'Synthetic'});assert(status.clients[0].runtime_changed);assert.equal(status.clients[0].handshake_verified,false);
});

test('approved revoke removes only the owned product entry and undo restores exact bytes for Codex and Claude',async t=>{
 for(const client of ['codex','claude']){
  const f=fixture(t),a=await connect(f,client);const before=fs.readFileSync(f.paths[client],'utf8');
  const p=await f.service.preview({client,project:'Synthetic',operation:'revoke'});assert(p.ok,JSON.stringify(p));assert.equal(p.preview.operation,'revoke');assert(p.preview.before_text.includes('cosmos_memory'));assert.equal(p.preview.after_entry,null);assert.equal(fs.readFileSync(f.paths[client],'utf8'),before);
  assert.equal((await f.service.apply({preview_id:p.preview.preview_id})).code,'CLIENT_EXPLICIT_APPROVAL_REQUIRED');
  const removed=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(removed.ok,JSON.stringify(removed));assert.equal(removed.code,'CLIENT_CONFIGURATION_REVOKED');
  const text=fs.readFileSync(f.paths[client],'utf8');assert(!text.includes('cosmos_memory'));if(client==='claude'){const value=JSON.parse(text);assert.equal(value.preferences.secret,'DO_NOT_SHARE_FIXTURE_SECRET');assert.equal(value.mcpServers.other.command,'/fixture/other');}
  const status=await f.service.status({project:'Synthetic'});assert.equal(status.clients.find(v=>v.id===client).configured,false);assert.equal(status.clients.find(v=>v.id===client).connection_state,'revoked_restart_required');assert(!JSON.stringify(status).includes('DO_NOT_SHARE_FIXTURE_SECRET'));
  const undo=await f.service.restorePreview({backup_id:removed.receipt.backup_id});assert(undo.ok,JSON.stringify(undo));const restored=await f.service.restore({preview_id:undo.preview.preview_id,approved:true});assert(restored.ok,JSON.stringify(restored));assert.equal(fs.readFileSync(f.paths[client],'utf8'),before);
 }
});

test('revocation retains independently updated unrelated settings but rejects changes after approval preview',async t=>{
 const f=fixture(t);await connect(f,'claude');let value=JSON.parse(fs.readFileSync(f.paths.claude,'utf8'));value.preferences.newUserChoice='keep-this';fs.writeFileSync(f.paths.claude,JSON.stringify(value)+'\n');
 const status=await f.service.status({project:'Synthetic'});assert(status.external_config_changed);
 const p=await f.service.preview({client:'claude',operation:'revoke',project:'Synthetic'});assert(p.ok,JSON.stringify(p));
 fs.appendFileSync(f.paths.claude,' ');let stopped=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert.equal(stopped.code,'CLIENT_CONFIG_CHANGED_REVIEW_AGAIN');assert(JSON.parse(fs.readFileSync(f.paths.claude,'utf8')).mcpServers.cosmos_memory);
 const fresh=await f.service.preview({client:'claude',operation:'revoke',project:'Synthetic'});assert(fresh.ok);assert((await f.service.apply({preview_id:fresh.preview.preview_id,approved:true})).ok);value=JSON.parse(fs.readFileSync(f.paths.claude,'utf8'));assert.equal(value.preferences.newUserChoice,'keep-this');assert(value.mcpServers.other);assert(!value.mcpServers.cosmos_memory);
});

test('product namespace never removes legacy or unrelated MCP entries and malformed scope/config stop safely',async t=>{
 const legacy='[mcp_servers.'+NAME+']\ncommand="/legacy/runner"\nargs=[]\n';const f=fixture(t,{codex:legacy});await connect(f);
 const p=await f.service.preview({client:'codex',project:'Synthetic',operation:'revoke'});assert(p.ok);assert((await f.service.apply({preview_id:p.preview.preview_id,approved:true})).ok);assert(fs.readFileSync(f.paths.codex,'utf8').includes(legacy));
 const broken=fixture(t,{claude:'{"mcpServers":{"cosmos_memory":"malformed"}}'});const before=fs.readFileSync(broken.paths.claude,'utf8');assert.equal((await broken.service.preview({client:'claude',project:'Synthetic'})).code,'CLIENT_OWNED_ENTRY_INVALID');assert.equal(fs.readFileSync(broken.paths.claude,'utf8'),before);
 const noScope=createClientConnections({...f.options,checkStore:async()=>({ok:true,private_user_store:true,synthetic:false})});assert.equal((await noScope.preview({client:'claude',project:'Synthetic'})).code,'CLIENT_USER_STORE_SCOPE_REQUIRED');
 const absent=fixture(t,{installed:false});const s=await absent.service.status({project:'Synthetic'});assert(s.clients.every(c=>!c.installed&&!c.connected));assert.equal((await absent.service.preview({client:'codex',project:'Synthetic'})).code,'CLIENT_NOT_INSTALLED');
});

test('formatter inspect never removes an entry and invalid product namespace is refused',async()=>{
 const helper=path.join(ROOT,'cosmos-memory/adapters/client_config_format.py');const call=request=>JSON.parse(execFileSync(PYTHON,['-I','-S','-B',helper],{input:JSON.stringify(request),encoding:'utf8'}));
 const original='{"mcpServers":{"cosmos_memory":{"command":"/runner","args":[]},"other":{"command":"/other"}}}';
 const inspect=call({client:'claude',server_name:'cosmos_memory',content:original});assert(inspect.ok);assert.equal(inspect.metadata.configured,true);assert.equal(inspect.proposed_content,undefined);
 const bad=call({client:'claude',server_name:'other-client',content:original,operation:'revoke',entry:{command:'/runner',args:[]}});assert.equal(bad.code,'CLIENT_SERVER_NAME_INVALID');
});

test('R1 revoke and reconnect never resurrect proof created before the latest settings change',async t=>{
 const f=fixture(t),a=await connect(f);let status=await f.service.status({project:'Synthetic'}),proof=nativeProof(f,status,a.receipt);f.setProof(proof);
 assert((await f.service.status({project:'Synthetic'})).clients[0].new_session_verified);
 const p=await f.service.preview({client:'codex',project:'Synthetic',operation:'revoke'});assert(p.ok);const revoked=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(revoked.ok);
 status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].configuration_removed,true);assert.equal(status.clients[0].mcp_access_invalidated,false);
 f.setRunning(false);status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].client_stop_observed,true);assert.equal(status.clients[0].mcp_access_invalidated,false);
 const reconnect=await connect(f);f.setRunning(true);proof.clients.codex.configuration_sha256=reconnect.receipt.after_sha256;
 // Deliberately retain the old real-fixture session timestamps.
 status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].handshake_after_latest_setting,false);assert.equal(status.clients[0].new_session_verified,false);assert.equal(status.clients[0].connected,false);
 const fresh=nativeProof(f,status,reconnect.receipt);f.setProof(fresh);status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].handshake_after_latest_setting,true);assert.equal(status.clients[0].new_session_verified,true);
});

test('R1 MCP revocation confirmation requires scoped session evidence rather than a stopped App',async t=>{
 const f=fixture(t),a=await connect(f);let status=await f.service.status({project:'Synthetic'}),proof=nativeProof(f,status,a.receipt);f.setProof(proof);
 const p=await f.service.preview({client:'codex',project:'Synthetic',operation:'revoke'}),removed=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(removed.ok);
 f.setRunning(false);status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].mcp_access_invalidated,false);
 proof.clients.codex.revocation={verified:true,checked_at:new Date().toISOString(),configuration_sha256:removed.receipt.after_sha256,runtime_identity:status.clients[0].runtime_identity,store_binding:f.scope(),session_id:'synthetic-revocation-contract',evidence:'synthetic:r1/revocation-check'};
 status=await f.service.status({project:'Synthetic'});assert.equal(status.clients[0].mcp_access_invalidated,true);assert.equal(status.clients[0].mcp_revocation_state,'verified_by_session_receipt');
 proof.clients.codex.revocation.store_binding={...f.scope(),generation:99};assert.equal((await f.service.status({project:'Synthetic'})).clients[0].mcp_access_invalidated,false);
});
