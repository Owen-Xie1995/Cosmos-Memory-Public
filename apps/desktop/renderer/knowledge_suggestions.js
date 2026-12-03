// Pure, bounded local rules over the already-authorized memory Snapshot.
// A suggestion is not an evidence assessment or a persisted relation. No I/O.
const MEMORY_ID = /^star-[0-9a-f]{12}$/;
const VERSION = /^[0-9a-f]{64}$/;
const VALID_KINDS = new Set(['fact', 'decision', 'task', 'hypothesis']);
const VALID_STATUS = new Set(['draft', 'confirmed', 'deprecated']);
const STOP = new Set(['the','and','for','with','from','this','that','have','will','are','was','our','your','can','should','must','use','not','into','then','but','its','has','been','these','those']);
const TASK = /\b(todo|next step|action item|pending task|follow[- ]up)\b|待辦|下一步|待完成|未完成工作|後續工作/i;
const DECISION = /\b(decision|decided|policy|we chose|we choose)\b|決定|決策|採用|政策|規則/i;
const UNCERTAIN = /^(?:unknown\b|not known\b|undecided\b|尚未確認|尚未決定|不知道|無法判定|未知)/i;
const NEGATION = /\b(?:not|never|disable[ds]?|forbid(?:den)?)\b|禁止|不得|不要|不可|不使用|停用|取消/i;

export const REASON_TEXT = Object.freeze({
  exact_content_match: ['正規化後正文相同；請核對是否需要保留兩份來源。', 'Normalized contents match; review whether both sources should remain.'],
  shared_explicit_topic: ['兩筆具有相同的明示主題標籤。', 'Both records have the same explicit topic.'],
  lexical_overlap: ['正文有重複詞彙，僅提出待核對的相關建議。', 'Some words overlap; this is a proposed relationship for review.'],
  differing_assignment: ['同一決策欄位出現不同值；可能是修訂或衝突，須人工判斷。', 'A decision field has different values; this may be a revision or conflict.'],
  polarity_difference: ['相似決策文字有肯定／否定差異，須核對上下文。', 'Similar decision text differs in negation; review its context.'],
  stored_supersedes: ['已有另一筆指向此筆的 supersedes；請核對此決策的目前有效性。', 'Another stored record supersedes this decision; review whether it remains current.'],
  deprecated_status: ['資料列已標示 deprecated；不應直接當成目前政策。', 'This record is marked deprecated and should not be assumed current.'],
  task_cue: ['來源原句含待辦提示；可編輯後另存任務草稿。', 'A source sentence contains a task cue; edit or save it as a task Draft.'],
  decision_cue: ['來源原句含決策提示；可編輯後另存決策草稿。', 'A source sentence contains a decision cue; edit or save it as a decision Draft.'],
  source_excerpt_only: ['僅引用既有來源原文，未由模型解讀或證明內容為真。', 'This quotes source text only; no model interpretation or truth verification was performed.']
});

