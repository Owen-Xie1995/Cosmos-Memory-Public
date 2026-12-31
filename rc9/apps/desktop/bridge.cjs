'use strict';

// Narrow application controller. This is not an authorization service or a new
// memory engine: every write and read goes through the existing Python Core.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { TextDecoder } = require('node:util');

const GALAXY = 'cosmos-memory-project';
const FLAGS = Object.freeze({ runtime_release_allowed: false, model_use_allowed: false,
  network_send_allowed: false, can_answer: false, adoption_allowed: false });
const ID = /^star-[0-9a-f]{12}$/;
const RELATIONS = Object.freeze(['supports', 'contradicts', 'supersedes', 'related', 'depends_on']);
const KINDS = Object.freeze(['fact', 'decision', 'task', 'hypothesis']);
const LIMITS = Object.freeze({ timeoutMs: 25000, stdoutBytes: 32 * 1024 * 1024, stderrBytes: 64 * 1024 });
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function exactObject(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key)) &&
    keys.every(key => Object.hasOwn(value, key));
}

function text(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
}

function validateOperation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_OPERATION');
  switch (value.action) {
    case 'initialize':
      throw new Error('INITIALIZATION_DISABLED');
    case 'add':
      if (!['action', 'title', 'content', 'source'].every(k => Object.hasOwn(value, k)) ||
          Object.keys(value).some(k => !['action', 'title', 'content', 'source', 'galaxy', 'kind', 'tags', 'relatedIds'].includes(k)) ||
          (Object.hasOwn(value, 'kind') && !KINDS.includes(value.kind)) ||
          (Object.hasOwn(value, 'tags') && (!Array.isArray(value.tags) || value.tags.length > 20 ||
            value.tags.some(tag => !text(tag, 60) || /[,\r\n]/.test(tag)))) ||
          (Object.hasOwn(value, 'relatedIds') && (!Array.isArray(value.relatedIds) || value.relatedIds.length > 8 ||
            new Set(value.relatedIds).size !== value.relatedIds.length || value.relatedIds.some(id => !ID.test(id)))) ||
          (Object.hasOwn(value,'galaxy') && !text(value.galaxy,160)) ||
          !text(value.title, 160) || !text(value.content, 20000) || !text(value.source, 1000)) throw new Error('INVALID_OPERATION');
      break;
    case 'confirm':
    case 'delete':
      if (!exactObject(value, ['action', 'memoryId']) || !ID.test(value.memoryId)) throw new Error('INVALID_OPERATION');
      break;
    case 'classify':
      if (!exactObject(value,['action','memoryId','galaxy','kind','tags']) || !ID.test(value.memoryId) ||
          !text(value.galaxy,160) || !KINDS.includes(value.kind) || !Array.isArray(value.tags) ||
          value.tags.length>19 || value.tags.some(tag=>!text(tag,60)||/[,\r\n]/.test(tag))) throw new Error('INVALID_OPERATION');
      break;
    case 'relate':
      if (!(exactObject(value, ['action', 'fromId', 'toId']) || exactObject(value, ['action', 'fromId', 'toId', 'relation'])) ||
          (Object.hasOwn(value, 'relation') && !RELATIONS.includes(value.relation)) || !ID.test(value.fromId) ||
          !ID.test(value.toId) || value.fromId === value.toId) throw new Error('INVALID_OPERATION');
      break;
    default: throw new Error('INVALID_OPERATION');
  }
  return Object.freeze({ ...value, ...(value.tags ? {tags: Object.freeze([...value.tags])} : {}),
    ...(value.relatedIds ? {relatedIds: Object.freeze([...value.relatedIds])} : {}) });
}

