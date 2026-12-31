'use strict';
// Local change notification only. This module never opens SQLite or changes data.
const fs = require('node:fs');
const path = require('node:path');

function createMemoryMonitor({ database, additionalFiles = [], onChange, debounceMs = 160, pollMs = 1000, watch = true }) {
  if (typeof database !== 'string' || !path.isAbsolute(database) || typeof onChange !== 'function' ||
      !Array.isArray(additionalFiles) || additionalFiles.some(p => typeof p !== 'string' || !path.isAbsolute(p)))
    throw new TypeError('FIXED_DATABASE_AND_CALLBACK_REQUIRED');
  if (![debounceMs, pollMs].every(n => Number.isFinite(n) && n >= 10 && n <= 60000))
    throw new TypeError('BOUNDED_MONITOR_INTERVAL_REQUIRED');
  const files = [...new Set([database, ...['-wal', '-shm', '-journal'].map(s => database + s), ...additionalFiles])];
  const directories = [...new Set(files.map(p => path.dirname(p)))];
  const watchers = new Map();
  let running = false, timer = null, poll = null, firstPendingAt = 0;
  let baseline = '', generation = 0, lastChange = null, callbackErrors = 0, watchErrors = 0;

  function stat(filename) {
    try {
      const s = fs.lstatSync(filename, { bigint: true });
      return [s.isSymbolicLink() ? 'symlink' : s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other',
        s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
    } catch (error) { return error.code === 'ENOENT' ? 'missing' : 'unreadable'; }
  }
  const signature = () => files.map(stat).join('|');
  const databaseState = () => { const v = stat(database); return v === 'missing' || v === 'unreadable' ? v : v.startsWith('file:') ? 'present' : 'unsafe'; };
  function emit() {
    timer = null; firstPendingAt = 0;
    if (!running) return;
    const next = signature();
    if (next === baseline) return;
    baseline = next;
    lastChange = Object.freeze({ code: 'SOURCE_CHANGED', generation: ++generation, database_state: databaseState() });
    // Failure in a renderer callback must not disable the fixed polling fallback.
    try { onChange(lastChange); } catch (_) { callbackErrors++; }
  }
  function schedule() {
    if (!running) return;
    const now = Date.now();
    if (!firstPendingAt) firstPendingAt = now;
    clearTimeout(timer);
    // Continuous writes cannot postpone notification forever.
    const maximum = Math.max(debounceMs, Math.min(1000, debounceMs * 4));
    timer = setTimeout(emit, Math.max(0, Math.min(debounceMs, maximum - (now - firstPendingAt))));
    timer.unref?.();
  }
  function ensureWatchers() {
    if (!watch) return;
    for (const directory of directories) {
      let identity = 'missing';
      try { const s = fs.lstatSync(directory, { bigint: true }); if (s.isDirectory() && !s.isSymbolicLink()) identity = `${s.dev}:${s.ino}`; } catch (_) {}
      const current = watchers.get(directory);
      if (current && current.identity !== identity) { current.handle.close(); watchers.delete(directory); }
      if (identity === 'missing' || watchers.has(directory)) continue;
      try {
        const names = new Set(files.filter(f => path.dirname(f) === directory).map(f => path.basename(f)));
        const handle = fs.watch(directory, (_event, name) => {
          if (name === null || name === undefined || names.has(String(name))) schedule();
        });
        handle.on('error', () => { watchErrors++; handle.close(); watchers.delete(directory); schedule(); });
        handle.unref?.(); watchers.set(directory, { handle, identity });
      } catch (_) { watchErrors++; }
    }
  }
  function start() {
    if (running) return status();
    running = true; baseline = signature(); ensureWatchers();
    poll = setInterval(() => { ensureWatchers(); if (signature() !== baseline) schedule(); }, pollMs);
    poll.unref?.();
    return status();
  }
  function stop() {
    running = false; clearTimeout(timer); clearInterval(poll); timer = null; poll = null; firstPendingAt = 0;
    for (const { handle } of watchers.values()) handle.close();
    watchers.clear();
    return status();
  }
  function status() {
    return Object.freeze({ running, generation, database_state: databaseState(), watcher_count: watchers.size,
      polling: running, pending: timer !== null, callback_errors: callbackErrors, watch_errors: watchErrors, last_change: lastChange });
  }
  return Object.freeze({ start, stop, status });
}

module.exports = { createMemoryMonitor };
