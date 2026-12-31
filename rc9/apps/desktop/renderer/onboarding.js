'use strict';
const $ = id => document.getElementById(id);

const KNOWN_REASONS = new Set([
  'checking', 'timeout', 'access', 'busy', 'recovery', 'invalid', 'unavailable', 'identity'
]);

const COPY = {
  'zh-TW': {
    docTitle: 'Cosmos Memory — 第一次使用',
    docTitleExisting: 'Cosmos Memory — 記憶庫檢查',
    brandBadge: '本機私人記憶',
    langSwitch: 'English',
    pageTitle: '讓記憶留在你的掌握中',
    pageTitleExisting: '檢查已選記憶庫',
    pageIntro: '先建立自己的空白記憶庫，再決定是否連接 AI。',
    pageIntroExisting: '已保留原記憶庫選擇；未通過檢查前不建立替代庫。',
    pageNotice: '不會讀取舊記憶庫、聊天、檔案或帳號。記憶保存在本機 SQLite，未加密；交給外部 AI 的內容仍須由你選擇與授權。',
    step1Title: '1. 選擇儲存位置',
    pickBtn: '選擇資料夾',
    locationPlaceholder: '尚未選擇；將在選定位置建立新的「Cosmos Memory」資料夾。',
    step2Title: '2. 建立第一個專案',
    projectLabel: '專案名稱',
    projectPlaceholder: '例如：我的工作',
    approvalText: '我已核對上方位置，同意在此建立新的空白私人記憶庫。',
    createBtn: '建立並開始',
    existingLocationLabel: '已選記憶庫位置',
    existingCodeLabel: '狀態代碼',
    recheckBtn: '唯讀重新檢查',
    recheckBusyBtn: '唯讀檢查中…',
    recheckNote: '唯讀檢查，不修改記憶庫，也不會重設或新建。',
    pendingTitle: '核對上次初始化',
    pendingIntro: '只核對先前選定的位置；不重新執行建立。',
    pendingLocationLabel: '先前選定的位置',
    pendingApprovalText: '我批准讀回上方記憶庫的完整性與專案資訊，成功時使用原庫。',
    inspectPendingBtn: '核對並開啟原記憶庫',
    recoveryTitle: '核對未完成操作',
    recoveryIntro: '只核對管理交易與鎖定狀態；不重送未知寫入，不清除原資料。',
    recoverApprovalText: '批准核對原記憶庫的未完成操作；不重送未知寫入。',
    recoverBtn: '核對並重新開啟',
    locationExists: '這個位置已存在。為保護原資料，不能覆寫；請選另一個父資料夾。',
    creating: '正在建立與核對記憶庫…',
    createNotWritten: '未建立記憶庫，請調整設定後再試。',
    createStopped: '建立已停止。請保留現有檔案並檢查；不會盲目重試。',
    recoverOk: '已核對現況，正在開啟；UNKNOWN 寫入仍需人工檢查。',
    recoverUnknown: '復原結果不明。請保留原資料並核對目前狀態，請勿重送。',
    recoverStopped: '復原已停止；不修改記憶庫。',
    pendingOk: '已核對原記憶庫，正在開啟。',
    pendingNotReady: '尚無可安全開啟的完成記憶庫；原檔保留，不重新初始化。',
    pendingSummary: '上次初始化需要讀回核對；不會重送建立或覆寫。',
    checkingStatus: '正在執行唯讀檢查（不修改記憶庫）…',
    recheckRunning: '正在執行唯讀重新檢查（不修改記憶庫）…',
    recheckUpdated: '已更新檢查狀態；不修改記憶庫。',
    readyLaunching: '記憶庫檢查通過，正在開啟主畫面…',
    statusTransportFailed: '無法取得記憶庫狀態；已停止，不修改記憶庫，也不建立新庫或自動重試。請重新開啟 App。',
    recheckTransportFailed: '唯讀重新檢查通訊中斷；已停止，不修改記憶庫，也不建立新庫或自動重試。請重新開啟 App。',
    reasons: {
      checking: {
        tone: 'checking',
        badge: '唯讀檢查中',
        title: '正在檢查已選記憶庫…',
        summary: '正在唯讀檢查記憶庫。若耗時較久，可能正在等待 macOS 資料夾權限提示或磁碟回應（尚未確認是否為權限問題）。',
        steps: [
          '請留意是否出現 macOS「檔案與資料夾」授權提示。',
          '檢查期間不修改記憶庫，也不會新建或覆寫。'
        ]
      },
      timeout: {
        tone: 'warn',
        badge: '檢查逾時',
        title: '記憶庫檢查逾時',
        summary: '唯讀檢查在時限內未完成，可能因尚未回覆 macOS 權限提示、磁碟回應緩慢或系統忙碌（無法單憑逾時斷定一定是權限問題）。本次不修改記憶庫，也不建立替代庫。',
        steps: [
          '檢查是否有待回覆的 macOS 提示，或至「系統設定 → 隱私權與安全性 → 檔案與資料夾」確認 Cosmos Memory 權限。',
          '確認磁碟與資料夾可存取後，手動點擊「唯讀重新檢查」。'
        ]
      },
      access: {
        tone: 'warn',
        badge: '存取受限',
        title: '無法讀取原記憶庫位置',
        summary: '系統拒絕存取原記憶庫位置，常見原因為 macOS「檔案與資料夾」權限未開啟或本機權限限制。本次不修改記憶庫，也不建立替代庫。',
        steps: [
          '至 macOS「系統設定 → 隱私權與安全性 → 檔案與資料夾」允許 Cosmos Memory 存取，並確認資料夾權限。',
          '調整完成後，手動點擊「唯讀重新檢查」。'
        ]
      },
      busy: {
        tone: 'warn',
        badge: '暫時占用',
        title: '記憶庫正被其他操作占用',
        summary: '其他本機流程（如 Skill、MCP 或背景作業）可能正持有記憶庫鎖定。本次不修改記憶庫，也不自動重試。',
        steps: [
          '稍候片刻，確認其他存取同記憶庫的工具或視窗已結束。',
          '完成後手動點擊「唯讀重新檢查」。'
        ]
      },
      recovery: {
        tone: 'warn',
        badge: '需核對復原',
        title: '偵測到未完成操作，需先核對',
        summary: '管理紀錄中有未結案的切換或鎖定。不會自動重送未知寫入，也不建立替代庫。',
        steps: [
          '請保留現有資料夾與備份，並確認無其他程式正在寫入。',
          '可先「唯讀重新檢查」確認現況，或於下方勾選同意後核對復原。'
        ]
      },
      invalid: {
        tone: 'danger',
        badge: '檔案異常',
        title: '記憶庫檔案或中繼資料異常',
        summary: '已選記憶庫未通過格式、標記或完整性檢查。已停止開啟，不修改記憶庫，也不自動重設或重建。',
        steps: [
          '請保留現有資料夾、管理紀錄與備份，勿覆蓋或刪除。',
          '請依故障復原指南人工核對原庫與備份後再處理。'
        ]
      },
      journal_unsupported: {
        tone: 'danger',
        badge: 'WAL 不支援復原',
        title: '偵測到 WAL 日誌模式，無法自動復原',
        summary: '此記憶庫處於未支援自動復原的 SQLite WAL 模式。已停止開啟，不修改記憶庫，也不自動轉換或重建。',
        steps: [
          '請勿手動刪除 -wal 或 -shm 檔案，以免未合併資料遺失或資料庫損毀。',
          '請保留完整資料夾與備份，確認無其他程式開啟此資料庫後依復原指南人工檢查。'
        ]
      },
      unavailable: {
        tone: 'warn',
        badge: '位置不可用',
        title: '找不到原記憶庫位置',
        summary: '目前無法於選定路徑存取記憶庫，可能因資料夾移動、改名、移除，或磁碟未掛載。已保留原設定，不修改記憶庫，也不新建空白庫。',
        steps: [
          '確認磁碟已掛載，且原資料夾位於下方顯示路徑。',
          '恢復存取後手動點擊「唯讀重新檢查」或重新開啟 App。'
        ]
      },
      identity: {
        tone: 'danger',
        badge: '身分不符',
        title: '此位置記憶庫與原綁定身分不符',
        summary: '目前路徑的記憶庫識別資訊與原綁定紀錄不同。已停止開啟，不修改記憶庫，以免載入錯誤資料庫。',
        steps: [
          '確認原路徑是否被其他資料庫檔案或副本取代，並保留原本備份。',
          '確認來源正確前，請勿覆蓋或重建此位置。'
        ]
      },
      existing: {
        tone: 'warn',
        badge: '需要檢查',
        title: '原記憶庫需要檢查',
        summary: '目前無法安全開啟已選記憶庫；本次不修改記憶庫，也不建立替代庫。',
        steps: [
          '請保留現有資料夾與備份，勿刪除管理或交易紀錄。',
          '可確認磁碟與權限，或依下方狀態代碼排查。'
        ]
      },
      transport: {
        tone: 'danger',
        badge: '檢查中斷',
        title: '無法確認記憶庫狀態',
        summary: '與本機檢查程序通訊中斷。已安全停止，不修改記憶庫，也不自動重試或新建替代庫。',
        steps: [
          '請保留現有資料夾與備份，勿手動覆寫原位置。',
          '請關閉並重新開啟 App，或依狀態代碼排查。'
        ]
      },
      ready: {
        tone: 'ok',
        badge: '驗證完成',
        title: '記憶庫已就緒',
        summary: '唯讀檢查通過，正在開啟主畫面。',
        steps: []
      }
    }
  },
  en: {
    docTitle: 'Cosmos Memory — First Use',
    docTitleExisting: 'Cosmos Memory — Store Check',
    brandBadge: 'Local Private Memory',
    langSwitch: '繁體中文',
    pageTitle: 'Keep your memories in your control',
    pageTitleExisting: 'Check your selected memory store',
    pageIntro: 'Create your own empty local memory store first, then decide whether to connect AI.',
    pageIntroExisting: 'Your store selection is kept. No replacement store will be created before verification succeeds.',
    pageNotice: 'Other stores, chats, files, and accounts are not scanned. Memories stay in an unencrypted local SQLite file; sharing with external AI always requires your selection and approval.',
    step1Title: '1. Choose a storage location',
    pickBtn: 'Choose folder',
    locationPlaceholder: 'Not selected yet. A new "Cosmos Memory" folder will be created inside the chosen location.',
    step2Title: '2. Create your first project',
    projectLabel: 'Project name',
    projectPlaceholder: 'e.g. My Work',
    approvalText: 'I verified the location above and approve creating a new empty private memory store there.',
    createBtn: 'Create and start',
    existingLocationLabel: 'Selected store location',
    existingCodeLabel: 'Status code',
    recheckBtn: 'Read-only recheck',
    recheckBusyBtn: 'Checking (read-only)…',
    recheckNote: 'Read-only check. Does not modify your memory store, reset it, or create a new one.',
    pendingTitle: 'Review previous initialization',
    pendingIntro: 'Inspects only the previously chosen location without re-running creation.',
    pendingLocationLabel: 'Previously selected location',
    pendingApprovalText: 'I approve reading back the integrity and project metadata of the store above, and opening it if valid.',
    inspectPendingBtn: 'Inspect and open existing store',
    recoveryTitle: 'Review unfinished operation',
    recoveryIntro: 'Checks persisted transaction and lock records only. Never replays unknown writes or erases data.',
    recoverApprovalText: 'I approve reviewing the unfinished operation on the original store without replaying unknown writes.',
    recoverBtn: 'Review and reopen',
    locationExists: 'This location already exists. To protect existing data, it cannot be overwritten; choose another parent folder.',
    creating: 'Creating and verifying memory store…',
    createNotWritten: 'No memory store was created. Adjust the settings and try again.',
    createStopped: 'Initialization stopped. Preserve existing files and inspect; no automatic retry will run.',
    recoverOk: 'Current state verified. Opening store; any UNKNOWN write still requires manual inspection.',
    recoverUnknown: 'Recovery outcome is unknown. Preserve your original files and inspect the current state; do not retry.',
    recoverStopped: 'Recovery stopped without modifying your memory store.',
    pendingOk: 'Existing memory store verified. Opening now.',
    pendingNotReady: 'No completed store is ready to open safely. Original files are preserved; nothing was reinitialized.',
    pendingSummary: 'The previous initialization needs readback verification; creation will not be replayed.',
    checkingStatus: 'Running read-only check (does not modify your memory store)…',
    recheckRunning: 'Running read-only recheck (does not modify your memory store)…',
    recheckUpdated: 'Check status updated; your memory store was not modified.',
    readyLaunching: 'Memory store verified. Opening main window…',
    statusTransportFailed: 'Could not confirm store status. Stopped safely without modifying your memory store, creating a new store, or retrying automatically. Reopen the app to try again.',
    recheckTransportFailed: 'Read-only recheck failed to connect. Stopped safely without modifying your memory store, creating a new store, or retrying automatically. Reopen the app to try again.',
    reasons: {
      checking: {
        tone: 'checking',
        badge: 'Checking (read-only)',
        title: 'Checking your selected memory store…',
        summary: 'Verifying your selected store read-only. If this takes a while, it may be waiting on a macOS folder prompt or a slow volume (not confirmed to be a permission denial).',
        steps: [
          'Check whether macOS is showing a Files and Folders access prompt.',
          'This check does not modify your memory store or create a replacement.'
        ]
      },
      timeout: {
        tone: 'warn',
        badge: 'Check timed out',
        title: 'Memory store check timed out',
        summary: 'The read-only check did not finish in time. Possible causes include an unanswered macOS prompt, a slow volume, or system delay—a timeout alone does not prove a permission issue. Your memory store was not modified and no replacement was created.',
        steps: [
          'Check for a pending macOS prompt, or review System Settings → Privacy & Security → Files and Folders for Cosmos Memory.',
          'Confirm the volume and folder are accessible, then click "Read-only recheck".'
        ]
      },
      access: {
        tone: 'warn',
        badge: 'Access restricted',
        title: 'Cannot read your selected memory store',
        summary: 'The system denied access to the selected folder or files, commonly due to macOS Files and Folders permissions or local ACLs. Your memory store was not modified and no replacement was created.',
        steps: [
          'Allow Cosmos Memory in macOS System Settings → Privacy & Security → Files and Folders, and check local folder permissions.',
          'After updating access, click "Read-only recheck".'
        ]
      },
      busy: {
        tone: 'warn',
        badge: 'Temporarily busy',
        title: 'Memory store is currently in use',
        summary: 'Another local process (such as a Skill, MCP server, or background job) may hold the store lock. Your memory store was not modified and no automatic retry will run.',
        steps: [
          'Wait briefly and ensure other tools using this store have finished.',
          'Click "Read-only recheck" when ready.'
        ]
      },
      recovery: {
        tone: 'warn',
        badge: 'Recovery review',
        title: 'Unfinished operation needs review',
        summary: 'An unfinished transition or lock record was found. Unknown writes are never replayed and no replacement store is created.',
        steps: [
          'Keep the existing folder and backups untouched, and ensure no other process is writing.',
          'Use "Read-only recheck" to inspect current state, or approve recovery review below.'
        ]
      },
      invalid: {
        tone: 'danger',
        badge: 'Files invalid',
        title: 'Selected memory store files need inspection',
        summary: 'The selected store failed format, marker, or integrity checks. Opening stopped without modifying your memory store, resetting, or rebuilding.',
        steps: [
          'Keep the existing folder, management records, and backups without overwriting or deleting them.',
          'Inspect the store and backups manually using the recovery guide before acting.'
        ]
      },
      journal_unsupported: {
        tone: 'danger',
        badge: 'Unsupported WAL',
        title: 'WAL journal mode cannot be recovered automatically',
        summary: 'This store uses SQLite WAL mode, which is unsupported for automatic recovery. Opening stopped without modifying your memory store or rebuilding it.',
        steps: [
          'Do not delete -wal or -shm files, as doing so can lose uncommitted data or corrupt the database.',
          'Keep the entire folder and backups untouched, ensure no other process has the database open, and inspect manually using the recovery guide.'
        ]
      },
      unavailable: {
        tone: 'warn',
        badge: 'Unavailable',
        title: 'Selected memory store cannot be found',
        summary: 'The selected path is unavailable—it may have been moved, renamed, removed, or be on an unmounted volume. Your selection is kept without modifying your memory store or creating an empty one.',
        steps: [
          'Verify the volume is mounted and the folder exists at the path shown below.',
          'Once accessible, click "Read-only recheck" or reopen the app.'
        ]
      },
      identity: {
        tone: 'danger',
        badge: 'Identity mismatch',
        title: 'Store identity does not match saved binding',
        summary: 'The store at this path does not match the bound identity. Opening stopped without modifying your memory store to avoid loading the wrong database.',
        steps: [
          'Check whether this path was replaced by another database or copy, and keep backups safe.',
          'Do not overwrite or recreate this folder until the store identity is confirmed.'
        ]
      },
      existing: {
        tone: 'warn',
        badge: 'Review required',
        title: 'Selected memory store needs review',
        summary: 'The selected store could not be opened safely. Your memory store was not modified and no replacement was created.',
        steps: [
          'Keep existing files and backups without deleting management records.',
          'Check volume/permissions or use the status code below to diagnose.'
        ]
      },
      transport: {
        tone: 'danger',
        badge: 'Check interrupted',
        title: 'Could not confirm memory store status',
        summary: 'Communication with the local check process failed. Stopped safely without modifying your memory store, retrying automatically, or creating a replacement.',
        steps: [
          'Keep existing files and backups without overwriting the folder.',
          'Close and reopen the app, or diagnose using the status code below.'
        ]
      },
      ready: {
        tone: 'ok',
        badge: 'Verified',
        title: 'Memory store is ready',
        summary: 'Read-only verification succeeded. Opening the main window.',
        steps: []
      }
    }
  }
};