function limitedEnvironment(home) {
  // Do not inherit authentication, proxy, Python, Node or model configuration.
  return { COSMOS_MEMORY_BINDING: process.env.COSMOS_MEMORY_BINDING || '', COSMOS_MEMORY_EXPECTED_USER_STORE: process.env.COSMOS_MEMORY_EXPECTED_USER_STORE || '', PATH: '/usr/bin:/bin', HOME: home, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8',
    PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1', DO_NOT_TRACK: '1' };
}

function signalChild(child, sig) {
  if (!child) return;
  if (process.platform !== 'win32' && child.pid) {
    try { process.kill(-child.pid, sig); return; } catch (error) { if (error.code === 'ESRCH') return; }
  }
  try { child.kill(sig); } catch (_) {}
}

function runWorker({ python, worker, command, payload, cwd, environment, limits = LIMITS, onSpawn = () => {}, onClose = () => {} }) {
  return new Promise(resolve => {
    let input;
    try {
      input = Buffer.from(JSON.stringify(payload) + '\n', 'utf8');
    } catch (_) {
      resolve({ ok: false, code: 'INVALID_OPERATION', write_outcome: 'NOT_WRITTEN' });
      return;
    }
    if (input.length > 128 * 1024) {
      resolve({ ok: false, code: 'INPUT_LIMIT', write_outcome: 'NOT_WRITTEN' });
      return;
    }
    let child, timer, killTimer, reapTimer, stopped = null, output = [], errors = [], outBytes = 0, errBytes = 0;
    let settled = false, closed = false;
    const notifyClose = () => { if (!closed && child) { closed = true; onClose(child); } };
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(killTimer); clearTimeout(reapTimer);
      resolve(result);
    };
    const stop = reason => {
      if (stopped) return;
      stopped = reason;
      signalChild(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        signalChild(child, 'SIGKILL');
        reapTimer = setTimeout(() => finish({ ok: false, code: 'CLEANUP_INCOMPLETE', process: { pid: child.pid, reaped: false } }), 1000);
      }, 4000);
    };
    try {
      child = spawn(python, ['-I', '-S', '-B', worker, command], {
        cwd, env: environment, shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      });
    } catch (_) { finish({ ok: false, code: 'PROCESS_START_FAILED', write_outcome: 'NOT_WRITTEN' }); return; }
    const processId = child.pid || null;
    onSpawn(child);
    timer = setTimeout(() => stop('PROCESS_TIMEOUT'), limits.timeoutMs);
    child.stdout.on('data', chunk => {
      outBytes += chunk.length;
      if (outBytes > limits.stdoutBytes) { stop('OUTPUT_LIMIT'); return; }
      output.push(chunk);
    });
    child.stderr.on('data', chunk => {
      errBytes += chunk.length;
      if (errBytes > limits.stderrBytes) { stop('ERROR_OUTPUT_LIMIT'); return; }
      errors.push(chunk);
    });
    child.on('error', () => {
      if (processId) {
        stop('CORE_PROCESS_ERROR');
        return;
      }
      notifyClose();
      finish({ ok: false, code: 'PROCESS_START_FAILED', write_outcome: 'NOT_WRITTEN', process: { pid: processId, reaped: true } });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('close', (exitCode, signal) => {
      notifyClose();
      const process = { pid: processId, exitCode, signal, reaped: true, stdoutBytes: outBytes, stderrBytes: errBytes };
      if (stopped) { finish({ ok: false, code: stopped, process }); return; }
      if (errBytes || ![0, 10].includes(exitCode) || signal) { finish({ ok: false, code: 'CORE_PROCESS_REJECTED', process }); return; }
      try {
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(output));
        const value = JSON.parse(raw);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        if (exitCode !== 0 || value.ok === false) {
          const code = typeof value.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(value.code) ? value.code : 'CORE_PROCESS_REJECTED';
          finish({ ok: false, code, process, ...(value.write_outcome==='NOT_WRITTEN'?{write_outcome:'NOT_WRITTEN'}:{}) }); return;
        }
        finish({ ok: true, code: 'CORE_PROCESS_COMPLETE', value, process });
      } catch (_) { finish({ ok: false, code: 'INVALID_CORE_OUTPUT', process }); }
    });
  });
}

