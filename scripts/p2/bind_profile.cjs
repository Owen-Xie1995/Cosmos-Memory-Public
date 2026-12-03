'use strict';
// The candidate uses the same profile checks and binding flow as R1 first use.
const fs = require('node:fs');
const [runtimePath, profile, python] = process.argv.slice(2);
const health = JSON.parse(fs.readFileSync(0, 'utf8'));
const runtime = require(runtimePath);
const control = runtime.openControl(profile);
const binding = runtime.bind(control, health, python);
runtime.storage(control, binding).guard(true);
process.stdout.write(JSON.stringify({ database: binding.database, store_id: health.store_id,
  generation: health.generation }) + '\n');