function readLanguage() {
  try {
    const saved = globalThis.localStorage?.getItem('cosmos-language');
    return saved === 'en' ? 'en' : 'zh-TW';
  } catch {
    return 'zh-TW';
  }
}

function saveLanguage(lang) {
  try {
    globalThis.localStorage?.setItem('cosmos-language', lang);
  } catch {}
}

function safeCode(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim();
  if (!cleaned) return '';
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(cleaned) ? cleaned : 'UNKNOWN_ERROR_CODE';
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = String(value ?? '');
}

let language = readLanguage();
let selected = false;
let storeSelected = false;
let busy = false;
let blocked = false;
let launching = false;
let statusLoaded = false;
let recoveryUnknown = false;
let transportFailed = false;
let rechecking = false;
let currentReason = '';
let currentCode = '';
let currentLocation = '';
let pendingLocation = '';
let canRecheck = false;
let canRecover = false;
let statusNotice = null;
let pollTimer = null;
let stateEpoch = 0;

function t() {
  return COPY[language] || COPY['zh-TW'];
}

function clearPoll() {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function schedulePoll(epoch) {
  clearPoll();
  if (currentReason !== 'checking' || launching || transportFailed || recoveryUnknown) return;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void pollStatus(epoch);
  }, 500);
}

async function request(value) {
  try {
    const res = await window.firstUse.request(value);
    if (!res || typeof res !== 'object' || Array.isArray(res)) {
      return { ok: false, code: 'RESULT_UNKNOWN_DO_NOT_RETRY', _transportError: true };
    }
    return res;
  } catch {
    return { ok: false, code: 'RESULT_UNKNOWN_DO_NOT_RETRY', _transportError: true };
  }
}

