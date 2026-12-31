'use strict';
// A bounded, read-only view. It cannot release a hold or replay an operation.
async function inspectWriteOutcome({storage,readSnapshot,writeHold=false}={}){
 let held;
 try{
  held=storage.readWriteHold?.()||storage.guard();
  if(writeHold)held={...held,write_state:'UNKNOWN'};
  storage.guard();
  const result=await readSnapshot();
  if(!result?.ok||!result.state?.snapshot_id)throw Error(result?.code||'READ_ONLY_INSPECTION_UNAVAILABLE');
  storage.guard();
  const ids=(held.uncertain_operation?.memory_ids||[]).filter(x=>/^star-[a-f0-9]{12}$/.test(x)).slice(0,10);
  const all=Array.isArray(result.state.nodes)?result.state.nodes:[];
  const known=new Set(ids);
  const rows=ids.length?all.filter(r=>known.has(r.id)):all.slice().sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||''))||String(a.id).localeCompare(String(b.id))).slice(0,5);
  const records=rows.slice(0,10).map(r=>({id:r.id,title:String(r.title||'').slice(0,160),source:String(r.source||'').slice(0,1000),row_version:r.row_version,status:r.status,project:r.galaxy,updated_at:r.updated_at}));
  return {ok:true,code:'WRITE_OUTCOME_READ_ONLY_INSPECTED',readonly:true,write_state:held.write_state,
   further_writes_blocked:held.write_state==='UNKNOWN',hold_released:false,operation_replayed:false,
   correlation:ids.length?'known_memory_ids_only':'recent_records_not_proof_of_operation',
   records,expected_memory_ids:ids,missing_memory_ids:ids.filter(id=>!records.some(r=>r.id===id)),
   snapshot_id:result.state.snapshot_id,checked_at:new Date().toISOString(),
   requires_developer_review:held.write_state==='UNKNOWN',
   next_step:'Preserve the original operation receipt and ask a developer to reconcile IDs/sources/versions. This inspection does not reauthorize writing.'};
 }catch(e){return {ok:false,code:/^[A-Z0-9_]{1,100}$/.test(e.message)?e.message:'READ_ONLY_INSPECTION_UNAVAILABLE',readonly:true,
  write_state:held?.write_state||'UNKNOWN',further_writes_blocked:held?.write_state!=='READY',hold_released:false,operation_replayed:false,records:[],requires_developer_review:true};}
}
module.exports={inspectWriteOutcome};