function createBridge({ root, database, python, worker, cwd, limits = LIMITS }) {
  if (![root, database, python, worker, cwd].every(item => typeof item === 'string' && path.isAbsolute(item))) throw new Error('FIXED_PATH_REQUIRED');
  if (path.dirname(database) !== root || !['project.sqlite3', 'memory.sqlite3'].includes(path.basename(database))) throw new Error('DATABASE_BINDING_MISMATCH');
  let pending = null, busy = false, lastWrite = null, lastDraft = null, closing = false, uncertainWrite = null;
  let visibleRecords = new Map(), draftRecords = new Map(), scopedSourceHash = null;
  const children = new Set();
  const environment = limitedEnvironment(root);
  const failure = code => ({ ok: false, code: typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'OPERATION_BLOCKED', permissions: FLAGS });
  function existence() {
    try {
      if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) throw new Error('UNSAFE_DEMO_ROOT');
      if (!fs.existsSync(root)) return 'absent';
      if (!fs.existsSync(database)) return 'incomplete';
      if (fs.lstatSync(database).isSymbolicLink()) throw new Error('UNSAFE_DATABASE');
      return 'existing';
    } catch (error) { throw new Error(['UNSAFE_DEMO_ROOT', 'UNSAFE_DATABASE'].includes(error.message) ? error.message : 'SOURCE_UNAVAILABLE'); }
  }
  function precondition() {
    const state = existence();
    if (state === 'absent') return 'absent';
    if (state === 'incomplete') return 'incomplete';
    if (fs.statSync(database).size > 32 * 1024 * 1024) throw new Error('SOURCE_LIMIT');
    return digest(fs.readFileSync(database));
  }
  async function invoke(command, payload) {
    if (closing) return failure('APPLICATION_CLOSING');
    const result = await runWorker({ python, worker, command, payload, cwd, environment, limits,
      onSpawn: child => children.add(child), onClose: child => children.delete(child) });
    if (!result.ok) return result;
    const value = result.value;
    if (value.format !== 'cosmos-local-memory-v1' || value.ok !== true ||
        !exactObject(value.permissions, Object.keys(FLAGS)) || Object.values(value.permissions).some(v => v !== false) ||
        value[command === 'writer' ? 'writer_pid' : 'reader_pid'] !== result.process.pid) return { ...failure('CORE_OUTPUT_CONTRACT_MISMATCH'), process: result.process };
    if (command === 'reader') {
      const ids = new Set((value.nodes || []).map(n => n.id));
      const nodesById = new Map((value.nodes || []).map(n => [n.id, n]));
      if (typeof value.snapshot_id !== 'string' || !['context_snapshot_id', 'graph_snapshot_id', 'timeline_snapshot_id'].every(k => value[k] === value.snapshot_id) ||
          !Array.isArray(value.nodes) || !Array.isArray(value.links) || !Array.isArray(value.timeline) ||
          value.nodes.some(n => !ID.test(n.id) || typeof n.galaxy !== 'string' || !n.galaxy || !['public', 'internal', 'private'].includes(n.privacy) || !['draft', 'confirmed'].includes(n.status) || !/^[0-9a-f]{64}$/.test(n.row_version)) ||
          ids.size !== value.nodes.length ||
          !Array.isArray(value.scope?.galaxies) || value.nodes.some(n => !value.scope.galaxies.includes(n.galaxy)) || JSON.stringify(value.scope?.privacy) !== '["public","internal","private"]' ||
          JSON.stringify(value.scope?.statuses) !== '["draft","confirmed"]' ||
          value.links.some(link => !ids.has(link.from_id) || !ids.has(link.to_id) || !RELATIONS.includes(link.relation) || !/^[0-9a-f]{64}$/.test(link.link_version)) ||
          !Array.isArray(value.drafts) || value.drafts.length !== value.nodes.filter(n => n.status === 'draft').length ||
          new Set(value.drafts.map(n => n.id)).size !== value.drafts.length ||
          value.drafts.some(n => n.status !== 'draft' || JSON.stringify(n) !== JSON.stringify(nodesById.get(n.id))) ||
          !value.context || value.context.can_answer !== false || typeof value.context.text !== 'string' ||
          value.context.characters !== [...value.context.text].length || value.context.characters > 64000) return { ...failure('CORE_OUTPUT_CONTRACT_MISMATCH'), process: result.process };
      // The worker JSON retains its backwards-compatible full drafts array.
      // After every source/field check passes, reuse those same validated node
      // objects in memory. Structured clone preserves these references across
      // IPC, avoiding a second retained copy of long draft content.
      value.drafts = value.drafts.map(n => nodesById.get(n.id));
    }
    return result;
  }
  async function refresh() {
    if (busy) return failure('BUSY');
    if (closing) return failure('APPLICATION_CLOSING');
    busy = true;
    const readFailure = code => { visibleRecords.clear(); draftRecords.clear(); scopedSourceHash = null; return { ...failure(code), ...uncertainWrite }; };
    try {
      const exists = existence();
      if (exists === 'absent') return readFailure('DATABASE_MISSING');
      if (exists !== 'existing') return readFailure('SETUP_INCOMPLETE');
      const result = await invoke('reader', { database, galaxy: '*',
        scope: { privacy: ['public', 'internal', 'private'], statuses: ['draft', 'confirmed'] }, query: 'Cosmos Memory', budget: 64000 });
      if (!result.ok) { visibleRecords.clear(); draftRecords.clear(); scopedSourceHash = null; return { ...result, permissions: FLAGS, ...uncertainWrite }; }
      if (precondition() !== result.value.source_sha256)
        return readFailure('SOURCE_CHANGED_DURING_READ');
      visibleRecords = new Map(result.value.nodes.map(node => [node.id, node]));
      draftRecords = new Map(result.value.drafts.map(node => [node.id, node]));
      scopedSourceHash = result.value.source_sha256;
      return { ok: true, code: 'SNAPSHOT_READY', state: { ...result.value, initialized: true, reader_process: result.process, permissions: FLAGS }, last_write: lastWrite, ...uncertainWrite };
    } catch (error) { return { ...readFailure(error.message), ...uncertainWrite }; }
    finally { busy = false; }
  }
  async function preview(operation) {
    if (closing) return failure('APPLICATION_CLOSING');
    if (busy) return failure('BUSY');
    if (uncertainWrite) return { ...failure('WRITE_OUTCOME_UNKNOWN'), ...uncertainWrite };
    try {
      const op = validateOperation(operation), before = precondition();
      if (op.action === 'initialize' && before !== 'absent') return failure(before === 'incomplete' ? 'SETUP_INCOMPLETE' : 'ALREADY_INITIALIZED');
      if (op.action !== 'initialize' && ['absent', 'incomplete'].includes(before)) return failure(before === 'absent' ? 'LEDGER_MISSING' : 'SETUP_INCOMPLETE');
      // Every ID comes from the latest private local-memory Snapshot. A stale
      // or unknown selection never dispatches a Core mutation.
      if (op.action === 'confirm' && !draftRecords.has(op.memoryId)) return failure('CONFIRMATION_SCOPE_MISMATCH');
      if (op.action === 'relate' && (!visibleRecords.has(op.fromId) || !visibleRecords.has(op.toId))) return failure('RELATION_SCOPE_MISMATCH');
      if (op.action === 'delete' && !visibleRecords.has(op.memoryId)) return failure('DELETION_SCOPE_MISMATCH');
      if (op.action === 'classify' && !visibleRecords.has(op.memoryId)) return failure('CLASSIFICATION_SCOPE_MISMATCH');
      if (['confirm', 'relate', 'delete','classify'].includes(op.action) && before !== scopedSourceHash) return failure('SOURCE_CHANGED_REVIEW_AGAIN');
      let relatedTargets = [];
      if (op.action === 'add' && op.relatedIds?.length) {
        if (before !== scopedSourceHash) return failure('SOURCE_CHANGED_REVIEW_AGAIN');
        const topics = new Set((op.tags || []).map(tag => tag.trim()));
        for (const id of op.relatedIds) {
          const target = visibleRecords.get(id);
          if (!target || target.galaxy !== (op.galaxy || GALAXY)) return failure('RELATED_TARGET_SCOPE_MISMATCH');
          const tags = typeof target.tags === 'string' ? JSON.parse(target.tags) : target.tags;
          if (!Array.isArray(tags) || !tags.some(tag => typeof tag === 'string' && topics.has(tag.trim())))
            return failure('EXPLICIT_SHARED_TOPIC_REQUIRED');
          relatedTargets.push({id, title: target.title, row_version: target.row_version});
        }
      }
      const draft = op.action === 'confirm' ? draftRecords.get(op.memoryId) : null;
      const previewId = crypto.randomUUID(), expiresAt = Date.now() + 120000;
      pending = Object.freeze({ previewId, operation: op, before, expiresAt });
      const deleting = op.action === 'delete' ? visibleRecords.get(op.memoryId) : null;
      const classification=op.action==='classify'?visibleRecords.get(op.memoryId):null;
      const reviewed = classification ? {title:classification.title,source:classification.source,row_version:classification.row_version,previous_classification:{galaxy:classification.galaxy,kind:classification.kind,tags:classification.tags}} : op.action === 'confirm' ? { title: draft.title, content: draft.content, source: draft.source, row_version: draft.row_version } :
        op.action === 'delete' ? { title: deleting.title, content: deleting.content, source: deleting.source, row_version: deleting.row_version,
          deletion: 'permanently removes this row and its links; local audit entry remains' } :
        op.action === 'relate' ? { from_title: visibleRecords.get(op.fromId).title,
          from_row_version: visibleRecords.get(op.fromId).row_version,
          to_title: visibleRecords.get(op.toId).title, to_row_version: visibleRecords.get(op.toId).row_version } : {};
      return { ok: true, code: 'PREVIEW_READY', previewId, operation: op, expiresAt,
        summary: { action: op.action, galaxy: draft?.galaxy || op.galaxy || GALAXY, privacy: 'private', status: op.action === 'add' ? 'draft' : null,
          kind: op.action === 'add' ? (op.kind || 'fact') : null,
          tags: op.action === 'add' ? (op.tags || []) : null,
          related_targets: relatedTargets,
          relation: op.action === 'relate' ? (op.relation || 'supersedes') + ' (from → to; unassessed)' : null, ...reviewed }, permissions: FLAGS };
    } catch (error) { return failure(error.message); }
  }
  async function commit(request) {
    if (closing) return failure('APPLICATION_CLOSING');
    if (busy) return failure('BUSY');
    if (!exactObject(request, ['previewId']) || typeof request.previewId !== 'string') return failure('INVALID_CONFIRMATION');
    const selected = pending;
    pending = null; // Confirmation is single use, including every error path.
    if (!selected || selected.previewId !== request.previewId) return failure('CONFIRMATION_REQUIRED');
    if (Date.now() > selected.expiresAt) return failure('PREVIEW_EXPIRED');
    try {
      if (precondition() !== selected.before) return failure('SOURCE_CHANGED_REVIEW_AGAIN');
      busy = true;
      const result = await invoke('writer', { database, operation: selected.operation });
      if (!result.ok) {
        // A process may commit Core state before its reply is lost or rejected.
        // Never infer "nothing happened", retry it, or give another write
        // opportunity in this app session. Read-only inspection stays available.
        if (Number.isInteger(result.process?.pid)&&result.write_outcome!=='NOT_WRITTEN') uncertainWrite = {
          write_outcome: 'UNKNOWN', requires_manual_inspection: true,
          unresolved_write_action: selected.operation.action,
        };
        return { ...result, context: null, permissions: FLAGS, ...uncertainWrite };
      }
      if (result.value.ok === false) return { ok: false, code: result.value.code || 'CORE_WRITE_REJECTED', permissions: FLAGS };
      lastWrite = { ...result.value.last_write, writer_pid: result.value.writer_pid,
        core_process: result.value.core_process, writer_process: result.process };
      if (selected.operation.action === 'add') lastDraft = { id: lastWrite.memory_id, title: lastWrite.title,
        content: selected.operation.content, source: selected.operation.source };
      if (selected.operation.action === 'confirm') lastDraft = null;
      busy = false;
      const current = await refresh();
      return { ...current, last_write: lastWrite };
    } catch (error) { return failure(error.message); }
    finally { busy = false; }
  }
  async function shutdown() {
    closing = true; pending = null;
    const pendingChildren = [...children];
    for (const child of pendingChildren) signalChild(child, 'SIGTERM');
    await new Promise(resolve => {
      if (!children.size) { resolve(); return; }
      const started = Date.now();
      const interval = setInterval(() => {
        if (!children.size) { clearInterval(interval); resolve(); }
        else if (Date.now() - started >= 4000) {
          for (const child of children) signalChild(child, 'SIGKILL');
          clearInterval(interval);
          setTimeout(resolve, 1000);
        }
      }, 25);
    });
    return { ok: children.size === 0, code: children.size ? 'CLEANUP_INCOMPLETE' : 'CLEANUP_COMPLETE' };
  }
  function isCurrentSnapshot(snapshot){
    try{
      return !!scopedSourceHash && snapshot?.source_sha256 === scopedSourceHash &&
        !['-wal','-journal'].some(suffix=>fs.existsSync(database+suffix)) &&
        precondition()===scopedSourceHash;
    }catch{return false;}
  }
  return Object.freeze({ isCurrentSnapshot, getState: refresh, refresh, preview, commit, shutdown, isBusy:()=>busy||children.size>0 });
}

module.exports = { GALAXY, FLAGS, LIMITS, validateOperation, limitedEnvironment, runWorker, createBridge };