function controls() {
  const locked = busy || blocked || launching || !statusLoaded;
  const pickBtn = $('pick');
  const createBtn = $('create');
  const approvalBox = $('approval');
  const projectInput = $('project');
  if (pickBtn) pickBtn.disabled = locked;
  if (createBtn) {
    createBtn.disabled = locked || !selected || !approvalBox?.checked || !String(projectInput?.value || '').trim();
  }
  const recheckBtn = $('recheck');
  if (recheckBtn) {
    recheckBtn.disabled = busy || launching || recoveryUnknown || transportFailed || currentReason === 'checking' || !canRecheck;
  }
  const pendingApproval = $('pending-approval');
  const inspectBtn = $('inspect-pending');
  if (pendingApproval) pendingApproval.disabled = busy || launching || !pendingLocation;
  if (inspectBtn) inspectBtn.disabled = busy || launching || !pendingLocation || !pendingApproval?.checked;
  recoveryControls();
}

function recoveryControls() {
  const recoveryApproval = $('recover-approval');
  const recoverButton = $('recover');
  const unavailable = statusLoaded && !canRecover;
  if (recoveryApproval) {
    recoveryApproval.disabled = busy || launching || recoveryUnknown || transportFailed || currentReason === 'checking' || unavailable;
  }
  if (recoverButton) {
    recoverButton.disabled = busy || launching || recoveryUnknown || transportFailed || currentReason === 'checking' || unavailable || !recoveryApproval?.checked;
  }
}

