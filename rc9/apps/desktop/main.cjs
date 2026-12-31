'use strict';
const { app, BrowserWindow, ipcMain, session, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createBridge, FLAGS, runWorker, limitedEnvironment } = require('./bridge.cjs');
const { createImportManager } = require('./import_manager.cjs');
const { createMemoryCenterController } = require('./memory_center_controller.cjs');
const { createMemoryMonitor } = require('./memory_changes.cjs');
const { createOrganizer } = require('./organizer.cjs');
const { createNativeModelProviders } = require('./native_model_providers.cjs');
const { createClientConnections } = require('./client_connections.cjs');
const { createSharedStoreSelection } = require('./shared_store_selection.cjs');
const { readObservationTail } = require('./developer_diagnostics.cjs');
const { openRuntimeLocations, readSharedBinding, NAMESPACE, BINDING_PATH } = require('./runtime_locations_d1.cjs');

const userContext=globalThis[Symbol.for('cosmos.user-runtime13')]||null;
if(!userContext)app.enableSandbox();
const ownRoot = path.resolve(__dirname, '..', '..');
const developmentWorker = path.join(ownRoot, 'cosmos-memory', 'adapters', 'local_memory.py');
const developmentSource = path.basename(__dirname) === 'desktop' && path.basename(path.dirname(__dirname)) === 'apps' &&
  fs.existsSync(developmentWorker) && fs.existsSync(path.join(ownRoot, 'cosmos-memory', 'scripts', 'cosmos.py'));