const normalized = value => String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
const boundedInteger = (value, fallback, max) => Number.isInteger(value) && value >= 0 ? Math.min(value, max) : fallback;
function tagsOf(node) {
  if (Array.isArray(node.tags)) return node.tags.filter(x => typeof x === 'string').slice(0,20);
  try { const data = JSON.parse(node.tags || '[]'); return Array.isArray(data) ? data.filter(x => typeof x === 'string').slice(0,20) : []; }
  catch { return []; }
}
function topicsOf(node) {
  const topics = [node.topic, node.domain].filter(x => typeof x === 'string' && x.trim());
  for (const tag of tagsOf(node)) topics.push(tag.replace(/^(?:topic|domain|主題|領域)[:：]/i, ''));
  return [...new Set(topics.map(normalized).filter(Boolean))].slice(0,20);
}
function words(value) {
  const tokens = new Set();
  const text = normalized(value).slice(0,6000);
  for (const word of text.match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) || []) {
    if (/^[\p{Script=Han}]+$/u.test(word)) {
      const chars = Array.from(word);
      for(let i=0;i<chars.length-1 && tokens.size<256;i++) tokens.add(chars[i]+chars[i+1]);
    } else if(word.length>=3 && !STOP.has(word)) tokens.add(word);
    if(tokens.size>=256) break;
  }
  return tokens;
}
function overlap(a,b) {
  let count=0; const shared=[];
  for(const token of a) if(b.has(token)) {count++; if(shared.length<8)shared.push(token);}
  return {count, score:count/(Math.min(a.size,b.size)||1), words:shared};
}
function assignments(text) {
  const values = new Map();
  const pattern = /([\p{L}\p{N}_ -]{2,40})\s*(?:=|[:：])\s*([^\n.;。；]{1,100})/gu;
  for(const match of text.matchAll(pattern)) {
    const key=normalized(match[1]),value=normalized(match[2]);
    if(key && value) values.set(key,value);
    if(values.size>=12) break;
  }
  return values;
}
function excerpt(node,start=0,end=Math.min(node.content.length,500)) {
  return {memory_id:node.id,row_version:node.row_version,source:node.source,
    excerpt:node.content.slice(start,end),start,end};
}
function sameTopic(a,b) { return a._topics.some(topic=>b._topics.includes(topic)); }
function sourceFields(nodes) {
  return {source_ids:nodes.map(node=>node.id),source_versions:Object.fromEntries(nodes.map(node=>[node.id,node.row_version])),
    evidence:nodes.map(node=>excerpt(node))};
}
function suggestion(type,nodes,reasons,score,action,extra={}) {
  return {id:type+'@'+nodes.map(node=>node.id+':'+node.row_version.slice(0,16)).join('|'),
    type,status:'suggested',project:nodes[0].galaxy,...sourceFields(nodes),reasons,
    score:Number(score.toFixed(3)),score_meaning:'local_rule_priority_not_truth_probability',
    needs_review:true,automatically_persisted:false,action,...extra};
}
function sourceSentences(node,limit) {
  const text=node.content.slice(0,limit),sentences=[];
  // Preserve the exact source slice and UTF-16 offsets for editable quotations.
  const pattern=/[^\n。！？!?;；]+(?:[。！？!?;；]|(?=\n|$))/g;
  for(const match of text.matchAll(pattern)) {
    const leading=match[0].length-match[0].trimStart().length;
    const content=match[0].trim();
    if(content.length<8 || content.length>1200 || UNCERTAIN.test(content))continue;
    const start=match.index+leading,end=start+content.length;
    if(end===text.length && text.length<node.content.length && !/[。！？!?;；]$/.test(content))continue;
    sentences.push({content,start,end});
    if(sentences.length>=80)break;
  }
  return sentences;
}

/**
 * Review candidates from an already-scoped Snapshot; never queries another
 * source or writes a memory. The UI must separately preview and authorize any
 * accepted add/relation with source-version revalidation in the existing Host.
 */