function renderStatusMessage() {
  const statusEl = $('status');
  if (!statusEl) return;
  if (!statusNotice) {
    statusEl.textContent = '';
    return;
  }
  const copy = t();
  const base = copy[statusNotice.key] || '';
  const code = safeCode(statusNotice.code);
  statusEl.textContent = code ? `${base}\n${code}` : base;
}

function renderExistingPanel() {
  const copy = t();
  const existingPanel = $('existing-store');
  const showExisting = Boolean(currentReason) && !pendingLocation;
  if (existingPanel) existingPanel.hidden = !showExisting;
  if (!showExisting) return;

  const activeReason = rechecking
    ? 'checking'
    : (currentCode === 'USER_STORE_JOURNAL_UNSUPPORTED' && copy.reasons.journal_unsupported
      ? 'journal_unsupported'
      : (copy.reasons[currentReason] ? currentReason : 'existing'));
  const info = copy.reasons[activeReason] || copy.reasons.existing;

  const badge = $('existing-badge');
  if (badge) {
    badge.textContent = info.badge;
    if (badge.dataset) badge.dataset.tone = info.tone;
  }
  setText('existing-title', info.title);
  setText('existing-summary', info.summary);

  const stepsEl = $('existing-steps');
  if (stepsEl) {
    stepsEl.replaceChildren();
    for (const step of info.steps) {
      const li = document.createElement('li');
      li.textContent = step;
      stepsEl.append(li);
    }
  }

  const locWrap = $('existing-location-wrap');
  const locCode = $('existing-location');
  if (locWrap) locWrap.hidden = !currentLocation;
  if (locCode) locCode.textContent = currentLocation || '';

  const codeWrap = $('existing-code-wrap');
  const codeEl = $('existing-code');
  const displayedCode = safeCode(currentCode);
  if (codeWrap) codeWrap.hidden = !displayedCode;
  if (codeEl) codeEl.textContent = displayedCode;

  const recheckArea = $('recheck-area');
  const showRecheck = canRecheck && !recoveryUnknown && !transportFailed && !launching && currentReason !== 'checking';
  if (recheckArea) recheckArea.hidden = !showRecheck;
  const recheckBtn = $('recheck');
  if (recheckBtn) recheckBtn.textContent = rechecking ? copy.recheckBusyBtn : copy.recheckBtn;
  setText('recheck-note', copy.recheckNote);
}

