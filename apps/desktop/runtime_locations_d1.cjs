'use strict';
// Profile identity for one pre-existing, user-bound shared memory database.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const NAMESPACE = 'org.cosmos-memory.local-v1';
const FORMAT = 'cosmos-local-shared-storage-v1';
function defaultBindingPath() {
  if (globalThis[Symbol.for('cosmos.user-runtime13')]?.bindingPath) return globalThis[Symbol.for('cosmos.user-runtime13')].bindingPath;
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'preview-instance.json'), 'utf8')).shared_binding; }
  catch (_) { return null; }
}
const BINDING_PATH = defaultBindingPath();
const own = process.getuid();
const fail = code => { throw new Error(code); };
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function ancestors(p) {
  let current = path.resolve(p);
  for (;;) {
    try { if (fs.lstatSync(current).isSymbolicLink()) fail('UNSAFE_STORAGE_PATH'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = path.dirname(current); if (parent === current) break; current = parent;
  }
}
function check(p, directory, privateMode = true) {
  ancestors(p);
  const s = fs.lstatSync(p);
  if (s.uid !== own || (directory ? !s.isDirectory() : !s.isFile())) fail('STORAGE_IDENTITY_MISMATCH');
  if (privateMode && (s.mode & 0o077)) fail('UNSAFE_STORAGE_PERMISSIONS');
  if (!directory && s.nlink !== 1) fail('UNSAFE_STORAGE_PATH');
  return s;
}
function readSharedBinding(bindingPath = BINDING_PATH) {
  const s = check(bindingPath, false);
  if (s.size > 4096) fail('BINDING_INVALID');
  const bytes = fs.readFileSync(bindingPath);
  let binding; try { binding = JSON.parse(bytes.toString('utf8')); } catch (_) { fail('BINDING_INVALID'); }
  if (!binding || Object.keys(binding).sort().join(',') !== 'database,format,galaxy,index,python' ||
      binding.format !== 'cosmos-daily-binding-v1' || typeof binding.database !== 'string' ||
      !path.isAbsolute(binding.database) || typeof binding.galaxy !== 'string' || !binding.galaxy.length ||
      typeof binding.index !== 'string' || !path.isAbsolute(binding.index) ||
      typeof binding.python !== 'string' || !path.isAbsolute(binding.python)) fail('BINDING_INVALID');
  if (!fs.existsSync(binding.database)) fail('DATABASE_MISSING');
  const database = check(binding.database, false);
  return Object.freeze({ ...binding, binding_path: bindingPath, binding_sha256: sha(bytes),
    database_identity: `${database.dev}:${database.ino}` });
}
function durableFile(p, value, exclusive = false) {
  const temporary = exclusive ? p : p + '.pending';
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (!exclusive) fs.renameSync(temporary, p);
  const directory = fs.openSync(path.dirname(p), 'r');
  try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
}
function pathsFor(appData, binding) {
  if (typeof appData !== 'string' || !path.isAbsolute(appData)) fail('FIXED_APP_DATA_REQUIRED');
  const root = path.join(appData, NAMESPACE);
  return Object.freeze({ root, database: binding.database, demoRoot: path.dirname(binding.database),
    profile: path.join(root, 'electron-profile'), session: path.join(root, 'electron-session'),
    diagnostics: path.join(root, 'diagnostics'), receipt: path.join(root, 'installation-state.json') });
}
function openRuntimeLocations(appData, { createNew = false, bindingPath = BINDING_PATH } = {}) {
  // Read/validate the shared source before creating profile state. Never create DB.
  const binding = readSharedBinding(bindingPath);
  const paths = pathsFor(appData, binding);
  check(appData, true, false);
  if (createNew && fs.existsSync(paths.root)) fail('ALREADY_EXISTS');
  if (!fs.existsSync(paths.root)) {
    if (!createNew) fail('STORAGE_ROOT_MISSING');
    fs.mkdirSync(paths.root, { mode: 0o700 });
    for (const p of [paths.profile, paths.session, paths.diagnostics]) fs.mkdirSync(p, { mode: 0o700 });
    durableFile(paths.receipt, { format: FORMAT, namespace: NAMESPACE,
      binding_sha256: binding.binding_sha256, database_identity: binding.database_identity, write_state: 'READY' }, true);
  }
  function receipt() {
    check(paths.root, true);
    for (const p of [paths.profile, paths.session, paths.diagnostics]) check(p, true);
    if (!fs.existsSync(paths.receipt)) fail('SETUP_INCOMPLETE');
    const s = check(paths.receipt, false);
    if (s.size > 4096 || fs.existsSync(paths.receipt + '.pending')) fail('SETUP_INCOMPLETE');
    let value; try { value = JSON.parse(fs.readFileSync(paths.receipt, 'utf8')); } catch (_) { fail('STORAGE_IDENTITY_MISMATCH'); }
    if (!value || Object.keys(value).sort().join(',') !== 'binding_sha256,database_identity,format,namespace,write_state' ||
        value.format !== FORMAT || value.namespace !== NAMESPACE ||
        value.binding_sha256 !== binding.binding_sha256 || value.database_identity !== binding.database_identity ||
        !['READY', 'UNKNOWN'].includes(value.write_state)) fail('STORAGE_IDENTITY_MISMATCH');
    return value;
  }
  function guard(writing = false) {
    const value = receipt();
    const current = readSharedBinding(bindingPath);
    if (current.binding_sha256 !== value.binding_sha256) fail('BINDING_CHANGED');
    if (current.database_identity !== value.database_identity) fail('DATABASE_IDENTITY_MISMATCH');
    if (writing && value.write_state === 'UNKNOWN') fail('WRITE_OUTCOME_UNKNOWN');
    return value;
  }
  function markUncertain() { const value = receipt(); if (value.write_state !== 'UNKNOWN') durableFile(paths.receipt, { ...value, write_state: 'UNKNOWN' }); }
  function appendObservation(value) {
    receipt();
    const p = path.join(paths.diagnostics, 'desktop-observations.jsonl');
    const previous = path.join(paths.diagnostics, 'desktop-observations.previous.jsonl');
    const bytes = Buffer.from(JSON.stringify(value) + '\n');
    if (bytes.length > 65536) fail('DIAGNOSTIC_OUTPUT_LIMIT');
    if (fs.existsSync(p)) {
      const current = check(p, false);
      if (current.size + bytes.length > 2 * 1024 * 1024) {
        if (fs.existsSync(previous)) check(previous, false);
        fs.renameSync(p, previous);
        const dir = fs.openSync(paths.diagnostics, 'r');
        try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
      }
    }
    const fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
    try {
      const s = fs.fstatSync(fd);
      if (!s.isFile() || s.uid !== own || s.nlink !== 1 || (s.mode & 0o077) || s.size + bytes.length > 8 * 1024 * 1024) fail('UNSAFE_DIAGNOSTIC_FILE');
      fs.writeFileSync(fd, bytes); fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
  }
  guard();
  return Object.freeze({ paths, binding, guard, markUncertain, appendObservation });
}
module.exports = { NAMESPACE, FORMAT, BINDING_PATH, readSharedBinding, pathsFor, openRuntimeLocations };
