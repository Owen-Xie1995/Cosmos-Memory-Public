'use strict';
// Read-only inventory of named runner locations and model metadata. Never reads
// weights or user sources, launches a runner, downloads a model or follows a
// model-cache link outside the explicitly inspected cache.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const GUIDES=Object.freeze({ollama:'https://docs.ollama.com/quickstart',llamacpp:'https://github.com/ggml-org/llama.cpp/tree/master/tools/server',mlx:'https://github.com/ml-explore/mlx-lm'});
const LABELS={ollama:'Ollama',llamacpp:'llama.cpp',mlx:'MLX'};
function metadataKind(name,details={}){
 const hints=[name,...(Array.isArray(details.architectures)?details.architectures:[]),details.model_type||'',details.family||'',...(Array.isArray(details.families)?details.families:[])].join(' ').toLowerCase();
 if(/causallm|conditionalgeneration|text-generation/.test(hints))return 'generative';
 if(/(?:^|[\s/_-])(bert|bge|e5|nomic.?embed|all.?minilm|embedding|embed.?text|sentence.?transformer|reranker)(?:[\s/_-]|$)|questionanswering|maskedlm/.test(hints))return 'embedding_or_qa';
 return 'unknown';
}
function inventoryLocalModels({home=os.homedir(),pathEntries=(process.env.PATH||'').split(path.delimiter),applicationsRoot='/Applications',runtimes=[]}={}){
 const models=[],runners=[],cacheRoots=[],errors=[];let scanned=0;
 const info=p=>{try{return fs.lstatSync(p);}catch{return null;}};
 const directories=p=>{try{return fs.readdirSync(p,{withFileTypes:true}).slice(0,200);}catch{return [];}};
 const executables={ollama:['ollama'],llamacpp:['llama-server','llama-cli'],mlx:['mlx_lm.server','mlx_lm.generate']};
 const extra=['/opt/homebrew/bin','/usr/local/bin','/Library/Frameworks/Python.framework/Versions/3.12/bin'];
 for(const id of Object.keys(LABELS)){
  let executable=null;
  for(const dir of [...new Set([...pathEntries,...extra])].filter(p=>path.isAbsolute(p)).slice(0,32))for(const name of executables[id]){const p=path.join(dir,name);try{if(fs.statSync(p).isFile()){fs.accessSync(p,fs.constants.X_OK);executable??=p;}}catch{}}
  const application=id==='ollama'&&info(path.join(applicationsRoot,'Ollama.app'))?.isDirectory()?'Ollama.app':null;
  const service=runtimes.find(r=>r.id===id),running=!!service?.available;
  runners.push({id,label:LABELS[id],installed:!!executable||!!application,executable,application,running_service:running,reason:running?'SERVICE_READY':service?.reason||'SERVICE_NOT_CHECKED',guide_url:GUIDES[id]});
 }
 const readMetadata=(p,root)=>{try{if(++scanned>300)return null;const real=fs.realpathSync(p),base=fs.realpathSync(root);if(real!==base&&!real.startsWith(base+path.sep))return null;const s=fs.statSync(real);if(!s.isFile()||s.size>65536)return null;return JSON.parse(fs.readFileSync(real,'utf8'));}catch{return null;}};
 const hf=path.join(home,'.cache/huggingface/hub');
 if(info(hf)?.isDirectory()){
  cacheRoots.push({runtime:'huggingface',present:true});
  for(const d of directories(hf).filter(d=>d.isDirectory()&&d.name.startsWith('models--'))){
   const modelRoot=path.join(hf,d.name),name=d.name.slice(8).replaceAll('--','/');let details={};
   for(const snap of directories(path.join(modelRoot,'snapshots')).filter(d=>d.isDirectory()).slice(0,3)){
    const value=readMetadata(path.join(modelRoot,'snapshots',snap.name,'config.json'),hf);if(value){details=value;break;}
   }
   const kind=metadataKind(name,details);models.push({name,runtime:'huggingface_cache',kind,usable:false,reason:kind==='embedding_or_qa'?'NOT_A_GENERATIVE_CHAT_MODEL':'CACHED_MODEL_NOT_SERVED',discovery:'bounded_config_metadata'});
  }
 }
 const manifests=path.join(home,'.ollama/models/manifests');
 if(info(manifests)?.isDirectory()){
  cacheRoots.push({runtime:'ollama',present:true});
  function walk(dir,depth=0){if(depth>5||models.length>=200)return;for(const d of directories(dir)){if(d.isSymbolicLink())continue;const p=path.join(dir,d.name);if(d.isDirectory())walk(p,depth+1);else if(d.isFile()&&readMetadata(p,manifests)){const parts=path.relative(manifests,p).split(path.sep);if(parts.length>=3){const name=parts.slice(2,-1).join('/')+':'+parts.at(-1);models.push({name,runtime:'ollama_cache',kind:metadataKind(name),usable:false,reason:'CACHED_MODEL_NOT_SERVED',discovery:'bounded_manifest_metadata'});}}}}
  walk(manifests);
 }
 const lm=path.join(home,'.lmstudio/models');
 if(info(lm)?.isDirectory()){
  cacheRoots.push({runtime:'lmstudio',present:true});
  for(const publisher of directories(lm).filter(d=>d.isDirectory()).slice(0,30))for(const model of directories(path.join(lm,publisher.name)).filter(d=>d.isDirectory()).slice(0,30)){
   if(models.length>=200)break;models.push({name:publisher.name+'/'+model.name,runtime:'lmstudio_cache',kind:metadataKind(model.name),usable:false,reason:'CACHED_MODEL_NOT_SERVED',discovery:'directory_name_only'});
  }
 }
 for(const runtime of runtimes)for(const model of runtime.models||[]){const kind=model.kind||metadataKind(model.name||model.id);models.push({name:model.name||model.id,runtime:runtime.id,kind,usable:runtime.available&&kind!=='embedding_or_qa',reason:kind==='embedding_or_qa'?'NOT_A_GENERATIVE_CHAT_MODEL':'ADVERTISED_BY_RUNNING_LOCAL_SERVICE',discovery:'service_model_list'});}
 const ready=runtimes.some(r=>r.available&&r.models?.some(m=>(m.kind||metadataKind(m.name||m.id))!=='embedding_or_qa'));
 return {ok:true,code:'LOCAL_MODEL_INVENTORY',runners,models,runtimes,ready,cache_roots:cacheRoots,metadata_files_examined:scanned,errors,next_steps:ready?[{runtime:'selected',title:'選擇整理模型',detail:'從已運作本機服務的實際清單選擇模型，核對來源範圍後開始分析。'}]:[
  {runtime:'ollama',title:'選擇信任的 Ollama 本地模型',detail:'在官方 Runner 完成你自行批准的安裝與模型選擇，啟動本機服務後回到這裡重新檢查。Cosmos 不會下載或啟動模型。',url:GUIDES.ollama},
  {runtime:'llamacpp',title:'連接既有 llama.cpp 服務',detail:'在自己的 Runner 選定信任的 GGUF 模型並啟動本機服務，再填入這個服務的本機位址。',url:GUIDES.llamacpp},
  {runtime:'mlx',title:'連接既有 MLX 服務',detail:'在 Apple Silicon 的 MLX Runner 選定信任的本地模型並提供相容服務，再回來選擇已列出的模型。',url:GUIDES.mlx},
  {runtime:'custom',title:'其他相容本機服務',detail:'填入已運作服務的 127.0.0.1／localhost 位址。只接受本機 OpenAI 相容模型清單與聊天接口。'}],downloads_started:false,processes_started:false,model_used:false};
}
module.exports={inventoryLocalModels,metadataKind,GUIDES};
