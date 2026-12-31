'use strict';
// Task coordination over the existing queue. No memory storage or model client.
const crypto=require('node:crypto');
const {createLocalModelAdapter,requestDigest,FORMATS}=require('./local_model_adapter.cjs');
const {protectClassification}=require('./classification_corrections.cjs');
const hash=x=>crypto.createHash('sha256').update(Buffer.from(x)).digest('hex');
const KEYS=['import','extraction','classification','relationships'];
const clone=x=>JSON.parse(JSON.stringify(x));
function stages(mode='rules'){return Object.fromEntries(KEYS.map(id=>[id,{id,mode:id==='import'?'rules':mode,phase:'idle',model_used:false,error:null}]));}
function tagsFromClassification(c,origin='classification:local-model-v1'){
 return [...new Set([origin,...c.domains.map(x=>'domain:'+x),...c.topics.map(x=>'topic:'+x),...c.subtopics.map(x=>'subtopic:'+x)])].slice(0,18);
}
function modelPlan(units){
 if(units.length>32)throw Error('MODEL_SELECTED_UNITS_LIMIT');
 const map=new Map(units.map(u=>['source-'+u.id,u]));
 return {request:{format:FORMATS.request,request_id:'selected-'+hash(units.map(u=>u.id).join('|')),tasks:['extract','classify','relate'],sources:[...map].map(([id,u])=>({id,sha256:hash(u.content),text:u.content,source:u.source})),memories:[]},map};
}
function sourceSpan(unit,start,end){
 const at=unit.source.indexOf('#');if(at<0)return unit.source+'#analysis_start='+start+'&analysis_end='+end+'&offset=utf16';
 const p=new URLSearchParams(unit.source.slice(at+1)),base=Number(p.get('start')||0);p.set('start',String(base+start));p.set('end',String(base+end));p.set('offset','utf16');
 const value=unit.source.slice(0,at)+'#'+p.toString();if(value.length>1000)throw Error('MODEL_SOURCE_LOCATOR_LIMIT');return value;
}
function unitsFromModel(result,plan){
 // The provider can classify an excerpt, never select its destination.
 return result.proposals.extractions.map(x=>{const parent=plan.map.get(x.source_id);if(!parent)throw Error('MODEL_EXTRACTION_SOURCE_UNKNOWN');const content=parent.content.slice(x.start,x.end),source=sourceSpan(parent,x.start,x.end),tags=tagsFromClassification(x.classification,result.model_used?'classification:local-model-v1':'classification:protocol-fixture-v1');
  return {...clone(parent),id:hash(JSON.stringify([parent.filename,parent.galaxy,source,hash(content)])),content_hash:hash(content),content,title:x.title,source,status:'pending',memory_id:null,error:null,retryable:false,memory_kind:x.kind,galaxy:parent.galaxy,tags,model_ref:x.id,classification:{kind:x.kind,tags,project:parent.galaxy,status:'draft',classification_status:'suggested',engine:result.model_used?'local_model_v1':'protocol_fixture_v1',model_used:result.model_used,evidence_state:'Unassessed',source_span:{start:x.start,end:x.end,source_id:x.source_id}}};});
}
function modelRelationshipSuggestions(relationships,items,snapshot,modelUsed=false){
 const mapped=new Map(items.filter(i=>i.memory_id&&i.model_ref).map(i=>[i.model_ref,i.memory_id])),nodes=new Map(snapshot.nodes.map(n=>[n.id,n]));
 return (relationships||[]).flatMap((r)=>{const from=mapped.get(r.from_ref)||r.from_ref,to=mapped.get(r.to_ref)||r.to_ref,a=nodes.get(from),b=nodes.get(to);if(!a||!b||from===to||(snapshot.links||[]).some(l=>l.from_id===from&&l.to_id===to&&l.relation===r.relation))return [];
  return [{id:'model-rel-'+hash(JSON.stringify([from,to,r.relation,a.row_version,b.row_version])),type:r.relation,status:'suggested',origin:'local_model_proposal',model_used:modelUsed,analysis_engine:modelUsed?'local_model_v1':'protocol_fixture_v1',source_ids:[from,to],source_versions:{[from]:a.row_version,[to]:b.row_version},action:{kind:'relate',from_id:from,to_id:to,relation:r.relation},evidence:[a,b].map(n=>({memory_id:n.id,row_version:n.row_version,source:n.source,excerpt:n.content.slice(0,400)})),model_reason:r.reason,source_spans:clone(r.evidence),needs_review:true,automatically_persisted:false,evidence_state:'Unassessed'}];});
}
function classificationSuggestion(node,proposal,origin='local_rules_v1'){
 const guarded=protectClassification(node,proposal),c=guarded.proposed_classification||proposal;
 if(c.kind===node.kind&&c.project===node.galaxy&&JSON.stringify(c.tags)===JSON.stringify(typeof node.tags==='string'?JSON.parse(node.tags):node.tags))return null;
 return {id:'classify-'+hash(JSON.stringify([node.id,node.row_version,c])),type:'classification',origin,source_ids:[node.id],source_versions:{[node.id]:node.row_version},memory_id:node.id,classification:{project:c.project,kind:c.kind,tags:c.tags},user_classification_protected:guarded.protected===true,action:{kind:'classify',memory_id:node.id,galaxy:c.project,kind_name:c.kind,tags:c.tags},evidence:[{memory_id:node.id,row_version:node.row_version,source:node.source,excerpt:node.content.slice(0,400)}],needs_review:true,automatically_persisted:false,evidence_state:'Unassessed'};
}
function adapterAvailability(adapter){const s=adapter.status();return {...s,available:s.configured===true,code:s.configured?'MODEL_PROVIDER_REGISTERED':'MODEL_NOT_CONFIGURED'};}
module.exports={stages,modelPlan,unitsFromModel,modelRelationshipSuggestions,classificationSuggestion,tagsFromClassification,adapterAvailability,createLocalModelAdapter,requestDigest,FORMATS};
