'use strict';
// All external client writes in this suite target an isolated temporary home.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createClientConnections,NAME}=require('../client_connections.cjs');
const ROOT=path.resolve(__dirname,'../../..');
const PYTHON=process.env.COSMOS_TEST_PYTHON||'/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12';
function fixture(t,{codex,claude,healthy=true}={}){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-client-connect-')));fs.chmodSync(base,0o700);t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const home=path.join(base,'home'),state=path.join(base,'state');fs.mkdirSync(home,{mode:0o700});fs.mkdirSync(state,{mode:0o700});
 const paths={codex:path.join(home,'.codex/config.toml'),claude:path.join(home,'Library/Application Support/Claude/claude_desktop_config.json')};
 for(const [client,text]of Object.entries({codex,claude}))if(text!==undefined){fs.mkdirSync(path.dirname(paths[client]),{recursive:true,mode:0o700});fs.writeFileSync(paths[client],text,{mode:0o600});}
 const options={python:PYTHON,server:path.join(ROOT,'cosmos-memory/adapters/mcp_server.py'),database:path.join(base,'synthetic.sqlite3'),workspace:ROOT,stateDirectory:state,home,platform:'darwin',installedClients:{codex:true,claude:true},processProbe:async()=>false,checkStore:async()=>healthy?{ok:true,synthetic:true}:{ok:false,code:'SYNTHETIC_STORE_UNAVAILABLE'}};
 return {base,home,state,paths,options,service:createClientConnections(options)};
}
test('preview preserves dashed project names in one MCP argument for both clients',async t=>{
 const f=fixture(t);
 for(const client of ['codex','claude']){
  const result=await f.service.preview({client,project:'-Atlas'});
  assert.equal(result.ok,true,result.code);
  assert.equal(result.preview.after_entry.args.at(-1),'--project=-Atlas');
  assert.equal(fs.existsSync(f.paths[client]),false);
 }
});
test('A client request that did not acquire the operation guard leaves the owner active',async t=>{
 const f=fixture(t);
 let resolveStore;
 const pendingStore=new Promise(resolve=>{resolveStore=resolve;});
 let deferred=false;
 const healthy={ok:true,synthetic:true};
 const service=createClientConnections({...f.options,checkStore:async()=>deferred?pendingStore:healthy});
 const preview=await service.preview({client:'codex',project:'Synthetic'});
 assert.equal(preview.ok,true,preview.code);
 deferred=true;
 const approval={preview_id:preview.preview.preview_id,approved:true};
 const applying=service.apply(approval);
 try{
  assert.equal(service.isBusy(),true);
  assert.equal((await service.restore(approval)).code,'CLIENT_CONNECTION_BUSY');
  assert.equal(service.isBusy(),true);
  assert.equal((await service.apply(approval)).code,'CLIENT_CONNECTION_BUSY');
  assert.equal(service.isBusy(),true);
 }finally{
  resolveStore(healthy);
  await applying;
 }
 assert.equal((await applying).ok,true);
 assert.equal(service.isBusy(),false);
});