export function suggestKnowledge(inputNodes,inputLinks=[],options={}) {
  const limits={maxNodes:boundedInteger(options.maxNodes,500,1000),
    maxPairs:boundedInteger(options.maxPairs,10000,20000),
    maxSuggestions:boundedInteger(options.maxSuggestions,24,100),
    textCharacters:boundedInteger(options.textCharacters,12000,20000)};
  const requestedProject=typeof options.project==='string' && options.project.trim()?options.project.trim():null;
  const warnings=[]; let ignored=0;
  const eligible=[]; const seen=new Set(),duplicateIds=new Set();
  for(const item of Array.isArray(inputNodes)?inputNodes:[]) {
    if(!item || !MEMORY_ID.test(item.id) || !VERSION.test(item.row_version) ||
      typeof item.galaxy!=='string'||!item.galaxy.trim() || typeof item.source!=='string'||!item.source.trim()||
      typeof item.content!=='string' || !VALID_KINDS.has(item.kind)||!VALID_STATUS.has(item.status)) {ignored++;continue;}
    if(requestedProject && item.galaxy!==requestedProject) continue;
    if(seen.has(item.id))duplicateIds.add(item.id);
    seen.add(item.id);eligible.push(item);
  }
  const nodes=eligible.filter(item=>!duplicateIds.has(item.id)).sort((a,b)=>a.id.localeCompare(b.id)).slice(0,limits.maxNodes)
    .map(node=>({...node,_topics:topicsOf(node),_body:normalized(node.content.slice(0,limits.textCharacters)),_words:words(node.title+' '+node.content)}));
  if(eligible.length>limits.maxNodes)warnings.push('NODE_LIMIT_REACHED');
  if(duplicateIds.size)warnings.push('AMBIGUOUS_DUPLICATE_MEMORY_IDS_IGNORED');
  if(nodes.some(node=>node.content.length>limits.textCharacters))warnings.push('TEXT_ANALYSIS_BOUNDED');
  const byId=new Map(nodes.map(node=>[node.id,node])),links=[],existingPairs=new Set();
  for(const link of Array.isArray(inputLinks)?inputLinks:[]) {
    const from=byId.get(link?.from_id),to=byId.get(link?.to_id);
    if(!from||!to||from.id===to.id||from.galaxy!==to.galaxy||!VERSION.test(link.link_version))continue;
    links.push(link);existingPairs.add([from.id,to.id].sort().join('|'));
  }
  const found=[],maxCandidates=Math.max(limits.maxSuggestions*8,64),keys=new Set();
  const add=value=>{if(found.length>=maxCandidates || keys.has(value.id))return;keys.add(value.id);found.push(value);};
  // Stale is a review cue based on explicit stored status/relations, not age.
  for(const node of nodes) {
    if(node.kind!=='decision')continue;
    const newer=links.find(link=>link.relation==='supersedes'&&link.to_id===node.id&&byId.get(link.from_id)?.status!=='deprecated');
    if(newer) {
      const from=byId.get(newer.from_id);
      add(suggestion('stale',[node,from],['stored_supersedes'],.94,{kind:'review'},
        {relation:{from_id:newer.from_id,to_id:newer.to_id,relation:'supersedes',link_version:newer.link_version}}));
    } else if(node.status==='deprecated')add(suggestion('stale',[node],['deprecated_status'],.9,{kind:'review'}));
  }
  let pairsExamined=0,pairLimit=false;
  pairLoop:for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++) {
    const a=nodes[i],b=nodes[j];if(a.galaxy!==b.galaxy)continue;
    if(pairsExamined>=limits.maxPairs){pairLimit=true;break pairLoop;}pairsExamined++;
    if(a._body.length>=24 && a.content.length<=limits.textCharacters && b.content.length<=limits.textCharacters && a._body===b._body) {
      add(suggestion('duplicate',[a,b],['exact_content_match'],1,{kind:'review'}));continue;
    }
    if(!sameTopic(a,b))continue;
    const common=overlap(a._words,b._words);
    if(a.kind==='decision'&&b.kind==='decision') {
      const av=assignments(a.content.slice(0,limits.textCharacters)),bv=assignments(b.content.slice(0,limits.textCharacters));
      const differing=[...av].find(([key,value])=>bv.has(key)&&bv.get(key)!==value);
      const polarity=NEGATION.test(a.content)!==NEGATION.test(b.content) && common.count>=3 && common.score>=.45;
      if(differing||polarity) {
        add(suggestion('conflict',[a,b],['shared_explicit_topic',differing?'differing_assignment':'polarity_difference'],.96,
          {kind:'review',proposed_relation:'contradicts'},{comparison:differing?{field:differing[0],values:[differing[1],bv.get(differing[0])]}:{shared_words:common.words}}));continue;
      }
    }
    if(!existingPairs.has([a.id,b.id].sort().join('|')) && common.count>=3 && common.score>=.28)
      add(suggestion('related',[a,b],['shared_explicit_topic','lexical_overlap'],Math.min(.85,.45+common.score*.35),
        {kind:'relate',from_id:a.id,to_id:b.id,relation:'related'},{shared_words:common.words}));
  }
  if(pairLimit)warnings.push('PAIR_LIMIT_REACHED');
  for(const node of nodes) {
    if(node.status==='deprecated')continue;
    const counts={task:0,decision:0};
    for(const sentence of sourceSentences(node,limits.textCharacters)) {
      const types=[];
      if(TASK.test(sentence.content)&&node.kind!=='task')types.push('task');
      if(DECISION.test(sentence.content)&&node.kind!=='decision'&&!TASK.test(sentence.content))types.push('decision');
      for(const kind of types) {
        if(counts[kind]>=2)continue;
        counts[kind]++;
        const value=suggestion('extract_'+kind,[node],[kind+'_cue','source_excerpt_only'],.75,
          {kind:'add',memory_kind:kind,galaxy:node.galaxy,title:Array.from(sentence.content).slice(0,80).join(''),
            content:sentence.content,source:'memory:'+node.id+'#row_version='+node.row_version,
            tags:tagsOf(node).filter(tag=>tag.length<=60&&!/[,\r\n]/.test(tag)),status:'draft'},
          {original_source:node.source,extraction:'verbatim_quote_not_interpretation'});
        value.id+=':'+sentence.start;value.evidence=[excerpt(node,sentence.start,sentence.end)];add(value);
      }
    }
  }
  found.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  return {format:'cosmos-local-knowledge-suggestions-v1',suggestions:found.slice(0,limits.maxSuggestions),warnings,
    stats:{scoped_nodes:nodes.length,ignored_invalid_nodes:ignored,pairs_examined:pairsExamined,candidates:found.length,
      suggestions_returned:Math.min(found.length,limits.maxSuggestions)},
    limits,assessment:'Suggested / Unassessed',automatically_persisted:false,
    limitations:['Local lexical rules, not semantic or truth verification','A conflict cue may be a valid revision or quotation',
      'Missing suggestions do not establish absence of conflicts','Acceptance requires explicit review and current source versions']};
}

export function suggestionReasons(suggestion,language='zh-TW') {
  const index=language==='en'?1:0;
  return suggestion.reasons.map(code=>REASON_TEXT[code]?.[index]||code);
}