function render() {
  const copy = t();
  const existingView = Boolean(currentReason) && !pendingLocation;
  if (document.documentElement) {
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-Hant';
  }
  document.title = existingView ? copy.docTitleExisting : copy.docTitle;

  setText('brand-badge', copy.brandBadge);
  setText('language', copy.langSwitch);
  setText('page-title', existingView ? copy.pageTitleExisting : copy.pageTitle);
  setText('page-intro', existingView ? copy.pageIntroExisting : copy.pageIntro);
  setText('page-notice', copy.pageNotice);
  setText('step1-title', copy.step1Title);
  setText('pick', copy.pickBtn);
  setText('step2-title', copy.step2Title);
  setText('project-label', copy.projectLabel);
  const projectInput = $('project');
  if (projectInput && 'placeholder' in projectInput) projectInput.placeholder = copy.projectPlaceholder;
  setText('approval-text', copy.approvalText);
  setText('create', copy.createBtn);
  setText('existing-location-label', copy.existingLocationLabel);
  setText('existing-code-label', copy.existingCodeLabel);
  setText('pending-title', copy.pendingTitle);
  setText('pending-intro', copy.pendingIntro);
  setText('pending-location-label', copy.pendingLocationLabel);
  setText('pending-approval-text', copy.pendingApprovalText);
  setText('inspect-pending', copy.inspectPendingBtn);
  setText('recovery-title', copy.recoveryTitle);
  setText('recovery-intro', copy.recoveryIntro);
  setText('recover-approval-text', copy.recoverApprovalText);
  setText('recover', copy.recoverBtn);

  const locationEl = $('location');
  if (locationEl) {
    locationEl.textContent = currentLocation || copy.locationPlaceholder;
  }

  const createFlow = $('create-flow');
  if (createFlow) {
    createFlow.hidden = !statusLoaded || blocked || storeSelected || Boolean(pendingLocation);
  }

  const pendingPanel = $('pending-setup');
  if (pendingPanel) pendingPanel.hidden = !pendingLocation;
  const pendingLocWrap = $('pending-location-wrap');
  const pendingLocEl = $('pending-location');
  if (pendingLocWrap) pendingLocWrap.hidden = !pendingLocation;
  if (pendingLocEl) pendingLocEl.textContent = pendingLocation || '';

  const recoveryPanel = $('recovery');
  if (recoveryPanel) {
    const showRecovery = !launching && !transportFailed && currentReason !== 'checking' && (canRecover || recoveryUnknown);
    recoveryPanel.hidden = !showRecovery;
  }

  renderExistingPanel();
  renderStatusMessage();
  controls();
}

