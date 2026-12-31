'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const labelURL='data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer/universe_labels.js'),'utf8')).toString('base64');
const moduleURL='data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../renderer/universe.js'),'utf8').replaceAll('./universe_labels.js',labelURL)).toString('base64');
function records(){return [...Array.from({length:120},(_,i)=>({id:'archive-'+i,galaxy:'Paper project',source:'file:///owned/paper.md#sha256=abc&part='+(i+1)+'/120',title:'Imported part '+i,status:'draft'})),{id:'new',galaxy:'Operations',source:'user-message:revision',title:'New decision',status:'confirmed'},{id:'old',galaxy:'Operations',source:'user-message:previous',title:'Old decision',status:'confirmed'}];}
function fakeCanvas(){return {width:0,height:0,style:{},getContext(){return {setTransform(){}};},addEventListener(){},getBoundingClientRect(){return this.rect||{width:800,height:600};}};}
function globals(){global.ResizeObserver=class{observe(){}};global.requestAnimationFrame=()=>1;global.window={devicePixelRatio:2};global.document={hidden:false,documentElement:{lang:'en'}};}
test('Project/source layout preserves all IDs and only actual directed links',async()=>{const {layoutSnapshot}=await import(moduleURL),data=records(),links=[{from_id:'new',to_id:'old',relation:'supersedes'}],a=layoutSnapshot(data,links),b=layoutSnapshot([...data].reverse(),links);assert.equal(a.nodes.length,122);assert.equal(a.galaxies.length,2);assert.equal(a.groups.length,3);assert.deepEqual(a.links,links);assert.deepEqual(a.nodes,b.nodes);assert.deepEqual(data[0].position,undefined);assert.ok(a.nodes.every(n=>n.position.length===3&&n.position.every(Number.isFinite)));assert.ok(a.nodes.some(n=>n.position[2]!==0));});
test('Overview bundles source chunks rather than drawing 120 overlapping labels',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{});u.setData(records(),[]);assert.equal(u.visibleEntities().length,3);const group=u.visibleEntities().find(e=>e.kind==='group');assert.equal(group.count,120);assert.equal(u.expandGroup(group.id),true);assert.equal(u.visibleEntities().length,122);});
test('Search and selected memory expose actual records, not virtual IDs',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{});u.setData(records(),[]);u.setQuery('Imported part 119');assert.deepEqual(u.visibleEntities().map(x=>x.id),['archive-119']);u.setQuery('');u.setSelected('archive-119');assert.ok(u.visibleEntities().some(x=>x.id==='archive-119'));assert.equal(u.focus('archive-119'),true);assert.equal(u.focusedId,'archive-119');assert.equal(u.focus('not-stored'),false);});
test('Hidden tab resize and repeated identical snapshots preserve camera and selection',async()=>{globals();const {Universe}=await import(moduleURL),canvas=fakeCanvas(),u=new Universe(canvas,()=>{});u.setData(records(),[]);u.resize();u.focus('new');u.setSelected('new');u.yaw=.8;const before=[u.yaw,u.pitch,u.distance,[...u.target],canvas.width,canvas.height];canvas.rect={width:0,height:0};u.resize();u.setData(records(),[]);assert.deepEqual([u.yaw,u.pitch,u.distance,[...u.target],canvas.width,canvas.height],before);assert.equal(u.selected,'new');});