test('read-only inventory and exact namespace preview preserve existing Codex settings and hide unrelated secrets',async t=>{
 const original='# comment retained\nmodel = "example"\nsecret = "DO_NOT_EXPOSE_TEST_SECRET"\n\n[mcp_servers.node_repl]\ncommand = "/synthetic/node"\n';
 const f=fixture(t,{codex:original});const status=await f.service.status({project:'Synthetic'});
 assert.equal(status.clients[0].configured,false);assert.equal(status.clients[0].connected,false);assert.equal(status.clients[0].demonstrated,false);assert.equal(status.clients[0].config_exists,true);assert(!JSON.stringify(status).includes('DO_NOT_EXPOSE_TEST_SECRET'));
 const p=await f.service.preview({client:'codex',project:'Synthetic'});assert(p.ok);assert.equal(p.external_config_changed,false);assert(p.preview.after_text.includes('[mcp_servers.'+NAME+']'));assert(!JSON.stringify(p).includes('DO_NOT_EXPOSE_TEST_SECRET'));assert.equal(fs.readFileSync(f.paths.codex,'utf8'),original);
 assert.equal((await f.service.apply({preview_id:p.preview.preview_id})).code,'CLIENT_EXPLICIT_APPROVAL_REQUIRED');assert.equal(fs.readFileSync(f.paths.codex,'utf8'),original);
 const saved=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(saved.ok);assert(saved.receipt.backup_id);assert(fs.readFileSync(f.paths.codex,'utf8').startsWith(original));
 const ready=await f.service.status({project:'Synthetic'});assert.equal(ready.clients[0].configured,true);assert.equal(ready.clients[0].configuration_matches_scope,true);assert.equal(ready.clients[0].connected,false);assert.equal(ready.clients[0].connection_state,'configured_restart_required');
 const restore=await f.service.restorePreview({backup_id:saved.receipt.backup_id});assert(restore.ok);assert.equal((await f.service.restore({preview_id:restore.preview.preview_id,approved:true})).ok,true);assert.equal(fs.readFileSync(f.paths.codex,'utf8'),original);
});
test('Claude insertion retains unrelated JSON bytes; approved restore returns exact original bytes and mode',async t=>{
 const original='{\n  "preferences" : { "theme":"dark", "secret":"DO_NOT_EXPOSE_TEST_SECRET" },\n  "mcpServers" : { "existing" : {"command":"/synthetic/old","args":[]} }\n}\n';
 const f=fixture(t,{claude:original});fs.chmodSync(f.paths.claude,0o640);
 const p=await f.service.preview({client:'claude',project:'Synthetic'});assert(p.ok);assert(!JSON.stringify(p).includes('DO_NOT_EXPOSE_TEST_SECRET'));const a=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(a.ok);
 const text=fs.readFileSync(f.paths.claude,'utf8');assert(text.includes('"preferences" : { "theme":"dark", "secret":"DO_NOT_EXPOSE_TEST_SECRET" }'));assert(text.includes('"existing" : {"command":"/synthetic/old","args":[]}'));assert.equal(JSON.parse(text).mcpServers[NAME].args.at(-1),'Synthetic');assert.equal(fs.statSync(f.paths.claude).mode&0o777,0o640);
 const r=await f.service.restorePreview({backup_id:a.receipt.backup_id});assert(r.ok);assert((await f.service.restore({preview_id:r.preview.preview_id,approved:true})).ok);assert.equal(fs.readFileSync(f.paths.claude,'utf8'),original);assert.equal(fs.statSync(f.paths.claude).mode&0o777,0o640);
});
test('a missing config is created only after explicit approval and can be removed by approved restore',async t=>{
 const f=fixture(t);const p=await f.service.preview({client:'claude',project:'Synthetic'});assert(p.ok);assert(!fs.existsSync(f.paths.claude));const a=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(a.ok);assert(fs.existsSync(f.paths.claude));assert.equal(fs.statSync(f.paths.claude).mode&0o777,0o600);const r=await f.service.restorePreview({backup_id:a.receipt.backup_id});assert(r.ok);assert((await f.service.restore({preview_id:r.preview.preview_id,approved:true})).ok);assert(!fs.existsSync(f.paths.claude));
});
test('changed configs, namespace collisions and invalid stores block writes without automatic retry',async t=>{
 const f=fixture(t,{codex:'model="synthetic"\n'});const p=await f.service.preview({client:'codex',project:'Synthetic'});fs.appendFileSync(f.paths.codex,'# independently changed\n');assert.equal((await f.service.apply({preview_id:p.preview.preview_id,approved:true})).code,'CLIENT_CONFIG_CHANGED_REVIEW_AGAIN');assert(!fs.readFileSync(f.paths.codex,'utf8').includes(NAME));
 const c=fixture(t,{claude:JSON.stringify({mcpServers:{[NAME]:{command:'/unrelated/client',args:[]}}})});assert.equal((await c.service.preview({client:'claude',project:'Synthetic'})).code,'CLIENT_NAMESPACE_ALREADY_EXISTS_RESTORE_FIRST');
 const bad=fixture(t,{healthy:false});assert.equal((await bad.service.preview({client:'codex',project:'Synthetic'})).code,'SYNTHETIC_STORE_UNAVAILABLE');assert(!fs.existsSync(bad.paths.codex));
});
test('restore is hash-bound and refuses to erase independently changed settings',async t=>{
 const f=fixture(t,{claude:'{}\n'}),p=await f.service.preview({client:'claude',project:'Synthetic'}),a=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(a.ok);fs.appendFileSync(f.paths.claude,' ');assert.equal((await f.service.restorePreview({backup_id:a.receipt.backup_id})).code,'CLIENT_CONFIG_CHANGED_CANNOT_RESTORE');
});
test('durable previews work after service restart and reused or uncertain intents never repeat a write',async t=>{
 const f=fixture(t,{codex:'# synthetic\n'});const p=await f.service.preview({client:'codex',project:'Synthetic'});const restarted=createClientConnections(f.options);const a=await restarted.apply({preview_id:p.preview.preview_id,approved:true});assert(a.ok);assert.equal((await restarted.apply({preview_id:p.preview.preview_id,approved:true})).code,'CLIENT_PREVIEW_ALREADY_USED');
 const dir=path.join(f.state,'client-connections-v1');fs.writeFileSync(path.join(dir,'intent-00000000-0000-0000-0000-000000000000.json'),'{}',{mode:0o600});const s=await restarted.status({project:'Synthetic'});assert.equal(s.pending_outcome_unknown,true);assert.equal((await restarted.preview({client:'claude',project:'Synthetic'})).code,'CLIENT_PREVIOUS_OUTCOME_UNKNOWN');
});
test('symlinked config paths are refused before reading or writing an alias',async t=>{
 const f=fixture(t,{codex:'# original\n'}),other=path.join(f.base,'other');fs.writeFileSync(other,'# untouched\n');fs.unlinkSync(f.paths.codex);fs.symlinkSync(other,f.paths.codex);assert.equal((await f.service.preview({client:'codex',project:'Synthetic'})).code,'CLIENT_PATH_ALIAS_REJECTED');assert.equal(fs.readFileSync(other,'utf8'),'# untouched\n');
});
test('a real store health check is required, invalid UTF8 is not rewritten and stale write locks block connection',async t=>{
 const f=fixture(t,{codex:'# original\n'});const missing=createClientConnections({...f.options,checkStore:undefined});assert.equal((await missing.preview({client:'codex',project:'Synthetic'})).code,'CLIENT_STORE_CHECK_REQUIRED');
 fs.writeFileSync(f.paths.codex,Buffer.from([0xff,0xfe,0x20]));assert.equal((await f.service.preview({client:'codex',project:'Synthetic'})).code,'CLIENT_CONFIG_UTF8_REQUIRED');
 fs.writeFileSync(f.paths.codex,'# original\n');fs.writeFileSync(path.join(f.state,'client-connections-v1/operation.lock'),'',{mode:0o600});assert.equal((await f.service.status({project:'Synthetic'})).pending_outcome_unknown,true);assert.equal((await f.service.preview({client:'codex',project:'Synthetic'})).code,'CLIENT_PREVIOUS_OUTCOME_UNKNOWN');
});
test('native proof is config/database/project bound and current connection expires independently of historical demonstration',async t=>{
 const f=fixture(t,{codex:'# synthetic\n',claude:'{}\n'});
 const receipts={};for(const client of ['codex','claude']){const p=await f.service.preview({client,project:'Synthetic'});const a=await f.service.apply({preview_id:p.preview.preview_id,approved:true});assert(a.ok);receipts[client]=a.receipt;}
 const now=Date.now(),proof={format:'cosmos-native-client-verification-v1',database:f.options.database,project:'Synthetic',clients:{}};
 for(const client of ['codex','claude'])proof.clients[client]={demonstrated:true,connected:client==='claude',handshake_verified:true,configuration_sha256:receipts[client].after_sha256,last_seen_at:new Date(now).toISOString(),completed_at:new Date(now).toISOString(),session_id:'synthetic-native-session-'+client,evidence:['synthetic:proof/'+client]};
 let running=true;const service=createClientConnections({...f.options,processProbe:async()=>running,verification:()=>proof});
 let status=await service.status({project:'Synthetic'});assert.equal(status.clients[0].demonstrated,true);assert.equal(status.clients[0].connected,false);assert.equal(status.clients[0].handshake_verified,true);assert.equal(status.clients[1].demonstrated,true);assert.equal(status.clients[1].connected,true);assert.equal(status.clients[1].verification_session_id,'synthetic-native-session-claude');assert.equal(status.clients[1].reason,'NATIVE_DEMONSTRATION_RECORDED');
 const denied=createClientConnections({...f.options,processProbe:async()=>{throw Object.assign(Error('spawn EPERM'),{code:'EPERM'});},verification:()=>proof});const deniedStatus=await denied.status({project:'Synthetic'});assert(deniedStatus.clients.every(c=>c.configured&&c.demonstrated&&c.handshake_verified&&!c.connected&&c.process_running===null&&c.process_probe_available===false));
 proof.clients.claude.last_seen_at=new Date(now-91000).toISOString();status=await service.status({project:'Synthetic'});assert.equal(status.clients[1].connected,false);assert.equal(status.clients[1].demonstrated,true);
 proof.clients.claude.last_seen_at=new Date().toISOString();proof.clients.claude.handshake_verified=false;assert.equal((await service.status({project:'Synthetic'})).clients[1].connected,false);proof.clients.claude.handshake_verified=true;running=false;assert.equal((await service.status({project:'Synthetic'})).clients[1].connected,false);running=true;
 proof.database=path.join(f.base,'different.sqlite3');assert((await service.status({project:'Synthetic'})).clients.every(c=>!c.demonstrated&&!c.connected));proof.database=f.options.database;
 proof.project='Other';assert((await service.status({project:'Synthetic'})).clients.every(c=>!c.demonstrated&&!c.connected));proof.project='Synthetic';assert((await service.status()).clients.every(c=>!c.demonstrated&&!c.connected));
 fs.appendFileSync(f.paths.claude,' ');status=await service.status({project:'Synthetic'});assert.equal(status.clients[1].configuration_matches_scope,true);assert.equal(status.clients[1].demonstrated,false);assert.equal(status.clients[1].connected,false);assert.equal(status.clients[0].demonstrated,true);
});
