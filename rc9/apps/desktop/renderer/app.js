import { Universe, storedLink, versionComponent } from './universe.js';
import { Workbench } from './workbench.js';
import { MemoryCenter } from './memory_center.js';
import { MemoryOrganizer } from './organizer.js';
import { ClientSetup } from './client_setup.js';
import { ManagementJourney } from './manage_journey.js';
import { ViewModes, RecallHandoffController, buildVersionDiffModel, renderVersionDiff } from './view_modes.js';
import { attachWebGLUniverse } from './universe_webgl.js';
import { parseNaturalCommand } from './natural_commands.js';
import { mountUserSettings, startupProject } from './user_settings.js';
import { RecoveryGuidance, applyGlobalBusy } from './recovery_guidance.js';

const TEXT={
 'zh-TW':{
  tagline:'讓記憶跟隨使用者，而不是跟隨模型',localBadge:'local.12 · 隔離開發庫',refresh:'重新讀取',safetyRibbon:'本機保存 · 由你選擇整理方式與分析範圍 · 保存狀態不代表內容已核實',projectEyebrow:'與你的工作接續',projectName:'我的記憶',projectIntro:'保存你的知識與進度，讓已連接的 AI 接續使用。每筆記憶都保留來源。',scope:'記憶範圍',scopeLabel:'本機 · 所有已匯入專案 · 已保存記憶',scopeBoundary:'顯示共用資料庫中的草稿與已確認記憶；不會掃描其他聊天或檔案。',sharedMemory:'你的 AI，共用一份記憶',lastRefresh:'最後刷新',refreshWaiting:'有變更，等待目前操作完成後刷新',refreshCurrent:'已讀取共用記憶',refreshStale:'刷新受阻，顯示上次資料',refreshReading:'正在讀取共用記憶…',notRead:'尚未讀取',
  addTitle:'新增記憶',saveMeaning:'填寫內容與來源，預覽後保存為「待核對」草稿。儲存後就會出現在清單與星圖。',titleLabel:'標題',contentLabel:'記憶內容',sourceLabel:'來源',sourcePlaceholder:'檔案路徑、網址，或你提供的來源說明',previewDraft:'預覽並保存',visibleMemories:'目前清單',searchPlaceholder:'搜尋我的記憶',searchScope:'比對目前載入記憶的 ID、標題、內容與來源；不是語意搜尋。時間軸與文字檢視保留完整快照。',searchEmpty:'目前載入的記憶沒有符合項目。可更換或清除關鍵字。',listNoMatches:'目前沒有符合的記憶。',listNoMemories:'目前沒有已保存記憶。',
  draftsHeading:'待核對草稿',draftsScope:'這些記憶已保存，也顯示在星圖中。確認保存仍不等於來源或內容已證明為真。',draftsEmpty:'目前沒有待核對草稿。',selectedDraft:'已選取的待核對草稿',draftBoundary:'請核對內容與來源，再決定是否將這筆草稿標示為已確認保存。',previewConfirm:'預覽確認保存',draftLabel:'已保存・待核對',confirmedLabel:'已確認保存',unassessed:'內容尚未核實',
  universeTab:'宇宙',timelineTab:'時間軸',contextTab:'文字檢視',liveSource:'來自共用本機資料庫',universeHeading:'每顆星，都有來源',layoutMeaning:'3D 位置是示意布局，不代表高維語意距離。箭頭顯示已保存的有向關係。',statusLegend:'琥珀色：已保存待核對 · 淡紫色：已確認保存',emptyHeading:'從一筆有來源的記憶開始',emptyIntro:'新增或明確選取檔案匯入後，這裡會顯示實際保存的記憶。',resetCamera:'重置視角',reduceMotion:'降低動畫',canvasHint:'拖曳旋轉 · 滾輪縮放 · 點來源群組展開 · 選星體看記憶',sameSnapshot:'與星圖相同的快照',timelineHeading:'記憶的時間',timelineMeaning:'顯示資料列的建立與最後修改時間；這不是完整的歷史事件稽核。',contextHeading:'目前保存的記憶文字',contextMeaning:'保留來源與版本的本機檢視，不會自動送入模型。',contextSafety:'Draft 表示已保存待核對，Confirmed 表示已確認保存；兩者都不自動等於 Supported。內容維持 Unassessed，不能作為自動作答授權。',inspectContext:'展開記憶檢視文字',snapshot:'目前快照',reader:'本機讀取',budget:'字元預算',completeness:'交付完整性',evidence:'證據狀態',noRecord:'尚無資料',
  inspectorEyebrow:'記憶細節與來源',selectHeading:'選一顆星，追溯它的來源',selectIntro:'也可以從左側清單或時間軸選擇。',selectedMemory:'這筆記憶',memoryId:'Memory ID',rowVersion:'目前資料列指紋（SHA-256）',createdAt:'建立時間',updatedAt:'最後修改時間',sourceVersion:'關係指紋（SHA-256）',focusStar:'定位星體',focused:'已定位所選記憶。',focusedSearchCleared:'已清除排除此記憶的搜尋條件，並定位星體。',
  saveRevision:'另存新版',revisionMeaning:'修改會另存為新的草稿，保留前版。確認與建立取代關係各自批准。',revisionParent:'新版草稿的原記憶',clearRevision:'清除新版關聯準備',revisionPrepared:'已預填新版草稿。修改內容或來源後預覽保存；前版仍保留。',revisionCleared:'已清除新版關聯準備，表單內容保留。',revisionFrom:'新版來源（尚未建立取代關係）',relationPrepared:'已預填新 → 舊，仍須另行預覽並批准 supersedes。此提示只保留於本次工作階段。',relationsTitle:'已保存的版本關係',relationsMeaning:'前版與後版依已保存的 supersedes 顯示。指紋不是完整版本歷史，關係不代表內容已核實。',previousVersion:'前版：這筆記憶取代它',nextVersion:'後版：它取代這筆記憶',relateTitle:'新版取代前版',relateMeaning:'選擇兩筆已確認保存的記憶，預覽新 → 舊的 supersedes。前版仍保留。',newDecision:'新版（箭頭起點）',oldDecision:'前版（箭頭終點）',previewRelation:'預覽取代關係',chooseTwo:'請選擇兩個不同的已確認 Memory ID。',noRelations:'本專案尚無連到這筆記憶的關聯。',noTimeline:'目前沒有時間事件。',createdEvent:'建立記憶',updatedEvent:'最後修改',relationEvent:'建立有向關係',legacyMarker:'原資料保留了合成示範標記；匯入不會將它核實為真人資訊。',
  deleteMemory:'刪除這筆記憶',deleteTitle:'刪除這筆記憶？',deleteNote:'沒有垃圾桶或復原功能。這次會刪除所列 Memory ID 的記憶及相關連線，請核對後單獨確認。',deleted:'這筆記憶及相關連線已刪除。',
  importHeading:'匯入記憶',importMeaning:'只讀取你明確選取的來源。先核對檔名、大小、指紋與筆數，再批准匯入為待核對草稿。',importFiles:'選取文字檔匯入',importExisting:'匯入記憶資料庫',existingMeaning:'由你選取 SQLite 記憶資料庫。核對來源、範圍與筆數後才匯入。',importFilesTitle:'確認匯入所選文字檔',importExistingTitle:'確認匯入所選記憶資料庫',importNote:'只匯入這次明確選取及預覽的來源，保存為本機草稿；不代表內容已核實。',files:'來源檔案',records_count:'記憶筆數',source_name:'來源',scope:'範圍',fileName:'檔名',bytes:'位元組',characters:'字元',sha256:'SHA-256',imported:'所選來源已匯入本機記憶。',importFailed:'匯入未完成，請查看原因碼；不會以示範資料代替。',featureUnavailable:'此功能尚未接好；目前沒有執行匯入。',sourceNotSelected:'尚未選取來源，沒有執行匯入。',
  autoHeading:'指定資料夾自動匯入',autoMeaning:'先由你選取資料夾，再明確啟用。只檢查此資料夾內受支援的文字檔，不會任意掃描電腦。',autoPick:'選擇資料夾',autoEnable:'啟用自動匯入',autoDisable:'停用自動匯入',autoRefresh:'更新匯入狀態',autoEnableTitle:'啟用指定資料夾自動匯入？',autoNote:'啟用後由本機匯入器檢查指定資料夾，新增內容保存為待核對草稿。可隨時停用。',folder:'資料夾',noFolder:'尚未選擇資料夾',autoEnabled:'自動匯入已啟用',autoDisabled:'自動匯入已停用',autoUnknown:'尚未取得自動匯入狀態',autoUnavailable:'自動匯入尚未接好',folderSelected:'資料夾已選取，尚未啟用自動匯入。',
  capabilityBoundary:'本機保存與權限',capabilityText:'記憶保存在與 Codex Skill 共用的本機資料庫。',coreCapability:'App：查看、保存新版本、刪除與明確選取來源匯入。',skillCapability:'Skill：讀寫同一份已授權的專案記憶。',modelCapability:'不自動送入模型、不連線傳送、不自動作答。',permissionsOff:'五項模型／發布權限保持關閉。記憶保存不會將內容升級為 Supported。',
  reviewOperation:'核對這次操作',approvalBoundary:'請核對上方內容。這次只批准所列本機操作，不批准送往模型或網路。',approvalCheck:'我已核對上方內容，並同意執行這一項本機操作。',cancel:'取消',executeOperation:'確認執行',addTitleDialog:'保存這筆記憶',confirmTitle:'確認這筆記憶的保存狀態',relateTitleDialog:'建立新 → 舊的 supersedes',addNote:'保存為本機待核對草稿，保存後即可查看，不會自動確認內容為真。',confirmNote:'Confirmed 表示已確認保存；來源與內容仍須另行核對。',relateNote:'只保存所選方向，保留前版；不會因此核實內容。',sourceChanged:'共用記憶已變更。請取消這次預覽，等待刷新後重新開啟；未執行寫入。',
  ready:'本機記憶準備就緒。',loading:'正在讀取共用記憶…',busy:'正在執行你已確認的本機操作…',savedDraft:'記憶已保存為待核對草稿，可直接查看。',confirmed:'這筆記憶已確認保存。',related:'記憶關聯已保存。',refreshed:'已重新讀取共用記憶。',cancelled:'已取消，沒有執行這次操作。',failed:'操作已停止，請查看原因碼。',bridgeMissing:'本機連線尚未接好，請由 Cosmos Memory App 啟動。',readerNotRun:'尚未讀取',readerRead:'已讀取共用資料',missing:'共用記憶資料庫無法讀取；未建立替代資料庫。',unknown:'未知',apiError:'本機操作無法完成，請查看原因碼。',writeUnknown:'寫入結果無法確定，可能已保存；請重新讀取後人工核對，不要直接重送。',writeStopped:'已停止後續寫入，仍可唯讀核對共用記憶。',staleWarning:'刷新未完成，目前顯示上次取得的資料。',readerStale:'上次快照・刷新受阻',writeSavedReadBlocked:'操作已保存，但重新讀取受阻；目前畫面尚未更新。',action:'操作',memory_id:'Memory ID',from_id:'新版 ID',to_id:'前版 ID',privacy:'隱私',status:'保存狀態',title:'標題',content:'內容',source:'來源',galaxy:'星系',relation:'關係',permissions:'模型權限',selectedDestination:'共用本機記憶資料庫'
 },
 en:{
  tagline:'Your memories. Across models. Through time.',localBadge:'local.12 · Isolated development store',refresh:'Refresh',safetyRibbon:'Saved locally · Choose your organizer and scope · Storage status does not verify content',projectEyebrow:'Continue your work',projectName:'My memories',projectIntro:'Keep your knowledge and progress for connected AI to continue. Every memory retains its source.',scope:'Memory scope',scopeLabel:'Local · all imported projects · saved memories',scopeBoundary:'Drafts and confirmed memories from the shared database. Other chats and files are not scanned.',sharedMemory:'Shared memory for your AI',lastRefresh:'Last refresh',refreshWaiting:'Changes detected; waiting for the current operation',refreshCurrent:'Shared memories loaded',refreshStale:'Refresh blocked; showing previous data',refreshReading:'Reading shared memories…',notRead:'Not read yet',
  addTitle:'Add a memory',saveMeaning:'Enter content and a source, review once, then save as a draft awaiting review. Saved drafts appear in the list and universe.',titleLabel:'Title',contentLabel:'Memory content',sourceLabel:'Source',sourcePlaceholder:'File path, URL, or your source description',previewDraft:'Review and save',visibleMemories:'Current list',searchPlaceholder:'Search my memories',searchScope:'Matches IDs, titles, content and sources in loaded memories; not semantic search. Timeline and text view retain the full Snapshot.',searchEmpty:'No matches in loaded memories. Change or clear the query.',listNoMatches:'No matching memories.',listNoMemories:'No saved memories yet.',
  draftsHeading:'Drafts awaiting review',draftsScope:'These memories are saved and visible in the universe. Confirmation still does not establish that their source or content is true.',draftsEmpty:'No drafts awaiting review.',selectedDraft:'Selected saved draft',draftBoundary:'Review the content and source before marking this draft as confirmed for storage.',previewConfirm:'Review confirmation',draftLabel:'Saved · awaiting review',confirmedLabel:'Confirmed for storage',unassessed:'Content unassessed',
  universeTab:'Universe',timelineTab:'Timeline',contextTab:'Text view',liveSource:'From the shared local database',universeHeading:'Every star has a source',layoutMeaning:'3D positions are illustrative, not high-dimensional semantic distances. Arrows represent stored directed relations.',statusLegend:'Amber: saved draft · Lavender: confirmed for storage',emptyHeading:'Start with a sourced memory',emptyIntro:'Add a memory or explicitly select a source to import. This view displays actual saved records.',resetCamera:'Reset view',reduceMotion:'Reduce motion',canvasHint:'Drag to rotate · Scroll to zoom · Select a memory · Arrow keys to rotate',sameSnapshot:'Same Snapshot as the universe',timelineHeading:'Memory through time',timelineMeaning:'Current rows provide creation and last-update times. This is not a complete immutable event audit.',contextHeading:'Saved memory text',contextMeaning:'A local inspection view with sources and versions. It is not automatically sent to a model.',contextSafety:'Draft means saved awaiting review; Confirmed means confirmed for storage. Neither automatically means Supported. Content remains Unassessed and does not authorize automatic answers.',inspectContext:'Inspect memory text',snapshot:'Current Snapshot',reader:'Local reader',budget:'Character budget',completeness:'Delivery completeness',evidence:'Evidence state',noRecord:'No data yet',
  inspectorEyebrow:'Memory details and provenance',selectHeading:'Choose a star. Follow its source.',selectIntro:'You can also select from the list or timeline.',selectedMemory:'Selected memory',memoryId:'Memory ID',rowVersion:'Current row fingerprint (SHA-256)',createdAt:'Created',updatedAt:'Last updated',sourceVersion:'Link fingerprint (SHA-256)',focusStar:'Locate star',focused:'Located the selected memory.',focusedSearchCleared:'Cleared the query that excluded this memory and located its star.',
  saveRevision:'Save a new version',revisionMeaning:'Changes are saved as a new draft while the previous version remains. Confirmation and supersedes require separate approval.',revisionParent:'Original memory for this draft',clearRevision:'Clear version-link preparation',revisionPrepared:'New draft prefilled. Edit its content or source, then review and save; the previous version remains.',revisionCleared:'Version-link preparation cleared. Form content remains.',revisionFrom:'Original memory (no supersedes link created)',relationPrepared:'New → old is prefilled. Review and approve supersedes separately. This hint lasts for this session only.',relationsTitle:'Stored version links',relationsMeaning:'Previous and next versions follow stored supersedes links. Fingerprints are not a complete version history; links do not verify content.',previousVersion:'Previous: this memory supersedes it',nextVersion:'Next: it supersedes this memory',relateTitle:'A new version replaces a previous one',relateMeaning:'Choose two confirmed memories and review supersedes from new → old. The previous memory remains.',newDecision:'New version (arrow starts here)',oldDecision:'Previous version (arrow ends here)',previewRelation:'Review supersedes link',chooseTwo:'Choose two different confirmed Memory IDs.',noRelations:'No saved links to this memory in this project.',noTimeline:'No timeline events yet.',createdEvent:'Memory created',updatedEvent:'Last update',relationEvent:'Directed link created',legacyMarker:'The original data retains a synthetic-demo marker. Import does not verify it as information about real people.',
  deleteMemory:'Delete this memory',deleteTitle:'Delete this memory?',deleteNote:'There is no Trash or undo. This deletes the listed Memory ID and its related links. Review it and confirm this deletion separately.',deleted:'The memory and its related links were deleted.',
  importHeading:'Import memories',importMeaning:'Only sources you explicitly select are read. Review filenames, sizes, fingerprints and record counts before importing as drafts.',importFiles:'Choose text files to import',importExisting:'Import a memory database',existingMeaning:'Select a SQLite memory database, then review its source, scope and record count.',importFilesTitle:'Confirm import of selected text files',importExistingTitle:'Confirm import of the selected database',importNote:'Imports only the sources selected and reviewed for this operation as local drafts. It does not verify their content.',files:'Source files',records_count:'Memory count',source_name:'Source',scope:'Scope',fileName:'Filename',bytes:'Bytes',characters:'Characters',sha256:'SHA-256',imported:'Selected sources were imported into local memory.',importFailed:'Import did not complete. See the reason code; demonstration data is never substituted.',featureUnavailable:'This feature is not connected yet. No import was performed.',sourceNotSelected:'No source selected. No import was performed.',
  autoHeading:'Import from a chosen folder',autoMeaning:'Choose a folder, then explicitly enable automatic import. Only supported text files in that folder are checked; the computer is not scanned.',autoPick:'Choose a folder',autoEnable:'Enable automatic import',autoDisable:'Disable automatic import',autoRefresh:'Refresh import status',autoEnableTitle:'Enable automatic import for this folder?',autoNote:'The local importer will check the chosen folder and save new content as drafts awaiting review. You can disable it at any time.',folder:'Folder',noFolder:'No folder selected',autoEnabled:'Automatic import enabled',autoDisabled:'Automatic import disabled',autoUnknown:'Import status has not been read',autoUnavailable:'Automatic import is not connected yet',folderSelected:'Folder selected. Automatic import is not enabled yet.',
  capabilityBoundary:'Local storage and permissions',capabilityText:'Memories are stored in the local database shared with your Codex Skill.',coreCapability:'App: inspect, save new versions, delete, and import explicitly selected sources.',skillCapability:'Skill: reads and writes the same authorized project memories.',modelCapability:'No automatic model use, network transfer or answers.',permissionsOff:'All five model/release permissions remain off. Storage does not upgrade content to Supported.',
  reviewOperation:'Review this operation',approvalBoundary:'Review the content shown. This approves the listed local operation, not model use or network transfer.',approvalCheck:'I reviewed the content above and approve this single local operation.',cancel:'Cancel',executeOperation:'Confirm operation',addTitleDialog:'Save this memory',confirmTitle:'Confirm the storage status',relateTitleDialog:'Store supersedes from new → old',addNote:'Save locally as a draft awaiting review. It becomes visible immediately without asserting that its content is true.',confirmNote:'Confirmed means confirmed for storage. Source and content still require review.',relateNote:'Store only the selected direction and preserve the previous version. Content is not thereby verified.',sourceChanged:'Shared memories changed. Cancel this preview, wait for refresh, then review again. No write was executed.',
  ready:'Local memories ready.',loading:'Reading shared memories…',busy:'Executing your approved local operation…',savedDraft:'Memory saved as a draft awaiting review. It is available to inspect now.',confirmed:'Memory confirmed for storage.',related:'Link saved.',refreshed:'Shared memories refreshed.',cancelled:'Cancelled. This operation was not executed.',failed:'Operation stopped. See the reason code.',bridgeMissing:'The local connection is not ready. Launch the Cosmos Memory App.',readerNotRun:'Not read yet',readerRead:'Shared data loaded',missing:'The shared memory database could not be read. No replacement database was created.',unknown:'Unknown',apiError:'The local operation could not complete. See the reason code.',writeUnknown:'The write outcome is unknown and may already be saved. Refresh and inspect manually; do not resend directly.',writeStopped:'Further writes are stopped. Read-only inspection remains available.',staleWarning:'Refresh did not complete. Showing the previous data.',readerStale:'Previous Snapshot · refresh blocked',writeSavedReadBlocked:'The operation was saved, but refresh was blocked. The view is not current.',action:'Operation',memory_id:'Memory ID',from_id:'New version ID',to_id:'Previous version ID',privacy:'Privacy',status:'Storage status',title:'Title',content:'Content',source:'Source',galaxy:'Galaxy',relation:'Relation',permissions:'Model permissions',selectedDestination:'Shared local memory database'
 }
};
Object.assign(TEXT['zh-TW'],{importProject:'匯入到專案（留空依匯出檔／來源分組）',importFormats:'支援 Markdown／TXT、Codex JSONL 與 ChatGPT 對話匯出 JSON。長文分段保存；只匯入可讀對話正文，不讀工具或推理事件，也不會自動取得未提供的雲端聊天／隱藏記憶。',projectLabel:'所屬專案',projectFilter:'篩選專案',allProjects:'全部專案',importNote:'將選定內容保存為本機私有草稿，保留來源指紋；不表示內容已核實。資料庫匯入會保留 supersedes 方向，其餘不支援關係會拒絕，不會默默刪除。',autoMeaning:'啟用後監看選定資料夾及子資料夾的 Markdown／TXT。相同檔案去重；內容變更另存新版，不覆寫原記憶。關閉 App 後停止，重新開啟可沿用已啟用來源。'});
Object.assign(TEXT.en,{importProject:'Import into project (blank uses exported/source groups)',importFormats:'Markdown/TXT, Codex JSONL, and ChatGPT conversation-export JSON supported. Imports readable messages, excludes tool/reasoning events, and splits long text. Unavailable cloud chats and hidden memories are not fetched.',projectLabel:'Project',projectFilter:'Filter project',allProjects:'All projects',importNote:'Saves selected content as private local drafts with source hashes; content is not verified. Database imports preserve supersedes direction; unsupported relationships are rejected rather than silently dropped.',autoMeaning:'Watches Markdown/TXT/JSON/JSONL in the chosen folder and subfolders. Identical files are skipped; changed content is saved as new versions. Stops when the App closes and resumes an enabled source after restart.'});
Object.assign(TEXT['zh-TW'],{kindLabel:'節點類型',kindFact:'記憶／知識',kindDecision:'決策',kindTask:'任務',kindHypothesis:'待驗證想法',topicLabel:'主題／領域（選填）',topicPlaceholder:'例如：論文方法、研究設計、產品開發',relationKind:'關聯類型',linkSupersedes:'取代 → supersedes',linkSupports:'支持 → supports',linkContradicts:'矛盾 → contradicts',linkRelated:'相關 → related',linkDepends:'依賴 → depends_on',relateTitle:'建立記憶關聯',relateMeaning:'選擇兩筆已確認保存的記憶與關聯。取代方向為新版 → 舊版；群集位置不會自動建立關係。',newDecision:'起點（取代關係：新版）',oldDecision:'終點（取代關係：舊版）',previewRelation:'預覽關聯',relationsTitle:'版本與關聯',relationsMeaning:'顯示已保存的五種關聯；取代鏈保留新 → 舊方向。來源與內容仍待核對。',relateTitleDialog:'保存所選記憶關聯',relateNote:'只保存預覽中的類型與方向，保留記憶原文。關係不是內容真實性認證。',layoutMeaning:'按專案、主題與來源分群；點群集展開。位置是示意，箭頭是實際保存關係，不是已驗證的語意距離。'});
Object.assign(TEXT.en,{kindLabel:'Node type',kindFact:'Memory / knowledge',kindDecision:'Decision',kindTask:'Task',kindHypothesis:'Hypothesis',topicLabel:'Topic / domain (optional)',topicPlaceholder:'e.g. research methods, study design, product development',relationKind:'Relationship',linkSupersedes:'Replaces → supersedes',linkSupports:'Supports → supports',linkContradicts:'Conflicts → contradicts',linkRelated:'Related → related',linkDepends:'Depends on → depends_on',relateTitle:'Connect memories',relateMeaning:'Choose two confirmed memories and a relation. Supersedes runs new → old; layout groups do not create links.',newDecision:'From (supersedes: new version)',oldDecision:'To (supersedes: old version)',previewRelation:'Review relationship',relationsTitle:'Versions and relationships',relationsMeaning:'Five stored relationship types. Supersedes preserves the new → old direction. Content and sources remain unassessed.',relateTitleDialog:'Store this relationship',relateNote:'Stores only the reviewed type and direction and retains original memories. A link does not certify truth.',layoutMeaning:'Grouped by project, topic and source; click clusters to expand. Positions are illustrative; arrows are actual stored links, not proven semantic distance.'});
const $=id=>document.getElementById(id);
const exactProject=value=>typeof value==='string'&&value.trim().length>0?value:'';
const displayProjectName=value=>{const name=exactProject(value);return !name?'':name!==name.trim()?JSON.stringify(name).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029'):name;};
Object.assign(TEXT['zh-TW'],{relatedOptIn:'連到此專案中具有相同主題標籤的記憶（選填）',relatedTargets:'本次會建立的 related 連線',relatedNoTopic:'請先填寫主題；只有相同明示標籤才提供連線預覽。',relatedTooMany:'相同主題超過 8 筆，請改用更精確的主題，或保存後逐筆建立關聯。',relatedNone:'目前沒有相同主題的記憶；可取消勾選後只保存新記憶。',importHeading:'匯入記憶',importMeaning:'選擇文件或對話，保留來源正文並依專案與主題整理。匯入不自動核實內容，也不能讀取 AI 隱藏記憶。',autoMeaning:'只監看選定資料夾與子資料夾的 Markdown／TXT／JSON／JSONL。相同內容去重，變更另存；可隨時停止。'});
Object.assign(TEXT.en,{relatedOptIn:'Link to memories with the same explicit topic in this project (optional)',relatedTargets:'Related links to create',relatedNoTopic:'Enter a topic first. Only matching explicit tags qualify for a link preview.',relatedTooMany:'More than 8 matching memories. Use a narrower topic or connect individual memories after saving.',relatedNone:'No memory has this topic yet. Uncheck this option to save without links.',importHeading:'Import memories',importMeaning:'Select documents or conversations, retain source text and organize by project and topic. Import does not verify content or retrieve hidden AI memories.',autoMeaning:'Watches only Markdown/TXT/JSON/JSONL in the chosen folder and subfolders. Skips duplicates, saves changes separately, and can be stopped.'});
Object.assign(TEXT['zh-TW'],{workTab:'工作接續',backupMemory:'備份記憶',backupSaved:'已保存獨立的 SQLite 備份。',backupFailed:'備份未完成；原記憶庫未變更。',filterKind:'類型',filterStatus:'狀態',allKinds:'所有類型',allStates:'所有狀態',qualityLabel:'顯示',qualityBalanced:'標準',qualityLow:'低資源',playGrowth:'播放成長',pauseGrowth:'暫停',showPresent:'回到現在',showVersionChain:'聚焦版本鏈',allNetwork:'返回原查詢',loadMore:'載入更多',listBound:'先顯示部分結果；可搜尋或載入更多。',suggestionExpired:'建議依據已變更，請重新檢查。',suggestionNeedsConfirm:'請先確認兩筆記憶，再預覽關聯。',extractionPrepared:'已將原始來源句子預填為草稿。核對或修改後才保存。',playbackMeaning:'依現有記憶的建立時間播放，不重建已刪除內容或歷史原文。',versionShown:'正在查看同專案的版本鏈。',noVersions:'尚無前後版本。',versionsClosed:'已退出版本鏈。',expandVersions:'展開同專案全部版本'});
Object.assign(TEXT.en,{workTab:'Continue work',backupMemory:'Back up',backupSaved:'Saved a separate SQLite backup.',backupFailed:'Backup did not complete; the memory store was not changed.',filterKind:'Type',filterStatus:'Status',allKinds:'All types',allStates:'All states',qualityLabel:'Display',qualityBalanced:'Balanced',qualityLow:'Low resource',playGrowth:'Play growth',pauseGrowth:'Pause',showPresent:'Present',showVersionChain:'Focus version chain',allNetwork:'Return to search',loadMore:'Load more',listBound:'Showing a bounded result list; search or load more.',suggestionExpired:'Suggestion sources changed. Review the new evidence.',suggestionNeedsConfirm:'Confirm both memories before reviewing this link.',extractionPrepared:'Exact source text is prefilled as a draft. Review or edit before saving.',playbackMeaning:'Plays creation times of existing memories, without reconstructing deleted data or historical bodies.',versionShown:'Viewing versions in this project.',noVersions:'No previous or next version.',versionsClosed:'Exited version view.',expandVersions:'Show all versions in this project'});
Object.assign(TEXT['zh-TW'],{rendererMode:'星圖模式',rendererAuto:'3D 自動',rendererWebGL:'3D WebGL',rendererCanvas:'Canvas 備援',rendererActive:'WebGL · 箭頭為已存關係，星雲與光環為示意',rendererFallback:'Canvas 備援 · WebGL 不可用或已關閉',commandEyebrow:'本機規則式入口',commandHeading:'用一句話操作記憶',commandMeaning:'支援固定語句的本機解析；不呼叫模型。新增或修改只會預填表單，仍需核對來源並逐項批准。',commandPlaceholder:'例：找回上次決策；定位 star-...；記住：內容',commandRun:'查找或準備',commandExamples:'可說：記住：…、找回上次決策、接續未完成工作、找出相關記憶、找出衝突記憶、更新 star-…、定位 star-…',commandEmpty:'請輸入一個記憶操作。',commandUnsupported:'目前只支援上列固定語句；沒有執行任意自然語言指令。',commandAmbiguous:'找到多筆可能記憶，請選取正確的一筆。',commandNeedsInput:'需要更明確的記憶內容或 Memory ID。',commandNoMatch:'目前範圍內沒有可支持這項操作的記憶。',commandBlocked:'目前資料不可安全使用；請先重新讀取並核對狀態。',commandRule:'規則式比對 · 不是 AI 內容理解或已核實證據',commandPrepared:'已預填待核對草稿；請補上來源，預覽並另行批准保存。',commandRevision:'已預填新版草稿；舊版保留，確認與 supersedes 均須另行批准。',commandLocate:'從已載入的記憶定位星體。',commandRecall:'以下為目前可見、未被取代的決策；來源與版本仍須核對。',commandTasks:'以下為已保存的工作記憶；是否尚未完成，請依原文核對。',commandSuggestion:'顯示本機規則建議，尚未寫入正式關係。',commandSource:'來源',commandInspect:'查看並定位',commandShowVersion:'查看版本鏈'});
Object.assign(TEXT.en,{rendererMode:'Universe mode',rendererAuto:'3D auto',rendererWebGL:'3D WebGL',rendererCanvas:'Canvas fallback',rendererActive:'WebGL · arrows are stored links; nebula and rings are illustrative',rendererFallback:'Canvas fallback · WebGL unavailable or disabled',commandEyebrow:'Local rule-based commands',commandHeading:'Work with memory in one sentence',commandMeaning:'Fixed phrases are parsed locally without a model. Creating or revising only pre-fills the form; review the source and approve each save.',commandPlaceholder:'Try: find the latest decision; locate star-...; remember: ...',commandRun:'Find or prepare',commandExamples:'Try: remember: …, latest decision, continue unfinished work, find related memories, find conflicting memories, update star-…, locate star-…',commandEmpty:'Enter a memory operation.',commandUnsupported:'Only the listed fixed phrases are supported. No arbitrary language instruction was executed.',commandAmbiguous:'Several memories may match. Choose the correct one.',commandNeedsInput:'More specific memory content or a Memory ID is needed.',commandNoMatch:'No memory in the current scope supports this operation.',commandBlocked:'The current data cannot be used safely. Refresh and check its status.',commandRule:'Rule-based matching · not AI understanding or verified evidence',commandPrepared:'A draft is prefilled for review. Add its source, preview, then approve the save separately.',commandRevision:'A new-version draft is prefilled. The old version remains; confirmation and supersedes need separate approval.',commandLocate:'Located a star from loaded memories.',commandRecall:'These are visible decisions without a stored replacement. Check their sources and versions.',commandTasks:'These are stored task memories. Check their text to determine what remains unfinished.',commandSuggestion:'Showing local rule suggestions; no formal relation was written.',commandSource:'Source',commandInspect:'Inspect and locate',commandShowVersion:'View version chain'});
Object.assign(TEXT['zh-TW'],{rendererLow:'低資源 Canvas · 不持續繪製動態粒子'});
Object.assign(TEXT.en,{rendererLow:'Low-resource Canvas · no continuous particle drawing'});
Object.assign(TEXT['zh-TW'],{manageTab:'記憶管理中心',classificationHeading:'調整分類',classificationMeaning:'修改這筆記憶的專案、類型或主題，保留原 Memory ID 與來源；先預覽，再另行確認。手動分類不會被自動整理覆寫。',classificationTopics:'分類標籤（以逗號分隔，可用 topic:、domain:、subtopic:）',classificationPreview:'預覽分類修改',classificationTitle:'修改這筆記憶的分類',classificationNote:'只修改預覽的專案、類型與分類標籤。記憶原文、來源、保存狀態與既有關聯不變；這不核實內容。',classified:'分類已保存；星圖會依新分類重新分群。',classificationInvalid:'請填寫專案，分類標籤最多 19 個且每個不超過 120 字元。',relateMeaning:'選擇兩筆已保存記憶並核對關聯。草稿仍為待核對；取代方向為新版 → 舊版，布局不會自動建立關係。',chooseTwo:'請選擇兩個不同的已保存 Memory ID。',suggestionNeedsConfirm:'建議指向的記憶已不存在或不在目前範圍。'});
Object.assign(TEXT.en,{manageTab:'Memory center',classificationHeading:'Edit classification',classificationMeaning:'Change the project, type or topics while retaining the Memory ID and source. Preview and confirm separately. Automatic organization will preserve manual classification.',classificationTopics:'Classification tags (comma separated; topic:, domain:, subtopic: supported)',classificationPreview:'Review classification change',classificationTitle:'Change this memory’s classification',classificationNote:'Changes only the reviewed project, type and tags. Content, source, storage status and existing links remain; this does not verify content.',classified:'Classification saved. The universe will regroup by the new classification.',classificationInvalid:'Enter a project. Use at most 19 tags of up to 120 characters each.',relateMeaning:'Choose two saved memories and review the link. Drafts remain unassessed. Supersedes runs new → old; layout never creates stored links.',chooseTwo:'Choose two different saved Memory IDs.',suggestionNeedsConfirm:'The suggested memories no longer exist or are outside the current scope.'});
Object.assign(TEXT['zh-TW'],{groupClassification:'星團分群依據',groupDomain:'領域',groupTopic:'主題',groupSubtopic:'子主題',filterClassification:'跨領域分類篩選',allClassifications:'全部分類',suggestClassification:'重新整理這筆的分類建議',classificationSuggestionsReady:'已整理分類建議，請到工作接續核對；尚未改動記憶。',manualProtected:'保留你的手動分類；建議仍需另行批准。',classificationCacheWarning:'分類已保存在 Core，但修正快取未完成；請保留現況並檢查。'});
Object.assign(TEXT.en,{groupClassification:'Cluster by',groupDomain:'Domain',groupTopic:'Topic',groupSubtopic:'Subtopic',filterClassification:'Cross-domain filter',allClassifications:'All classifications',suggestClassification:'Suggest organization for this memory',classificationSuggestionsReady:'Classification suggestions are ready in Continue work; memory has not changed.',manualProtected:'Your manual classification is retained. Suggestions need separate approval.',classificationCacheWarning:'Classification is saved in Core, but its correction cache did not finish. Preserve and inspect the state.'});
Object.assign(TEXT['zh-TW'],{universeOptions:'篩選與成長播放',sourceDetails:'版本、時間與隱私資訊'});
Object.assign(TEXT.en,{universeOptions:'Filters & growth playback',sourceDetails:'Version, time & privacy details'});
Object.assign(TEXT['zh-TW'],{
 clearMemoryFilters:'清除條件',clearHint:'清除搜尋、類型、狀態與分類，保留專案',
 mapHelp:'圖例與位置說明',universeHeading:'記憶宇宙',layoutMeaning:'星體位置僅供瀏覽。箭頭表示已保存的關係，距離不代表語意相似度。',
 statusLegend:'琥珀色為待核對，淡紫色為已確認保存。', searchPlaceholder:'搜尋標題、內文、來源、標籤或 ID',
 expandDetails:'展寬',narrowDetails:'還原寬度',copyMemoryId:'複製 ID',copiedMemoryId:'已複製 Memory ID',manualCopy:'無法存取剪貼簿，請手動複製上方 ID。',
 sourceDetails:'記憶 ID、版本與時間',selectHeading:'查看記憶與來源',selectIntro:'選取卡片或星體，閱讀全文、來源與版本。',projectIntro:'在本機保存記憶，依專案接續工作。',
 openVersionDiff:'2D 版本比較',localBadge:'隔離合成記憶庫'
});
Object.assign(TEXT.en,{
 clearMemoryFilters:'Clear filters',clearHint:'Clear the search, type, status and classification. Keep this project.',
 mapHelp:'Map legend',universeHeading:'Memory universe',layoutMeaning:'Arrows show saved relationships. Positions are illustrative and do not measure semantic distance.',
 statusLegend:'Amber means awaiting review. Lavender means confirmed for storage.',searchPlaceholder:'Search text, sources, tags or ID',
 expandDetails:'Widen',narrowDetails:'Restore width',copyMemoryId:'Copy ID',copiedMemoryId:'Memory ID copied',manualCopy:'Clipboard unavailable. Copy the ID above manually.',
 sourceDetails:'Memory ID, version and dates',selectHeading:'View a memory',selectIntro:'Choose a card or star to read its content, sources and versions.',projectIntro:'Save memories locally and resume work by project.',
 openVersionDiff:'2D version diff',localBadge:'Isolated synthetic store'
});
let inspectedId=null,copySequence=0,universeMode='3d',diffEdge=null,lastVisibleIds=new Set();
let language='zh-TW',state={nodes:[],drafts:[],links:[],timeline:[],permissions:{}},selected=null,pending=null,busy=false,readStale=false,uncertainWrite=false,lastWrite=null,revisionParent=null,relationSuggestion=null,lastStatus={key:'ready',code:'',tone:''};
let lastRefreshedAt=null,snapshotRefreshSeq=0,changeQueued=false,changeTimer=null,autoState=null,autoFolder=null,importScopeEpoch=0,autoStatusEpoch=0,lastImportProject='',currentProject='';
const isIME=event=>!!(event?.isComposing||event?.keyCode===229||event?.key==='Process');
const revisionParents=new Map();
const universe=new Universe($('universe'),id=>selectMemory(id));
const gpu=attachWebGLUniverse(universe,$('universe-gpu'));
let listLimit=100,playbackTimer=null,versionFocus=null,playbackIndex=null;
let commandResult=null,activeView='memories',classificationKey='',pipelineSuggestions=[],pipelineSnapshot=null,pipelineLoading=false,pipelineTimer=null;
function invalidateAllImportScopes(reason='',{keepInput=false,fromCenter=false}={}){
 importScopeEpoch++;
 autoFolder=null;
 if(['import','importExisting','autoEnable'].includes(pending?.action)){
  const token=pending.token;
  pending=null;
  $('approval-dialog')?.close?.();
  window.cosmos?.cancelPreview?.(token);
 }
 if(!fromCenter)memoryCenter.invalidateImportScope?.({reason,notify:false,keepInput});
 const isProjectChange=reason==='project';
 if(isProjectChange){
  autoStatusEpoch++;
  autoState=null;
 }
 renderAutoState();
 if(!busy&&$('auto-enable'))$('auto-enable').disabled=true;
 const inv=isProjectChange
  ?window.cosmos?.invalidateImportScope?.('project')
  :window.cosmos?.invalidateImportScope?.();
 if(isProjectChange){
  Promise.resolve(inv).catch(()=>{}).finally(()=>{
   refreshAutoStatus();
   if(memoryCenter.visible)memoryCenter.load();
  });
 }
}
const workbench=new Workbench($('workbench'),{focus:focusMemory,version:showVersionChain,relate:reviewSuggestedRelation,classify:reviewSuggestedClassification,extract:prepareExtraction});
const memoryCenter=new MemoryCenter($('memory-center'),{api:window.cosmos||{},refresh:()=>refresh(),focus:focusMemory,onImportScopeInvalidated:reason=>invalidateAllImportScopes(reason,{keepInput:memoryCenter.editing?.()??false,fromCenter:true})});
const memoryOrganizer=new MemoryOrganizer($('memory-organizer'),{api:window.cosmos||{},refresh:()=>refresh(),focus:focusMemory,sources:project=>{const exact=exactProject(project);if(exact&&exact!==exactProject(memoryCenter.project)){invalidateAllImportScopes('project');memoryCenter.project=exact;}memoryCenter.engine='local_model';memoryCenter.sourceApproved=false;memoryCenter.automaticChoice=false;memoryCenter.render();viewModes.setOrganizeTab?.('sources');$('memory-center').scrollIntoView({block:'start'});}});
const clientSetup=new ClientSetup($('client-setup'),{api:window.cosmos||{},refresh:()=>refresh(),modelSetup:()=>{viewModes.setOrganizeTab?.('proposals');viewModes.navigate?.('organize');memoryOrganizer.openModels();},organize:()=>{viewModes.navigate?.('organize');viewModes.setOrganizeTab?.('sources');$('memory-center').scrollIntoView({block:'start'});}});
const managementJourney=new ManagementJourney($('management-journey'),{universe:()=>setView('universe')});
const viewModes=new ViewModes({document,storage:localStorage,api:window.cosmos||{},navigate:view=>setView(view),present:view=>setView(view,{presentationOnly:true}),select:id=>selectMemory(id),project:()=>clientSetup.project||memoryOrganizer.project||$('project-filter').value||'',onProjectSelect:project=>window.dispatchEvent(new CustomEvent('cosmos-project-selected',{detail:{project}}))});
const recallHandoff=typeof RecallHandoffController==='function'?new RecallHandoffController($('handoff-panel'),{api:window.cosmos||{},document,select:id=>selectMemory(id)}):{update(){},clear(){},invalidateResults(){},setGlobalBusy(){},copyPrompt(){},request(){},render(){},mode:null,activeQuery:'',activeTopicHint:'',nextCursor:null,nextPageToken:null};
const projectsAtStartup=startupProject(localStorage, project=>{
 window.dispatchEvent(new CustomEvent('cosmos-project-selected',{detail:{project,initial:true}}));
});
async function refreshPipelineSuggestions(force=false){
 if(pipelineLoading||(!force&&pipelineSnapshot===state.snapshot_id)||typeof window.cosmos?.pipelineStatus!=='function')return;
 pipelineLoading=true;const snapshot=state.snapshot_id;try{const result=await window.cosmos.pipelineStatus();if(result?.ok&&snapshot===state.snapshot_id){pipelineSnapshot=snapshot;pipelineSuggestions=Array.isArray(result.pipeline?.suggestions)?result.pipeline.suggestions:[];workbench.update(state,language,$('project-filter').value,pipelineSuggestions);}}catch{}finally{pipelineLoading=false;}
}
function validSuggestion(s){return (s.source_ids||[]).every(id=>nodeById(id)?.row_version===s.source_versions?.[id]);}
function reviewSuggestedRelation(s){if(!validSuggestion(s)){status('suggestionExpired','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;}const a=s.action||{};if(!nodeById(a.from_id)||!nodeById(a.to_id)){status('suggestionNeedsConfirm','RELATION_SCOPE_MISMATCH','warn');return;}preview({action:'relate',fromId:a.from_id,toId:a.to_id,relation:a.relation});}
function reviewSuggestedClassification(s){if(!validSuggestion(s)||!nodeById(s.memory_id)){status('suggestionExpired','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;}const c=s.classification;preview({action:'classify',memoryId:s.memory_id,galaxy:c.project,kind:c.kind,tags:c.tags});}
async function suggestClassification(){if(!selected||busy||pending)return;setBusy(true);try{const r=await optionalAPI('pipelineReorganize',{memoryIds:[selected]});if(!r?.ok){failedFeature(r);return;}pipelineSnapshot=null;await refreshPipelineSuggestions(true);setView('work');status('classificationSuggestionsReady');}finally{setBusy(false);}}
function prepareExtraction(s){if(!validSuggestion(s)){status('suggestionExpired','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;}const a=s.action||{};revisionParent=null;$('memory-project').value=a.galaxy||nodeById(s.source_ids[0])?.galaxy||'';$('memory-title').value=a.title||'';$('memory-content').value=a.content||'';$('memory-source').value=a.source||'';$('memory-kind').value=a.memory_kind||'task';const tags=Array.isArray(a.tags)?a.tags:[];$('memory-topic').value=tags.find(t=>t.startsWith('topic:'))?.slice(6)||'';$('memory-related').checked=false;$('write-panel').open=true;renderRevisionPreparation();$('memory-content').focus();$('write-panel').scrollIntoView({block:'nearest'});status('extractionPrepared');}
function stopPlayback(){if(playbackTimer!==null)clearInterval(playbackTimer);playbackTimer=null;$('play-growth').textContent=t('playGrowth');}
function growthTimes(){return [...new Set(state.nodes.map(n=>Date.parse(n.created_at)).filter(Number.isFinite))].sort((a,b)=>a-b);}
function renderGrowth(){const times=growthTimes();$('growth-position').max=String(Math.max(0,times.length-1));if(playbackIndex===null){$('growth-position').value=$('growth-position').max;$('growth-time').textContent=t('showPresent');}else{playbackIndex=Math.min(playbackIndex,times.length-1);$('growth-position').value=String(Math.max(0,playbackIndex));$('growth-time').textContent=times[playbackIndex]?new Date(times[playbackIndex]).toLocaleString(language==='zh-TW'?'zh-TW':'en'):t('noRecord');}$('growth-position').title=t('playbackMeaning');$('play-growth').textContent=t(playbackTimer===null?'playGrowth':'pauseGrowth');}
function setPlayback(index){if(versionFocus){clearVersionFocus(true);render();}const times=growthTimes();if(!times.length)return;playbackIndex=Math.max(0,Math.min(times.length-1,index));universe.setTimeCutoff(times[playbackIndex]);renderGrowth();}
function showPresent(){stopPlayback();playbackIndex=null;universe.setTimeCutoff(null);renderGrowth();}
const versionFilters=['search','classification-filter','kind-filter','status-filter'];
function clearVersionFocus(restore=false){
 const previous=versionFocus;
 if(!previous)return;
 versionFocus=null;
 if(restore){
  for(const key of versionFilters)$(key).value=previous.filters[key];
  selected=nodeById(previous.id)?.galaxy===previous.project?previous.id:null;
 }
 universe.setVersionChain(null);
 $('version-banner').hidden=true;
 $('clear-version-chain').hidden=true;
 if(lastStatus.key==='versionShown')status('versionsClosed');
}
function showVersionChain(id){
 if(busy||pending)return;
 const node=nodeById(id),project=$('project-filter').value;
 if(!node||(project&&project!==node.galaxy))return;
 const ids=versionComponent(state.nodes,state.links,id);
 if(!ids.size){status('noVersions');return;}
 if(versionFocus)clearVersionFocus(true);
 showPresent();
 versionFocus={id,ids,project:node.galaxy,filters:Object.fromEntries(versionFilters.map(key=>[key,$(key).value])),expanded:false};
 selected=id;listLimit=100;
 setUniverseMode('3d');
 render();setView('universe');
 universe.setVersionChain(id);
 $('universe').focus({preventScroll:true});
 status('versionShown');
}
function renderVersionBanner(visible){
 const banner=$('version-banner'),expand=$('expand-version-chain');
 banner.hidden=$('clear-version-chain').hidden=!versionFocus;
 if(!versionFocus)return;
 const count=versionFocus.ids.size,hidden=count-visible;
 $('version-summary').textContent=language==='en'
  ?count+' versions'+(hidden?' · '+hidden+' hidden by filters':'')
  :count+' 個版本'+(hidden?' · '+hidden+' 筆受篩選條件隱藏':'');
 expand.hidden=!hidden;expand.textContent=t('expandVersions');
}
function exitVersionChain(){
 if(!versionFocus)return;
 clearVersionFocus(true);render();
 $('search').focus({preventScroll:true});
}
function storedTags(row){try{return typeof row.tags==='string'?JSON.parse(row.tags):Array.isArray(row.tags)?row.tags:[];}catch{return [];}}
function visualScope(row){return (!$('classification-filter').value||storedTags(row).includes($('classification-filter').value))&&(!$('project-filter').value||row.galaxy===$('project-filter').value)&&(!$('kind-filter').value||row.kind===$('kind-filter').value)&&(!$('status-filter').value||row.status===$('status-filter').value);}
const permissionNames=['runtime_release_allowed','model_use_allowed','network_send_allowed','can_answer','adoption_allowed'];
const t=key=>TEXT[language][key]||key;
const nodeById=id=>state.nodes.find(row=>row.id===id);
// A card and the inspector must reference one selected row from the same snapshot.
function activeDraft(){
 const node=nodeById(selected),project=$('project-filter').value;
 if(node?.status!=='draft'||!node.row_version||(project&&node.galaxy!==project))return null;
 const draft=state.drafts.find(row=>row.id===selected);
 return draft?.status==='draft'&&draft.galaxy===node.galaxy&&draft.row_version===node.row_version?node:null;
}
const relationNodes=()=>state.nodes.filter(row=>['draft','confirmed'].includes(row.status));
const memoryLabel=row=>`${row.title||row.id} · ${row.id}`;
const statusLabel=row=>row.status==='draft'?t('draftLabel'):row.status==='confirmed'?t('confirmedLabel'):String(row.status||t('unknown'));
const isLegacy=row=>String(row.source||'').startsWith('synthetic://')||String(row.content||'').startsWith('[SYNTHETIC DEMO]');
function status(key,code='',tone=''){lastStatus={key,code,tone};const messages={MEMORY_CAPACITY_LIMIT:['已達目前 2,000 筆上限，這次沒有保存。請先備份並整理現有記憶。','The current 2,000-memory limit was reached. Nothing was saved. Back up and organize existing memories first.'],USER_STORE_BINDING_STALE:['記憶庫世代已變更。請重新連接、讀回來源並核對後再操作。','The store generation changed. Reconnect, read current sources and review before continuing.'],USER_STORE_GENERATION_CHANGED_RESTART_REQUIRED:['記憶庫已還原或變更；請重新開啟 App，原資料不會被重建。','The store was restored or changed. Reopen the App; no database will be rebuilt.'],USER_STORE_RECOVERY_REQUIRED:['原記憶庫有未完成操作。請在設定核對故障狀態，不要重送寫入。','The store has an unfinished operation. Review recovery in Settings; do not replay the write.']};$('status-text').textContent=messages[code]?.[language==='en'?1:0]||t(key);$('status-code').textContent=String(code||'');$('status-light').className=`status-light ${tone}`;}
function appendText(parent,tag,text,className=''){const el=document.createElement(tag);el.textContent=String(text??'');if(className)el.className=className;parent.appendChild(el);return el;}
function renderRendererStatus(){$('renderer-status').textContent=t(gpu.active?'rendererActive':$('quality-mode').value==='low'?'rendererLow':'rendererFallback');$('renderer-status').dataset.backend=gpu.active?'webgl':'canvas';}
function applyRendererPreference(){const mode=$('quality-mode').value==='low'?'canvas':$('render-mode').value;gpu.setMode(mode);renderRendererStatus();}
function renderCommandResult(){
 const box=$('command-result');box.replaceChildren();box.hidden=!commandResult;if(!commandResult)return;
 const r=commandResult,problem=r.status==='UNSUPPORTED'||r.status==='NEEDS_INPUT'||r.status==='AMBIGUOUS'||r.status==='BLOCKED';box.dataset.tone=problem?'warn':'ok';
 const message=r.code==='COMMAND_REQUIRED'?'commandEmpty':r.status==='UNSUPPORTED'?'commandUnsupported':r.status==='AMBIGUOUS'?'commandAmbiguous':r.status==='BLOCKED'?'commandBlocked':r.code?.startsWith('NO_SCOPED')?'commandNoMatch':r.status==='NEEDS_INPUT'?'commandNeedsInput':r.intent==='remember'?'commandPrepared':r.intent==='prepare_revision'?'commandRevision':r.intent==='locate'?'commandLocate':r.intent==='recall_decisions'?'commandRecall':r.intent==='continue_tasks'?'commandTasks':'commandSuggestion';
 appendText(box,'strong',t(message));appendText(box,'small',`${t('commandRule')} · ${r.code||'—'}`);
 for(const item of (r.candidates||[]).slice(0,8)){
  const row=appendText(box,'div','','command-candidate');const button=appendText(row,'button',`${item.title||item.id} · ${item.id}`);button.type='button';button.addEventListener('click',()=>focusMemory(item.id));
  appendText(row,'small',`${t('commandSource')}: ${item.source||'—'} · ${t('rowVersion')}: ${item.row_version||'—'}`);
  if(item.excerpt)appendText(row,'p',item.excerpt+(item.excerpt_truncated?' …':''));
 }
 if(r.target){const row=appendText(box,'div','','command-candidate');const button=appendText(row,'button',`${t('commandInspect')}: ${r.target.title||r.target.id} · ${r.target.id}`);button.type='button';button.addEventListener('click',()=>focusMemory(r.target.id));appendText(row,'small',`${t('commandSource')}: ${r.target.source||'—'} · ${t('rowVersion')}: ${r.target.row_version||'—'}`);}
}
function runNaturalCommand(){
 if(busy||pending||readStale||uncertainWrite||!state.snapshot_id){commandResult={status:'BLOCKED',code:'CURRENT_SNAPSHOT_REQUIRED'};renderCommandResult();return;}
 const parsed=parseNaturalCommand($('memory-command').value,state,{project:$('project-filter').value,selectedId:selected});commandResult=parsed;
 if(parsed.status==='READY'&&parsed.intent==='remember'){
  revisionParent=null;renderRevisionPreparation();$('memory-project').value=$('project-filter').value||nodeById(selected)?.galaxy||'';$('memory-title').value=parsed.proposed_title||'';$('memory-content').value=parsed.content||'';$('memory-source').value='';$('memory-kind').value='fact';$('memory-topic').value='';$('memory-related').checked=false;$('write-panel').open=true;$('memory-source').focus({preventScroll:true});$('write-panel').scrollIntoView({block:'nearest'});
 }else if(parsed.status==='READY'&&parsed.intent==='prepare_revision'&&parsed.target){selectMemory(parsed.target.id);prepareRevision();}
 else if(parsed.status==='READY'&&parsed.intent==='locate'&&parsed.target){focusMemory(parsed.target.id);}
 else if(parsed.status==='READY'&&parsed.intent?.startsWith('suggest_')){
  const wanted=parsed.intent==='suggest_both'?new Set(['related','conflict']):new Set([parsed.intent==='suggest_conflict'?'conflict':'related']),suggestion=workbench.analysis.suggestions.find(s=>!workbench.dismissed.has(s.id)&&wanted.has(s.type)&&(!parsed.target_id||s.source_ids?.includes(parsed.target_id)));
  if(suggestion){requestAnimationFrame(()=>document.querySelector(`[data-suggestion-id="${CSS.escape(suggestion.id)}"]`)?.scrollIntoView({block:'center'}));}
  else commandResult={...parsed,code:'NO_SCOPED_SUGGESTION',candidates:[]};
 }
 renderCommandResult();
}
function setBusy(value){
 busy=value;applyGlobalBusy(document,value);
 viewModes.syncControls(value);recallHandoff.setGlobalBusy(value);if(value)return;
 $('clear-memory-filters').disabled=!versionFilters.some(id=>$(id).value);
 $('copy-memory-id').disabled=!nodeById(selected);
 const writable=!!state.snapshot_id&&!readStale&&!uncertainWrite;
 $('save-memory').disabled=!writable;
 $('confirm-draft').disabled=$('detail-confirm').disabled=!writable||!!pending||!activeDraft();
 $('relate').disabled=!writable||relationNodes().length<2;$('save-revision').disabled=!writable||!nodeById(selected);$('delete-memory').disabled=!writable||!nodeById(selected);$('focus-selected').disabled=!nodeById(selected);
 $('import-files').disabled=!writable;$('import-existing').disabled=!writable;$('auto-enable').disabled=!writable||!autoFolder?.token||autoState?.enabled===true;$('auto-disable').disabled=autoState?.enabled!==true;
 $('save-classification').disabled=!writable||!nodeById(selected);$('suggest-classification').disabled=!writable||!nodeById(selected);$('approve-operation').disabled=!$('approval-check').checked||!!pending?.sourceChanged;queueRefresh();
}
function syncFacetPills(){
 const statusVal=$('status-filter')?.value||'',kindVal=$('kind-filter')?.value||'';
 for(const btn of document.querySelectorAll('button[data-status-pill]'))btn.setAttribute('aria-pressed',String((btn.dataset.statusPill||'')===statusVal));
 for(const btn of document.querySelectorAll('button[data-kind-pill]'))btn.setAttribute('aria-pressed',String((btn.dataset.kindPill||'')===kindVal));
}
function setUniverseMode(mode){
 universeMode=mode==='2d'?'2d':'3d';
 if(document.body?.dataset)document.body.dataset.universeMode=universeMode;
 $('universe-mode-3d')?.setAttribute('aria-selected',String(universeMode==='3d'));
 $('universe-mode-2d')?.setAttribute('aria-selected',String(universeMode==='2d'));
 if($('universe-3d-scene'))$('universe-3d-scene').hidden=universeMode==='2d';
 if($('universe-2d-view'))$('universe-2d-view').hidden=universeMode!=='2d';
 if(universeMode==='2d'){
  if($('memory-inspector'))$('memory-inspector').scrollTop=0;
  if($('universe-2d-view'))$('universe-2d-view').scrollTop=0;
 }
 render2DVersionDiff();
 if(universeMode==='3d'&&activeView==='universe')universe.resize?.();
}
function render2DVersionDiff(){
 if(typeof buildVersionDiffModel!=='function'||typeof renderVersionDiff!=='function')return;
 const model=selected?buildVersionDiffModel(state,selected,{visibleIds:lastVisibleIds,compareFromId:diffEdge?.fromId,compareToId:diffEdge?.toId}):null;
 const center2D=activeView==='universe'&&universeMode==='2d';
 const expanded=!!versionFocus?.expanded;
 const diffOpts={
  language,
  onSelect:id=>selectMemory(id),
  onCompare:(fromId,toId)=>{diffEdge={fromId,toId};render2DVersionDiff();},
  onExpand:()=>{
   if(!selected)return;
   if(!versionFocus){showVersionChain(selected);setUniverseMode('2d');}
   $('expand-version-chain')?.click();
  },
  onRestore:()=>{if(versionFocus)exitVersionChain();},
  expanded,
  inVersionFocus:!!versionFocus
 };
 const inlineBox=$('inspector-version-diff');
 if(inlineBox){
  const showInline=!center2D&&!!model?.hasVersions;
  inlineBox.hidden=!showInline;
  if(showInline)renderVersionDiff(inlineBox,model,diffOpts);
  else inlineBox.replaceChildren();
 }
 const view2d=$('universe-2d-view');
 if(view2d){
  if(center2D)renderVersionDiff(view2d,model,diffOpts);
  else view2d.replaceChildren();
 }
}
function applyLanguage(){
 document.documentElement.lang=language==='zh-TW'?'zh-Hant':'en';document.title=language==='zh-TW'?'Cosmos Memory · 記憶宇宙':'Cosmos Memory · Your knowledge universe';
 document.querySelectorAll('[data-i18n]').forEach(el=>el.textContent=t(el.dataset.i18n));document.querySelectorAll('[data-i18n-placeholder]').forEach(el=>el.placeholder=t(el.dataset.i18nPlaceholder));$('search').setAttribute('aria-label',t('searchPlaceholder'));$('language').textContent=language==='zh-TW'?'English':'繁體中文';
 $('universe').setAttribute('aria-label',language==='zh-TW'?'示意三維記憶布局；方向鍵旋轉，從清單選擇或定位記憶':'Illustrative 3D memory layout. Use arrow keys to rotate, or select and locate memories from the list.');
 render();renderRendererStatus();renderCommandResult();status(lastStatus.key,lastStatus.code,lastStatus.tone);if(pending)renderApproval();
}
function renderRefreshState(){
 $('refresh-state').textContent=t(busy?'refreshReading':changeQueued?'refreshWaiting':readStale?'refreshStale':state.snapshot_id?'refreshCurrent':'notRead');
 $('last-refresh').textContent=`${t('lastRefresh')}: ${lastRefreshedAt?new Date(lastRefreshedAt).toLocaleTimeString(language==='zh-TW'?'zh-TW':'en'):t('notRead')}`;
}
const outcomeGuidance=new RecoveryGuidance(document.getElementById('write-outcome-guidance'),{api:window.cosmos});
window.addEventListener('cosmos-write-hold',()=>{uncertainWrite=true;outcomeGuidance.update(true,language);setBusy(busy);});
function publicState(result){
 const priorSnapshot=state.snapshot_id;
 if(result?.write_outcome==='UNKNOWN'||result?.further_writes_blocked===true)uncertainWrite=true;
 if(result?.state&&typeof result.state==='object')state=result.state;
 const snapshotChanged=Boolean(priorSnapshot&&state.snapshot_id!==priorSnapshot);
 if(snapshotChanged){commandResult=null;pipelineSnapshot=null;pipelineSuggestions=[];renderCommandResult();}
 if(snapshotChanged||result?.ok===false){invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});}
 readStale=!result?.ok&&!!state.snapshot_id;
 for(const key of ['nodes','links','timeline'])state[key]=Array.isArray(state[key])?state[key]:[];
 state.drafts=Array.isArray(state.drafts)?state.drafts:state.nodes.filter(row=>row.status==='draft');
 const write=result?.last_write||state.last_write,newWrite=write?.writer_pid&&write.writer_pid!==lastWrite?.writer_pid;if(write)lastWrite=write;
 if(newWrite&&write?.memory_id&&nodeById(write.memory_id))selected=write.memory_id;
 if(!nodeById(selected))selected=null;
 if(result?.ok&&result?.state?.snapshot_id){
  snapshotRefreshSeq++;
  lastRefreshedAt=Date.now();
  projectsAtStartup.loaded(state);
 }
 render();
}
function confirmStillCurrent(){
 if(pending?.action!=='confirm')return true;
 const row=activeDraft();
 return !readStale&&!uncertainWrite&&!changeQueued&&!!row&&
  pending.reviewedProject===$('project-filter').value&&pending.reviewedSnapshot===state.snapshot_id&&
  pending.operation.memoryId===row.id&&pending.reviewedMemory.galaxy===row.galaxy&&
  pending.reviewedMemory.row_version===row.row_version;
}
function renderSearchScope(rows){
 const project=$('project-filter').value;
 const members=new Map(state.nodes.filter(n=>!project||n.galaxy===project).map(n=>[n.id,n.galaxy]));
 const displayed=new Set(rows.map(n=>n.id));
 const denominator=versionFocus?.ids.size??members.size;
 const en=language==='en';
 const scope=versionFocus?'版本':project?'專案':'全庫';
 const scopeEn=versionFocus?'versions total':project?'in project':'in store';
 $('result-scope').textContent=state.snapshot_id&&rows.length!==denominator
   ?(en?' · '+denominator+' '+scopeEn:'／'+scope+' '+denominator+' 筆'):'';
 $('clear-memory-filters').title=t('clearHint');
 const ids=versionFocus?.ids??members;
 let hidden=0;
 for(const link of state.links){
  if(!storedLink(link)||link.from_id===link.to_id||(versionFocus&&link.relation!=='supersedes'))continue;
  if(!ids.has(link.from_id)||!ids.has(link.to_id)||members.get(link.from_id)!==members.get(link.to_id))continue;
  if(!displayed.has(link.from_id)||!displayed.has(link.to_id))hidden++;
 }
 const hint=$('hidden-relation-count');
 hint.hidden=hidden===0;
 hint.textContent=!hidden?'':en?hidden+(hidden===1?' relationship':' relationships')+' hidden by filters':hidden+' 條關係被篩選條件隱藏';
}
function render(){
 if(versionFocus){
  const {id,project}=versionFocus;
  versionFocus.ids=versionComponent(state.nodes,state.links,id);
  if(!versionFocus.ids.size||nodeById(id)?.galaxy!==project||
     ($('project-filter').value&&$('project-filter').value!==project))clearVersionFocus(true);
 }
 const selectedProject=exactProject($('project-filter').value),projects=[...new Set([...state.nodes.map(n=>exactProject(n.galaxy)).filter(Boolean),...(exactProject(clientSetup.project)?[exactProject(clientSetup.project)]:[])])].sort();$('project-filter').replaceChildren();appendText($('project-filter'),'option',t('allProjects')).value='';for(const value of projects)appendText($('project-filter'),'option',displayProjectName(value)).value=value;if(projects.includes(selectedProject))$('project-filter').value=selectedProject;if(selectedProject&&nodeById(selected)?.galaxy!==selectedProject)selected=null;
 if(!confirmStillCurrent()){
  cancelOperation();
  status('sourceChanged','SOURCE_CHANGED_REVIEW_AGAIN','warn');
 }
 const chosenTag=$('classification-filter').value,tagOptions=[...new Set(state.nodes.filter(n=>!$('project-filter').value||n.galaxy===$('project-filter').value).flatMap(storedTags).filter(t=>/^(domain|topic|subtopic):/.test(t)))].sort();$('classification-filter').replaceChildren();appendText($('classification-filter'),'option',t('allClassifications')).value='';for(const tag of tagOptions)appendText($('classification-filter'),'option',tag).value=tag;if(tagOptions.includes(chosenTag))$('classification-filter').value=chosenTag;
 $('scope-label').textContent=t('scopeLabel');$('draft-management').hidden=!state.snapshot_id;$('snapshot-id').textContent=state.snapshot_id||'—';$('snapshot-id').title=state.snapshot_id||'';$('reader-status').textContent=readStale?t('readerStale'):state.snapshot_id?t('readerRead'):t('readerNotRun');
 $('read-warning').textContent=t(uncertainWrite?'writeStopped':'staleWarning');$('read-warning').hidden=!(readStale||uncertainWrite);outcomeGuidance.update(uncertainWrite,language);
 // Compute reachability before filtering so a hidden intermediate version
 // cannot disconnect a matching predecessor or successor.
 const universeNodes=state.nodes.filter(row=>versionFocus?versionFocus.ids.has(row.id):visualScope(row));
 const visibleIds=versionFocus?new Set(universeNodes.filter(visualScope).map(row=>row.id)):null;
 universe.setQuery($('search').value,visibleIds);
 const nodes=universeNodes.filter(row=>universe.matches(row));
 renderVersionBanner(nodes.length);
 renderSearchScope(nodes);
 $('node-count').textContent=String(nodes.length);$('list-empty').hidden=nodes.length>0;$('list-empty').textContent=t(state.nodes.length?'listNoMatches':'listNoMemories');$('memory-list').replaceChildren();
 for(const node of nodes.slice(0,listLimit)){const row=appendText($('memory-list'),'div','','memory-result');const button=appendText(row,'button','','memory-item'+(node.id===selected?' selected':''));button.type='button';button.dataset.memoryId=node.id;appendText(button,'span',node.title||node.id,'memory-item-title');appendText(button,'span',statusLabel(node),'memory-status '+(node.status==='draft'?'draft-status':''));appendText(button,'span',node.id,'memory-item-meta');button.addEventListener('click',()=>selectMemory(node.id));const locate=appendText(row,'button',language==='en'?'View':'定位','locate-memory');locate.type='button';locate.dataset.focusId=node.id;locate.setAttribute('aria-label',`${t('focusStar')}: ${memoryLabel(node)}`);locate.addEventListener('click',()=>focusMemory(node.id));}
 if(nodes.length>listLimit){const more=appendText($('memory-list'),'button',`${t('loadMore')} (${Math.min(listLimit,nodes.length)}/${nodes.length})`,'load-more');more.type='button';more.addEventListener('click',()=>{listLimit+=100;render();});}
 $('universe-empty').hidden=state.nodes.length>0;$('universe-search-empty').hidden=!(state.nodes.length&&!nodes.length&&$('search').value.trim());const universeIds=new Set(universeNodes.map(n=>n.id));universe.preferredTag=$('classification-filter').value;universe.setData(universeNodes,state.links.filter(l=>universeIds.has(l.from_id)&&universeIds.has(l.to_id)));universe.setSelected(selected);lastVisibleIds=new Set(nodes.map(n=>n.id));
 renderDrafts();renderRevisionPreparation();renderRelationOptions();renderDetails();renderTimeline();renderContext();workbench.update(state,language,$('project-filter').value,pipelineSuggestions);memoryCenter.update(state,language);memoryOrganizer.update(state,language);clientSetup.update(state,language);managementJourney.update(state,language);viewModes.update(state,language,selected,nodes);recallHandoff.update(readStale?{...state,snapshot_id:''}:state,exactProject($('project-filter').value),language,{refreshSeq:snapshotRefreshSeq});render2DVersionDiff();syncFacetPills();refreshPipelineSuggestions();renderGrowth();renderAutoState();renderRefreshState();$('permission-flags').replaceChildren();for(const name of permissionNames)appendText($('permission-flags'),'div',`${name} = ${state.permissions?.[name]===true?'UNEXPECTED TRUE':'false'}`,'permission-flag');setBusy(busy);
}
function renderDrafts(){
 const project=$('project-filter').value,drafts=project?state.drafts.filter(row=>row.galaxy===project):state.drafts;
 $('draft-count').textContent=String(drafts.length);$('draft-empty').hidden=drafts.length>0;$('draft-list').replaceChildren();
 for(const row of drafts.slice(0,100)){
  const button=appendText($('draft-list'),'button','','memory-item draft-item'+(row.id===selected?' selected':''));
  button.type='button';button.dataset.draftId=row.id;
  appendText(button,'span',row.title||row.id,'memory-item-title');appendText(button,'span',row.id,'memory-item-meta');
  button.addEventListener('click',()=>selectMemory(row.id));
 }
 const draft=activeDraft();$('draft-card').hidden=!draft;const values={'draft-title':draft?.title,'draft-id':draft?.id,'draft-content':draft?.content,'draft-source':draft?.source,'draft-version':draft?.row_version,'draft-created':draft?.created_at,'draft-updated':draft?.updated_at||draft?.last_updated};for(const [id,value]of Object.entries(values))$(id).textContent=draft?(value||'—'):'';
}
function renderRevisionPreparation(){$('revision-preparation').hidden=!revisionParent;$('revision-parent').textContent=revisionParent?`${t('revisionParent')}: ${revisionParent.title} · ${revisionParent.id}`:'';}
function renderRelationOptions(){
 let from=$('relation-from').value,to=$('relation-to').value;const nodes=relationNodes(),valid=id=>nodes.some(row=>row.id===id);
 if(relationSuggestion?.needsPrefill&&valid(relationSuggestion.fromId)&&valid(relationSuggestion.toId)){$('relation-kind').value='supersedes';from=relationSuggestion.fromId;to=relationSuggestion.toId;relationSuggestion.needsPrefill=false;}
 for(const [id,value]of [['relation-from',from],['relation-to',to]]){const select=$(id);select.replaceChildren();appendText(select,'option','—').value='';for(const node of nodes){const option=appendText(select,'option',memoryLabel(node));option.value=node.id;}if(valid(value))select.value=value;}
 const prepared=relationSuggestion&&$('relation-from').value===relationSuggestion.fromId&&$('relation-to').value===relationSuggestion.toId;$('revision-relation-note').hidden=!prepared;$('revision-relation-note').textContent=prepared?t('relationPrepared'):'';
}
function selectMemory(id){
 if(busy||pending)return;
 const node=nodeById(id),project=$('project-filter').value;
 if(versionFocus&&id&&!versionFocus.ids.has(id)){clearVersionFocus(true);render();}
 selected=node&&(!project||node.galaxy===project)?id:null;
 diffEdge=null;
 if(document.body?.dataset)document.body.dataset.hasSelection=selected?'true':'false';
 universe.setSelected(selected);renderDrafts();renderDetails();render2DVersionDiff();
 document.querySelectorAll('.memory-item[data-memory-id]').forEach(el=>el.classList.toggle('selected',el.dataset.memoryId===selected));
 viewModes.setSelected(selected);setBusy(busy);
 if(selected&&activeView==='memories'&&matchMedia('(max-width: 1180px)').matches){
  $('detail-title').focus({preventScroll:true});
  $('memory-inspector').scrollIntoView({block:'start'});
 }
}
function focusMemory(id){const node=nodeById(id);if(!node)return;showPresent();if(versionFocus){clearVersionFocus(true);render();}let filterChanged=false;if($('classification-filter').value&&!storedTags(node).includes($('classification-filter').value)){$('classification-filter').value='';filterChanged=true;}for(const key of ['kind','status']){if($(key+'-filter').value&&node[key]!==$(key+'-filter').value){$(key+'-filter').value='';filterChanged=true;}}if(filterChanged)render();if($('project-filter').value&&$('project-filter').value!==node.galaxy){
 window.dispatchEvent(new CustomEvent('cosmos-project-selected',{detail:{project:''}}));
 if($('project-filter').value)return;
}const cleared=!universe.matches(node);if(cleared){$('search').value='';render();}selectMemory(id);setUniverseMode('3d');setView('universe');universe.focus(id);$('universe').focus({preventScroll:true});status(cleared?'focusedSearchCleared':'focused');}
function updateInspectorWidth(wide){
 const toggle=$('toggle-inspector');
 $('memory-inspector').classList.toggle('is-wide',wide);
 toggle.setAttribute('aria-pressed',String(wide));
 toggle.textContent=t(wide?'narrowDetails':'expandDetails');
}
function renderDetails(){
 const changed=inspectedId!==selected;
 if(changed){
  inspectedId=selected;
  copySequence++;
  $('copy-memory-feedback').hidden=true;
  $('memory-inspector').scrollTop=0;
  if(!selected)$('memory-provenance').open=false;
 }
 updateInspectorWidth($('toggle-inspector').getAttribute('aria-pressed')==='true');
 const node=nodeById(selected);$('selection-empty').hidden=!!node;$('selection-detail').hidden=!node;$('detail-confirm').hidden=!node||node.status!=='draft';$('legacy-marker').hidden=!node||!isLegacy(node);
 const values={'detail-title':node?.title,'detail-content':node?.content,'detail-id':node?.id,'detail-source':node?.source,'detail-project':node?displayProjectName(node.galaxy)||node.galaxy:'','detail-privacy':node?.privacy,'detail-version':node?.row_version,'detail-created':node?.created_at,'detail-updated':node?.updated_at||node?.last_updated};for(const [id,value]of Object.entries(values))$(id).textContent=node?(value||'—'):'';$('detail-status').textContent=node?statusLabel(node):'';$('detail-relations').replaceChildren();renderClassification(node);if(!node)return;
 const members=new Map(state.nodes.filter(n=>n.galaxy===node.galaxy).map(n=>[n.id,n]));
 const links=state.links.filter(link=>storedLink(link)&&link.from_id!==link.to_id&&
  (link.from_id===node.id||link.to_id===node.id)&&members.has(link.from_id)&&members.has(link.to_id));
 const hasVersion=links.some(link=>link.relation==='supersedes');
 const related=new Set(links.filter(link=>link.relation==='related').map(link=>link.from_id===node.id?link.to_id:link.from_id)).size;
 $('show-version-chain').hidden=!hasVersion||!!versionFocus;
 if($('open-version-diff'))$('open-version-diff').hidden=!hasVersion;
 const summary=$('relation-summary');
 summary.hidden=!links.length||hasVersion;
 summary.textContent=summary.hidden?'':!related?t('noVersions'):language==='en'
  ?related+' related '+(related===1?'memory':'memories')+', no previous or next version'
  :related+' 筆相關記憶，尚無前後版本';
 const labels=language==='en'?{related:'Related',supports:'Supports',contradicts:'Contradicts',depends_on:'Depends on'}
  :{related:'相關',supports:'支持',contradicts:'矛盾',depends_on:'依賴'};
 for(const link of links){
  const from=members.get(link.from_id),to=members.get(link.to_id);
  const outgoing=node.id===from.id,other=outgoing?to:from;
  const row=appendText($('detail-relations'),'div','','relation-row');
  if(link.relation==='supersedes')row.dataset.relationDirection=outgoing?'previous':'next';
  appendText(row,'strong',link.relation==='supersedes'?t(outgoing?'previousVersion':'nextVersion'):labels[link.relation]||link.relation);
  const button=appendText(row,'button',memoryLabel(other));
  button.type='button';button.dataset.relatedId=other.id;
  button.addEventListener('click',()=>selectMemory(other.id));
  appendText(row,'small',from.id+(link.relation==='related'?' ↔ ':' → ')+to.id+' · '+link.relation);
  appendText(row,'small',t('sourceVersion')+' · '+(link.link_version||'—'));
 }
 if(!links.length)appendText($('detail-relations'),'p',t('noRelations'),'muted');
}
function renderClassification(node){
 const key=node?node.id+'|'+node.row_version:'';if(key===classificationKey)return;classificationKey=key;
 $('classification-project').value=node?.galaxy||'';$('classification-kind').value=node?.kind||'fact';
 let tags=[];try{tags=Array.isArray(node?.tags)?node.tags:JSON.parse(node?.tags||'[]');}catch{}
 $('classification-topics').value=tags.filter(t=>typeof t==='string'&&!t.startsWith('classification:')).join(', ');
}
function previewClassification(){
 const node=nodeById(selected);if(!node||busy||pending)return;const galaxy=exactProject($('classification-project').value),kind=$('classification-kind').value;
 const tags=[...new Set($('classification-topics').value.split(/[,，]/u).map(x=>x.trim()).filter(Boolean).map(x=>/^[^:]+:/.test(x)?x:'topic:'+x))];
 if(!galaxy||tags.length>19||tags.some(x=>x.length>120||/[\r\n]/u.test(x))){status('classificationInvalid','INVALID_CLASSIFICATION','warn');return;}
 preview({action:'classify',memoryId:node.id,galaxy,kind,tags});
}
function renderTimeline(){$('timeline-list').replaceChildren();const events=[...state.timeline].sort((a,b)=>String(a.time||'').localeCompare(String(b.time||'')));if(!events.length)appendText($('timeline-list'),'p',t('noTimeline'),'notice');for(const event of events.slice(-300)){const node=nodeById(event.memory_id);if(!node)continue;const row=appendText($('timeline-list'),'article','','timeline-item');appendText(row,'time',event.time||'—');const button=appendText(row,'button',node.title||node.id);button.type='button';button.addEventListener('click',()=>{selectMemory(node.id);setView('universe');});const kind=String(event.event||''),label=kind.includes('relat')?t('relationEvent'):kind.includes('updat')?t('updatedEvent'):kind.includes('creat')?t('createdEvent'):kind;appendText(row,'p',`${label} · ${statusLabel(node)} · ${node.id}`);}}
function renderContext(){const context=state.context||{};$('context-budget').textContent=`${t('budget')}: ${context.characters??0} / ${context.budget??'—'}`;$('context-completeness').textContent=`${t('completeness')}: ${context.completeness||t('noRecord')}`;$('context-evidence').textContent=`${t('evidence')}: ${context.evidence_state||'Insufficient Evidence'}`;$('context-text').textContent=context.text||t('noRecord');}
function setView(view,{presentationOnly=false}={}){
 if(!['universe','work','timeline','context','manage','memories','settings'].includes(view))return;
 if(view!=='universe'&&versionFocus){clearVersionFocus(true);render();}
 activeView=view;
 if(presentationOnly){for(const controller of [managementJourney,memoryCenter,memoryOrganizer,clientSetup])controller.visible=view==='manage';}
 else{managementJourney.setVisible(view==='manage');memoryCenter.setVisible(view==='manage');memoryOrganizer.setVisible(view==='manage');clientSetup.setVisible(view==='manage');}
 clearInterval(pipelineTimer);pipelineTimer=null;if(view==='work'&&!presentationOnly){refreshPipelineSuggestions(true);pipelineTimer=setInterval(()=>refreshPipelineSuggestions(true),2000);}
 for(const key of ['universe','work','timeline','context','manage','memories','settings']){$(`${key}-view`).hidden=key!==view;$(`tab-${key}`)?.setAttribute('aria-selected',String(key===view));}
 viewModes.noteView(view);
 if(view==='universe'&&universeMode==='2d'){
  if($('memory-inspector'))$('memory-inspector').scrollTop=0;
  if($('universe-2d-view'))$('universe-2d-view').scrollTop=0;
 }
 render2DVersionDiff();
 requestAnimationFrame(()=>{
 const target=$(`${view}-view`);if(target.hidden)return;
 if(view==='universe')universe.resize();
 // Compact layouts share the document scroll track. A new view must not
 // inherit an off-screen position from the previous management/details page.
 if(matchMedia('(max-width: 1180px)').matches){
  const box=target.getBoundingClientRect();
  if(scrollY>0||box.bottom<=0||box.top>=innerHeight)target.scrollIntoView({block:'start',behavior:'instant'});
 }
});}
function renderApproval(){
 if(!pending)return;const title={add:'addTitleDialog',classify:'classificationTitle',confirm:'confirmTitle',relate:'relateTitleDialog',delete:'deleteTitle',import:'importFilesTitle',importExisting:'importExistingTitle',autoEnable:'autoEnableTitle'}[pending.action];$('approval-title').textContent=t(title||'reviewOperation');$('approval-note').textContent=t(pending.sourceChanged?'sourceChanged':{add:'addNote',classify:'classificationNote',confirm:'confirmNote',relate:'relateNote',delete:'deleteNote',import:'importNote',importExisting:'importNote',autoEnable:'autoNote'}[pending.action]||'approvalBoundary');$('approval-note').classList.toggle('danger-note',pending.action==='delete'||!!pending.sourceChanged);$('approval-summary').replaceChildren();
 const operation=pending.operation||{},reviewed=pending.reviewedMemory,fields={...(reviewed?{title:reviewed.title,content:reviewed.content,source:reviewed.source}:{}),...operation},fieldNames={memoryId:'memory_id',fromId:'from_id',toId:'to_id'};
 for(const key of ['title','content','source','galaxy','kind','tags','relation','memoryId','fromId','toId']){if(fields[key]===undefined)continue;const technical=['memoryId','fromId','toId'].includes(key),displayVal=key==='galaxy'?displayProjectName(fields[key])||fields[key]:fields[key],label=appendText($('approval-summary'),'dt',t(fieldNames[key]||key)),value=appendText($('approval-summary'),'dd',displayVal);if(technical){label.classList.add('developer-only');value.classList.add('developer-only');const target=nodeById(fields[key]);if(target){appendText($('approval-summary'),'dt',language==='en'?'Memory':'記憶','general-only');appendText($('approval-summary'),'dd',target.title||'', 'general-only');}}}
 if(pending.project&&fields.galaxy===undefined&&['import','importExisting','autoEnable'].includes(pending.action)){appendText($('approval-summary'),'dt',t('projectLabel'));appendText($('approval-summary'),'dd',displayProjectName(pending.project));}
 if(pending.summary?.related_targets?.length){appendText($('approval-summary'),'dt',t('relatedTargets'));for(const item of pending.summary.related_targets){appendText($('approval-summary'),'dd',item.title,'general-only');appendText($('approval-summary'),'dd',`${item.title} · ${language==='zh-TW'?'新記憶':'New memory'} → ${item.id} / related · ${item.row_version}`,'developer-only');}}
 if(pending.revisionParent){appendText($('approval-summary'),'dt',t('revisionFrom'));appendText($('approval-summary'),'dd',pending.revisionParent.title,'general-only');appendText($('approval-summary'),'dd',`${pending.revisionParent.title} · ${pending.revisionParent.id}`,'developer-only');}
 if(pending.importPreview){const preview=pending.importPreview;for(const key of ['source_name','scope','records_count'])if(preview[key]!==undefined){appendText($('approval-summary'),'dt',t(key));const rawVal=key==='scope'&&typeof preview[key]==='string'&&exactProject(preview[key])?displayProjectName(preview[key]):preview[key];appendText($('approval-summary'),'dd',typeof rawVal==='string'?rawVal:JSON.stringify(rawVal));}for(const file of Array.isArray(preview.files)?preview.files:[]){appendText($('approval-summary'),'dt',t('fileName'));appendText($('approval-summary'),'dd',file.name||file.source_name||'—');if(file.preview){appendText($('approval-summary'),'dt',language==='zh-TW'?'內容預覽':'Content preview');appendText($('approval-summary'),'dd',file.preview);}for(const key of ['bytes','characters','sha256'])if(file[key]!==undefined)appendText($('approval-summary'),'dd',`${t(key)}: ${file[key]}`,key==='sha256'?'developer-only':'');}}
 if(pending.action==='autoEnable'){appendText($('approval-summary'),'dt',t('folder'));appendText($('approval-summary'),'dd',pending.folderLabel);}
 const summary=pending.summary;if(summary&&typeof summary==='object'&&!Array.isArray(summary))for(const [key,value]of Object.entries(summary)){if(value===null||value===undefined||fields[key]!==undefined||key==='related_targets'||/path|argv|command|database_path/i.test(key))continue;const displayVal=key==='galaxy'&&typeof value==='string'?displayProjectName(value)||value:value;const label=appendText($('approval-summary'),'dt',t(key)),item=appendText($('approval-summary'),'dd',typeof displayVal==='string'?displayVal:JSON.stringify(displayVal));if(/version|sha|fingerprint|snapshot|permission|runtime|_id/i.test(key)||typeof value==='object'){label.classList.add('developer-only');item.classList.add('developer-only');}}
 $('approve-operation').disabled=!$('approval-check').checked||busy||!!pending.sourceChanged;
}
function openApproval(value){pending=value;$('approval-check').checked=false;renderApproval();$('approval-dialog').showModal();}
function previewDraft(surface){
 if(busy||pending||!state.snapshot_id||readStale||uncertainWrite||changeQueued)return;
 const draft=activeDraft();
 if(!draft||$(surface+'-id').textContent!==draft.id||$(surface+'-version').textContent!==draft.row_version){
  status('sourceChanged','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;
 }
 return preview({action:'confirm',memoryId:draft.id});
}
async function preview(request){
 if(busy||pending)return;if(uncertainWrite){status('writeStopped','WRITE_SESSION_STOPPED','warn');return;}if(!window.cosmos){status('bridgeMissing','BRIDGE_UNAVAILABLE','error');return;}
 const reviewedProject=$('project-filter').value,reviewedSnapshot=state.snapshot_id;
 const parent=request.action==='add'&&revisionParent?{...revisionParent}:null,reviewedMemory=['confirm','delete','classify'].includes(request.action)?nodeById(request.memoryId):null;
 try{
  setBusy(true);const result=await window.cosmos.preview(request);
  if(result?.write_outcome==='UNKNOWN'){publicState(result);status('writeUnknown',result.code||'WRITE_OUTCOME_UNKNOWN','warn');return;}
  if(result?.ok!==true||!result.previewId){status('failed',result?.code||'PREVIEW_REJECTED','warn');return;}
  if(request.action==='confirm'&&(!reviewedMemory||activeDraft()!==reviewedMemory||readStale||changeQueued||
     reviewedProject!==$('project-filter').value||reviewedSnapshot!==state.snapshot_id||
     result.operation?.action!=='confirm'||result.operation.memoryId!==reviewedMemory.id||
     result.summary?.row_version!==reviewedMemory.row_version||result.summary.galaxy!==reviewedMemory.galaxy)){
   await window.cosmos.cancelPreview?.();status('sourceChanged','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;
  }
  openApproval({...result,action:request.action,reviewedProject,reviewedSnapshot,revisionParent:parent,reviewedMemory:reviewedMemory?{...reviewedMemory}:null,sourceChanged:changeQueued});
 }catch{status('apiError','BRIDGE_ERROR','error');}finally{setBusy(false);}
}
async function optionalAPI(name,...args){const fn=window.cosmos?.[name];if(typeof fn!=='function')return {ok:false,code:'FEATURE_UNAVAILABLE'};return fn(...args);}
function failedFeature(result){const code=result?.code||'OPERATION_REJECTED';if(result?.write_outcome==='UNKNOWN'){publicState(result);status('writeUnknown',code,'warn');return;}status(code==='CANCELLED'||result?.cancelled?'cancelled':code==='FEATURE_UNAVAILABLE'?'featureUnavailable':code==='SOURCE_NOT_SELECTED'?'sourceNotSelected':'importFailed',code,'warn');}
async function chooseImport(existing=false){
 if(busy||pending||uncertainWrite)return;
 const targetProject=exactProject($('import-project').value),snapshot_id=state.snapshot_id||'';
 invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});
 const epoch=importScopeEpoch;
 try{
  setBusy(true);
  const result=await optionalAPI(existing?'importExistingPreview':'importPick',{project:targetProject,snapshot_id});
  if(epoch!==importScopeEpoch||targetProject!==exactProject($('import-project').value)||snapshot_id!==(state.snapshot_id||'')){
   return;
  }
  if(result?.ok!==true){invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});failedFeature(result);return;}
  const value=result.import_preview;
  if(!value||typeof value.token!=='string'||!value.token){invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});failedFeature({code:'INVALID_IMPORT_PREVIEW'});return;}
  openApproval({action:existing?'importExisting':'import',token:value.token,project:targetProject,snapshot_id,importPreview:value,sourceChanged:changeQueued});
 }catch{
  if(epoch!==importScopeEpoch||targetProject!==exactProject($('import-project').value)||snapshot_id!==(state.snapshot_id||''))return;
  invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});failedFeature({code:'IMPORT_UNAVAILABLE'});
 }finally{setBusy(false);}
}
function renderAutoState(){const label=autoFolder?.label||autoState?.folder_label||autoState?.folder?.label;$('auto-folder').textContent=label?`${t('folder')}: ${label}`:t('noFolder');$('auto-status').textContent=t(autoState?.unavailable?'autoUnavailable':autoState?.enabled===true?'autoEnabled':autoState?.enabled===false?'autoDisabled':'autoUnknown');const progress=autoState?.progress;if(progress&&progress.phase!=='idle')$('auto-status').textContent+=(language==='zh-TW'?' · 進度 ':' · Progress ')+`${progress.processed}/${progress.total} · +${progress.imported} / skip ${progress.skipped} / error ${progress.failed} · ${progress.phase}`;const error=autoState?.last_error;if(error) $('auto-status').textContent+=` · ${String(error)}`;const warnings=autoState?.warnings||[];if(warnings.length)$('auto-status').textContent+=(language==='zh-TW'?' · 尚有未匯入來源：':' · Sources not imported: ')+warnings.slice(0,3).map(x=>x.name+' ('+x.code+')').join('、')+(warnings.length>3?' …':'');}
async function refreshAutoStatus(silent=true){
 const epoch=autoStatusEpoch;
 try{
  const result=await optionalAPI('autoStatus');
  if(epoch!==autoStatusEpoch)return;
  if(result?.ok!==true){autoState={unavailable:true};if(!silent)failedFeature(result);}
  else{const value=result.auto_status||result.auto||result;autoState=typeof value==='object'?value:{enabled:false};}
  renderAutoState();setBusy(busy);
 }catch{
  if(epoch!==autoStatusEpoch)return;
  autoState={unavailable:true};renderAutoState();if(!silent)failedFeature({code:'AUTO_STATUS_UNAVAILABLE'});
 }
}
async function chooseAutoFolder(){
 if(busy||pending)return;
 const targetProject=exactProject($('import-project').value),snapshot_id=state.snapshot_id||'';
 invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});
 const epoch=importScopeEpoch;
 try{
  setBusy(true);
  const result=await optionalAPI('autoPick',{project:targetProject,snapshot_id});
  if(epoch!==importScopeEpoch||targetProject!==exactProject($('import-project').value)||snapshot_id!==(state.snapshot_id||'')){
   return;
  }
  if(result?.ok!==true){invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});failedFeature(result);return;}
  const folder=result.folder||result;const token=folder.token||result.token,label=folder.label||result.folder_label||result.label;
  if(typeof token!=='string'||typeof label!=='string'){invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});failedFeature({code:'INVALID_FOLDER_PREVIEW'});return;}
  autoFolder={token,label,project:targetProject,snapshot_id};renderAutoState();status('folderSelected');
 }catch{
  if(epoch!==importScopeEpoch||targetProject!==exactProject($('import-project').value)||snapshot_id!==(state.snapshot_id||''))return;
  invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});failedFeature({code:'AUTO_PICK_UNAVAILABLE'});
 }finally{setBusy(false);}
}
async function disableAuto(){if(busy)return;try{setBusy(true);const result=await optionalAPI('autoDisable');if(result?.ok!==true){failedFeature(result);return;}await refreshAutoStatus();status('autoDisabled');}catch{failedFeature({code:'AUTO_DISABLE_UNAVAILABLE'});}finally{setBusy(false);}}
async function commit(){
 if(!pending||!$('approval-check').checked||busy||uncertainWrite||pending.sourceChanged)return;
 if(!confirmStillCurrent()){
  cancelOperation();
  status('sourceChanged','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;
 }
 const isImportOp=['import','importExisting','autoEnable'].includes(pending.action);
 if(isImportOp&&(pending.project!==exactProject($('import-project').value)||pending.snapshot_id!==(state.snapshot_id||''))){
  invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});
  status('sourceChanged','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;
 }
 const epoch=importScopeEpoch;
 const operation=pending,previousWriter=lastWrite?.writer_pid;const importPoll=['import','importExisting'].includes(operation.action)?setInterval(()=>refreshAutoStatus(),500):null;pending=null;$('approval-dialog').close();if(operation.action==='autoEnable')autoFolder=null;setBusy(true);status('busy');
 try{
  let result;
  if(operation.action==='import')result=await optionalAPI('importCommit',{token:operation.token,project:operation.project,snapshot_id:operation.snapshot_id});
  else if(operation.action==='importExisting')result=await optionalAPI('importExistingCommit',{token:operation.token,project:operation.project,snapshot_id:operation.snapshot_id});
  else if(operation.action==='autoEnable')result=await optionalAPI('autoEnable',{token:operation.token,project:operation.project,snapshot_id:operation.snapshot_id});
  else result=await window.cosmos.commit({previewId:operation.previewId});
  const operationOK=result?.ok===true;
  if(isImportOp&&!operationOK&&epoch===importScopeEpoch)invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});
  if(operationOK&&!result.state){const snapshot=await window.cosmos.refresh();result={...snapshot,last_write:result.last_write||snapshot.last_write};}
  publicState(result);const write=result?.last_write||result?.state?.last_write,wrote=write?.action===operation.action&&(result?.ok||(write.writer_pid&&write.writer_pid!==previousWriter));
  if(wrote&&operation.action==='add'&&write.memory_id){if(operation.revisionParent)revisionParents.set(write.memory_id,operation.revisionParent.id);revisionParent=null;}
  if(wrote&&operation.action==='confirm'&&revisionParents.has(write.memory_id)){relationSuggestion={fromId:write.memory_id,toId:revisionParents.get(write.memory_id),needsPrefill:true};revisionParents.delete(write.memory_id);}
  if(wrote&&operation.action==='relate')relationSuggestion=null;
  if(wrote&&operation.action==='delete'){const id=operation.operation.memoryId;if(revisionParent?.id===id)revisionParent=null;for(const [draft,parent]of revisionParents)if(draft===id||parent===id)revisionParents.delete(draft);if(relationSuggestion&&(relationSuggestion.fromId===id||relationSuggestion.toId===id))relationSuggestion=null;}
  render();
  if(result?.ok){status({add:'savedDraft',classify:'classified',confirm:'confirmed',relate:'related',delete:'deleted',import:'imported',importExisting:'imported',autoEnable:'autoEnabled'}[operation.action]||'refreshed',result.code,'ok');if(operation.action==='add')$('write-panel').open=false;if(operation.action==='autoEnable')await refreshAutoStatus();if(result.classification_cache_warning)status('classificationCacheWarning',result.classification_cache_warning,'warn');}
  else if(isImportOp&&!operationOK)failedFeature(result);else status(result?.write_outcome==='UNKNOWN'?'writeUnknown':operationOK||lastWrite?.writer_pid&&lastWrite.writer_pid!==previousWriter?'writeSavedReadBlocked':'failed',result?.code||'OPERATION_REJECTED','warn');
 }catch{if(epoch===importScopeEpoch)invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});uncertainWrite=true;readStale=!!state.snapshot_id;render();status('writeUnknown','BRIDGE_ERROR','warn');}finally{if(importPoll)clearInterval(importPoll);await refreshAutoStatus();setBusy(false);renderRefreshState();}
}
async function refresh(initial=false){
 if(busy||pending){changeQueued=true;renderRefreshState();return;}changeQueued=false;setBusy(true);renderRefreshState();status('loading');
 try{if(!window.cosmos){status('bridgeMissing','BRIDGE_UNAVAILABLE','error');return;}const result=await(initial?window.cosmos.getState():window.cosmos.refresh());publicState(result);if(result?.write_outcome==='UNKNOWN'||uncertainWrite)status('writeUnknown',result?.code||'WRITE_OUTCOME_UNKNOWN','warn');else if(result?.ok)status('refreshed',result.code,'ok');else status(['DATABASE_MISSING','NOT_INITIALIZED','SOURCE_MISSING'].includes(result?.code)?'missing':'failed',result?.code||'READ_REJECTED','warn');}catch{readStale=!!state.snapshot_id;invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});render();status('apiError','BRIDGE_ERROR','error');}finally{setBusy(false);renderRefreshState();}
}
function queueRefresh(){if(!changeQueued||busy||pending||changeTimer!==null)return;changeTimer=setTimeout(()=>{changeTimer=null;if(changeQueued&&!busy&&!pending)refresh();},180);}
function onChanged(){memoryOrganizer.onChanged();changeQueued=true;commandResult=null;renderCommandResult();if(pending){pending.sourceChanged=true;renderApproval();}renderRefreshState();queueRefresh();}
function prepareRevision(){const node=nodeById(selected);if(!node||readStale||uncertainWrite)return;revisionParent={id:node.id,title:node.title||node.id};$('memory-project').value=node.galaxy;$('memory-title').value=String(node.title||'');$('memory-content').value=String(node.content||'');$('memory-source').value=String(node.source||'');$('memory-kind').value=node.kind||'fact';try{$('memory-topic').value=JSON.parse(node.tags||'[]').find(t=>t.startsWith('topic:'))?.slice(6)||'';}catch{$('memory-topic').value='';}$('write-panel').open=true;renderRevisionPreparation();$('memory-content').focus({preventScroll:true});$('write-panel').scrollIntoView({block:'nearest'});status('revisionPrepared');}
$('language').addEventListener('click',()=>{language=language==='zh-TW'?'en':'zh-TW';try{localStorage.setItem('cosmos-language',language);}catch{}applyLanguage();});$('refresh').addEventListener('click',()=>refresh());
$('add-form').addEventListener('submit',event=>{
 event.preventDefault();const galaxy=exactProject($('memory-project').value),topic=$('memory-topic').value.trim(),tags=topic?['topic:'+topic]:[];let relatedIds=[];
 if(!galaxy){status('failed','INVALID_PROJECT','warn');return;}
 if($('memory-related').checked){
  if(!topic){status('relatedNoTopic','TOPIC_REQUIRED','warn');return;}
  relatedIds=state.nodes.filter(node=>{if(node.galaxy!==galaxy)return false;try{const stored=typeof node.tags==='string'?JSON.parse(node.tags):node.tags;return Array.isArray(stored)&&stored.includes(tags[0]);}catch{return false;}}).map(node=>node.id);
  if(relatedIds.length>8){status('relatedTooMany','RELATED_TARGET_LIMIT','warn');return;}
  if(!relatedIds.length){status('relatedNone','NO_EXPLICIT_TOPIC_TARGET','warn');return;}
 }
 preview({action:'add',galaxy,title:$('memory-title').value.trim(),content:$('memory-content').value.trim(),source:$('memory-source').value.trim(),kind:$('memory-kind').value,tags,...(relatedIds.length?{relatedIds}:{})});
});
$('suggest-classification').addEventListener('click',suggestClassification);
$('classification-group').addEventListener('change',()=>{universe.setGrouping($('classification-group').value);try{localStorage.setItem('cosmos-classification-group',$('classification-group').value);}catch{}});
$('save-classification').addEventListener('click',previewClassification);
$('save-revision').addEventListener('click',prepareRevision);$('clear-revision').addEventListener('click',()=>{revisionParent=null;renderRevisionPreparation();status('revisionCleared');});$('focus-selected').addEventListener('click',()=>focusMemory(selected));
$('confirm-draft').addEventListener('click',()=>previewDraft('draft'));
$('detail-confirm').addEventListener('click',()=>previewDraft('detail'));
$('delete-memory').addEventListener('click',()=>{if(nodeById(selected))preview({action:'delete',memoryId:selected});});
$('relate').addEventListener('click',()=>{const fromId=$('relation-from').value,toId=$('relation-to').value;if(!fromId||!toId||fromId===toId){status('chooseTwo','INVALID_RELATION','warn');return;}preview({action:'relate',fromId,toId,relation:$('relation-kind').value});});for(const id of ['relation-from','relation-to'])$(id).addEventListener('change',()=>{relationSuggestion=null;$('revision-relation-note').hidden=true;});
$('import-files').addEventListener('click',()=>chooseImport(false));$('import-existing').addEventListener('click',()=>chooseImport(true));$('auto-pick').addEventListener('click',chooseAutoFolder);$('auto-enable').addEventListener('click',()=>{if(!autoFolder||busy||pending||uncertainWrite)return;const targetProject=exactProject($('import-project').value),snapshot_id=state.snapshot_id||'';if(autoFolder.project!==targetProject||autoFolder.snapshot_id!==snapshot_id){invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});status('sourceChanged','SOURCE_CHANGED_REVIEW_AGAIN','warn');return;}openApproval({action:'autoEnable',token:autoFolder.token,project:autoFolder.project,snapshot_id:autoFolder.snapshot_id,folderLabel:autoFolder.label,sourceChanged:changeQueued});});$('auto-disable').addEventListener('click',disableAuto);$('auto-refresh').addEventListener('click',()=>refreshAutoStatus(false));
$('import-project')?.addEventListener('input',()=>{const next=exactProject($('import-project').value);if(next!==lastImportProject){lastImportProject=next;invalidateAllImportScopes('project',{keepInput:true});}});
$('approval-check').addEventListener('change',()=>{$('approve-operation').disabled=!$('approval-check').checked||busy||!!pending?.sourceChanged;});$('approve-operation').addEventListener('click',commit);
function cancelOperation(){const wasImport=['import','importExisting','autoEnable'].includes(pending?.action),token=pending?.token;window.cosmos?.cancelPreview?.(token);pending=null;$('approval-dialog').close();if(wasImport)invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});status('cancelled','CANCELLED');setBusy(busy);renderRefreshState();}
$('cancel-operation').addEventListener('click',cancelOperation);$('approval-dialog').addEventListener('cancel',()=>{const wasImport=['import','importExisting','autoEnable'].includes(pending?.action);window.cosmos?.cancelPreview?.(pending?.token);pending=null;if(wasImport)invalidateAllImportScopes('',{keepInput:memoryCenter.editing?.()??false});status('cancelled','CANCELLED');setBusy(busy);renderRefreshState();});
$('project-filter').addEventListener('change',()=>{
 window.dispatchEvent(new CustomEvent('cosmos-project-selected',{detail:{project:$('project-filter').value}}));
});
$('toggle-inspector').addEventListener('click',()=>{
 updateInspectorWidth($('toggle-inspector').getAttribute('aria-pressed')!=='true');
});
$('close-inspector')?.addEventListener('click',()=>{selectMemory(null);});
$('rail-add-btn')?.addEventListener('click',()=>{
 $('write-panel').open=true;
 $('write-panel').scrollIntoView?.({block:'nearest'});
 $('memory-title')?.focus?.({preventScroll:true});
});
$('rail-import-btn')?.addEventListener('click',()=>{
 $('import-panel').open=true;
 $('import-panel').scrollIntoView?.({block:'nearest'});
});
const runTopicRecall=()=>recallHandoff.request({handoff:false,query:$('handoff-topic-input')?.value||'',topicHint:$('handoff-topic-hint')?.value||''});
$('handoff-copy')?.addEventListener('click',()=>{recallHandoff.copyPrompt();});
$('handoff-load')?.addEventListener('click',()=>{recallHandoff.request({handoff:true});});
$('handoff-topic-run')?.addEventListener('click',runTopicRecall);
$('handoff-topic-input')?.addEventListener('keydown',event=>{if(isIME(event))return;if(event.key==='Enter'){event.preventDefault();runTopicRecall();}});
$('handoff-topic-hint')?.addEventListener('keydown',event=>{if(isIME(event))return;if(event.key==='Enter'){event.preventDefault();if(($('handoff-topic-input')?.value||'').trim())runTopicRecall();else $('handoff-topic-input')?.focus?.();}});
$('handoff-topic-input')?.addEventListener('input',()=>{recallHandoff.invalidateResults();});
$('handoff-topic-hint')?.addEventListener('input',()=>{recallHandoff.invalidateResults();});
$('handoff-next')?.addEventListener('click',()=>{if(Number.isInteger(recallHandoff.nextCursor))recallHandoff.request({handoff:recallHandoff.mode==='handoff',query:recallHandoff.activeQuery,topicHint:recallHandoff.mode==='query'?recallHandoff.activeTopicHint:'',cursor:recallHandoff.nextCursor,pageToken:recallHandoff.nextPageToken||undefined,append:true});});
$('handoff-clear')?.addEventListener('click',()=>{if($('handoff-topic-input'))$('handoff-topic-input').value='';if($('handoff-topic-hint'))$('handoff-topic-hint').value='';recallHandoff.clear('');});
$('universe-mode-3d')?.addEventListener('click',()=>setUniverseMode('3d'));
$('universe-mode-2d')?.addEventListener('click',()=>setUniverseMode('2d'));
$('open-version-diff')?.addEventListener('click',()=>{
 if(!selected)return;
 showVersionChain(selected);
 setUniverseMode('2d');
});
for(const btn of document.querySelectorAll('button[data-status-pill]'))btn.addEventListener('click',()=>{
 if(busy||pending)return;
 $('status-filter').value=btn.dataset.statusPill||'';
 clearVersionFocus();
 const node=nodeById(selected);
 if(node&&!visualScope(node))selected=null;
 listLimit=100;
 render();
});
for(const btn of document.querySelectorAll('button[data-kind-pill]'))btn.addEventListener('click',()=>{
 if(busy||pending)return;
 $('kind-filter').value=btn.dataset.kindPill||'';
 clearVersionFocus();
 const node=nodeById(selected);
 if(node&&!visualScope(node))selected=null;
 listLimit=100;
 render();
});
$('copy-memory-id').addEventListener('click',async()=>{
 const id=selected;
 if(!nodeById(id)||$('detail-id').textContent!==id)return;
 const seq=++copySequence, feedback=$('copy-memory-feedback');
 let message;
 try{
  await window.navigator.clipboard.writeText(id);
  message=t('copiedMemoryId');
 }catch{message=t('manualCopy');}
 if(seq!==copySequence||id!==selected)return;
 feedback.textContent=message;
 feedback.hidden=false;
});
$('clear-memory-filters').addEventListener('click',()=>{
 if(busy||pending)return;
 for(const id of versionFilters)$(id).value='';
 listLimit=100;
 showPresent();
 // In version mode, clearing filters still keeps the current connected component.
 render();
 $('search').focus({preventScroll:true});
});
$('search').addEventListener('input',()=>{
 listLimit=100;
 showPresent();
 clearVersionFocus();
 universe.setQuery($('search').value);
 if(selected&&!universe.matches(nodeById(selected)))selected=null;
 render();
 if(activeView==='universe'&&universe.query){
  const matches=universe.nodes.filter(row=>universe.matches(row));
  if(matches.length===1)universe.focus(matches[0].id);
 }
});
document.querySelectorAll('button[data-view]').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.view)));$('zoom-in').addEventListener('click',()=>universe.zoom(.85));$('zoom-out').addEventListener('click',()=>universe.zoom(1.15));$('reset-camera').addEventListener('click',()=>universe.reset());$('reduce-motion').addEventListener('change',()=>{universe.setReducedMotion($('reduce-motion').checked);try{localStorage.setItem('cosmos-reduced-motion',String($('reduce-motion').checked));}catch{}});
$('command-run').addEventListener('click',runNaturalCommand);$('memory-command').addEventListener('keydown',event=>{if(isIME(event))return;if(event.key==='Enter'){event.preventDefault();runNaturalCommand();}});
$('render-mode').addEventListener('change',()=>{applyRendererPreference();try{localStorage.setItem('cosmos-render-mode',$('render-mode').value);}catch{}});$('universe-gpu').addEventListener('webglcontextlost',()=>requestAnimationFrame(renderRendererStatus));$('universe-gpu').addEventListener('webglcontextrestored',()=>requestAnimationFrame(renderRendererStatus));$('universe-gpu').addEventListener('cosmos-renderer-changed',renderRendererStatus);
for(const id of ['kind-filter','status-filter','classification-filter'])$(id).addEventListener('change',()=>{
 clearVersionFocus();
 const node=nodeById(selected);
 if(node&&!visualScope(node))selected=null;
 listLimit=100;
 render();
});
$('quality-mode').addEventListener('change',()=>{universe.setQuality($('quality-mode').value);applyRendererPreference();try{localStorage.setItem('cosmos-quality',$('quality-mode').value);}catch{}});
$('show-version-chain').addEventListener('click',()=>selected&&showVersionChain(selected));
$('clear-version-chain').addEventListener('click',exitVersionChain);
$('expand-version-chain').addEventListener('click',()=>{
 if(!versionFocus)return;
 versionFocus.expanded=true;
 for(const key of versionFilters)$(key).value='';
 render();
 universe.focus(versionFocus.id);
 if(universeMode==='2d')$('universe-2d-view')?.querySelector('button[data-diff-restore]')?.focus?.({preventScroll:true});
 else $('clear-version-chain').focus({preventScroll:true});
});
$('growth-position').addEventListener('input',()=>{stopPlayback();setView('universe');setPlayback(Number($('growth-position').value));});$('show-present').addEventListener('click',showPresent);
$('play-growth').addEventListener('click',()=>{if(playbackTimer!==null){stopPlayback();return;}const times=growthTimes();if(!times.length)return;setView('universe');if(playbackIndex===null||playbackIndex>=times.length-1)setPlayback(0);playbackTimer=setInterval(()=>{if(playbackIndex>=growthTimes().length-1){stopPlayback();return;}setPlayback(playbackIndex+1);},1000);renderGrowth();});
$('backup-memory').addEventListener('click',async()=>{if(busy||pending)return;setBusy(true);try{const result=await optionalAPI('backup');status(result?.cancelled?'cancelled':result?.ok?'backupSaved':'backupFailed',result?.code||'BACKUP_UNAVAILABLE',result?.ok?'ok':'warn');}catch{status('backupFailed','BACKUP_UNAVAILABLE','warn');}finally{setBusy(false);}});
document.addEventListener('keydown',event=>{
 if(pending||isIME(event))return;
 if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
  event.preventDefault();
  if(!['memories','universe'].includes(activeView))setView(viewModes.mode==='developer'?'universe':'memories');
  $('search').focus();$('search').select();
 }
 if(event.key==='Escape'){
  if(versionFocus){event.preventDefault();showPresent();exitVersionChain();}
  else{showPresent();if(selected&&viewModes.mode==='general'&&activeView==='memories')selectMemory(null);}
 }
});
try{const quality=localStorage.getItem('cosmos-quality');if(['low','balanced'].includes(quality)){$('quality-mode').value=quality;universe.setQuality(quality);}}catch{}
try{const renderer=localStorage.getItem('cosmos-render-mode');if(['auto','webgl','canvas'].includes(renderer))$('render-mode').value=renderer;}catch{}
try{const group=localStorage.getItem('cosmos-classification-group');if(['domain','topic','subtopic'].includes(group)){$('classification-group').value=group;universe.setGrouping(group);}}catch{}
applyRendererPreference();
if(typeof window.cosmos?.onChanged==='function')window.cosmos.onChanged(onChanged);
try{const lang=localStorage.getItem('cosmos-language');if(['zh-TW','en'].includes(lang))language=lang;const choice=localStorage.getItem('cosmos-reduced-motion');$('reduce-motion').checked=choice===null?matchMedia('(prefers-reduced-motion: reduce)').matches:choice==='true';universe.setReducedMotion($('reduce-motion').checked);}catch{}
applyLanguage();setView(viewModes.mode==='developer'?'manage':'memories');refresh(true);refreshAutoStatus();mountUserSettings(window.cosmos,projectsAtStartup);