// Electron's isPackaged flag can be false when a copied native executable still
// bears the Electron name. Actual bundle/source layout decides the runtime;
// an app bundle never falls back to the developer's global Python.
const packaged = !developmentSource;
// Only the main process selects between two fixed, private local instances.
// This machine-local candidate is intentionally not a portable/public release.
const localTest = process.argv.includes('--local-test');
let fixedWorkspace;
let instance;
let storage;
try {
 if(userContext){
  fixedWorkspace=userContext.sourceRoot;
  instance={app_name:'Cosmos Memory local.13',workspace_root:fixedWorkspace,shared_binding:userContext.bindingPath};
  process.env.COSMOS_MEMORY_BINDING=userContext.bindingPath;
  storage=require('./user_runtime.cjs').storage(userContext.control,readSharedBinding(userContext.bindingPath));
  storage.guard();
 }else{
  const configPath = path.join(__dirname, 'preview-instance.json');
  if (fs.lstatSync(configPath).isSymbolicLink()) throw new Error('PREVIEW_CONFIG_INVALID');
  instance = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if(typeof instance.workspace_root !== 'string' || !path.isAbsolute(instance.workspace_root)) throw new Error('PREVIEW_CONFIG_INVALID');
  fixedWorkspace = instance.workspace_root;
  if(developmentSource && fixedWorkspace !== ownRoot) throw new Error('PREVIEW_CONFIG_INVALID');
  const expected = { format: 'cosmos-local-shared-instance-v1',
    app_name: 'Cosmos Memory local.12 R2', bundle_id: 'org.cosmos-memory.local12-r2',
    version: require('./package.json').version, workspace_root: fixedWorkspace,
    local_base: path.join(fixedWorkspace, '.runtime-local'),
    gui_test_base: path.join(fixedWorkspace, '.runtime-local-test'),
    namespace: NAMESPACE, shared_binding: BINDING_PATH, private_candidate: true, portable: false };
  if (!instance || Object.keys(instance).length !== Object.keys(expected).length ||
      !Object.keys(expected).every(key => instance[key] === expected[key])) throw new Error('PREVIEW_CONFIG_INVALID');
  readSharedBinding(instance.shared_binding);
  process.env.COSMOS_MEMORY_BINDING = instance.shared_binding;
  const baseParent = localTest ? instance.gui_test_base : instance.local_base;
  const bindingIdentity = readSharedBinding(instance.shared_binding).binding_sha256.slice(0,16);
  const base = path.join(baseParent,'store-'+bindingIdentity);
  // Reject aliases before mkdir or any runtime access. No home/App Support lookup.
  for (let current = base; ; current = path.dirname(current)) {
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error('UNSAFE_PREVIEW_PATH'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (current === path.dirname(current)) break;
  }
  if (fs.realpathSync(instance.workspace_root) !== fixedWorkspace) throw new Error('UNSAFE_PREVIEW_PATH');
  if(!fs.existsSync(baseParent))fs.mkdirSync(baseParent,{mode:0o700});
  const parentStat=fs.lstatSync(baseParent);
  if(!parentStat.isDirectory()||parentStat.uid!==process.getuid()||(parentStat.mode&0o077))throw Error('UNSAFE_PREVIEW_BASE');
  const createdBase = !fs.existsSync(base);
  // mkdir is exclusive: a concurrent creation or an interrupted earlier setup
  // must never be adopted as a fresh identity on a later launch.
  if (createdBase) fs.mkdirSync(base, { mode: 0o700 });
  const stat = fs.lstatSync(base);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error('UNSAFE_PREVIEW_BASE');
  const entries = fs.readdirSync(base);
  if (entries.some(name => name !== NAMESPACE) || (!createdBase && !entries.includes(NAMESPACE))) throw new Error('SETUP_INCOMPLETE');
  app.setName(instance.app_name);
  app.setPath('appData', base);
  storage = openRuntimeLocations(base, { createNew: createdBase, bindingPath: instance.shared_binding });
  // Existing partial or mismatched state fails closed; never reset or rebind it.
  storage.guard();
 }
} catch (error) {
  const code = /^[A-Z0-9_]{1,64}$/.test(error.message) ? error.message : 'STORAGE_UNAVAILABLE';
  dialog.showErrorBox('Cosmos Memory Local',
    '本機記憶開啟失敗，未重設資料庫。\nLocal memory could not be opened; no database was reset.\n' + code);
  app.exit(10);
  throw new Error(code);
}
const sharedDatabase = storage.paths.database;
const sharedRoot = path.dirname(sharedDatabase);
// Reproducible media capture uses a separate, explicitly marked temporary
// synthetic workspace and empty client home. Packaged applications cannot
// select this development-only path; no existing client config is changed.
const syntheticDemo=developmentSource&&process.argv.includes('--synthetic-demo');
if(syntheticDemo){
  const marker=JSON.parse(fs.readFileSync(path.join(sharedRoot,'synthetic-origin-v1.json'),'utf8'));
  if(!fixedWorkspace.startsWith('/private/tmp/cosmos-memory-demo-')||marker.synthetic!==true||marker.database!=='memory.sqlite3')throw Error('SYNTHETIC_DEMO_SCOPE_REQUIRED');
}
const python = packaged ? path.join(process.resourcesPath, 'python-runtime', 'bin', 'python3.12') : storage.binding.python;
const worker = packaged ? path.join(process.resourcesPath, 'core', 'cosmos-memory', 'adapters', 'local_memory.py') : developmentWorker;
const runtimeLayoutValid = fs.existsSync(python) && fs.existsSync(worker) &&
  (!packaged || path.relative(process.resourcesPath, __dirname) === 'app');
const runtimeLayout = Object.freeze({ kind: packaged ? 'bundled' : 'development',
  electronPackagedFlag: app.isPackaged, valid: runtimeLayoutValid,
  bundledPythonPresent: packaged && fs.existsSync(python), bundledCorePresent: packaged && fs.existsSync(worker),
  sourceLocation: packaged ? 'resources/app' : 'repository/apps/desktop',
  dataLocation: userContext?'explicit-user-store':'shared-daily-skill-binding',
  privateCandidate: true, portable: !!userContext, localTest, syntheticDemo, usesGlobalPython: !packaged });
const rendererRoot = path.join(__dirname, 'renderer');
const indexPath = path.join(rendererRoot, 'index.html');
const indexURL = pathToFileURL(indexPath).href;
const bridge = createBridge({ root: sharedRoot, database: sharedDatabase, galaxy: storage.binding.galaxy, python, worker, cwd: packaged ? path.join(process.resourcesPath, 'core') : ownRoot });
let window;
let quitting = false;
let maintenance = false;
let userStoreBusy = false;
let backupBusy = false;
let memoryCenter = null;
let organizer = null;
let clientConnections = null;
let sharedStore = null;
const providers=createNativeModelProviders();
const memoryMonitor=createMemoryMonitor({database:sharedDatabase,additionalFiles:[BINDING_PATH],onChange:event=>{if(!quitting&&!maintenance&&window&&!window.isDestroyed())window.webContents.send('cosmos:changed',event);}});
function sourceChanged(){if(!quitting&&!maintenance&&window&&!window.isDestroyed())window.webContents.send('cosmos:changed',{code:'SOURCE_CHANGED'});}
function startWatching(){memoryMonitor.start();}
function stopWatching(){memoryMonitor.stop();}

// Native verification is a local historical receipt, never an inferred live
// connection. The client service additionally pins it to scope/config hashes.
function nativeClientVerification(){
  const filename=path.join(userContext?userContext.control.root:fixedWorkspace,'connection-setup','native-verification-v1.json');
  try{
    for(let current=filename;;current=path.dirname(current)){
      if(fs.lstatSync(current).isSymbolicLink())return {};
      if(current===path.dirname(current))break;
    }
    const s=fs.lstatSync(filename);
    if(!s.isFile()||s.nlink!==1||s.size>65536||(s.mode&0o077)||s.uid!==process.getuid())return {};
    const value=JSON.parse(fs.readFileSync(filename,'utf8'));
    return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  }catch{return {};}
}

// Separated from the bundle, memory DB, Codex profile and legacy .runtime.
if(!userContext){app.setPath('userData', storage.paths.profile);app.setPath('sessionData', storage.paths.session);if (!app.requestSingleInstanceLock()) app.exit(10);}
app.on('second-instance', () => { if (window) { window.show(); window.focus(); } });
let reviewed = null;
let latestSnapshot = null;
let desktopWriteHold = false;
let importer = null;
function invalidateImportScope(reason){
  try { memoryCenter?.invalidateImportScope(reason); }
  finally { importer?.invalidateImportScope(reason); }
}
function getSnapshotId(){
  return !desktopWriteHold && bridge.isCurrentSnapshot(latestSnapshot) ? latestSnapshot.snapshot_id : null;
}
function acceptSnapshot(snapshot){
  if(!snapshot || latestSnapshot?.snapshot_id!==snapshot.snapshot_id ||
     latestSnapshot?.source_sha256!==snapshot.source_sha256)invalidateImportScope();
  latestSnapshot=snapshot;
}
function diagnosticEntry(action, result) {
  const state = result?.state || {};
  const id = value => /^star-[0-9a-f]{12}$/.test(value || '') ? value : null;
  const hash = value => /^[0-9a-f]{64}$/.test(value || '') ? value : null;
  const pid = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  return { format: 'cosmos-local-desktop-observation-v1', action,
    app_pid: process.pid, code: /^[A-Z0-9_]{1,64}$/.test(result?.code || '') ? result.code : 'UNKNOWN',
    memory_id: id(result?.last_write?.memory_id), reader_pid: pid(state.reader_pid),
    writer_pid: pid(result?.last_write?.writer_process?.pid),
    source_sha256: hash(state.source_sha256), snapshot_id: hash(state.snapshot_id),
    memory_ids: [...new Set([...(state.nodes || []), ...(state.drafts || [])].map(node => id(node.id)).filter(Boolean))].slice(0,50),
    memory_ids_total: new Set([...(state.nodes || []), ...(state.drafts || [])].map(node=>id(node.id)).filter(Boolean)).size,
    node_count: Array.isArray(state.nodes) ? state.nodes.length : 0,
    draft_count: Array.isArray(state.drafts) ? state.drafts.length : 0 };
}
async function desktopAction(action, payload) {
  let observed = null;
  try {
    if (maintenance || memoryCenter?.isBlocked?.()) return {ok:false,code:'STORE_MAINTENANCE_REQUIRED',permissions:FLAGS};
    if (desktopWriteHold && ['preview', 'commit'].includes(action)) return { ok: false, code: 'WRITE_OUTCOME_UNKNOWN', permissions: FLAGS };
    const receipt = storage.guard(['preview', 'commit'].includes(action));
    let result;
    if (action === 'preview') {
      if (payload[0]?.action === 'initialize') return { ok: false, code: 'EXISTING_DATABASE_REQUIRED', permissions: FLAGS };
      result = await bridge.preview(...payload);
      reviewed = result.ok ? { previewId: result.previewId, action: result.operation.action, expiresAt: result.expiresAt, operation: result.operation, beforeNode: result.operation?.action==='classify'?latestSnapshot?.nodes.find(n=>n.id===result.operation.memoryId):null } : null;
    } else if (action === 'commit') {
      const selected = reviewed; reviewed = null;
      const request = payload[0];
      if (!request || typeof request !== 'object' || Array.isArray(request) ||
          Object.keys(request).join(',') !== 'previewId' || typeof request.previewId !== 'string') throw new Error('INVALID_CONFIRMATION');
      if (!selected || selected.previewId !== request.previewId) throw new Error('CONFIRMATION_REQUIRED');
      if (Date.now() > selected.expiresAt) throw new Error('PREVIEW_EXPIRED');
      result = await bridge.commit(...payload);
      observed = result;
      if (result.ok && selected.operation?.action === 'classify') {const after=result.state?.nodes?.find(n=>n.id===selected.operation.memoryId);const correction=await memoryCenter?.rememberCorrection(selected.beforeNode,after);if(correction?.ok===false)result={...result,classification_cache_warning:correction.code,core_classification_preserved:true};}
      if (result.write_outcome === 'UNKNOWN') {
        importer?.stopUnknown();
        desktopWriteHold = true;
        storage.markUncertain({action:selected?.operation?.action||'commit',memory_ids:[result.last_write?.memory_id,selected?.operation?.memoryId].filter(Boolean)});
      }
    } else {
      result = await bridge[action](...payload);
    }
    if (receipt.write_state === 'UNKNOWN') result = { ...result, write_outcome: 'UNKNOWN', requires_manual_inspection: true };
    if(result.ok&&result.state?.nodes)acceptSnapshot(result.state);
    else if(action==='getState'||action==='refresh'||action==='commit')acceptSnapshot(null);
    // Private diagnostics deliberately exclude body, titles, sources and state.
    const entry = diagnosticEntry(action, result);
    try { storage.appendObservation(entry); }
    catch (_) {
      desktopWriteHold = true;
      result = { ...result, diagnostics_persisted: false, further_writes_blocked: true };
      if (window && !window.isDestroyed()) dialog.showMessageBox(window, { type: 'warning', title: 'Cosmos Memory Local',
        message: '操作回執如下，但診斷紀錄未保存；後續寫入已停止。\nOperation receipt retained, diagnostics unavailable; further writes blocked.' });
    }
    return result;
  } catch (error) {
    if(action==='getState'||action==='refresh'||action==='commit')acceptSnapshot(null);
    if (observed) {
      desktopWriteHold = true;
      if (window && !window.isDestroyed()) dialog.showMessageBox(window, { type: 'warning', title: 'Cosmos Memory Local',
        message: '操作回執已保留，但定位紀錄未保存；後續寫入已停止，請勿重送。\nOperation receipt retained, storage receipt unavailable; further writes blocked. Do not resend.' });
      return { ...observed, installation_receipt_persisted: false, further_writes_blocked: true };
    }
    return { ok: false, code: /^[A-Z0-9_]{1,64}$/.test(error.message) ? error.message : 'STORAGE_UNAVAILABLE',
      context: null, permissions: FLAGS };
  }
}

function validSender(event) {
  return Boolean(window && !window.isDestroyed() && event.sender === window.webContents &&
    event.senderFrame && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === indexURL);
}

// The renderer cannot choose a store. A path may point to a different
// managed database whose generation happens to match this running session.
function invokeUserStore(request) {
  const {store_id, generation} = userContext.storeBinding;
  return userContext.invoke({action:'recovery', database:sharedDatabase,
    request:{...request, expected_store_id:store_id, expected_generation:generation}});
}

function registerIPC() {
  ipcMain.handle('cosmos:inspect-write-outcome',async(event,...args)=>{
    if(!validSender(event)||args.length)return {ok:false,code:'IPC_REJECTED'};
    if(maintenance||userStoreBusy||backupBusy||sharedStore?.isBusy?.()||reviewed||bridge.isBusy?.()||importer?.isBusy()||organizer?.isBusy()||memoryCenter?.isBusy?.()||memoryCenter?.isPipelineBusy?.())return {ok:false,code:'BUSY',readonly:true,hold_released:false};
    return require('./user_outcome_inspection.cjs').inspectWriteOutcome({storage,readSnapshot:()=>bridge.refresh(),writeHold:desktopWriteHold});
  });
  ipcMain.handle('cosmos:user-store',async(event,request)=>{
    if(!validSender(event)||!userContext||!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'USER_STORE_UNAVAILABLE'};
    if(Object.keys(request).some(k=>!['action','backup_id','backup_ids','important','preview_id','approved'].includes(k))||!['status','backup','backup_inventory','mark_backup','preview_cleanup','preview_restore','restore','recover'].includes(request.action))return {ok:false,code:'INVALID_USER_STORE_REQUEST'};
    if(userStoreBusy)return {ok:false,code:'BUSY'};
    const mutating=request.action!=='status';
    if(mutating&&(maintenance||backupBusy||sharedStore?.isBusy?.()||clientConnections?.isBusy()||organizer?.isBusy()||memoryCenter?.isBusy?.()||memoryCenter?.isPipelineBusy?.()||importer?.isBusy()||reviewed||bridge.isBusy?.()))return {ok:false,code:'BUSY'};
    if(['backup','mark_backup','preview_restore','restore'].includes(request.action))try{storage.guard(true);}catch(e){return {ok:false,code:/^[A-Z0-9_]{1,100}$/.test(e.message)?e.message:'USER_STORE_WRITE_STOPPED',write_state:storage.readWriteHold?.().write_state||'UNKNOWN',further_writes_blocked:true};}
    userStoreBusy=true;
    if(mutating)maintenance=true;
    try{
      const result=await invokeUserStore(request);
      if(result.write_outcome==='UNKNOWN'){desktopWriteHold=true;try{storage.markUncertain();}catch{};}
      if(result.ok&&request.action==='restore'){setTimeout(()=>{app.relaunch();app.quit();},1000);}
      const writeState=storage.readWriteHold?.().write_state||'READY';
      return {...result,write_state:writeState,further_writes_blocked:writeState==='UNKNOWN',location:sharedDatabase,first_project:userContext.firstProject,privacy:{encrypted:false,external_ai_requires_selection_and_approval:true,cooperative_permissions_not_os_isolation:true},...(request.action==='restore'&&result.ok?{restart_required:true}:{})};
    }finally{userStoreBusy=false;if(mutating)maintenance=false;}
  });
  ipcMain.handle('cosmos:developer-diagnostics',(event,...args)=>{
    if(!validSender(event)||args.length)return {ok:false,code:'IPC_REJECTED',permissions:FLAGS};
    try{
      const receipt=storage.guard(),stat=fs.statSync(sharedDatabase);
      return {ok:true,code:'DEVELOPER_DIAGNOSTICS_READY',format:'cosmos-developer-diagnostics-v1',runtime:runtimeLayout,
        store:{database:sharedDatabase,bytes:stat.size,device:stat.dev,inode:stat.ino,write_state:receipt.write_state},
        core:{snapshot_id:latestSnapshot?.snapshot_id||null,reader_pid:latestSnapshot?.reader_pid||null,
          memories:latestSnapshot?.nodes?.length??null,links:latestSnapshot?.links?.length??null,
          projects:[...new Set((latestSnapshot?.nodes||[]).map(n=>n.galaxy))]},
        skill:{entry:path.join(fixedWorkspace,'skills/cosmos-memory/scripts/memory_runtime.py'),same_database:sharedDatabase,direct_sqlite_edits:false},
        logs:readObservationTail(storage.paths.diagnostics),permissions:FLAGS,
        boundary:'UI mode changes visibility only. Existing approval and write guards remain active.'};
    }catch(error){return {ok:false,code:/^[A-Z0-9_]{1,80}$/.test(error.message)?error.message:'DEVELOPER_DIAGNOSTICS_UNAVAILABLE',permissions:FLAGS};}
  });
  ipcMain.handle('cosmos:client-connections',async(event,request)=>{
    if(!validSender(event)||!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'IPC_REJECTED'};
    if(!runtimeLayoutValid||!clientConnections)return {ok:false,code:'RUNTIME_LAYOUT_UNAVAILABLE'};
    if(['apply','restore'].includes(request.action)&&(maintenance||userStoreBusy||backupBusy||sharedStore?.isBusy?.()||desktopWriteHold||organizer?.isBusy()||memoryCenter?.isBusy?.()||memoryCenter?.isPipelineBusy?.()||importer?.isBusy()||reviewed))return {ok:false,code:'BUSY'};
    return clientConnections.action(request);
  });
  ipcMain.handle('cosmos:shared-store',async(event,request)=>{
    if(!validSender(event)||!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'IPC_REJECTED'};
    if(!runtimeLayoutValid||!sharedStore)return {ok:false,code:'RUNTIME_LAYOUT_UNAVAILABLE'};
    return sharedStore.action(request);
  });
  ipcMain.handle('cosmos:invalidate-import-scope',(event,...args)=>{
    if(!validSender(event)||args.length>1||(args.length===1&&args[0]!=='project'))return {ok:false,code:'IPC_REJECTED'};
    try{invalidateImportScope(args[0]);return {ok:true};}
    catch{return {ok:false,code:'IMPORT_REVOCATION_NOT_PERSISTED'};}
  });
  ipcMain.handle('cosmos:recall-project',async(event,...args)=>{
    if(!validSender(event)||args.length!==1)return {ok:false,code:'IPC_REJECTED'};
    if(!runtimeLayoutValid||!organizer)return {ok:false,code:'RUNTIME_LAYOUT_UNAVAILABLE'};
    const unavailable=()=>quitting||maintenance||userStoreBusy||sharedStore?.isBusy?.()||memoryCenter?.isBlocked?.();
    if(unavailable())return {ok:false,code:'STORE_MAINTENANCE_REQUIRED'};
    const snapshot=latestSnapshot;
    const result=await organizer.recallProject(args[0],snapshot);
    if(unavailable()||snapshot!==latestSnapshot)return {ok:false,code:'SOURCE_CHANGED_REVIEW_AGAIN'};
    return result;
  });
  ipcMain.handle('cosmos:organizer',async(event,request)=>{
    if(!validSender(event)||!request||typeof request!=='object'||Array.isArray(request))return {ok:false,code:'IPC_REJECTED'};
    if(!runtimeLayoutValid||!organizer)return {ok:false,code:'RUNTIME_LAYOUT_UNAVAILABLE'};
    if(maintenance||memoryCenter?.isBlocked?.())return {ok:false,code:'STORE_MAINTENANCE_REQUIRED'};
    return organizer.action(request);
  });
  for (const [channel, action, args] of [
    ['cosmos:get-state', 'getState', 0], ['cosmos:refresh', 'refresh', 0],
    ['cosmos:preview', 'preview', 1], ['cosmos:commit', 'commit', 1],
  ]) {
    ipcMain.handle(channel, (event, ...payload) => {
      if (!validSender(event) || payload.length !== args) return { ok: false, code: 'IPC_REJECTED', permissions: FLAGS };
      if (!runtimeLayoutValid) return { ok: false, code: 'RUNTIME_LAYOUT_UNAVAILABLE', permissions: FLAGS };
      if ((userStoreBusy || backupBusy || sharedStore?.isBusy?.() || importer?.isBusy() || memoryCenter?.isBusy() || memoryCenter?.isPipelineBusy?.() || organizer?.isBusy()) && ['preview','commit'].includes(action)) return {ok:false,code:'BUSY',permissions:FLAGS};
      return desktopAction(action, payload);
    });
  }
  for (const [channel, action, count] of [
    ['cosmos:import-pick', 'importPick', 1], ['cosmos:import-commit', 'importCommit', 1],
    ['cosmos:auto-pick', 'autoPick', 1], ['cosmos:auto-enable', 'autoEnable', 1],
    ['cosmos:auto-disable', 'autoDisable', 0], ['cosmos:auto-status', 'autoStatus', 0],
    ['cosmos:import-existing-preview', 'importExistingPreview', 1],
    ['cosmos:import-existing-commit', 'importExistingCommit', 1],
  ]) ipcMain.handle(channel, (event, ...payload) => {
    if (!validSender(event) || payload.length !== count) return { ok: false, code: 'IPC_REJECTED', permissions: FLAGS };
    if (!runtimeLayoutValid) return { ok: false, code: 'RUNTIME_LAYOUT_UNAVAILABLE', permissions: FLAGS };
    if(maintenance||memoryCenter?.isBlocked?.())return {ok:false,code:'STORE_MAINTENANCE_REQUIRED',permissions:FLAGS};
    if(count){
      const request=payload[0],keys=['project','snapshot_id'];
      if(['importCommit','autoEnable','importExistingCommit'].includes(action))keys.push('token');
      if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).length!==keys.length||
         !keys.every(key=>typeof request[key]==='string'))return {ok:false,code:'IPC_REJECTED',permissions:FLAGS};
      try{storage.guard(keys.includes('token'));}catch{return {ok:false,code:'STORAGE_UNAVAILABLE',permissions:FLAGS};}
    }
    return importer[action](...payload);
  });
  for(const [channel,method,count] of [
    ['cosmos:memory-center-status','status',0],['cosmos:memory-center-preview','preview',1],['cosmos:memory-center-commit','commit',1],
    ['cosmos:pipeline-pick','pick',1],['cosmos:pipeline-start','start',1],['cosmos:pipeline-control','control',1],['cosmos:pipeline-status','pipelineStatus',0],['cosmos:pipeline-reorganize','reorganize',1]
  ]) ipcMain.handle(channel,async(event,...payload)=>{
    if(!validSender(event)||payload.length!==count)return {ok:false,code:'IPC_REJECTED',permissions:FLAGS};
    if(!runtimeLayoutValid||!memoryCenter)return {ok:false,code:'RUNTIME_LAYOUT_UNAVAILABLE',permissions:FLAGS};
    try{storage.guard(['commit','start','control'].includes(method));return await memoryCenter[method](...payload);}catch(e){return {ok:false,code:/^[A-Z0-9_]{1,80}$/.test(e.message)?e.message:'STORAGE_UNAVAILABLE',permissions:FLAGS};}
  });
  ipcMain.handle('cosmos:backup',async(event,...args)=>{
    if(!validSender(event)||args.length)return {ok:false,code:'IPC_REJECTED',permissions:FLAGS};
    if(backupBusy||userStoreBusy||sharedStore?.isBusy?.()||maintenance||organizer?.isBusy()||memoryCenter?.isBusy()||memoryCenter?.isPipelineBusy?.()||importer?.isBusy()||reviewed||bridge.isBusy?.())return {ok:false,code:'BUSY',permissions:FLAGS};
    backupBusy=true;
    try{
      if(desktopWriteHold)return {ok:false,code:'WRITE_OUTCOME_UNKNOWN',further_writes_blocked:true};
      storage.guard(!!userContext);
      if(userContext){
        const result=await invokeUserStore({action:'backup'});
        if(result.write_outcome==='UNKNOWN'){desktopWriteHold=true;try{storage.markUncertain();}catch{}}
        return result;
      }
      const choice=await dialog.showSaveDialog(window,{title:'備份本機記憶 / Back up local memories',defaultPath:'Cosmos-Memory-backup-'+new Date().toISOString().slice(0,10)+'.sqlite3',filters:[{name:'SQLite memory backup',extensions:['sqlite3']}]});
      if(choice.canceled||!choice.filePath)return {ok:false,cancelled:true,code:'CANCELLED',permissions:FLAGS};
      const result=await runWorker({python,worker,command:'backup',payload:{database:sharedDatabase,destination:choice.filePath},cwd:sharedRoot,environment:limitedEnvironment(sharedRoot),limits:{timeoutMs:15000,stdoutBytes:16384,stderrBytes:16384}});
      return result.ok?{...result.value,process:result.process}:{ok:false,code:result.code,permissions:FLAGS};
    }catch{return {ok:false,code:'BACKUP_BLOCKED',permissions:FLAGS};}finally{backupBusy=false;}
  });
  ipcMain.handle('cosmos:cancel-preview',(event,token)=>{if(!validSender(event))return {ok:false,code:'IPC_REJECTED'};reviewed=null;if(token)importer.cancel(token);return {ok:true,code:'CANCELLED'};});
}

