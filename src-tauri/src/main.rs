#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use can_input_core::blocks::{self, Analysis};
use can_input_core::project::{External, HistoryDiff, HistoryItem, Project, SaveResult, Snapshot};
use can_input_core::watch::{watch, Watch};
use can_input_core::Result;
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
struct Current(Mutex<Option<(Arc<Project>, Watch)>>);

impl Current {
    fn get(&self) -> Result<Arc<Project>> {
        let guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().map(|(p, _)| p.clone()).ok_or_else(|| "尚未開啟專案".into())
    }
}

/// 帶上 root，讓介面丟棄切換專案前的遲到事件
#[derive(Clone, Serialize)]
struct Payload {
    root: String,
    event: External,
}

// 全部標為 async：磁碟工作不佔用介面主執行緒

#[tauri::command(async)]
fn initial_path() -> Option<String> {
    std::env::args().nth(1).filter(|p| Path::new(p).is_dir())
}

#[tauri::command(async)]
fn open_project(app: AppHandle, current: State<Current>, path: String) -> Result<Snapshot> {
    let project = Arc::new(Project::open(Path::new(&path))?);
    let root = project.root().to_string_lossy().into_owned();
    let watcher = watch(project.clone(), move |event| {
        let _ = app.emit("external", Payload { root: root.clone(), event });
    })?;
    let snapshot = project.load()?;
    *current.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((project, watcher));
    Ok(snapshot)
}

#[tauri::command(async)]
fn save_main(current: State<Current>, root: String, text: String, base: Option<String>) -> Result<SaveResult> {
    let project = current.get()?;
    if project.root() != Path::new(&root) {
        return Err("專案已切換，未寫入".into());
    }
    project.save_main(&text, base.as_deref())
}

#[tauri::command(async)]
fn analyze(text: String) -> Analysis {
    blocks::analyze(&text)
}

#[tauri::command(async)]
fn snapshot(current: State<Current>, label: String) -> Result<bool> {
    current.get()?.snapshot(label.trim(), "manual")
}

#[tauri::command(async)]
fn history(current: State<Current>) -> Result<Vec<HistoryItem>> {
    current.get()?.history()
}

#[tauri::command(async)]
fn history_diff(current: State<Current>, id: String) -> Result<HistoryDiff> {
    current.get()?.history_diff(&id)
}

#[tauri::command(async)]
fn rollback(current: State<Current>, id: String, main_only: bool) -> Result<Snapshot> {
    let project = current.get()?;
    project.rollback(&id, main_only)?;
    project.load()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Current::default())
        .invoke_handler(tauri::generate_handler![
            initial_path, open_project, save_main, analyze, snapshot, history, history_diff, rollback
        ])
        .run(tauri::generate_context!())
        .expect("CAN-INPUT 啟動失敗");
}
