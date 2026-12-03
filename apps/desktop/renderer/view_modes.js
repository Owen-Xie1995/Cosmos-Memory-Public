// Presentation preferences only. Every view reads the same live Core snapshot.
export const UI_MODES = Object.freeze(['general', 'developer']);
export const GENERAL_AREAS = Object.freeze(['memories', 'connect', 'organize', 'universe', 'settings']);
export const normalizeMode = value => value === 'developer' ? 'developer' : 'general';
export function generalViewFor(view, area = 'memories') {
  if (view === 'manage') return ['connect', 'organize'].includes(area) ? area : 'connect';
  return ['memories', 'universe', 'settings'].includes(view) ? view : 'memories';
}
export function readMode(storage) { try { return normalizeMode(storage?.getItem('cosmos-ui-mode')); } catch { return 'general'; } }
const put = (parent, tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = String(text); if (cls) n.className = cls; parent.append(n); return n; };

export class ViewModes {
  constructor({ document: doc = document, storage, api = {}, navigate = () => {}, present = () => {}, select = () => {}, project = () => '' } = {}) {
    Object.assign(this, { document: doc, storage, api, navigateView: navigate, presentView: present, selectMemory: select, project,
      mode: readMode(storage), area: 'memories', view: 'memories', language: 'zh-TW', snapshot: { nodes: [], links: [] }, selected: null, trace: [], diagnostics: null, configAvailable: false, modeCopies: new WeakMap() });
    this.settings = doc.getElementById('ui-mode-select');
    this.settings?.addEventListener('change', () => this.setMode(this.settings.value));
    doc.querySelectorAll('[data-area]').forEach(button => button.addEventListener('click', () => this.navigate(button.dataset.area)));
    doc.getElementById('settings-entry')?.addEventListener('click', () => this.navigate('settings'));
    for (const [buttonId,panelId,focusId] of [['general-add-memory','write-panel','memory-title'],['general-import-memory','import-panel','import-project']]) doc.getElementById(buttonId)?.addEventListener('click',()=>{const panel=doc.getElementById(panelId);panel.open=true;panel.scrollIntoView({block:'nearest'});doc.getElementById(focusId)?.focus({preventScroll:true});});
    doc.getElementById('diagnostics-refresh')?.addEventListener('click', () => this.loadDiagnostics());
    doc.getElementById('copy-connection-config')?.addEventListener('click', () => this.copyConfig());
    this.apply();
    this.observer = new MutationObserver(() => { if (!this.queued) { this.queued = true; queueMicrotask(() => { this.queued = false; this.markTechnical(); }); } });
    this.observer.observe(doc.body, { childList: true, subtree: true });
  }
  en() { return this.language === 'en'; }
  label(zh, en) { return this.en() ? en : zh; }
  addTrace(action) { this.trace.push({ time: new Date().toISOString(), action, mode: this.mode, area: this.area }); this.trace = this.trace.slice(-40); this.renderTrace(); }
  setMode(value) {
    const next = normalizeMode(value); if (next === this.mode) { this.apply(); return; }
    this.mode = next; try { this.storage?.setItem('cosmos-ui-mode', next); } catch {}
    if (next === 'general') {
      this.area = generalViewFor(this.view, this.area);
      const target = this.area === 'connect' || this.area === 'organize' ? 'manage' : this.area;
      if (target !== this.view) { this.view = target; this.presentView(target); }
    }
    this.apply(); this.addTrace('ui_mode_changed');
    this.document.defaultView?.dispatchEvent(new CustomEvent('cosmos-ui-mode-changed', { detail: { mode: next } }));
  }
  navigate(area) {
    if (!GENERAL_AREAS.includes(area)) return false;
    this.area = area; this.apply(); this.addTrace('navigate');
    this.navigateView(area === 'connect' || area === 'organize' ? 'manage' : area); return true;
  }
  noteView(view) { this.view = view; if (this.mode === 'general') this.area = generalViewFor(view, this.area); this.apply(); }
  update(snapshot, language = 'zh-TW', selected = null) {
    this.snapshot = snapshot || { nodes: [], links: [] }; this.language = language === 'en' ? 'en' : 'zh-TW'; this.selected = selected;
    this.renderMemories(); this.renderSettings(); this.apply();
  }
  apply() {
    const body = this.document.body; body.dataset.uiMode = this.mode; body.dataset.generalArea = this.area;
    if (this.settings) this.settings.value = this.mode;
    this.document.querySelectorAll('#general-nav [data-area]').forEach(button => { button.setAttribute('aria-current', String(button.dataset.area === this.area ? 'page' : 'false')); });
    const badge = this.document.getElementById('ui-mode-badge'); if (badge) badge.textContent = this.label(this.mode === 'general' ? '一般模式' : '開發者模式', this.mode === 'general' ? 'General' : 'Developer');
    this.markTechnical(); this.updateLabels();
  }
  updateLabels() {
    const labels = {
      memories: ['我的記憶', 'My memories'], connect: ['連接 AI', 'Connect AI'], organize: ['整理記憶', 'Organize memories'], universe: ['3D 記憶宇宙', '3D universe'], settings: ['設定', 'Settings']
    };
    this.document.querySelectorAll('#general-nav [data-area]').forEach(button => { button.textContent = labels[button.dataset.area][this.en() ? 1 : 0]; });
    const names = { 'settings-subtitle':['同一份記憶，適合你的操作方式。','The same memories, with the interface that suits you.'],'settings-connect':['選擇記憶庫與連接 AI','Choose a store and connect AI'],'settings-organize':['整理來源與記憶','Organize sources and memories'],'diagnostic-core-label':['Core／SQLite Snapshot','Core / SQLite snapshot'],'diagnostic-runtime-label':['Runtime／SQLite／持久 Log','Runtime / SQLite / persisted log'],'diagnostic-provider-label':['MCP／Skill／Provider／Pipeline 診斷','MCP / Skill / Provider / Pipeline diagnostics'],'diagnostic-ledger-label':['來源、版本與分類帳本','Sources, versions and classification ledger'],'diagnostic-trace-label':['此頁工作階段 Trace','Trace for this UI session'],'general-add-memory':['新增記憶','Add memory'],'general-import-memory':['匯入來源','Import a source'],'settings-entry': ['設定', 'Settings'], 'settings-heading': ['設定', 'Settings'], 'ui-mode-label': ['使用介面', 'Interface mode'], 'mode-general-option': ['一般模式', 'General mode'], 'mode-developer-option': ['開發者模式', 'Developer mode'],
      'ui-mode-hint': ['切換顯示方式，不會建立另一份記憶、變更專案或取消任何批准要求。', 'Changes presentation only. Your store, project and approval requirements stay the same.'], 'settings-privacy-heading': ['你的資料，由你掌握', 'Your data, your control'],
      'settings-privacy-copy': ['記憶保存在目前選定的本機記憶庫。連接 AI、匯入來源與保存建議，仍需核對範圍及批准。', 'Memories stay in the selected local store. AI connections, imports and suggestions still require scope review and approval.'],
      'diagnostics-refresh': ['讀取目前診斷', 'Read current diagnostics'], 'developer-heading': ['開發者工具', 'Developer tools'], 'developer-boundary': ['唯讀診斷使用同一 Core／SQLite。開發者模式不提高權限、不繞過批准，也不啟動模型。', 'Read-only diagnostics use the same Core / SQLite. Developer mode adds no permissions, bypasses no approvals and starts no model.'],
      'copy-connection-config': ['複製連接設定', 'Copy connection configuration'], 'connection-config-heading': ['目前專案的 MCP 連接設定', 'MCP configuration for the current project'], 'synthetic-test-heading': ['合成資料測試入口', 'Synthetic test entry'],
      'synthetic-test-copy': ['以下為可重現的工程測試指令；此頁不會執行終端指令或掃描私人資料。', 'These commands reproduce engineering tests. This page executes no shell command and scans no private data.']
    };
    for (const [id, values] of Object.entries(names)) { const n = this.document.getElementById(id); if (n && n.textContent !== values[this.en() ? 1 : 0]) n.textContent = values[this.en() ? 1 : 0]; }
    const title = this.document.getElementById('memories-heading'); if (title) title.textContent = this.label('我的記憶', 'My memories');
  }
  setSelected(id) { this.selected=id; for (const card of this.document.querySelectorAll('[data-memory-card]')) card.classList.toggle('selected',card.dataset.memoryCard===id); }
  renderMemories() {
    const root = this.document.getElementById('general-memory-grid'); if (!root) return;
    root.replaceChildren(); const project = this.document.getElementById('project-filter')?.value || '', query = this.document.getElementById('search')?.value.trim().toLocaleLowerCase() || '';
    const scope=JSON.stringify([project,query]);if(this.memoryPageScope!==scope){this.memoryPageScope=scope;this.memoryPageLimit=100;}
    const rows = (this.snapshot.nodes || []).filter(n => (!project || n.galaxy === project) && (!query || [n.title, n.content, n.source, n.galaxy].some(v => String(v || '').toLocaleLowerCase().includes(query))));
    this.document.getElementById('general-memory-count').textContent = this.label(`${rows.length} 筆記憶`, `${rows.length} memories`);
    if (!rows.length) put(root, 'p', this.label('還沒有符合的記憶。你可以新增一筆，或選擇來源匯入。', 'No matching memories yet. Add a memory or choose a source to import.'), 'muted');
    for (const row of rows.slice(0, this.memoryPageLimit)) {
      const card = put(root, 'article', undefined, 'general-memory-card' + (row.id === this.selected ? ' selected' : '')); card.dataset.memoryCard = row.id;
      const button = put(card, 'button', row.title || this.label('未命名記憶', 'Untitled memory'), 'general-memory-title'); button.type = 'button'; button.dataset.generalMemoryId = row.id;
      button.addEventListener('click', () => this.selectMemory(row.id));
      put(card, 'span', row.status === 'confirmed' ? this.label('已確認保存', 'Confirmed for storage') : this.label('已保存・待核對', 'Saved · awaiting review'), 'general-memory-state');
      put(card, 'p', row.content || '', 'general-memory-excerpt').dataset.userContent = '';
      put(card, 'small', this.label('專案：', 'Project: ') + (row.galaxy || '—'));
      put(card, 'small', this.label('來源：', 'Source: ') + (row.source || '—')).dataset.userContent = '';
      put(card, 'code', row.id, 'developer-only');
    }
    if(rows.length>this.memoryPageLimit){
      const more=put(root,'button',this.label(`顯示更多（${this.memoryPageLimit}／${rows.length}）`,`Show more (${this.memoryPageLimit}/${rows.length})`),'general-load-more');more.type='button';more.dataset.generalLoadMore='';
      more.addEventListener('click',()=>{this.memoryPageLimit+=100;this.renderMemories();this.markTechnical();});
    }
  }
  renderSettings() {
    const n = this.document.getElementById('settings-store-summary'); if (n) n.textContent = this.label(`目前共用記憶庫：${this.snapshot.nodes?.length || 0} 筆記憶；${new Set((this.snapshot.nodes || []).map(n => n.galaxy)).size} 個專案。`, `Shared store: ${this.snapshot.nodes?.length || 0} memories in ${new Set((this.snapshot.nodes || []).map(n => n.galaxy)).size} projects.`);
    const summary = this.document.getElementById('developer-snapshot'); if (summary) summary.textContent = JSON.stringify({ snapshot_id: this.snapshot.snapshot_id || null, source_sha256: this.snapshot.source_sha256 || null, nodes: this.snapshot.nodes?.length || 0, links: this.snapshot.links?.length || 0, permissions: this.snapshot.permissions || {}, project: this.project() || null }, null, 2);
    const ledger = this.document.getElementById('developer-ledger'); if (ledger) ledger.textContent = JSON.stringify({ records: (this.snapshot.nodes || []).map(n => ({ id: n.id, source: n.source, project: n.galaxy, row_version: n.row_version, tags: n.tags, analysis: n.analysis || null })), links: this.snapshot.links || [] }, null, 2);
    this.renderTrace();
  }
  markTechnical() {
    const doc = this.document;
    for (const n of doc.querySelectorAll('.memory-item-meta,#draft-id,.detail-advanced,.snapshot-footer,#status-code,#management-journey,.demo-badge,.relation-row small,.organizer-tools,.organizer-computer,.organizer-status-details,.setup-client-details,.setup-status-details,.permission-flag,.limitations,.search-scope')) n.classList.add('developer-only');
    for (const id of ['detail-id', 'draft-version']) { const n = doc.getElementById(id); if (n) { n.classList.add('developer-only'); if (n.previousElementSibling?.tagName === 'DT') n.previousElementSibling.classList.add('developer-only'); } }
    for (const n of doc.querySelectorAll('#client-setup details:has(code):not(.setup-approved-content),#client-setup details:has(.setup-config-diff):not(.setup-approved-content),#memory-organizer details:has(> code):not(.organizer-source-detail):not(.organizer-evidence),#memory-organizer pre,#organizer-proposal-editor')) n.classList.add('developer-only');
    for (const editor of doc.querySelectorAll('#organizer-proposal-editor')) { for (let n = editor.previousElementSibling; n && n.tagName !== 'ARTICLE'; n = n.previousElementSibling) { if (n.tagName === 'BUTTON' || n.tagName === 'P') n.classList.add('developer-only'); } }
    for (const button of doc.querySelectorAll('#memory-organizer button')) if (/建立分類建議表單|create a classification form|提交分類建議|Submit suggestions|放棄未提交|Discard unsent/i.test(button.textContent)) button.classList.add('developer-only');
    for(const details of doc.querySelectorAll('#memory-organizer details'))if(/^(可用性與原因|Availability and details)$/.test(details.querySelector(':scope>summary')?.textContent||''))details.classList.add('developer-only');
    const organizer=doc.getElementById('memory-organizer'),organizerMode=doc.getElementById('organizer-mode');
    if(organizer&&organizerMode?.value==='agent'){
      let hint=doc.getElementById('general-agent-guide');
      if(!hint){hint=doc.createElement('p');hint.id='general-agent-guide';hint.className='general-only notice';organizer.querySelector('.organizer-panel')?.insertBefore(hint,organizer.querySelector('#organizer-results'));}
      const value=this.label('先在「連接 AI」完成連接，把接續卡貼到 AI 的新對話，請它整理目前專案。它提出的建議會在這裡顯示；核對後再批准保存。','Connect your AI first, then paste the handoff card into a new conversation and ask it to organize this project. Its suggestions appear here for your review and approval.');
      if(hint.textContent!==value)hint.textContent=value;
    }
    const copyMap = {
      '我已核對 Memory ID、來源版本、分類與關係，批准這筆。':'我已核對記憶、來源、分類與關係，批准保存這筆建議。',
      'I reviewed the memory ID, source version, classification and links and approve this item.':'I reviewed the memory, source, classification and links and approve saving this suggestion.',
      '閱讀來源與識別資訊':'閱讀來源內容', 'Read source and identifiers':'Read source content'
    };
    for(const n of doc.querySelectorAll('#memory-organizer span,#memory-organizer summary,#organizer-status,#client-setup-status,#revision-parent,.organizer-memory>p.muted')){
      const previous=this.modeCopies.get(n),current=n.textContent;
      if(previous&&current===previous.general){if(this.mode==='developer')n.textContent=previous.raw;continue;}
      let general=copyMap[current];
      if(!general&&/^[A-Z][A-Z0-9_]{3,}$/.test(current))general=this.label('狀態已更新，請重新讀取並核對結果。','Status changed. Reload and verify the result.');
      if(!general&&/^(organizer-status|revision-parent)$/.test(n.id)&&/\bstar-[a-f0-9]{12}\b/.test(current))general=current.replace(/\bstar-[a-f0-9]{12}\b/g,id=>(this.snapshot.nodes||[]).find(row=>row.id===id)?.title||this.label('這筆記憶','this memory'));
      if(!general&&current.startsWith('保存分類：'))general=current.replace(/(?:classification:[\w.-]+|(?:domain|topic|subtopic):)/g,'').replace(/ ·  · /g,' · ');
      if(general){this.modeCopies.set(n,{raw:current,general});if(this.mode==='general'&&current!==general)n.textContent=general;}
    }
    const nodeById = id => (this.snapshot.nodes || []).find(n => n.id === id);
    for (const button of doc.querySelectorAll('[data-focus-id]')) { const n = nodeById(button.dataset.focusId); if (n) button.setAttribute('aria-label', this.mode === 'developer' ? `${this.label('定位星體', 'Locate star')}: ${n.title} · ${n.id}` : `${this.label('查看宇宙中的記憶', 'View memory in the universe')}: ${n.title}`); }
    for (const button of doc.querySelectorAll('[data-related-id]')) { const n = nodeById(button.dataset.relatedId); if (n) { const value = this.mode === 'developer' ? `${n.title} · ${n.id}` : n.title; if (button.textContent !== value) button.textContent = value; } }
    for (const select of doc.querySelectorAll('#relation-from,#relation-to')) for (const option of select.options) { const n = nodeById(option.value); if (n) { const value = this.mode === 'developer' ? `${n.title} · ${n.id}` : n.title; if (option.textContent !== value) option.textContent = value; } }
  }
  async loadDiagnostics() {
    if (this.loadingDiagnostics) return; this.loadingDiagnostics = true;
    const status = this.document.getElementById('developer-status'); status.textContent = this.label('正在讀取同一記憶庫的唯讀狀態…', 'Reading the same store, read-only…');
    const project = this.project(); const requests = [ ['runtime', () => this.api.developerDiagnostics?.()], ['store', () => this.api.memoryCenterStatus?.()], ['organizer', () => this.api.organizer?.({ action: 'status', project })], ['clients', () => this.api.clientConnections?.({ action: 'status', project })], ['pipeline', () => this.api.pipelineStatus?.()] ];
    try {
      const result = await Promise.allSettled(requests.map(async ([key, run]) => [key, await run()]));
      this.diagnostics = Object.fromEntries(result.map((item, i) => item.status === 'fulfilled' ? [item.value[0], item.value[1] || { ok: false, code: 'NOT_AVAILABLE' }] : [requests[i][0], { ok: false, code: 'READ_FAILED' }]));
      this.document.getElementById('developer-runtime').textContent = JSON.stringify(this.diagnostics.runtime, null, 2);
      this.document.getElementById('developer-providers').textContent = JSON.stringify({ store: this.diagnostics.store, organizer: this.diagnostics.organizer, clients: this.diagnostics.clients, pipeline: this.diagnostics.pipeline }, null, 2);
      const entry = project?.trim() ? this.diagnostics.organizer?.tool_entry?.mcp : null;
      this.document.getElementById('connection-config-text').value = entry ? JSON.stringify({ mcpServers: { 'cosmos-memory': entry } }, null, 2) : this.label('請先選定專案，再重新讀取診斷；目前沒有可複製的實際連接設定。', 'Choose a project, then reload diagnostics. No actual connection configuration is available yet.');
      this.configAvailable=!!entry;this.syncControls(false);
      status.textContent = this.label('已取得目前狀態；未提供或未接通的項目保持原狀標示。', 'Current status loaded. Unavailable or disconnected items remain explicitly marked.'); this.addTrace('developer_diagnostics_read');
    } finally { this.loadingDiagnostics = false; }
  }
  syncControls(busy=false) { const button=this.document.getElementById('copy-connection-config');if(button)button.disabled=busy||!this.configAvailable; }
  renderTrace() { const n = this.document.getElementById('developer-trace'); if (n) n.textContent = JSON.stringify({ scope: 'this UI session only; not a replacement for persisted runtime logs', entries: this.trace }, null, 2); }
  async copyConfig() {
    const box = this.document.getElementById('connection-config-text'); if (!box || !this.configAvailable || this.document.getElementById('copy-connection-config').disabled) return;
    const status = this.document.getElementById('developer-status');
    try { await this.document.defaultView.navigator.clipboard.writeText(box.value); status.textContent = this.label('連接設定已複製；貼上或套用仍由你決定。', 'Configuration copied. You decide where to paste or apply it.'); }
    catch { box.focus(); box.select(); status.textContent = this.label('設定文字已選取，請使用複製快捷鍵。', 'Configuration selected. Use your copy shortcut.'); }
  }
  dispose() { this.observer?.disconnect(); }
}
