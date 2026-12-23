//! 開著的這份文件：開啟、保存、分析、版本、圖片、資產體檢。

use can_input_core::language::say;
use crate::daily::{writing, wrote, DAILY_AT};
use crate::home::{change_library, shelf_file};
use can_input_core::align::{align, Comparison};
use can_input_core::audit::{self, Asset};
use can_input_core::blocks::{self, Analysis};
use can_input_core::drift::{resolve, Card, Link};
use can_input_core::project::{Content, Doc, External, HistoryItem, Project, SaveResult, Snapshot, VersionCompare};
use can_input_core::watch::{watch, Watch};
use can_input_core::{assets, shelf, Result};
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
pub struct Current(Mutex<Option<(Arc<Project>, Option<Watch>)>>);

impl Current {
    pub fn lock(&self) -> MutexGuard<'_, Option<(Arc<Project>, Option<Watch>)>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn get(&self) -> Result<Arc<Project>> {
        self.lock().as_ref().map(|(p, _)| p.clone()).ok_or_else(|| say("尚未開啟專案", "No document is open").into())
    }
}

/// 帶上 root，讓介面丟棄切換專案前的遲到事件
#[derive(Clone, Serialize)]
pub struct Payload {
    root: String,
    event: External,
}

#[tauri::command(async)]
pub fn open_project(app: AppHandle, current: State<Current>, path: String) -> Result<Snapshot> {
    let project = Arc::new(Project::open(Path::new(&path))?);
    let snapshot = project.load()?;
    *current.lock() = Some((project.clone(), None));
    std::thread::spawn(move || after_open(&app, project));
    Ok(snapshot)
}

/// 內容已經交給畫面，其餘的事在背後做：啟動檔案監看就要二十多毫秒，寫入清單要等磁碟確實落盤
pub fn after_open(app: &AppHandle, project: Arc<Project>) {
    let root = project.root().to_path_buf();
    let (sender, name) = (app.clone(), root.to_string_lossy().into_owned());
    let emit = move |event| drop(sender.emit("external", Payload { root: name.clone(), event }));
    let started = watch(project.clone(), emit.clone());
    {
        let state = app.state::<Current>();
        let mut current = state.lock();
        // 這段時間裡已經換到別的文件，就不必看了
        let Some((_, slot)) = current.as_mut().filter(|(p, _)| Arc::ptr_eq(p, &project)) else { return };
        match started {
            Ok(w) => *slot = Some(w),
            Err(e) => emit(External::MainUnreadable { error: say(format!("無法監看檔案的變動：{e}"), format!("Can’t watch this document for outside changes: {e}")) }),
        }
    }
    // 記不進清單不該妨礙開啟
    let _ = shelf_file(app).and_then(|f| shelf::remember(&f, &root));
    // 回首頁時就在這份文件所在的資料夾
    let _ = change_library(app, |l| {
        l.hidden.retain(|p| *p != root);
        if let (true, Some(parent)) = (l.owns(&root), root.parent()) {
            shelf::guide(parent);
            l.current = parent.into();
        }
    });
    // 監看啟動之前的改動也不漏掉
    std::thread::sleep(std::time::Duration::from_millis(200));
    [Doc::Main, Doc::Slides].into_iter().filter_map(|d| project.poll(d)).for_each(emit);
}

#[tauri::command(async)]
pub fn save(window: WebviewWindow, current: State<Current>, root: String, doc: Doc, text: String, base: Option<String>) -> Result<SaveResult> {
    let project = current.get()?;
    if project.root() != Path::new(&root) {
        return Err(say("專案已切換，未寫入", "Another document was opened, so nothing was saved").into());
    }
    let _one = writing();
    let done = project.save(doc, &text, base.as_deref())?;
    let daily = DAILY_AT.lock().unwrap_or_else(|e| e.into_inner()).as_deref() == Some(project.root());
    if let (true, Doc::Main, SaveResult::Saved { sha }) = (daily, doc, &done) {
        wrote(&window, &project, Content { text: Some(text), sha: Some(sha.clone()) });
    }
    Ok(done)
}

#[derive(Serialize)]
pub struct Analyzed {
    #[serde(flatten)]
    analysis: Analysis,
    links: Vec<Link>,
}

#[tauri::command(async)]
pub fn analyze(text: String, cards: Vec<Card>) -> Analyzed {
    let analysis = blocks::analyze(&text);
    let links = resolve(&analysis.blocks, &cards);
    Analyzed { analysis, links }
}

#[tauri::command(async)]
pub fn compare(left: String, right: String) -> Comparison {
    align(&left, &right)
}

#[tauri::command(async)]
pub fn import_file(current: State<Current>, path: String) -> Result<String> {
    let bytes = std::fs::read(&path).map_err(|e| say(format!("無法讀取圖片：{e}"), format!("Can’t read the image: {e}")))?;
    assets::import(current.get()?.root(), &bytes)
}

#[tauri::command(async)]
pub fn import_bytes(current: State<Current>, request: tauri::ipc::Request) -> Result<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(say("圖片資料格式不符", "The image data isn’t in the expected format").into());
    };
    assets::import(current.get()?.root(), bytes)
}

/// 唯一的外部連結出口，只放行三種協議。
#[tauri::command(async)]
pub fn open_link(app: AppHandle, url: String) -> Result<()> {
    let lower = url.to_ascii_lowercase();
    if !["http://", "https://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return Err(say("只能開啟 http、https 與 mailto 連結", "Only http, https and mailto links can be opened").into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn snapshot(current: State<Current>, label: String) -> Result<bool> {
    current.get()?.snapshot(label.trim(), "manual")
}

#[tauri::command(async)]
pub fn rename_version(current: State<Current>, id: String, label: String) -> Result<()> {
    current.get()?.rename_version(&id, label.trim())
}

#[tauri::command(async)]
pub fn keep(current: State<Current>, root: String, main: Option<String>, slides: Option<String>, label: String) -> Result<String> {
    let project = current.get()?;
    if project.root() != Path::new(&root) {
        return Err(say("專案已切換，未寫入", "Another document was opened, so nothing was saved").into());
    }
    project.keep(main, slides, &label)
}

#[tauri::command(async)]
pub fn history(current: State<Current>) -> Result<Vec<HistoryItem>> {
    current.get()?.history()
}

#[tauri::command(async)]
pub fn history_compare(current: State<Current>, id: String) -> Result<VersionCompare> {
    current.get()?.history_compare(&id)
}

#[tauri::command(async)]
pub fn rollback(current: State<Current>, id: String, main_only: bool) -> Result<Snapshot> {
    let project = current.get()?;
    project.rollback(&id, main_only)?;
    project.load()
}

#[tauri::command(async)]
pub fn audit_assets(current: State<Current>) -> Result<Vec<Asset>> {
    audit::audit(current.get()?.root())
}

/// 移到系統垃圾桶而不是直接刪除，誤刪仍可救回
pub fn trash(path: &Path) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| say(format!("無法移到垃圾桶：{}", e.localizedDescription()), format!("Couldn’t move it to the Trash: {}", e.localizedDescription())))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Err(say("目前只有 macOS 支援移到垃圾桶，請在檔案管理員中手動刪除", "Moving to the Trash only works on macOS for now. Delete the files yourself in your file manager.").into())
    }
}

#[tauri::command(async)]
pub fn discard_assets(current: State<Current>, paths: Vec<String>) -> Result<usize> {
    audit::discard(current.get()?.root(), &paths, trash)
}

#[tauri::command(async)]
pub fn compact_history(current: State<Current>, keep: usize) -> Result<usize> {
    current.get()?.compact_history(keep)
}