app.whenReady().then(async () => {
  // Private prototype stores runtime data alongside, never inside the app or in
  // the installed Skill/private Core database. No credentials are copied.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith(pathToFileURL(rendererRoot + path.sep).href);
    callback({ cancel: !allowed });
  });
  const databaseReader=async filename=>{
    const source=fs.statSync(filename),target=fs.statSync(sharedDatabase);
    if(source.dev===target.dev&&source.ino===target.ino)throw Error('SOURCE_ALREADY_CURRENT_STORE');
    const reader=packaged?path.join(process.resourcesPath,'core/cosmos-memory/adapters/local_import_reader.py'):path.join(ownRoot,'cosmos-memory/adapters/local_import_reader.py');
    const result=await runWorker({python,worker:reader,command:'read',payload:{source_database:filename},cwd:sharedRoot,environment:limitedEnvironment(sharedRoot),limits:{timeoutMs:10000,stdoutBytes:4*1024*1024,stderrBytes:65536}});
    if(!result.ok)throw Error(result.code);if(result.value.format!=='cosmos-local-import-v1')throw Error('IMPORT_FORMAT_REJECTED');return result.value;
  };
  const onUnknown=()=>{desktopWriteHold=true;try{storage.markUncertain();}catch{/* A changed binding or recovery phase already blocks the old runtime. */}};
  memoryCenter=createMemoryCenterController({getSnapshotId,database:sharedDatabase,index:storage.binding.index,python,
    worker:userContext?path.join(fixedWorkspace,'cosmos-memory/adapters/user_management_adapter.py'):(packaged?path.join(process.resourcesPath,'core/cosmos-memory/adapters/memory_store_manager.py'):path.join(ownRoot,'cosmos-memory/adapters/memory_store_manager.py')),
    bridge,dialog,getWindow:()=>window,stateDirectory:storage.paths.diagnostics,getImporter:()=>importer,modelAdapter:providers,
    canOperate:()=>!userStoreBusy&&!backupBusy&&!sharedStore?.isBusy?.()&&!clientConnections?.isBusy()&&!organizer?.isBusy()&&!desktopWriteHold&&!quitting&&(!reviewed||Date.now()>reviewed.expiresAt),
    setMaintenance:value=>{maintenance=value;if(value)reviewed=null;},onChange:sourceChanged,onUnknown,databaseReader,
    recordClassification:entry=>organizer?organizer.recordClassification(entry):Promise.resolve({ok:false,code:'ORGANIZER_NOT_READY'})});
  await memoryCenter.initialize();
  organizer=createOrganizer({python,database:sharedDatabase,appName:instance.app_name,workspace:packaged?path.join(process.resourcesPath,'core'):ownRoot,
    adapter:packaged?path.join(process.resourcesPath,'core/cosmos-memory/adapters/agent_memory_runtime.py'):path.join(ownRoot,'cosmos-memory/adapters/agent_memory_runtime.py'),
    providers,storeBinding:userContext?.storeBinding||null,guard:writing=>storage.guard(writing),onChange:sourceChanged,onUnknown,
    canWrite:()=>!maintenance&&!userStoreBusy&&!backupBusy&&!sharedStore?.isBusy?.()&&!desktopWriteHold&&!quitting&&!memoryCenter.isBusy?.()&&!memoryCenter.isPipelineBusy?.()&&!importer?.isBusy()&&(!reviewed||Date.now()>reviewed.expiresAt)});
  clientConnections=createClientConnections({python,database:sharedDatabase,
    ...(userContext?{serverName:'cosmos_memory'}:{}),
    ...(syntheticDemo?{home:path.join(fixedWorkspace,'.demo-client-home')}:{}),
    server:path.join(fixedWorkspace,'cosmos-memory/adapters/mcp_runtime.py'),
    workspace:fixedWorkspace,stateDirectory:path.join(userContext?userContext.control.root:fixedWorkspace,'connection-setup'),verification:nativeClientVerification,
    checkStore:async()=>{
      const result=await memoryCenter.status();
      const healthy=result.ok&&!result.management?.requires_recovery&&(result.management?.enabled!==true||result.management?.phase==='READY');
      if(!userContext)return {...result,ok:healthy&&result.management?.phase!=='UNAVAILABLE',database:sharedDatabase};
      return {...result,ok:result.ok&&!result.management?.requires_recovery&&result.management?.phase==='READY',database:sharedDatabase,private_user_store:true,synthetic:false,
        store_binding:{store_id:userContext.storeId,generation:Number(result.management?.generation)}};
    }});
  sharedStore=createSharedStoreSelection({bindingPath:BINDING_PATH,workspace:fixedWorkspace,python,dialog,getWindow:()=>window,
    ...(userContext?{userStore:true,healthWorker:path.join(fixedWorkspace,'cosmos-memory/adapters/user_store_health.py')}:{}),
    stateDirectory:storage.paths.diagnostics,
    canOperate:()=>!maintenance&&!userStoreBusy&&!backupBusy&&!clientConnections?.isBusy()&&!desktopWriteHold&&!quitting&&!memoryCenter.isBlocked?.()&&!memoryCenter.isBusy?.()&&!memoryCenter.isPipelineBusy?.()&&!organizer?.isBusy()&&!importer?.isBusy()&&!reviewed,
    onUnknown,onApply:target=>{
      if(userContext){
        if(!target?.user_store_mode||typeof target.store_id!=='string')throw Error('USER_STORE_SELECTION_INVALID');
        require('./user_runtime.cjs').durable(userContext.control.selection,{format:'cosmos-user-selection-v1',database:target.database,store_id:target.store_id,first_project:target.first_project,approved_at:new Date().toISOString()});
      }
      setTimeout(()=>{app.relaunch();app.quit();},800);
    }});
  importer = createImportManager({getSnapshotId,dialog,getWindow:()=>window,bridge,stateDirectory:storage.paths.diagnostics,
    storeGeneration:memoryCenter.generation(),
    canWrite:()=>!userStoreBusy&&!backupBusy&&!sharedStore?.isBusy?.()&&!organizer?.isBusy()&&!maintenance&&!memoryCenter.isBlocked?.()&&!memoryCenter.isBusy?.()&&!desktopWriteHold&&!quitting&&(!reviewed||Date.now()>reviewed.expiresAt),onChange:sourceChanged,onUnknown,databaseReader});
  registerIPC();
  window = new BrowserWindow({ width: 1440, height: 950, minWidth: 860, minHeight: 600,
    backgroundColor: '#111421', title: userContext?'Cosmos Memory — 本機記憶':'Cosmos Memory — 隔離開發記憶', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false,
      nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false, devTools: false, spellcheck: false },
  });
  window.webContents.on('did-start-loading',()=>acceptSnapshot(null));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== indexURL) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  await window.loadFile(indexPath);
  startWatching();
}).catch(error=>{
  const code=/^[A-Z0-9_]{1,80}$/.test(error.message)?error.message:'LOCAL_SETUP_BLOCKED';
  dialog.showErrorBox('Cosmos Memory','本機狀態需要檢查；沒有重新初始化或清除資料。\nLocal state needs review; no store was reset.\n'+code);
  app.quit();
});
app.on('window-all-closed', () => { app.quit(); });
app.on('before-quit', event => {
  if (quitting) return;
  event.preventDefault(); quitting = true;
  importer?.shutdown();
  organizer?.shutdown();
  stopWatching();
  (async()=>{await memoryCenter?.shutdown();return bridge.shutdown();})().then(result => app.exit(result.ok ? 0 : 10)).catch(()=>app.exit(10));
});
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => { if (url !== indexURL) event.preventDefault(); });
});
