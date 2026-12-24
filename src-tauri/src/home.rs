//! 首頁：資料夾清單、瀏覽、建立與移除文件。

use can_content_core::language::say;
use can_content_core::shelf::{self, Libraries, Listing, Paper, TreeNode};
use can_content_core::{versions, Result};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub fn shelf_file(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_data_dir().map(|d| d.join("recent.json")).map_err(|e| e.to_string())
}

pub fn libraries_file(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_data_dir().map(|d| d.join("folders.json")).map_err(|e| e.to_string())
}

pub fn library(app: &AppHandle) -> Result<Libraries> {
    let home = app.path().document_dir().map_err(|e| e.to_string())?.join("CAN CONTENT");
    let home = std::fs::canonicalize(&home).unwrap_or(home);
    Ok(Libraries::load(&libraries_file(app)?, &home, &shelf_file(app)?))
}

pub fn change_library(app: &AppHandle, change: impl FnOnce(&mut Libraries)) -> Result<()> {
    // 讀、改、寫是一件事，兩邊同時改不會互相蓋掉；沒變就不寫
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let file = libraries_file(app)?;
    let mut l = library(app)?;
    let was = l.clone();
    change(&mut l);
    if l != was || !file.exists() {
        l.save(&file)?;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Folder {
    path: PathBuf,
    name: String,
    missing: bool,
    current: bool,
}

/// 第一個是預設的
#[tauri::command(async)]
pub fn libraries(app: AppHandle) -> Result<Vec<Folder>> {
    let l = library(&app)?;
    Ok(l.all
        .iter()
        .enumerate()
        .map(|(i, p)| Folder {
            path: p.clone(),
            name: p.file_name().unwrap_or(p.as_os_str()).to_string_lossy().into(),
            // 預設的在第一份文件建立時才產生
            missing: i > 0 && !p.is_dir(),
            current: *p == l.current,
        })
        .collect())
}

#[tauri::command(async)]
pub fn is_library(path: PathBuf) -> bool {
    shelf::is_library(&path)
}

#[tauri::command(async)]
pub fn browse(path: PathBuf) -> Result<Listing> {
    shelf::browse(&path)
}

/// 常去的地方：家目錄底下的幾個與外接磁碟
#[tauri::command(async)]
pub fn places(app: AppHandle) -> Vec<(String, PathBuf)> {
    let p = app.path();
    #[cfg_attr(target_os = "linux", allow(unused_mut))]
    let mut out: Vec<(String, PathBuf)> = [(say("桌面", "Desktop"), p.desktop_dir()), (say("文件", "Documents"), p.document_dir()), (say("下載", "Downloads"), p.download_dir()), (say("個人", "Home"), p.home_dir())]
        .into_iter()
        .filter_map(|(n, d)| Some((n.into(), d.ok()?)))
        .collect();
    #[cfg(target_os = "macos")]
    out.extend(std::fs::read_dir("/Volumes").into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| (e.file_name().to_string_lossy().into(), e.path())));
    #[cfg(windows)]
    out.extend(('C'..='Z').map(|c| (format!("{c}:"), PathBuf::from(format!("{c}:\\")))).filter(|(_, p)| p.is_dir()));
    out
}

/// 在這裡開一個新的資料夾並換過去
#[tauri::command(async)]
pub fn new_library(app: AppHandle, parent: PathBuf, name: String) -> Result<()> {
    enter_library(app, shelf::create(&parent, &name)?, true)
}

/// 換到這個資料夾；create 時不存在就建立，既有的內容不動
#[tauri::command(async)]
pub fn enter_library(app: AppHandle, path: PathBuf, create: bool) -> Result<()> {
    if create {
        std::fs::create_dir_all(&path).map_err(|e| say(format!("無法建立資料夾：{e}"), format!("Couldn’t create the folder: {e}")))?;
        shelf::guide(&path);
    }
    let path = std::fs::canonicalize(&path).unwrap_or(path);
    change_library(&app, |l| l.enter(&path))
}

#[tauri::command(async)]
pub fn leave_library(app: AppHandle, path: PathBuf) -> Result<()> {
    change_library(&app, |l| l.leave(&path))
}

#[tauri::command(async)]
pub fn papers(app: AppHandle) -> Result<Vec<Paper>> {
    Ok(library(&app)?.papers(&shelf_file(&app)?))
}

#[tauri::command(async)]
pub fn remember(app: AppHandle, path: PathBuf) -> Result<()> {
    change_library(&app, |l| l.hidden.retain(|p| *p != path))?;
    shelf::remember(&shelf_file(&app)?, &path)
}

#[tauri::command(async)]
pub fn forget(app: AppHandle, path: PathBuf) -> Result<()> {
    change_library(&app, |l| {
        if l.owns(&path) && !l.hidden.contains(&path) {
            l.hidden.push(path.clone());
        }
    })?;
    shelf::forget(&shelf_file(&app)?, &path)
}

/// 新文件放在目前的資料夾，不必先想好位置
#[tauri::command(async)]
pub fn create_project(app: AppHandle, name: String) -> Result<String> {
    let l = library(&app)?;
    // 外接磁碟拔掉時不要在原處造出一個空的
    if l.current != l.all[0] && !l.current.is_dir() {
        return Err(say(format!("找不到資料夾 {}", l.current.display()), format!("Can’t find the folder {}", l.current.display())));
    }
    let path = shelf::create(&l.current, &name)?;
    // Obsidian 庫有自己的說明檔
    if !l.current.join(".obsidian").is_dir() {
        shelf::guide(&l.current);
    }
    Ok(path.to_string_lossy().into())
}

/// 只讀目前資料夾最上一層，子資料夾展開時才用 list_dir 按需載入（大型 Obsidian 庫也不卡）
#[tauri::command(async)]
pub fn tree(app: AppHandle) -> Result<Vec<TreeNode>> {
    let l = library(&app)?;
    shelf::list_in(&l.current, Some(&l.current))
}

#[tauri::command(async)]
pub fn list_dir(app: AppHandle, path: PathBuf) -> Result<Vec<TreeNode>> {
    shelf::list_in(&path, Some(&library(&app)?.current))
}

/// 複製成另一份文件，放在原來的旁邊
#[tauri::command(async)]
pub fn duplicate(app: AppHandle, path: PathBuf) -> Result<PathBuf> {
    shelf::duplicate(&path, Some(&library(&app)?.current))
}

/// 唯讀讀取單檔 .md 或舊式文件包的 main.md（給並排對照用，不動磁碟）
#[tauri::command(async)]
pub fn read_note(path: PathBuf) -> Result<String> {
    let target = if path.is_dir() { path.join("main.md") } else { path };
    std::fs::read_to_string(&target)
        .map(|s| s.replace("\r\n", "\n"))
        .map_err(|e| say(format!("無法讀取：{e}"), format!("Can’t read it: {e}")))
}

/// 在指定資料夾（預設目前資料夾）建立純單檔 .md
#[tauri::command(async)]
pub fn create_note(app: AppHandle, dir: Option<PathBuf>, name: String) -> Result<String> {
    let l = library(&app)?;
    let target = dir.unwrap_or_else(|| l.current.clone());
    if l.current != l.all[0] && !target.is_dir() && !l.current.is_dir() {
        return Err(say(format!("找不到資料夾 {}", l.current.display()), format!("Can’t find the folder {}", l.current.display())));
    }
    let path = shelf::create_note(&target, &name)?;
    Ok(path.to_string_lossy().into())
}

/// 在指定資料夾（預設目前資料夾）建立子資料夾
#[tauri::command(async)]
pub fn create_folder(app: AppHandle, parent: Option<PathBuf>, name: String) -> Result<String> {
    let l = library(&app)?;
    let target = parent.unwrap_or_else(|| l.current.clone());
    let path = shelf::create(&target, &name)?;
    Ok(path.to_string_lossy().into())
}

/// 重新命名 .md 單檔或資料夾（若為庫內單檔，同步移動 .can-content 側邊紀錄）
#[tauri::command(async)]
pub fn rename_entry(app: AppHandle, path: PathBuf, name: String) -> Result<String> {
    let l = library(&app)?;
    let vault = (path.starts_with(&l.current)).then_some(l.current.as_path());
    let next = shelf::rename_entry(&path, &name, vault)?;
    let _ = shelf_file(&app).and_then(|f| {
        let _ = shelf::forget(&f, &path);
        shelf::remember(&f, &next)
    });
    Ok(next.to_string_lossy().into())
}

/// 把檔案或資料夾移到系統垃圾桶／資源回收桶
#[tauri::command(async)]
pub fn trash_entry(app: AppHandle, path: PathBuf) -> Result<()> {
    // 接在它底下的版本一起走，免得留下沒有主人的資料夾
    let own = versions::folder_of(&path);
    let own = (path.is_file() && !versions::list(&own).is_empty()).then_some(own);
    crate::document::trash(&path)?;
    if let Some(own) = own {
        let _ = crate::document::trash(&own);
    }
    let _ = shelf_file(&app).and_then(|f| shelf::forget(&f, &path));
    Ok(())
}

/// 取消匯入時收回剛建立的空資料夾或空單檔
#[tauri::command(async)]
pub fn drop_empty(app: AppHandle, path: PathBuf) -> Result<()> {
    let removed = if path.is_dir() {
        std::fs::remove_dir(&path).is_ok()
    } else if path.is_file() && std::fs::metadata(&path).is_ok_and(|m| m.len() == 0) {
        std::fs::remove_file(&path).is_ok()
    } else {
        false
    };
    if removed {
        shelf::forget(&shelf_file(&app)?, &path)?;
    }
    Ok(())
}
