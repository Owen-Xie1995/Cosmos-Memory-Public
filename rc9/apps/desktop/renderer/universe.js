import { layoutUniverseLabels } from './universe_labels.js';
// A 3D perspective view of the authorized Snapshot, with project/source LOD.
// Source grouping and XYZ placement are illustrative, never semantic evidence.
// Only Snapshot links are rendered as directed relationships.
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const PALETTE = ['242,166,109','189,180,239','219,154,174','137,181,218','203,193,151'];
const sourceKey = node => String(node.source || '').replace(/#sha256=[^#]*$/, '') || `memory:${node.id}`;
const short = (value, length = 26) => { const chars=Array.from(String(value));return chars.length>length?chars.slice(0,length-1).join('')+'…':chars.join(''); };
const labelSource = source => {try{return decodeURIComponent(source.split(/[\\/]/).pop()||source).split('#')[0];}catch{return source.split(/[\\/]/).pop()||source;}};
function cloud(index, total, radius) { const z=total<2?0:1-2*(index+.5)/total;const r=Math.sqrt(1-z*z),a=index*GOLDEN;return [radius*r*Math.cos(a),radius*z*.72,radius*r*Math.sin(a)]; }

export const RELATION_STYLES = Object.freeze({
  supports:{color:'126,224,170',dash:[],directed:true},
  contradicts:{color:'247,129,149',dash:[4,4],directed:true},
  supersedes:{color:'244,191,101',dash:[],directed:true},
  related:{color:'156,174,234',dash:[2,5],directed:false},
  depends_on:{color:'114,200,239',dash:[8,4],directed:true}
});
const KIND_LABELS={fact:['事實記錄','Facts'],decision:['專案決策','Decisions'],task:['工作事項','Tasks'],hypothesis:['待查假設','Hypotheses'],other:['其他主題','Other topics']};
function tagsOf(node){if(Array.isArray(node.tags))return node.tags.filter(x=>typeof x==='string');if(typeof node.tags==='string'){try{const parsed=JSON.parse(node.tags);if(Array.isArray(parsed))return parsed.filter(x=>typeof x==='string');}catch{}return node.tags.split(/[,，]/).map(s=>s.trim()).filter(Boolean);}return [];}
export function topicFor(node,dimension='topic',preferredTag=''){
  if(preferredTag.startsWith(dimension+':')&&tagsOf(node).includes(preferredTag)){const label=preferredTag.slice(dimension.length+1);return {key:dimension+':'+label.toLocaleLowerCase(),labelZh:label,labelEn:label,basis:'stored-classification-tag'};}
  if(['domain','subtopic'].includes(dimension)){const label=tagsOf(node).find(t=>t.startsWith(dimension+':'))?.slice(dimension.length+1);if(label)return {key:dimension+':'+label.toLocaleLowerCase(),labelZh:label,labelEn:label,basis:'stored-classification-tag'};}
  let value=[node.domain,node.topic].find(x=>typeof x==='string'&&x.trim());
  if(value)return {key:'explicit:'+value.trim().toLocaleLowerCase(),labelZh:value.trim(),labelEn:value.trim(),basis:'explicit-domain'};
  const tags=tagsOf(node).filter(x=>! /^(classification|pipeline|agent)[:：]/i.test(x));value=tags.find(x=>/^(topic|主題)[:：]/i.test(x))||tags.find(x=>/^(domain|領域)[:：]/i.test(x));
  if(value)value=value.replace(/^[^:：]+[:：]/,'').trim();else value=tags[0];
  if(value)return {key:'tag:'+value.toLocaleLowerCase(),labelZh:value,labelEn:value,basis:'explicit-tag'};
  const title=String(node.title||'').toLocaleLowerCase();
  const topics=[['research',/論文|文獻|引用|bibliograph|citation|\bpaper\b|literature|thesis/,['論文與研究','Papers & research']],['memory',/記憶|召回|\bmemory\b|\bskill\b|\bcontext\b/,['記憶與接續','Memory & continuity']],['interface',/介面|桌面|視覺|\bui\b|\bdesktop\b|\bvisual/,['介面與視覺','Interface & visuals']],['release',/發布|版本|部署|\brelease\b|\bdeploy|\bversion\b/,['版本與發布','Versions & releases']]];
  for(const [key,pattern,labels] of topics)if(pattern.test(title))return {key:'title:'+key,labelZh:labels[0],labelEn:labels[1],basis:'illustrative-title-keywords'};
  const kind=Object.hasOwn(KIND_LABELS,node.kind)?node.kind:'other',labels=KIND_LABELS[kind];return {key:'kind:'+kind,labelZh:labels[0],labelEn:labels[1],basis:'record-kind-fallback'};
}
const linkKey = link => JSON.stringify([link.from_id,link.to_id,link.relation]);
export const storedLink = link => link && !link.suggested && !link.is_suggestion && link.stored!==false && !['suggested','pending'].includes(link.status) && link.origin!=='suggestion';
// Traverse saved replacement edges in both directions, retaining the stored
// direction for the drawing. Never follow a path through a different project.
export function versionComponent(nodes,links,root){
  const start=nodes.find(node=>node.id===root);
  if(!start)return new Set();
  const allowed=new Set(nodes.filter(node=>node.galaxy===start.galaxy).map(node=>node.id));
  const neighbors=new Map();
  for(const link of links){
    if(!storedLink(link)||link.relation!=='supersedes')continue;
    const {from_id:from,to_id:to}=link;
    if(from===to||!allowed.has(from)||!allowed.has(to))continue;
    for(const [a,b] of [[from,to],[to,from]]){
      if(!neighbors.has(a))neighbors.set(a,[]);
      neighbors.get(a).push(b);
    }
  }
  if(!neighbors.has(root))return new Set();
  const ids=new Set([root]);
  for(const id of ids)for(const neighbor of neighbors.get(id))ids.add(neighbor);
  return ids;
}
const timestamp = value => typeof value==='number'&&Number.isFinite(value)?value:typeof value==='string'&&value.trim()?Date.parse(value):NaN;
export function partialQuadratic(start, control, end, progress){
  const t=Math.max(0,Math.min(1,progress)),mix=(a,b)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t}),first=mix(start,control),second=mix(control,end);
  return {control:first,end:mix(first,second)};
}

