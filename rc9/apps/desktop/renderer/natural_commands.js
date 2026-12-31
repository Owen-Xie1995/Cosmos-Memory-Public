// A small command grammar over records already loaded from the authorized local
// Snapshot. It has no I/O and cannot approve, persist, confirm, or use a model.
const FORMAT = 'cosmos-local-rule-command-v1';
const ID = /^star-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const MAX_INPUT = 2000;
const norm = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase();
const result = (status, intent, code, extra = {}) => ({
  format: FORMAT, engine: 'deterministic_local_rules', status, intent, code,
  model_used: false, automatically_persisted: false, can_answer: false,
  adoption_allowed: false, ...extra
});
const pointer = node => ({
  id: node.id, title: node.title || node.id, galaxy: node.galaxy,
  kind: node.kind, status: node.status, source: node.source,
  row_version: node.row_version, updated_at: node.updated_at || node.last_updated || node.created_at || null,
  excerpt: String(node.content || '').slice(0, 360),
  excerpt_truncated: String(node.content || '').length > 360,
  assessment: 'Unassessed'
});
function scopedNodes(snapshot, project) {
  const all = Array.isArray(snapshot?.nodes) ? snapshot.nodes : [];
  const byId = new Map(), duplicate = new Set();
  for (const node of all) {
    if (!node || !ID.test(node.id) || !SHA.test(node.row_version) ||
        typeof node.galaxy !== 'string' || !node.galaxy.trim() ||
        typeof node.source !== 'string' || !node.source.trim() ||
        typeof node.content !== 'string' ||
        !['fact','decision','task','hypothesis'].includes(node.kind) ||
        !['draft','confirmed','deprecated'].includes(node.status)) continue;
    if (project && node.galaxy !== project) continue;
    if (byId.has(node.id)) duplicate.add(node.id);
    byId.set(node.id, node);
  }
  for (const id of duplicate) byId.delete(id);
  return {nodes:[...byId.values()], byId, duplicate_ids:[...duplicate]};
}
function target(nodes, text, selectedId, kind) {
  const raw = text.trim().replace(/^[「『"']|[」』"']$/g, '').trim();
  const useSelected = /^(?:這筆|這項|這個|這項決策|目前選取|所選|this|this decision|selected|current)$/i.test(raw);
  const phrase = useSelected ? selectedId : raw;
  if (!phrase) return {status:'NEEDS_INPUT', code:'TARGET_REQUIRED'};
  const eligible = nodes.filter(n => !kind || n.kind === kind);
  const exact = eligible.filter(n => n.id === phrase || norm(n.title) === norm(phrase));
  const matches = exact.length ? exact : eligible.filter(n => norm(n.title).includes(norm(phrase)));
  if (!matches.length) return {status:'NEEDS_INPUT', code:'NO_SCOPED_MATCH'};
  if (matches.length > 1) return {status:'AMBIGUOUS', code:'MULTIPLE_MATCHES', candidates:matches.slice(0, 8).map(pointer)};
  return {status:'READY', node:matches[0]};
}
const newestFirst = (a,b) => String(b.updated_at || b.last_updated || b.created_at || '')
  .localeCompare(String(a.updated_at || a.last_updated || a.created_at || '')) || a.id.localeCompare(b.id);
function savedSupersedes(snapshot, byId) {
  const replaced = new Set();
  for (const link of Array.isArray(snapshot?.links) ? snapshot.links : []) {
    if (link?.relation === 'supersedes' && SHA.test(link.link_version) &&
        !link.suggested && !link.is_suggestion && link.stored !== false &&
        !['suggested','pending'].includes(link.status) && link.origin !== 'suggestion' &&
        byId.has(link.from_id) && byId.has(link.to_id) && link.from_id !== link.to_id) replaced.add(link.to_id);
  }
  return replaced;
}

/**
 * Only interprets a bounded set of explicit phrases. The caller may display
 * read candidates or prefill its existing form; writes still require its normal
 * source, preview, and one-operation approval. No arbitrary prose is treated as
 * an instruction to the system or a supported answer.
 */
export function parseNaturalCommand(input, snapshot = {}, options = {}) {
  if (typeof input !== 'string' || !input.trim()) return result('NEEDS_INPUT', null, 'COMMAND_REQUIRED');
  if (input.length > MAX_INPUT) return result('BLOCKED', null, 'COMMAND_TOO_LONG', {max_chars:MAX_INPUT});
  const text = input.trim(), command = text.replace(/[。！？!?]+$/u, '').trim();
  const project = typeof options.project === 'string' && options.project.trim().length > 0 ? options.project : '';
  const selectedId = typeof options.selectedId === 'string' ? options.selectedId : '';
  const scoped = scopedNodes(snapshot, project), nodes = scoped.nodes;
  const base = {scope:{project:project || null, source:'already_loaded_snapshot', snapshot_id:snapshot?.snapshot_id || null},
    ambiguous_ids_excluded:scoped.duplicate_ids};

  let m = text.match(/^(?:記住(?:這件事)?|remember(?: this)?)[\s]*[:：]\s*([\s\S]+)$/i);
  if (m) {
    const content = m[1].trim();
    if (!content) return result('NEEDS_INPUT','remember','CONTENT_REQUIRED',base);
    return result('READY','remember','PREFILL_ONLY',{
      ...base, content, proposed_title:[...content].slice(0, 60).join(''),
      proposed_kind:'fact', requires_source:true, requires_existing_preview_and_approval:true,
      note:'No source or consent was inferred from the command.'
    });
  }
  if (/^(?:記住(?:這件事)?|remember(?: this)?)\s*[:：]?\s*$/i.test(command))
    return result('NEEDS_INPUT','remember','CONTENT_REQUIRED',base);

  m = command.match(/^(?:找回(?:上次|最近)?決策|查看(?:上次|最近)?決策|(?:recall|find|show) (?:the )?(?:(?:last|latest)\s+)?decisions?|(?:the )?(?:last|latest)\s+decision)(?:\s*(?:關於|有關|about)\s+(.+))?$/i);
  if (m) {
    const query = (m[1] || '').trim(), superseded = savedSupersedes(snapshot, scoped.byId);
    const matches = nodes.filter(n => n.kind === 'decision' && n.status !== 'deprecated' &&
      !superseded.has(n.id) && (!query || [n.id,n.title,n.content].some(v => norm(v).includes(norm(query)))))
      .sort(newestFirst);
    return result('READY','recall_decisions',matches.length?'DECISION_CANDIDATES':'NO_SCOPED_DECISION',{
      ...base, query, candidates:matches.slice(0, 8).map(pointer),
      more_matches:matches.length > 8, ordering:'last_modified_not_policy_authority',
      selected_as_latest:false, source_and_content_unassessed:true
    });
  }

  if (/^(?:接續(?:未完成)?工作|繼續(?:未完成)?工作|找回(?:未完成)?待辦|continue (?:unfinished )?work|continue (?:the )?task(?:s)?)$/i.test(command)) {
    const tasks = nodes.filter(n => n.kind === 'task' && n.status !== 'deprecated').sort(newestFirst);
    return result('READY','continue_tasks',tasks.length?'TASK_CANDIDATES':'NO_SCOPED_TASK',{
      ...base, candidates:tasks.slice(0,8).map(pointer), more_matches:tasks.length > 8,
      task_not_executed:true, completion_not_inferred:true
    });
  }

  m = command.match(/^(?:找出|找|查看|show|find)\s*(?:可能)?\s*(相關或衝突|相關|衝突|related or conflicting|related|conflict(?:ing)?)\s*(?:的)?\s*(?:知識|記憶|memories|knowledge)?(?:\s*(?:關於|有關|about)\s+(.+))?$/i);
  if (m) {
    const kind = /相關或衝突|related or conflicting/i.test(m[1]) ? 'both' :
      /衝突|conflict/i.test(m[1]) ? 'conflict' : 'related';
    const query = (m[2] || '').trim();
    let resolved = null;
    if (query) {
      resolved = target(nodes, query, selectedId, null);
      if (resolved.status !== 'READY') return result(resolved.status,'suggest_'+kind,resolved.code,{...base,candidates:resolved.candidates || []});
    }
    return result('READY','suggest_'+kind,'OPEN_RULE_SUGGESTIONS',{
      ...base, target_id:resolved?.node?.id || null,
      suggestion_type:kind, suggestions_are_unassessed:true,
      relation_not_persisted:true
    });
  }

  m = command.match(/^(?:把\s*(.+?)\s*更新為新版本|將\s*(.+?)\s*更新為新版本|更新\s+(.+?)(?:\s*(?:為|成)新版本)?|(?:revise|update)\s+(.+?)(?:\s+to (?:a )?new version)?|new version of\s+(.+))$/i);
  if (m) {
    const resolved = target(nodes, m[1] || m[2] || m[3] || m[4] || m[5], selectedId, 'decision');
    if (resolved.status !== 'READY') return result(resolved.status,'prepare_revision',resolved.code,{...base,candidates:resolved.candidates || []});
    return result('READY','prepare_revision','PREFILL_ONLY',{
      ...base, target:pointer(resolved.node),
      old_version_preserved:true, supersedes_not_created:true,
      requires_existing_preview_and_approval:true
    });
  }

  m = command.match(/^(?:在\s*(?:3d\s*)?宇宙定位|定位(?:星體)?|locate(?: memory)?|focus(?: on)?)(?:\s+|[:：])(.+)$/i);
  if (m) {
    const resolved = target(nodes,m[1],selectedId,null);
    if (resolved.status !== 'READY') return result(resolved.status,'locate',resolved.code,{...base,candidates:resolved.candidates || []});
    return result('READY','locate','SCOPED_MEMORY_FOUND',{...base,target:pointer(resolved.node)});
  }
  return result('UNSUPPORTED',null,'RULE_NOT_RECOGNIZED',{
    ...base, supported_examples:['記住：…','找回上次決策','接續未完成工作',
      '找出可能相關的知識','找出可能衝突的知識','更新 star-… 為新版本','定位 star-…']
  });
}