window.addEventListener('beforeunload',()=>{memoryCenter.dispose();memoryOrganizer.dispose();clientSetup.dispose();managementJourney.dispose();viewModes.dispose();clearInterval(pipelineTimer);});

window.addEventListener('cosmos-user-store-ready',()=>{
 const field=$('memory-project');
 if(!$('project-filter').value&&field.value===field.defaultValue)field.value='';
 TEXT['zh-TW'].localBadge='本機記憶';TEXT.en.localBadge='Local memory';for(const badge of document.querySelectorAll('[data-i18n="localBadge"]'))badge.textContent=t('localBadge');});

window.addEventListener('cosmos-model-selected',()=>{memoryCenter.engine='local_model';memoryCenter.sourceApproved=false;memoryCenter.automaticChoice=false;memoryCenter.load();});

window.addEventListener('cosmos-project-selected',event=>{
 const requested=event.detail?.project;if(typeof requested!=='string')return;
 const prevProject=currentProject;
 const accepted=memoryOrganizer.setProject(requested),project=accepted?exactProject(requested):memoryOrganizer.project;
 if(accepted&&!event.detail?.initial){
  projectsAtStartup.selected(project);
  if(project!==prevProject||project!==exactProject(memoryCenter.project)||project!==exactProject($('import-project').value)||project===''){
   invalidateAllImportScopes('project');
  }
 }
 if(accepted){clearVersionFocus(true);listLimit=100;currentProject=project;}
 if(!accepted){managementJourney.project=project;managementJourney.render();}
 if(clientSetup.project!==project){clientSetup.project=project;clientSetup.approval=false;clientSetup.render();clientSetup.load();}
 if(project&&!Array.from($('project-filter').options).some(o=>o.value===project))appendText($('project-filter'),'option',displayProjectName(project)).value=project;$('project-filter').value=project;
 memoryCenter.project=project;memoryCenter.render();
 for(const id of ['memory-project','import-project']){
  const input=$(id);
  if(!event.detail?.initial||!input.value||input.value===input.defaultValue)input.value=project;
 }
 lastImportProject=exactProject($('import-project').value);
 render();
});