export function layoutSnapshot(nodes, links,options={}) {
  const buckets=new Map();
  for(const node of nodes){const galaxy=String(node.galaxy||'—'),topic=topicFor(node,options.groupBy,options.preferredTag||'');if(!buckets.has(galaxy))buckets.set(galaxy,new Map());const topics=buckets.get(galaxy);if(!topics.has(topic.key))topics.set(topic.key,{...topic,sources:new Map()});const sources=topics.get(topic.key).sources,key=sourceKey(node);if(!sources.has(key))sources.set(key,[]);sources.get(key).push(node);}
  const galaxies=[],domains=[],groups=[],positioned=[],names=[...buckets.keys()].sort();
  names.forEach((name,gi)=>{
    const center=names.length===1?[0,0,0]:cloud(gi,names.length,250),topics=buckets.get(name),topicKeys=[...topics.keys()].sort(),color=PALETTE[gi%PALETTE.length],galaxy={id:name,name,position:center,color,count:0,groupIds:[],domainIds:[]};
    topicKeys.forEach((topicKey,ti)=>{
      const topic=topics.get(topicKey),topicOffset=topicKeys.length===1?[0,0,0]:cloud(ti,topicKeys.length,names.length===1?210:95),topicCenter=center.map((v,i)=>v+topicOffset[i]),domainId=`${name}\u0000topic:${topicKey}`,keys=[...topic.sources.keys()].sort(),domain={...topic,id:domainId,galaxy:name,position:topicCenter,color,count:0,ids:[],groupIds:[],level:'domain'};delete domain.sources;
      keys.forEach((key,si)=>{
        const records=[...topic.sources.get(key)].sort((a,b)=>String(a.id).localeCompare(String(b.id))),offset=keys.length===1?[0,0,0]:cloud(si,keys.length,topicKeys.length===1&&names.length===1?180:75),groupCenter=topicCenter.map((v,i)=>v+offset[i]),groupId=`${domainId}\u0000${key}`,group={id:groupId,domainId,galaxy:name,source:key,label:labelSource(key),position:groupCenter,color,count:records.length,ids:records.map(n=>n.id),level:'source'};
        records.forEach((node,ni)=>{const local=records.length===1?[0,0,0]:cloud(ni,records.length,Math.min(65,20+Math.sqrt(records.length)*5));positioned.push({...node,position:groupCenter.map((v,i)=>v+local[i]),domainId,groupId,color});});
        groups.push(group);domain.groupIds.push(groupId);domain.ids.push(...group.ids);domain.count+=records.length;galaxy.groupIds.push(groupId);galaxy.count+=records.length;
      });domains.push(domain);galaxy.domainIds.push(domainId);
    });galaxies.push(galaxy);
  });
  const ids=new Set(positioned.map(n=>n.id));
  return {nodes:positioned,groups,domains,galaxies,links:links.filter(l=>storedLink(l)&&ids.has(l.from_id)&&ids.has(l.to_id)&&Object.hasOwn(RELATION_STYLES,l.relation))};
}