function clearRecoveryApproval() {
  if ($('recover-approval')) $('recover-approval').checked = false;
}

function applyStatus(r, { fromRecheck = false } = {}) {
  const prevReason = currentReason;
  const prevCode = currentCode;
  const prevLocation = currentLocation;
  const hadLoaded = statusLoaded;
  clearPoll();
  statusLoaded = true;
  rechecking = false;

  if (!r || typeof r !== 'object' || r._transportError === true) {
    blocked = true;
    transportFailed = true;
    canRecheck = false;
    canRecover = false;
    pendingLocation = '';
    currentReason = 'transport';
    currentCode = safeCode(r?.code || 'RESULT_UNKNOWN_DO_NOT_RETRY');
    statusNotice = { key: fromRecheck ? 'recheckTransportFailed' : 'statusTransportFailed', code: currentCode };
    clearRecoveryApproval();
    render();
    return;
  }

  if (r.ok === true && r.code === 'USER_STORE_READY') {
    launching = true;
    blocked = true;
    storeSelected = true;
    transportFailed = false;
    canRecheck = false;
    canRecover = false;
    pendingLocation = '';
    currentReason = 'ready';
    currentCode = '';
    statusNotice = { key: 'readyLaunching', code: '' };
    clearRecoveryApproval();
    render();
    return;
  }

  if (fromRecheck && r.ok === false) {
    blocked = true;
    storeSelected = true;
    transportFailed = false;
    if (typeof r.location === 'string' && r.location) currentLocation = r.location;
    const rawReason = typeof r.reason === 'string' && KNOWN_REASONS.has(r.reason) ? r.reason : '';
    if (rawReason) {
      currentReason = rawReason;
      canRecheck = !recoveryUnknown && rawReason !== 'checking' && r.can_recheck === true;
      canRecover = !recoveryUnknown && rawReason !== 'checking' && r.can_recover === true;
    } else if (r.code === 'BUSY') {
      currentReason = 'busy';
      if (typeof r.can_recheck === 'boolean') canRecheck = !recoveryUnknown && r.can_recheck;
      if (typeof r.can_recover === 'boolean') canRecover = !recoveryUnknown && r.can_recover;
    } else {
      currentReason = 'existing';
      canRecheck = !recoveryUnknown && r.can_recheck === true;
      canRecover = !recoveryUnknown && r.can_recover === true;
    }
    clearRecoveryApproval();
    currentCode = safeCode(r.code);
    statusNotice = currentReason === 'checking'
      ? { key: 'checkingStatus', code: '' }
      : { key: 'recheckUpdated', code: currentCode };
    if (currentReason === 'checking') schedulePoll(stateEpoch);
    render();
    return;
  }

  if (r.ok === false) {
    const structuredExisting = r.selected === true || (typeof r.reason === 'string' && KNOWN_REASONS.has(r.reason));
    if (!structuredExisting) {
      blocked = true;
      transportFailed = true;
      canRecheck = false;
      canRecover = false;
      pendingLocation = '';
      currentReason = 'transport';
      currentCode = safeCode(r.code || 'RESULT_UNKNOWN_DO_NOT_RETRY');
      statusNotice = { key: 'statusTransportFailed', code: currentCode };
      clearRecoveryApproval();
      render();
      return;
    }
  }

  transportFailed = false;
  if (typeof r.location === 'string' && r.location) currentLocation = r.location;
  pendingLocation = typeof r.pending_location === 'string' && r.pending_location ? r.pending_location : '';
  storeSelected = r.selected === true;
  blocked = r.blocked === true || storeSelected || Boolean(pendingLocation);

  if (blocked) {
    if (pendingLocation && !storeSelected) {
      currentReason = '';
      currentCode = safeCode(r.code);
      canRecheck = false;
      canRecover = !recoveryUnknown && r.can_recover === true;
      statusNotice = { key: 'pendingSummary', code: '' };
    } else {
      storeSelected = true;
      const reason = typeof r.reason === 'string' && KNOWN_REASONS.has(r.reason)
        ? r.reason
        : (r.can_recover === true ? 'recovery' : 'existing');
      currentReason = reason;
      currentCode = safeCode(r.code);
      canRecheck = !recoveryUnknown && reason !== 'checking' && r.can_recheck === true;
      canRecover = !recoveryUnknown && reason !== 'checking' && r.can_recover === true;
      statusNotice = reason === 'checking' ? { key: 'checkingStatus', code: '' } : null;
      if (reason === 'checking') schedulePoll(stateEpoch);
    }
  } else {
    currentReason = '';
    currentCode = '';
    canRecheck = false;
    canRecover = false;
  }
  if (!canRecover || (hadLoaded && (prevReason !== currentReason || prevCode !== currentCode || prevLocation !== currentLocation))) {
    clearRecoveryApproval();
  }
  render();
}