test('Explicit topics combine records across sources without creating relationships',async()=>{const {layoutSnapshot,topicFor}=await import(moduleURL),data=[{id:'a',galaxy:'P',source:'file:///one.md',title:'alpha',tags:['topic:Literature'],kind:'fact'},{id:'b',galaxy:'P',source:'file:///two.md',title:'beta',tags:'["topic:Literature"]',kind:'decision'},{id:'c',galaxy:'P',source:'user-message:plan',title:'paper review',kind:'task'}],view=layoutSnapshot(data,[]);assert.equal(view.domains.length,2);assert.equal(view.nodes.find(n=>n.id==='a').domainId,view.nodes.find(n=>n.id==='b').domainId);assert.deepEqual(view.links,[]);assert.equal(topicFor(data[0]).basis,'explicit-tag');assert.equal(topicFor(data[2]).basis,'illustrative-title-keywords');assert.equal(view.nodes.find(n=>n.id==='b').kind,'decision');});
test('The five actual relation types keep direction; unsupported labels never become edges',async()=>{const {layoutSnapshot,RELATION_STYLES}=await import(moduleURL),data=records(),types=['supports','contradicts','supersedes','related','depends_on'],links=[...types.map(relation=>({from_id:'new',to_id:'old',relation})),{from_id:'new',to_id:'old',relation:'semantic_guess'}],view=layoutSnapshot(data,links);assert.deepEqual(view.links.map(l=>l.relation),types);assert.ok(view.links.every(l=>l.from_id==='new'&&l.to_id==='old'));assert.equal(RELATION_STYLES.related.directed,false);assert.equal(RELATION_STYLES.supersedes.directed,true);assert.notDeepEqual(RELATION_STYLES.contradicts.dash,RELATION_STYLES.supports.dash);});
test('New records grow once only when motion is allowed, without resetting the camera',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{});u.setReducedMotion(false);u.setData(records(),[]);assert.equal(u.births.size,0);u.yaw=.9;u.pitch=.1;u.distance=770;u.setData([...records(),{id:'new-arrival',galaxy:'Operations',title:'Next step',kind:'task'}],[]);assert.equal(u.births.size,1);const began=u.births.get('new-arrival');assert.equal(u.growth('new-arrival',began),.2);assert.ok(u.growth('new-arrival',began+450)>.2);assert.equal(u.growth('new-arrival',began+1000),1);assert.equal(u.births.size,0);assert.deepEqual([u.yaw,u.pitch,u.distance],[.9,.1,770]);u.setReducedMotion(true);u.setData([...records(),{id:'quiet-arrival',galaxy:'Operations',title:'Quiet',kind:'fact'}],[]);assert.equal(u.births.size,0);});

test('Focusing one topical neighborhood does not explode every other project bundle',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),data=[];for(let g=0;g<3;g++)for(let s=0;s<2;s++)for(let i=0;i<10;i++)data.push({id:`${g}-${s}-${i}`,galaxy:'P'+g,topic:'Shared topic',source:`file:///source-${s}.md#sha256=fixed&part=${i+1}/10`,title:'part '+i,kind:'fact'});u.setData(data,[]);assert.equal(u.visibleEntities().length,3);u.focus('0-0-0');u.setSelected('0-0-0');assert.equal(u.visibleEntities().filter(x=>x.kind==='memory').length,10);assert.equal(u.visibleEntities().filter(x=>x.kind==='group').length,3);});


test('Actual new links form separately from node growth; initial and suggested links do not animate',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),data=records(),link={from_id:'new',to_id:'old',relation:'supersedes'};u.setReducedMotion(false);u.setData(data,[]);u.setData(data,[link,{...link,relation:'supports',suggested:true}]);assert.equal(u.births.size,0);assert.equal(u.linkBirths.size,1);assert.equal(u.links.length,1);const began=[...u.linkBirths.values()][0];assert.equal(u.linkProgress(link,began),0);assert.ok(u.linkProgress(link,began+550)>0&&u.linkProgress(link,began+550)<1);assert.equal(u.linkProgress(link,began+1100),1);assert.equal(u.linkBirths.size,0);const initial=new Universe(fakeCanvas(),()=>{});initial.setReducedMotion(false);initial.setData(data,[link]);assert.equal(initial.linkBirths.size,0);u.setReducedMotion(true);u.setData(data,[link,{...link,relation:'related'}]);assert.equal(u.linkBirths.size,0);});

test('Partial link geometry follows the actual quadratic curve without changing endpoints',async()=>{const {partialQuadratic}=await import(moduleURL),a={x:0,y:0},c={x:50,y:100},b={x:100,y:0};assert.deepEqual(partialQuadratic(a,c,b,0),{control:a,end:a});assert.deepEqual(partialQuadratic(a,c,b,.5),{control:{x:25,y:50},end:{x:50,y:50}});assert.deepEqual(partialQuadratic(a,c,b,1),{control:c,end:b});assert.deepEqual(b,{x:100,y:0});});

function versionFixture(){return {nodes:['v1','v2','v3','other'].map((id,i)=>({id,galaxy:'Versions',title:id,kind:'decision',source:'synthetic:'+id,created_at:'2026-10-0'+(i+1)+'T00:00:00Z'})),links:[{from_id:'v3',to_id:'v2',relation:'supersedes',created_at:'2026-10-03T00:00:00Z'},{from_id:'v2',to_id:'v1',relation:'supersedes',created_at:'2026-10-02T00:00:00Z'},{from_id:'other',to_id:'v1',relation:'related',created_at:'2026-10-04T00:00:00Z'}]};}
test('Version-chain mode follows real supersedes in both directions while retaining stored direction',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),data=versionFixture();u.setData(data.nodes,[...data.links,{from_id:'other',to_id:'v3',relation:'supersedes',status:'suggested'}]);assert.equal(u.setVersionChain('v2'),true);assert.deepEqual(u.visibleEntities().map(x=>x.id).sort(),['v1','v2','v3']);assert.deepEqual(u.visibleLinks().map(x=>[x.from_id,x.to_id]),[['v3','v2'],['v2','v1']]);assert.equal(u.setVersionChain('not-stored'),false);const camera=[u.yaw,u.pitch,u.distance,[...u.target]];assert.equal(u.setVersionChain(null),true);assert.deepEqual([u.yaw,u.pitch,u.distance,[...u.target]],camera);assert.equal(u.visibleEntities().length,4);assert.equal(u.links.length,3);});