export class Universe {
  constructor(canvas, onSelect) {
    this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:false});this.onSelect=onSelect;
    this.groupBy='topic';this.rawNodes=[];this.rawLinks=[];this.nodes=[];this.links=[];this.groups=[];this.domains=[];this.galaxies=[];this.expandedGroups=new Set();this.expandedDomains=new Set();this.births=new Map();this.linkBirths=new Map();this.loadedOnce=false;this.timeCutoff=null;this.versionChainRoot=null;this.versionChainIds=null;this.quality='balanced';this.query='';this.selected=null;this.hovered=null;
    this.yaw=-.38;this.pitch=.28;this.distance=1000;this.target=[0,0,0];this.focusedId=null;this.focusedGroup=null;this.motion=false;this.frame=null;
    this.dust=Array.from({length:100},(_,i)=>({x:Math.sin(i*438.392)*.5+.5,y:Math.sin(i*713.193+2)*.5+.5,r:.4+(i%4)*.18}));
    this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(canvas);
    canvas.addEventListener('pointerdown',e=>{this.drag={x:e.clientX,y:e.clientY,yaw:this.yaw,pitch:this.pitch,moved:false};canvas.setPointerCapture(e.pointerId);});
    canvas.addEventListener('pointermove',e=>{const rect=canvas.getBoundingClientRect();if(this.drag){const dx=e.clientX-this.drag.x,dy=e.clientY-this.drag.y;this.drag.moved ||=Math.hypot(dx,dy)>4;if(this.drag.moved){this.yaw=this.drag.yaw+dx*.006;this.pitch=Math.max(-1.4,Math.min(1.4,this.drag.pitch+dy*.006));}}else this.hovered=this.hitAt(e.clientX-rect.left,e.clientY-rect.top)?.id||null;canvas.style.cursor=this.drag?'grabbing':this.hovered?'pointer':'grab';this.invalidate();});
    canvas.addEventListener('pointerup',e=>{if(this.drag&&!this.drag.moved){const rect=canvas.getBoundingClientRect(),hit=this.hitAt(e.clientX-rect.left,e.clientY-rect.top);if(hit?.kind==='group')this.expandGroup(hit.id);else if(hit)this.onSelect(hit.id);}this.drag=null;this.invalidate();});
    canvas.addEventListener('pointercancel',()=>{this.drag=null;});canvas.addEventListener('pointerleave',()=>{this.hovered=null;this.invalidate();});
    canvas.addEventListener('wheel',e=>{e.preventDefault();this.zoom(Math.exp(e.deltaY*.001));},{passive:false});
    canvas.addEventListener('keydown',e=>{const amount=.12;if(e.key==='ArrowLeft')this.yaw-=amount;else if(e.key==='ArrowRight')this.yaw+=amount;else if(e.key==='ArrowUp')this.pitch-=amount;else if(e.key==='ArrowDown')this.pitch+=amount;else if(e.key==='+')this.zoom(.85);else if(e.key==='-')this.zoom(1.15);else if(e.key==='Escape')this.reset();else return;e.preventDefault();this.invalidate();});
  }
  resize(){const rect=this.canvas.getBoundingClientRect();if(rect.width<=0||rect.height<=0)return;const ratio=Math.min(this.quality==='low'?1:2,window.devicePixelRatio||1),width=Math.floor(rect.width*ratio),height=Math.floor(rect.height*ratio);this.width=rect.width;this.height=rect.height;if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}this.ctx.setTransform(ratio,0,0,ratio,0,0);this.invalidate();}
  setData(nodes,links){
    const previous=new Set(this.nodes.map(n=>n.id)),previousLinks=new Set(this.links.map(linkKey)),now=performance.now(),layout=layoutSnapshot(nodes,links,{groupBy:this.groupBy,preferredTag:this.preferredTag||''});this.rawNodes=nodes;this.rawLinks=links;Object.assign(this,layout);this.nodeMap=new Map(this.nodes.map(n=>[n.id,n]));if(this.selected&&!this.nodeMap.has(this.selected))this.selected=null;
    if(this.loadedOnce&&this.motion&&this.quality!=='low'){for(const n of this.nodes)if(!previous.has(n.id))this.births.set(n.id,now);for(const link of this.links)if(!previousLinks.has(linkKey(link)))this.linkBirths.set(linkKey(link),now);}
    for(const id of this.births.keys())if(!this.nodeMap.has(id))this.births.delete(id);const currentLinks=new Set(this.links.map(linkKey));for(const key of this.linkBirths.keys())if(!currentLinks.has(key))this.linkBirths.delete(key);
    this.loadedOnce=true;const groups=new Set(this.groups.map(g=>g.id)),domains=new Set(this.domains.map(d=>d.id));this.expandedGroups=new Set([...this.expandedGroups].filter(id=>groups.has(id)));this.expandedDomains=new Set([...this.expandedDomains].filter(id=>domains.has(id)));
    if(this.focusedId){const n=this.nodeMap.get(this.focusedId);if(n)this.target=[...n.position];else{this.focusedId=null;this.target=[0,0,0];}}else if(this.focusedGroup){const g=[...this.groups,...this.domains].find(g=>g.id===this.focusedGroup);if(g)this.target=[...g.position];else{this.focusedGroup=null;this.target=[0,0,0];}}
    this.rebuildVersionChain();if(this.selected)this.openNeighborhood(this.selected);this.invalidate();
  }
  setGrouping(value){if(!['domain','topic','subtopic'].includes(value))return false;if(this.groupBy===value)return true;this.groupBy=value;this.setData(this.rawNodes,this.rawLinks);return true;}
  timeVisible(record){return this.timeCutoff===null||Number.isFinite(timestamp(record?.created_at))&&timestamp(record.created_at)<=this.timeCutoff;}
  // Creation-time visibility only: current row bodies are not reconstructed history.
  setTimeCutoff(value){const cutoff=value===null?null:timestamp(value);if(value!==null&&!Number.isFinite(cutoff))return false;this.timeCutoff=cutoff;this.rebuildVersionChain();if(this.selected)this.openNeighborhood(this.selected);this.invalidate();return true;}
  setQuality(value){if(!['balanced','low'].includes(value))return false;this.quality=value;if(value==='low'){this.births.clear();this.linkBirths.clear();}this.resize();this.invalidate();return true;}
  rebuildVersionChain(){
    if(!this.versionChainRoot){this.versionChainIds=null;return;}
    this.versionChainIds=versionComponent(this.nodes.filter(n=>this.timeVisible(n)),
      this.links.filter(link=>this.timeVisible(link)),this.versionChainRoot);
    for(const id of this.versionChainIds)this.openAncestors(id);
  }
  // Explicit focus on the connected supersedes subgraph. Null leaves the camera intact.
  setVersionChain(id=null){
    if(id===null){this.versionChainRoot=null;this.versionChainIds=null;this.invalidate();return true;}
    const ids=versionComponent(this.nodes.filter(n=>this.timeVisible(n)),this.links.filter(l=>this.timeVisible(l)),id);
    if(!ids.size)return false;
    this.versionChainRoot=id;this.versionChainIds=ids;
    for(const member of ids)this.openAncestors(member);
    this.setSelected(id);this.focus(id);return true;
  }
  visibleLinks(){
    const ids=new Set(this.nodes.filter(n=>this.timeVisible(n)&&(!this.versionChainIds||
      (this.versionChainIds.has(n.id)&&this.matches(n)))).map(n=>n.id));
    return this.links.filter(link=>this.timeVisible(link)&&ids.has(link.from_id)&&ids.has(link.to_id)&&
      (!this.versionChainIds||(link.relation==='supersedes'&&link.from_id!==link.to_id)));
  }
  openAncestors(id){const n=this.nodeMap?.get(id);if(n){this.expandedGroups.add(n.groupId);this.expandedDomains.add(n.domainId);}}
  neighborhood(){const ids=new Set();if(this.selected&&this.timeVisible(this.nodeMap?.get(this.selected))){ids.add(this.selected);for(const link of this.visibleLinks())if(link.from_id===this.selected||link.to_id===this.selected){ids.add(link.from_id);ids.add(link.to_id);}}return ids;}
  openNeighborhood(id){if(!this.nodeMap?.has(id))return;this.openAncestors(id);for(const link of this.visibleLinks())if(link.from_id===id||link.to_id===id){this.openAncestors(link.from_id);this.openAncestors(link.to_id);}}
  setQuery(value,filterIds=null){this.filterIds=filterIds;this.query=String(value).trim().toLocaleLowerCase();this.invalidate();}
  setSelected(id){this.selected=this.nodeMap?.has(id)?id:null;this.openNeighborhood(this.selected);this.invalidate();}
  expandGroup(id){const group=[...this.groups,...this.domains].find(g=>g.id===id);if(!group)return false;if(group.level==='domain')this.expandedDomains.add(id);else{this.expandedGroups.add(id);this.expandedDomains.add(group.domainId);}this.target=[...group.position];this.focusedId=null;this.focusedGroup=id;this.distance=650;this.invalidate();return true;}
  focus(id){const node=this.nodeMap?.get(id);if(!node)return false;this.expandedGroups.add(node.groupId);this.expandedDomains.add(node.domainId);this.target=[...node.position];this.focusedId=id;this.focusedGroup=null;this.distance=600;this.invalidate();return true;}
  setReducedMotion(reduced){this.motion=!reduced;if(reduced){this.births.clear();this.linkBirths.clear();}this.invalidate();}
  reset(){this.yaw=-.38;this.pitch=.28;this.distance=1000;this.target=[0,0,0];this.focusedId=null;this.focusedGroup=null;this.expandedGroups.clear();this.expandedDomains.clear();if(this.selected){const node=this.nodeMap?.get(this.selected);if(node){this.expandedGroups.add(node.groupId);this.expandedDomains.add(node.domainId);}}this.invalidate();}
  zoom(factor){this.distance=Math.max(390,Math.min(1800,this.distance*factor));this.invalidate();}
  matches(node){
    if(!node||(this.filterIds&&!this.filterIds.has(node.id)))return false;
    if(!this.query)return true;
    // A pasted ID identifies the record itself, even when other records cite it.
    if(/^star-[0-9a-f]{12}$/.test(this.query))return node.id===this.query;
    return [node.title,node.content,node.source,node.id,node.galaxy,node.domain,node.topic,JSON.stringify(node.tags||[])]
      .some(value=>String(value||'').toLocaleLowerCase().includes(this.query));
  }
  project(position){const [x,y,z]=position.map((value,index)=>value-this.target[index]),cy=Math.cos(this.yaw),sy=Math.sin(this.yaw),cp=Math.cos(this.pitch),sp=Math.sin(this.pitch),rx=cy*x+sy*z,rz=-sy*x+cy*z,ry=cp*y-sp*rz,depth=this.distance-(sp*y+cp*rz),scale=Math.min(this.width,this.height)*1.35/Math.max(depth,40);return{x:this.width*.5+rx*scale,y:this.height*.56-ry*scale,depth,scale};}
  // Both renderers already resolved search, versions, time and grouping.
  // A collapsed group represents all remaining member records, not one row.
  visibleCounts(entities){
    let records=0,bundles=0;
    const projects=new Map();
    for(const entity of entities){
      const group=entity.kind==='group',count=group?entity.count:1;
      const project=String(entity.galaxy||'—');
      if(group)bundles++;
      records+=count;
      projects.set(project,(projects.get(project)||0)+count);
    }
    return {records,total:this.versionChainIds?.size??this.nodes.length,bundles,projects};
  }
  visibleEntities(){
    const eligible=this.nodes.filter(n=>this.timeVisible(n)&&(!this.versionChainIds||this.versionChainIds.has(n.id))&&this.matches(n)),ids=new Set(eligible.map(n=>n.id)),groups=this.groups.map(g=>({...g,ids:g.ids.filter(id=>ids.has(id))})).map(g=>({...g,count:g.ids.length})).filter(g=>g.count),domains=this.domains.map(g=>({...g,ids:g.ids.filter(id=>ids.has(id))})).map(g=>({...g,count:g.ids.length})).filter(g=>g.count),collapsed=new Map(),domainCollapsed=new Map();
    if(!this.query&&!this.versionChainIds&&(this.quality==='low'||this.distance>620||this.focusedId||this.focusedGroup)){for(const domain of domains)if(domain.count>=(this.quality==='low'?8:12)&&domain.groupIds.length>1&&!this.expandedDomains.has(domain.id))domainCollapsed.set(domain.id,domain);for(const group of groups)if(!domainCollapsed.has(group.domainId)&&group.count>=(this.quality==='low'?4:8)&&!this.expandedGroups.has(group.id))collapsed.set(group.id,group);}
    return [...eligible.filter(n=>!collapsed.has(n.groupId)&&!domainCollapsed.has(n.domainId)).map(n=>({...n,recordKind:n.kind,kind:'memory'})),...[...collapsed.values(),...domainCollapsed.values()].map(g=>({...g,kind:'group'}))];
  }
  growth(id,now=performance.now()){const began=this.births.get(id);if(began===undefined||!this.motion)return 1;const value=Math.max(0,Math.min(1,(now-began)/900));if(value>=1)this.births.delete(id);return .2+.8*(1-Math.pow(1-value,3));}
  linkProgress(link,now=performance.now()){const key=linkKey(link),began=this.linkBirths.get(key);if(began===undefined||!this.motion||this.quality==='low')return 1;const value=Math.max(0,Math.min(1,(now-began)/1100));if(value>=1)this.linkBirths.delete(key);return 1-Math.pow(1-value,3);}
  pruneAnimations(now){for(const [id,began] of this.births)if(now-began>=900)this.births.delete(id);for(const [id,began] of this.linkBirths)if(now-began>=1100)this.linkBirths.delete(id);return this.births.size>0||this.linkBirths.size>0;}
  hitAt(x,y){let closest=null,distance=22;for(const node of this.visibleEntities()){const p=this.project(node.position);if(p.depth<60)continue;const d=Math.hypot(x-p.x,y-p.y),limit=node.kind==='group'?26:18;if(d<Math.min(distance,limit)){closest=node;distance=d;}}return closest;}
  // Animate additions only. A stationary view never runs an idle RAF loop.
  invalidate(){if(this.frame!==null)return;this.frame=requestAnimationFrame(time=>{this.frame=null;this.draw(time);if(this.motion&&this.quality!=='low'&&!document.hidden&&this.pruneAnimations(time))this.invalidate();});}
  draw(now=performance.now()){
    const ctx=this.ctx,W=this.width,H=this.height;if(!W||!H)return;const bg=ctx.createRadialGradient(W*.5,H*.55,1,W*.5,H*.55,Math.max(W,H)*.75);bg.addColorStop(0,'#10232f');bg.addColorStop(.6,'#07121f');bg.addColorStop(1,'#030911');ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
    if(this.quality!=='low')for(const p of this.dust){ctx.fillStyle='rgba(159,196,216,.21)';ctx.beginPath();ctx.arc(p.x*W,p.y*H,p.r,0,Math.PI*2);ctx.fill();}
    // A soft project volume distinguishes groups without inventing edges.
    if(this.quality!=='low')for(const galaxy of this.galaxies){const p=this.project(galaxy.position);if(p.depth<60)continue;const radius=Math.max(45,Math.min(210,150*p.scale)),glow=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,radius);glow.addColorStop(0,`rgba(${galaxy.color},.075)`);glow.addColorStop(1,`rgba(${galaxy.color},0)`);ctx.fillStyle=glow;ctx.beginPath();ctx.arc(p.x,p.y,radius,0,Math.PI*2);ctx.fill();}
    const entities=this.visibleEntities(),visible=new Map(entities.map(n=>[n.id,n])),points=new Map(entities.map(n=>[n.id,this.project(n.position)]));
    // Grouped endpoints have no invented replacement arrows; expanding shows
    // their real individual links. Dense graphs show the selected neighborhood.
    const captions=[],captionObstacles=[{x:0,y:H-80,width:W,height:80}];
    const viewLinks=this.visibleLinks(),neighbors=this.neighborhood(),shownLinks=viewLinks.filter(l=>visible.has(l.from_id)&&visible.has(l.to_id)&&(viewLinks.length<=(this.quality==='low'?80:180)||this.versionChainIds||this.selected===l.from_id||this.selected===l.to_id));
    for(const link of shownLinks){const a=points.get(link.from_id),b=points.get(link.to_id);if(a.depth<60||b.depth<60)continue;const highlighted=this.selected===link.from_id||this.selected===link.to_id,style=RELATION_STYLES[link.relation],progress=this.linkProgress(link,now);if(progress<=0)continue;ctx.strokeStyle=`rgba(${style.color},${(highlighted?.95:neighbors.size?.11:.48)*Math.max(.2,progress)})`;ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=link.relation==='supersedes'?(highlighted?2.7:1.8):(highlighted?1.8:.9);ctx.setLineDash(style.dash);const dx=b.x-a.x,dy=b.y-a.y,mx=(a.x+b.x)*.5-dy*.1,my=(a.y+b.y)*.5+dx*.1,part=partialQuadratic(a,{x:mx,y:my},b,progress);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo(part.control.x,part.control.y,part.end.x,part.end.y);ctx.stroke();ctx.setLineDash([]);if(style.directed&&progress>.08){const angle=Math.atan2(part.end.y-part.control.y,part.end.x-part.control.x),padding=10*progress,ex=part.end.x-padding*Math.cos(angle),ey=part.end.y-padding*Math.sin(angle);ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ex-8*Math.cos(angle-.42),ey-8*Math.sin(angle-.42));ctx.lineTo(ex-8*Math.cos(angle+.42),ey-8*Math.sin(angle+.42));ctx.closePath();ctx.fill();}if(highlighted&&progress>.9){const zh=String(document?.documentElement?.lang||'zh').startsWith('zh');const linkText={supersedes:zh?'新版 → 舊版（取代）':'new → previous (supersedes)',related:zh?'相關 ↔':'related ↔',supports:zh?'支持 →':'supports →',contradicts:zh?'矛盾 →':'contradicts →',depends_on:zh?'依賴 →':'depends on →'}[link.relation]||link.relation;captions.push({id:'link:'+linkKey(link),text:linkText,x:mx,y:my-7,priority:link.relation==='supersedes'?110:95,fontSize:10,fontWeight:600,color:ctx.fillStyle});}}
    const order=[...entities].sort((a,b)=>points.get(b.id).depth-points.get(a.id).depth);
    for(const node of order){const p=points.get(node.id);if(p.depth<60||p.x<-40||p.x>W+40||p.y<-40||p.y>H+40)continue;const highlighted=node.id===this.selected||node.id===this.hovered,isGroup=node.kind==='group',color=isGroup?node.color:node.status==='confirmed'?'189,180,239':'242,166,109',depthScale=Math.max(.65,Math.min(1.5,p.scale*1.5)),growth=this.growth(isGroup?node.ids.find(id=>this.births.has(id)):node.id,now),radius=(isGroup?10:highlighted?5.8:3.1)*depthScale*growth,halo=isGroup?46:highlighted?34:17,glow=this.quality==='low'?null:ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,halo);const inNeighborhood=!neighbors.size||neighbors.has(node.id)||isGroup&&node.ids.some(id=>neighbors.has(id));ctx.globalAlpha=(.3+.7*growth)*(inNeighborhood?1:.22);if(glow){glow.addColorStop(0,`rgba(${color},${isGroup?.23:highlighted?.27:.13})`);glow.addColorStop(1,`rgba(${color},0)`);ctx.fillStyle=glow;ctx.beginPath();ctx.arc(p.x,p.y,halo,0,Math.PI*2);ctx.fill();}ctx.fillStyle=`rgba(${color},${Math.max(.45,Math.min(1,1400/p.depth))})`;ctx.beginPath();if(!isGroup&&node.recordKind==='decision'){ctx.moveTo(p.x,p.y-radius*1.25);ctx.lineTo(p.x+radius,p.y);ctx.lineTo(p.x,p.y+radius*1.25);ctx.lineTo(p.x-radius,p.y);ctx.closePath();}else if(!isGroup&&node.recordKind==='task')ctx.rect(p.x-radius,p.y-radius,radius*2,radius*2);else ctx.arc(p.x,p.y,radius,0,Math.PI*2);if(!isGroup&&node.recordKind==='hypothesis'){ctx.strokeStyle=`rgba(${color},.9)`;ctx.stroke();}else ctx.fill();if(isGroup||highlighted){ctx.strokeStyle=`rgba(${color},.65)`;ctx.lineWidth=.8;ctx.beginPath();ctx.ellipse(p.x,p.y,radius+7,(radius+7)*.6,-.4,0,Math.PI*2);ctx.stroke();}if(isGroup){ctx.fillStyle='#f1f8ff';ctx.font='600 10px system-ui';ctx.textAlign='center';ctx.fillText(String(node.count),p.x,p.y+3);const countWidth=ctx.measureText(String(node.count)).width+6;captionObstacles.push({x:p.x-countWidth/2,y:p.y-9,width:countWidth,height:18});captions.push({id:node.id,text:`${node.level==='domain'?(String(document.documentElement.lang).startsWith('zh')?node.labelZh:node.labelEn):node.label} · ${node.count}`,x:p.x,y:p.y+29,priority:node.id===this.selected?300:node.id===this.hovered?250:150,fontSize:highlighted?12:11,fontWeight:highlighted?600:400,alpha:ctx.globalAlpha,color:'#b1c7d2'});}else if(highlighted||this.query||entities.length<=(this.quality==='low'?12:24))captions.push({id:node.id,text:node.title||node.id,x:p.x,y:p.y+21,priority:node.id===this.selected?300:node.id===this.hovered?250:50,fontSize:highlighted?12:11,fontWeight:highlighted?600:400,alpha:ctx.globalAlpha,color:highlighted?'#f0fcf7':'#a9bdc8'});ctx.globalAlpha=1;}
    const {records,total,projects,bundles}=this.visibleCounts(entities);
    for(const galaxy of this.galaxies){
      const count=projects.get(galaxy.name);
      if(!count)continue;
      const p=this.project(galaxy.position);if(p.depth<60)continue;
      captions.push({id:'project:'+galaxy.id,text:`${galaxy.name} · ${count}`,x:p.x,y:p.y-Math.max(35,Math.min(150,120*p.scale)),priority:100,fontSize:11,fontWeight:400,color:`rgb(${galaxy.color})`});}
    this.labelPlacements=layoutUniverseLabels(captions,{width:W,height:H,reserved:captionObstacles,measure:(text,style)=>{ctx.font=`${style.fontWeight||400} ${style.fontSize}px system-ui`;return ctx.measureText(text).width;}});
    for(const caption of this.labelPlacements){ctx.globalAlpha=caption.alpha??1;ctx.font=`${caption.fontWeight||400} ${caption.fontSize}px system-ui`;ctx.textAlign='center';ctx.fillStyle=caption.color;ctx.fillText(caption.text,caption.drawX,caption.drawY);}
    ctx.globalAlpha=1;
    const zh=String(document.documentElement.lang).startsWith('zh');
    ctx.font='10px system-ui';ctx.textAlign='left';ctx.fillStyle='#829da9';
    const note=zh
      ?`${records} / ${total} 筆 · ${projects.size} 專案 · ${shownLinks.length} / ${this.links.length} 已存關係${bundles?' · '+bundles+' 主題／來源群組，點選展開':''}`
      :`${records} / ${total} records · ${projects.size} projects · ${shownLinks.length} / ${this.links.length} stored relations${bundles?' · '+bundles+' topic/source groups; click to expand':''}`;
    ctx.fillText(note,16,H-48);if(this.quality==='low'){ctx.fillText(zh?'低耗能 · 無閒置動畫 · 選取以聚焦關係':'Low resource · no idle animation · select to focus links',16,H-63);}else if(this.links.length>180)ctx.fillText(zh?'關係較多：選取記憶顯示相鄰連線':'Dense graph: select a memory to show neighboring links',16,H-63);
  }
}