async function pollStatus(expectedEpoch) {
  if (expectedEpoch !== stateEpoch || busy || launching || transportFailed || recoveryUnknown || currentReason !== 'checking') {
    return;
  }
  const r = await request({ action: 'status' });
  if (expectedEpoch !== stateEpoch || busy || launching) return;
  applyStatus(r, { fromRecheck: false });
}

const langButton = $('language');
if (langButton) {
  langButton.onclick = () => {
    language = language === 'zh-TW' ? 'en' : 'zh-TW';
    saveLanguage(language);
    render();
  };
}

const pickButton = $('pick');
if (pickButton) {
  pickButton.onclick = async () => {
    if (busy || blocked || launching || !statusLoaded) return;
    busy = true;
    controls();
    try {
      const r = await request({ action: 'pick' });
      if (r.ok && r.location) {
        selected = !r.exists;
        if ($('approval')) $('approval').checked = false;
        currentLocation = r.location;
        statusNotice = r.exists ? { key: 'locationExists', code: '' } : null;
      }
    } finally {
      busy = false;
      render();
    }
  };
}

if ($('project')) $('project').oninput = controls;
if ($('approval')) $('approval').onchange = controls;

const createButton = $('create');
if (createButton) {
  createButton.onclick = async () => {
    if (busy || blocked || launching || !statusLoaded || !selected || !$('approval')?.checked || !String($('project')?.value || '').trim()) {
      return;
    }
    busy = true;
    statusNotice = { key: 'creating', code: '' };
    render();
    try {
      const r = await request({
        action: 'create',
        project: $('project').value,
        approved: $('approval').checked
      });
      if (!r.ok) {
        if (r.write_outcome === 'NOT_WRITTEN') {
          statusNotice = { key: 'createNotWritten', code: r.code };
        } else {
          blocked = true;
          pendingLocation = currentLocation || 'pending';
          statusNotice = { key: 'createStopped', code: r.code };
        }
      } else {
        launching = true;
        statusNotice = { key: 'readyLaunching', code: '' };
      }
    } finally {
      busy = false;
      render();
    }
  };
}