test('Timeline cutoff filters by known creation times and never fabricates historical bodies',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),data=versionFixture(),undated={id:'undated',galaxy:'Versions',title:'No date'};u.setData([...data.nodes,undated],data.links);assert.equal(u.setTimeCutoff('2026-10-02T12:00:00Z'),true);assert.deepEqual(u.visibleEntities().map(x=>x.id).sort(),['v1','v2']);assert.deepEqual(u.visibleLinks().map(x=>x.from_id),['v2']);const before=u.timeCutoff;assert.equal(u.setTimeCutoff('not-a-date'),false);assert.equal(u.timeCutoff,before);u.setVersionChain('v2');u.setTimeCutoff('2026-10-01T00:00:00Z');assert.equal(u.visibleEntities().length,0);u.setTimeCutoff(null);assert.deepEqual(u.visibleEntities().map(x=>x.id).sort(),['v1','v2','v3']);u.setVersionChain(null);assert.equal(u.visibleEntities().length,5);assert.deepEqual(data.nodes[0].title,'v1');});

test('Selection opens real neighboring records across bundles without inventing graph edges',async()=>{globals();const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),data=[];for(let g=0;g<3;g++)for(let i=0;i<10;i++)data.push({id:`n${g}-${i}`,galaxy:'P'+g,source:'synthetic:'+g,title:'record '+i,created_at:'2026-10-01T00:00:00Z'});u.setData(data,[{from_id:'n0-0',to_id:'n1-0',relation:'supports',created_at:'2026-10-01T00:00:00Z'}]);u.setSelected('n0-0');assert.deepEqual([...u.neighborhood()].sort(),['n0-0','n1-0']);const visible=u.visibleEntities();assert.ok(visible.some(x=>x.id==='n1-0'&&x.kind==='memory'));assert.ok(visible.some(x=>x.kind==='group'&&x.galaxy==='P2'));assert.equal(u.links.length,1);u.setSelected('absent');assert.equal(u.neighborhood().size,0);});

test('Low quality limits drawing resolution and idle RAF is absent even with motion allowed',async()=>{globals();const callbacks=[];global.requestAnimationFrame=fn=>{callbacks.push(fn);return callbacks.length;};const {Universe}=await import(moduleURL),canvas=fakeCanvas(),u=new Universe(canvas,()=>{});let draws=0;u.draw=()=>draws++;u.setData(records(),[]);u.resize();assert.equal(canvas.width,1600);u.setReducedMotion(false);const yaw=u.yaw;callbacks.shift()(performance.now());assert.equal(callbacks.length,0);assert.equal(draws,1);assert.equal(u.yaw,yaw);assert.equal(u.setQuality('low'),true);assert.equal(canvas.width,800);u.setData([...records(),{id:'low-arrival',galaxy:'Operations',title:'new',created_at:'2026-10-01'}],[{from_id:'new',to_id:'old',relation:'related'}]);assert.equal(u.births.size,0);assert.equal(u.linkBirths.size,0);callbacks.shift()(performance.now());assert.equal(callbacks.length,0);assert.equal(u.setQuality('ultra'),false);assert.equal(u.quality,'low');});

test('Domain/topic/subtopic regroup actual records without duplication, new links or camera reset',async()=>{globals();const {Universe,layoutSnapshot}=await import(moduleURL),a={id:'star-000000000001',galaxy:'G',title:'A',tags:['domain:Engineering','domain:Research','topic:Optics','subtopic:Imaging'],source:'synthetic://a'},b={id:'star-000000000002',galaxy:'G',title:'B',tags:['domain:Engineering','topic:Scheduling','subtopic:Time'],source:'synthetic://b'},links=[{from_id:b.id,to_id:a.id,relation:'supersedes'}];const topics=layoutSnapshot([a,b],links),domains=layoutSnapshot([a,b],links,{groupBy:'domain'}),subs=layoutSnapshot([a,b],links,{groupBy:'subtopic'});assert.equal(topics.domains.length,2);assert.equal(domains.domains.length,1);assert.equal(subs.domains.length,2);assert.equal(new Set(domains.nodes.map(n=>n.id)).size,2);assert.deepEqual(domains.links,links);const u=new Universe(fakeCanvas(),()=>{});u.setData([a,b],links);u.setSelected(a.id);u.yaw=.7;u.distance=700;u.setGrouping('domain');assert.deepEqual([u.yaw,u.distance,u.selected],[.7,700,a.id]);assert.equal(u.domains.length,1);assert.equal(u.births.size,0);assert.equal(u.links.length,1);});


