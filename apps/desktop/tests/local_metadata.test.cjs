'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateOperation}=require('../bridge.cjs');
test('constrained node kind/tags and five actual relation names',()=>{
 const add={action:'add',title:'Decision',content:'Synthetic content',source:'synthetic://test',galaxy:'Test',kind:'decision',tags:['policy']};
 assert.equal(validateOperation(add).kind,'decision');
 add.tags.push('later');assert.deepEqual(validateOperation({...add,tags:['fixed']}).tags,['fixed']);
 for(const relation of ['supports','contradicts','supersedes','related','depends_on'])
   assert.equal(validateOperation({action:'relate',fromId:'star-000000000001',toId:'star-000000000002',relation}).relation,relation);
 for(const value of [{...add,kind:'system'},{...add,tags:['x,y']},{...add,tags:['x'.repeat(61)]},{...add,command:'rm'}])assert.throws(()=>validateOperation(value));
 assert.throws(()=>validateOperation({action:'relate',fromId:'star-000000000001',toId:'star-000000000002',relation:'fabricated'}));
});

test('shared bridge accepts only the explicitly bound supported database names',()=>{
 const {createBridge}=require('../bridge.cjs');
 const settings={root:'/synthetic-store',python:'/synthetic-python',worker:'/synthetic-worker.py',cwd:'/synthetic-workspace'};
 for(const name of ['project.sqlite3','memory.sqlite3'])assert.doesNotThrow(()=>createBridge({...settings,database:'/synthetic-store/'+name}));
 for(const database of ['/synthetic-store/other.sqlite3','/other-store/memory.sqlite3'])assert.throws(()=>createBridge({...settings,database}),/DATABASE_BINDING_MISMATCH/);
});
