'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createMemoryMonitor } = require('../memory_changes.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, milliseconds = 2000) {
  const end = Date.now() + milliseconds;
  while (!predicate() && Date.now() < end) await pause(15);
  assert.ok(predicate(), 'bounded notification wait');
}
function setup(t, options = {}) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cosmos-notify-'));
  const database = path.join(base, 'memory.sqlite3');
  fs.writeFileSync(database, 'synthetic database placeholder');
  const events = [];
  const monitor = createMemoryMonitor({ database, onChange: value => events.push(value), debounceMs: 35, pollMs: 60, ...options });
  t.after(() => { monitor.stop(); fs.rmSync(base, { recursive: true, force: true }); });
  return { base, database, events, monitor };
}

test('file changes coalesce, unrelated profile writes do not notify, stop releases resources', async t => {
  const {base,database,events,monitor} = setup(t); monitor.start(); monitor.start();
  fs.writeFileSync(path.join(base, 'unrelated-profile.json'), '{}'); await pause(160); assert.equal(events.length, 0);
  for (let i=0;i<6;i++) fs.appendFileSync(database, String(i));
  await until(() => events.length === 1); assert.equal(events[0].generation, 1); assert.equal(events[0].database_state, 'present');
  await pause(120); assert.equal(events.length, 1);
  assert.equal(monitor.stop().watcher_count,0); fs.appendFileSync(database,'after stop'); await pause(100); assert.equal(events.length, 1);
});

test('WAL-only changes are detected by the polling fallback; deletion never initializes a replacement', async t => {
  const {database,events,monitor} = setup(t,{watch:false}); monitor.start();
  fs.writeFileSync(database+'-wal','synthetic WAL frame'); await until(() => events.length === 1);
  fs.unlinkSync(database); await until(() => events.length === 2);
  assert.equal(events[1].database_state,'missing'); assert.equal(fs.existsSync(database),false);
  fs.writeFileSync(database,'explicit external replacement'); await until(() => events.length === 3);
  assert.deepEqual(events.map(e=>e.generation),[1,2,3]); assert.equal(events[2].database_state,'present');
});

test('additional fixed binding changes are observed but contain no path or payload in events', async t => {
  const {base,database,events,monitor} = setup(t); monitor.stop();
  const binding=path.join(base,'binding.json');fs.writeFileSync(binding,'{"synthetic":true}');
  const bound=createMemoryMonitor({database,additionalFiles:[binding],onChange:e=>events.push(e),debounceMs:30,pollMs:60});t.after(()=>bound.stop());bound.start();
  fs.writeFileSync(binding,'{"synthetic":false}');await until(()=>events.length===1);
  assert.equal(JSON.stringify(events).includes(base),false);assert.equal(JSON.stringify(events).includes('synthetic'),false);
});

test('a separate real Skill/Core write triggers an actual local notification', async t => {
  const base=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'cosmos-skill-notify-'));
  const store=path.join(base,'store'),database=path.join(store,'memory.sqlite3');
  const root=path.resolve(__dirname,'../../..'),script=path.join(root,'skills/cosmos-memory/scripts/memory.py');
  const python=process.env.COSMOS_TEST_PYTHON||'python3';
  function call(...args){const r=spawnSync(python,['-I','-S','-B',script,'--data-dir',store,...args],{encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);return r;}
  call('init');const events=[];const monitor=createMemoryMonitor({database,onChange:e=>events.push(e),debounceMs:30,pollMs:60});
  t.after(()=>{monitor.stop();fs.rmSync(base,{recursive:true,force:true});});monitor.start();
  const receipt=call('remember','--project','Notification test','--title','Review amber policy','--content','Synthetic saved decision','--source','synthetic://notification-test','--kind','decision');
  assert.match(receipt.stdout,/star-[0-9a-f]{12}/);await until(()=>events.length>=1);
  assert.equal(events.at(-1).database_state,'present');assert.ok(monitor.status().generation>=1);
});