test('An explicitly filtered secondary domain becomes the visible group without changing stored tags or duplicating the memory',async()=>{const {layoutSnapshot}=await import(moduleURL),node={id:'star-000000000001',galaxy:'G',title:'Cross-domain',source:'synthetic://cross',tags:['domain:Engineering','domain:Research','topic:Optics']},view=layoutSnapshot([node],[],{groupBy:'domain',preferredTag:'domain:Research'});assert.equal(view.domains[0].labelZh,'Research');assert.deepEqual(view.nodes[0].tags,node.tags);assert.equal(view.nodes[0].id,node.id);assert.equal(view.nodes.length,1);assert.equal(view.links.length,0);});

test('Version focus rejects isolated, related-only, self, missing, proposed and cross-project links',async()=>{
 globals();
 const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),{nodes,links}=versionFixture();
 const foreign={id:'foreign',galaxy:'Other'};
 u.setData([...nodes,foreign],[...links.slice(2),
  ...['v1','foreign','missing','v2'].map(to_id=>({from_id:'v1',to_id,relation:'supersedes',suggested:to_id==='v2'}))]);
 assert.equal(u.setVersionChain('v1'),false);
 assert.equal(u.versionChainIds,null);
 assert.equal(u.visibleEntities().length,5);
});

test('Version components respect the project through branching, converging and cyclic stored links',async()=>{
 globals();
 const {Universe,versionComponent}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{}),{nodes,links}=versionFixture();
 nodes.push({id:'foreign',galaxy:'Other'});
 links.push({from_id:'v1',to_id:'v3',relation:'supersedes'},{from_id:'v3',to_id:'v1',relation:'supersedes'},
            {from_id:'foreign',to_id:'v2',relation:'supersedes'},{from_id:'foreign',to_id:'other',relation:'supersedes'});
 assert.deepEqual([...versionComponent(nodes,links,'v2')].sort(),['v1','v2','v3']);
 u.setData(nodes,links);
 assert.equal(u.setVersionChain('v2'),true);
 u.setQuery('',new Set(['v1','v3']));
 assert.deepEqual(u.visibleEntities().map(n=>n.id).sort(),['v1','v3']);
 assert.ok(u.visibleLinks().every(l=>!['foreign','v2'].includes(l.from_id)&&!['foreign','v2'].includes(l.to_id)));
 u.setQuery('');
 assert.deepEqual(u.visibleEntities().map(n=>n.id).sort(),['v1','v2','v3']);
});

test('Map counts include collapsed records once and respect search, versions and time',async()=>{
 globals();
 const {Universe}=await import(moduleURL),u=new Universe(fakeCanvas(),()=>{});
 const counts=()=>u.visibleCounts(u.visibleEntities());
 u.setData(records(),[]);
 u.setQuality('low');
 const bundled=counts();
 assert.equal(bundled.bundles,1);
 assert.equal(bundled.records,122);
 assert.equal(bundled.total,122);
 assert.equal(bundled.projects.get('Paper project'),120);
 u.setQuery('New decision');
 assert.deepEqual([...counts().projects],[['Operations',1]]);
 assert.equal(counts().records,1);
 u.setQuery('missing');
 assert.equal(counts().projects.size,0);
 u.setQuery('');
 const {nodes,links}=versionFixture();
 u.setData(nodes,links);
 u.setTimeCutoff('2026-10-02T12:00:00Z');
 assert.equal(counts().records,2);
 assert.equal(counts().total,4);
 u.setTimeCutoff(null);
 u.setVersionChain('v2');
 u.setQuery('v1',new Set(['v1','v2']));
 assert.deepEqual(counts(),{records:1,total:3,bundles:0,projects:new Map([['Versions',1]])});
 const drawn=[];
 u.ctx=new Proxy({
  createRadialGradient:()=>({addColorStop(){}}),measureText:text=>({width:text.length*6}),
  fillText:text=>drawn.push(text)
 },{get:(obj,key)=>obj[key]??(()=>{})});
 u.draw();
 assert.ok(drawn.includes('Versions · 1'));
 assert.ok(drawn.some(text=>text.startsWith('1 / 3 records')));
 u.setQuery('');
 assert.equal(counts().records,3);
 u.setVersionChain(null);
 assert.equal(counts().records,4);
});