const recheckButton = $('recheck');
if (recheckButton) {
  recheckButton.onclick = async () => {
    if (busy || launching || recoveryUnknown || transportFailed || currentReason === 'checking' || !canRecheck) {
      return;
    }
    stateEpoch++;
    const epoch = stateEpoch;
    clearPoll();
    clearRecoveryApproval();
    busy = true;
    rechecking = true;
    statusNotice = { key: 'recheckRunning', code: '' };
    render();
    try {
      const r = await request({ action: 'recheck' });
      if (epoch !== stateEpoch) return;
      applyStatus(r, { fromRecheck: true });
    } finally {
      if (epoch === stateEpoch) {
        busy = false;
        rechecking = false;
        render();
      }
    }
  };
}

const recoveryApproval = $('recover-approval');
const recoverButton = $('recover');
if (recoveryApproval) recoveryApproval.onchange = recoveryControls;
if (recoverButton) {
  recoverButton.onclick = async () => {
    if (busy || launching || recoveryUnknown || transportFailed || currentReason === 'checking' || (statusLoaded && !canRecover) || !recoveryApproval?.checked) {
      return;
    }
    stateEpoch++;
    clearPoll();
    busy = true;
    recoveryControls();
    try {
      const r = await request({ action: 'recover', approved: true });
      recoveryUnknown = r.write_outcome === 'UNKNOWN' || r.code === 'RESULT_UNKNOWN_DO_NOT_RETRY' || r._transportError === true;
      if (recoveryUnknown) {
        canRecheck = false;
        canRecover = false;
      } else if (r.ok) {
        launching = true;
      } else {
        if (typeof r.reason === 'string' && KNOWN_REASONS.has(r.reason)) currentReason = r.reason;
        if (typeof r.code === 'string' && r.code) currentCode = safeCode(r.code);
        if (typeof r.can_recheck === 'boolean') canRecheck = r.can_recheck;
        if (typeof r.can_recover === 'boolean') canRecover = r.can_recover;
      }
      statusNotice = r.ok
        ? { key: 'recoverOk', code: '' }
        : { key: recoveryUnknown ? 'recoverUnknown' : 'recoverStopped', code: r.code };
    } finally {
      busy = false;
      if (recoveryApproval) recoveryApproval.checked = false;
      render();
    }
  };
}

const pendingApproval = $('pending-approval');
const inspectPendingButton = $('inspect-pending');
if (pendingApproval) pendingApproval.onchange = controls;
if (inspectPendingButton) {
  inspectPendingButton.onclick = async () => {
    if (busy || launching || !pendingLocation || !pendingApproval?.checked) return;
    stateEpoch++;
    clearPoll();
    busy = true;
    controls();
    try {
      const r = await request({ action: 'inspect_pending', approved: pendingApproval.checked });
      if (r.ok) {
        launching = true;
        statusNotice = { key: 'pendingOk', code: '' };
      } else {
        statusNotice = { key: 'pendingNotReady', code: r.code };
      }
    } finally {
      busy = false;
      render();
    }
  };
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', clearPoll);
  window.addEventListener('pagehide', clearPoll);
}

render();
const initialEpoch = ++stateEpoch;
request({ action: 'status' }).then(r => {
  if (initialEpoch !== stateEpoch) return;
  applyStatus(r, { fromRecheck: false });
});
