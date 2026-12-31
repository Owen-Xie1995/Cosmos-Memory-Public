'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const moduleURL='data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer/knowledge_suggestions.js'),'utf8')).toString('base64');
const id=n=>'star-'+n.toString(16).padStart(12,'0');
function node(n,values={}){return {id:id(n),row_version:n.toString(16).padStart(64,'0'),galaxy:'Observatory',source:'synthetic://test/'+n,title:'Observation policy',content:'Nightwatch observation policy uses the east sector telescope.',kind:'fact',tags:['topic:Nightwatch'],status:'confirmed',...values};}
function link(a,b,relation='supersedes'){return {from_id:a.id,to_id:b.id,relation,link_version:'e'.repeat(64)};}
test('Exact duplicates are sourced suggestions without mutating input or persisting links',async()=>{
 const {suggestKnowledge}=await import(moduleURL),a=node(1),b=node(2,{content:'  Nightwatch observation policy uses the east sector telescope.  '}),raw=[a,b];
 const before=JSON.stringify(raw),result=suggestKnowledge(raw,[]),duplicate=result.suggestions.find(s=>s.type==='duplicate');
 assert.ok(duplicate);assert.deepEqual(duplicate.source_ids,[a.id,b.id]);assert.equal(duplicate.source_versions[a.id],a.row_version);assert.equal(duplicate.status,'suggested');assert.equal(duplicate.action.kind,'review');assert.equal(result.automatically_persisted,false);assert.equal(JSON.stringify(raw),before);
});
test('Related requires same explicit project/topic and never self or already linked nodes',async()=>{
 const {suggestKnowledge}=await import(moduleURL),a=node(1),b=node(2,{content:'The nightwatch telescope observation policy includes weather checks.'}),other=node(3,{galaxy:'Other'}),untagged=node(4,{tags:[]});
 const result=suggestKnowledge([a,b,other,untagged],[],{project:'Observatory'}),r=result.suggestions.find(s=>s.type==='related');assert.ok(r);assert.deepEqual(r.source_ids,[a.id,b.id]);assert.equal(r.action.relation,'related');assert.ok(result.suggestions.every(s=>s.source_ids.every(v=>v!==other.id)));
 assert.equal(suggestKnowledge([a,b],[link(a,b,'related')]).suggestions.some(s=>s.type==='related'),false);
 assert.equal(suggestKnowledge([a,untagged],[]).suggestions.some(s=>s.type==='related'),false);
});
test('Differing decision values flag review, while explicit supersedes preserves direction',async()=>{
 const {suggestKnowledge}=await import(moduleURL),old=node(1,{kind:'decision',content:'Decision: sector=East\nThe nightwatch telescope observation policy is fixed.'}),next=node(2,{kind:'decision',content:'Decision: sector=West\nThe nightwatch telescope observation policy is fixed.'});
 const result=suggestKnowledge([old,next],[link(next,old)]),conflict=result.suggestions.find(s=>s.type==='conflict'),stale=result.suggestions.find(s=>s.type==='stale');
 assert.ok(conflict);assert.equal(conflict.action.kind,'review');assert.equal(conflict.needs_review,true);assert.ok(stale);assert.equal(stale.relation.from_id,next.id);assert.equal(stale.relation.to_id,old.id);assert.equal(stale.relation.link_version,'e'.repeat(64));
 assert.equal(suggestKnowledge([old,next],[link(old,{id:'missing'})]).suggestions.some(s=>s.type==='stale'),false);
});
test('Extraction is an exact source quote with offsets/version and no invented task answer',async()=>{
 const {suggestKnowledge,suggestionReasons}=await import(moduleURL),source=node(1,{content:'讀書紀錄。\n  下一步：核對觀測站資料來源與版本。\n決策：採用琥珀色信標。\n未知資料不得猜測。'}),before=JSON.stringify(source),result=suggestKnowledge([source],[]);
 const task=result.suggestions.find(s=>s.type==='extract_task'),decision=result.suggestions.find(s=>s.type==='extract_decision');assert.ok(task&&decision);
 for(const s of [task,decision]){const evidence=s.evidence[0];assert.equal(evidence.excerpt,source.content.slice(evidence.start,evidence.end));assert.equal(s.action.content,evidence.excerpt);assert.equal(s.action.status,'draft');assert.equal(s.action.source,'memory:'+source.id+'#row_version='+source.row_version);assert.equal(s.extraction,'verbatim_quote_not_interpretation');assert.equal(suggestionReasons(s,'en').length,2);}
 assert.equal(task.action.memory_kind,'task');assert.equal(decision.action.memory_kind,'decision');assert.equal(JSON.stringify(source),before);
});
test('Bounds are explicit and truncated analysis is never a complete source claim',async()=>{
 const {suggestKnowledge}=await import(moduleURL),nodes=Array.from({length:20},(_,i)=>node(i+1,{content:'TODO: review sources '+i+' for the observatory nightly observation policy.'}));
 const result=suggestKnowledge(nodes,[],{maxNodes:5,maxPairs:2,maxSuggestions:3,textCharacters:40});assert.equal(result.stats.scoped_nodes,5);assert.equal(result.stats.pairs_examined,2);assert.ok(result.suggestions.length<=3);assert.ok(result.warnings.includes('NODE_LIMIT_REACHED'));assert.ok(result.warnings.includes('PAIR_LIMIT_REACHED'));assert.ok(result.warnings.includes('TEXT_ANALYSIS_BOUNDED'));assert.equal(result.suggestions.some(s=>s.type.startsWith('extract_')),false);
});
test('Invalid/unversioned/ambiguous IDs do not yield accepted source pointers or fabricated stale results',async()=>{
 const {suggestKnowledge}=await import(moduleURL),a=node(1),b=node(2),bad=node(3,{row_version:'unknown'}),noProject=node(4,{galaxy:''});
 const result=suggestKnowledge([a,{...a,content:'duplicate ID'},b,bad,noProject],[{...link(a,b),link_version:'unknown'}]);assert.ok(result.warnings.includes('AMBIGUOUS_DUPLICATE_MEMORY_IDS_IGNORED'));assert.equal(result.stats.ignored_invalid_nodes,2);assert.ok(result.suggestions.every(s=>!s.source_ids.includes(a.id)&&!s.source_ids.includes(bad.id)));assert.equal(result.suggestions.some(s=>s.type==='stale'),false);
});
test('PR33 P1: suggestKnowledge isolates " Atlas " from "Atlas" without trimming non-blank project scope',async()=>{
 const {suggestKnowledge}=await import(moduleURL);
 const p1=node(1,{galaxy:' Atlas ',content:'Shared observation text for padded project only.'});
 const p2=node(2,{galaxy:' Atlas ',content:'Shared observation text for padded project only.'});
 const a1=node(3,{galaxy:'Atlas',content:'Shared observation text for plain project only.'});
 const a2=node(4,{galaxy:'Atlas',content:'Shared observation text for plain project only.'});
 const resPadded=suggestKnowledge([p1,p2,a1,a2],[],{project:' Atlas '});
 assert.equal(resPadded.stats.scoped_nodes,2);
 assert.ok(resPadded.suggestions.every(s=>s.source_ids.every(v=>v===p1.id||v===p2.id)));
 const resPlain=suggestKnowledge([p1,p2,a1,a2],[],{project:'Atlas'});
 assert.equal(resPlain.stats.scoped_nodes,2);
 assert.ok(resPlain.suggestions.every(s=>s.source_ids.every(v=>v===a1.id||v===a2.id)));
});
