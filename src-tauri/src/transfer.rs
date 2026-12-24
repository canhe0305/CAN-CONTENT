//! 匯入（讀檔、預覽、套用）與匯出（PDF、Word、網頁、PowerPoint）。

use can_content_core::language::say;
use crate::document::Current;
use crate::print;
use base64::Engine;
use can_content_core::export::write_outside;
use can_content_core::merge::{self, Draft, PdfItem, Plan, Source, Target};
use can_content_core::noise::Noise;
use can_content_core::project::Snapshot;
use can_content_core::{docx, versions, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// 拖進視窗的檔案，介面只拿得到內容、拿不到路徑；先放在暫存資料夾，匯入結束就清掉
pub fn stash_dir() -> PathBuf {
    std::env::temp_dir().join(format!("can-content-{}", std::process::id()))
}

#[tauri::command(async)]
pub fn stash(request: tauri::ipc::Request) -> Result<String> {
    let header = |k: &str| {
        let v = request.headers().get(k).and_then(|v| v.to_str().ok()).ok_or(say("缺少檔名", "The file name is missing"))?;
        Ok::<_, String>(percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned())
    };
    let (name, slot) = (header("name")?, header("slot")?);
    let name = Path::new(&name).file_name().ok_or(say("檔名不正確", "That file name isn’t valid"))?.to_owned();
    let slot: u32 = slot.parse().map_err(|_| say("檔名不正確", "That file name isn’t valid"))?;
    let Some(bytes) = crate::bytes::of(&request) else {
        return Err(say("檔案資料格式不符", "The file data isn’t in the expected format").into());
    };
    // 不同資料夾可能有同名檔案，各放一格
    let dir = stash_dir().join(slot.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| say(format!("無法暫存檔案：{e}"), format!("Couldn’t store the file temporarily: {e}")))?;
    let path = dir.join(name);
    std::fs::write(&path, &bytes).map_err(|e| say(format!("無法暫存檔案：{e}"), format!("Couldn’t store the file temporarily: {e}")))?;
    Ok(path.to_string_lossy().into())
}

/// 解析結果留在這裡，直到用戶確認或關閉匯入視窗
#[derive(Default)]
pub struct Importing {
    draft: Mutex<Option<Draft>>,
    /// 剛寫進正文的 Word 檔：（從哪裡來，讀到的那份內容）。匯入視窗一關就放掉
    written: Mutex<Vec<(PathBuf, Vec<u8>)>>,
}

impl Importing {
    fn draft(&self) -> MutexGuard<'_, Option<Draft>> {
        self.draft.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn written(&self) -> MutexGuard<'_, Vec<(PathBuf, Vec<u8>)>> {
        self.written.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// 拿走剛匯入的那份內容；檔案之後在外面被改或被刪都不影響
    pub fn take(&self, path: &Path) -> Option<Vec<u8>> {
        let mut all = self.written();
        let at = all.iter().position(|(p, _)| p == path)?;
        Some(all.swap_remove(at).1)
    }
}

#[tauri::command(async)]
pub fn import_scan(current: State<Current>) -> Result<Vec<PathBuf>> {
    merge::scan(current.get()?.root())
}

/// 只供 PDF 解析使用；PDF.js 在介面端執行，需要原始位元組
#[tauri::command(async)]
pub fn read_pdf(path: PathBuf) -> Result<tauri::ipc::Response> {
    if merge::kind_of(&path) != Some("pdf") {
        return Err(say("不是 PDF 檔案", "This isn’t a PDF").into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| say(format!("無法讀取：{e}"), format!("Can’t read it: {e}")))
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PdfPart {
    Heading { level: usize, text: String },
    Paragraph { text: String },
    Item { text: String },
    Image { base64: String },
}

#[derive(Deserialize)]
pub struct Incoming {
    path: PathBuf,
    #[serde(default)]
    items: Vec<PdfPart>,
    #[serde(default)]
    warnings: Vec<String>,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct Parsed {
    name: String,
    kind: &'static str,
    slides: usize,
    /// 併入正文時的內容
    text: String,
    warnings: Vec<String>,
    error: Option<String>,
    noise: Noise,
}

pub fn draft_of(root: &Path, files: Vec<Incoming>) -> (Draft, Vec<&'static str>) {
    let mut draft = Draft::new(root);
    let kinds: Vec<_> = files.iter().map(|f| merge::kind_of(&f.path).unwrap_or("")).collect();
    for (f, kind) in files.into_iter().zip(&kinds) {
        if *kind != "pdf" {
            draft.office(&f.path);
            continue;
        }
        let items = f.items.into_iter().filter_map(|i| {
            Some(match i {
                PdfPart::Heading { level, text } => PdfItem::Heading { level, text },
                PdfPart::Paragraph { text } => PdfItem::Paragraph { text },
                PdfPart::Item { text } => PdfItem::Item { text },
                PdfPart::Image { base64 } => {
                    PdfItem::Image { bytes: base64::engine::general_purpose::STANDARD.decode(base64).ok()? }
                }
            })
        });
        draft.pdf(&f.path, items.collect(), f.warnings, f.error);
    }
    (draft, kinds)
}

#[tauri::command(async)]
pub fn import_parse(current: State<Current>, importing: State<Importing>, files: Vec<Incoming>) -> Result<Vec<Parsed>> {
    let (draft, kinds) = draft_of(current.get()?.root(), files);
    let out = draft
        .sources
        .iter()
        .zip(kinds)
        .map(|(s, kind)| Parsed {
            name: s.name.clone(),
            kind,
            slides: s.slides.len(),
            text: s.text(),
            warnings: s.warnings.clone(),
            error: s.error.clone(),
            noise: s.noise.clone(),
        })
        .collect();
    *importing.draft() = Some(draft);
    Ok(out)
}

/// 尚未寫入 _assets 的圖片，供對照時預覽
#[tauri::command(async)]
pub fn import_image(importing: State<Importing>, path: String) -> Result<tauri::ipc::Response> {
    let guard = importing.draft();
    let bytes = guard.as_ref().and_then(|d| d.media.files.get(&path)).ok_or(say("找不到圖片", "Can’t find the image"))?;
    Ok(tauri::ipc::Response::new(bytes.clone()))
}

#[tauri::command(async)]
pub fn import_plan(current: State<Current>, importing: State<Importing>, targets: Vec<Target>, main: String) -> Result<Plan> {
    let guard = importing.draft();
    current.get()?.plan_import(guard.as_ref().ok_or(say("請重新選擇檔案", "Please choose the files again"))?, &targets, &main)
}

/// 字進了正文的 Word 檔
pub fn written(sources: Vec<Source>, targets: &[Target]) -> Vec<(PathBuf, Vec<u8>)> {
    let main = sources.into_iter().zip(targets).filter(|(s, t)| **t == Target::Main && !s.original.is_empty());
    main.map(|(s, _)| (s.path, s.original)).collect()
}

#[tauri::command(async)]
pub fn import_apply(
    current: State<Current>,
    importing: State<Importing>,
    targets: Vec<Target>,
    base: String,
    main: String,
) -> Result<Snapshot> {
    let project = current.get()?;
    let mut guard = importing.draft();
    project.apply_import(guard.as_ref().ok_or(say("請重新選擇檔案", "Please choose the files again"))?, &targets, &base, &main)?;
    let sources = guard.take().map(|d| d.sources).unwrap_or_default();
    if !project.is_note() {
        originals(project.root(), &sources, &targets);
    }
    *importing.written() = written(sources, &targets);
    project.load()
}

/// 匯入的檔案原封不動放在文件旁邊。放不進去不影響匯入：字已經在正文裡，原來的檔案也還在原處
pub fn originals(root: &Path, sources: &[Source], targets: &[Target]) {
    let used = sources.iter().zip(targets).filter(|(s, t)| **t != Target::Skip && s.error.is_none());
    for (s, _) in used.filter(|(s, _)| merge::kind_of(&s.path) != Some("md") && s.path.parent() != Some(root)) {
        // Word 用讀到的那一份，外面的檔案之後可能已經改了
        let bytes = if s.original.is_empty() { std::fs::read(&s.path).ok() } else { Some(s.original.clone()) };
        if let (Some(bytes), Some(name)) = (bytes, s.path.file_name()) {
            let _ = versions::keep_original(root, &name.to_string_lossy(), &bytes);
        }
    }
}

#[tauri::command(async)]
pub fn import_cancel(importing: State<Importing>) {
    let _ = std::fs::remove_dir_all(stash_dir());
    *importing.draft() = None;
    importing.written().clear();
}

#[tauri::command(async)]
pub fn export_text(current: State<Current>, dest: String, text: String) -> Result<()> {
    write_outside(current.get()?.assets_dir(), Path::new(&dest), text.as_bytes())
}

/// 二進位內容走原始通道；目標路徑經百分號編碼放在標頭
#[tauri::command(async)]
pub fn export_bytes(current: State<Current>, request: tauri::ipc::Request) -> Result<()> {
    let dest = request.headers().get("dest").and_then(|v| v.to_str().ok()).ok_or(say("缺少目標路徑", "The destination is missing"))?;
    let dest = percent_encoding::percent_decode_str(dest).decode_utf8_lossy();
    let Some(bytes) = crate::bytes::of(&request) else {
        return Err(say("匯出資料格式不符", "The exported data isn’t in the expected format").into());
    };
    write_outside(current.get()?.assets_dir(), Path::new(dest.as_ref()), &bytes)
}

#[tauri::command(async)]
pub fn export_pdf(app: AppHandle, current: State<Current>, dest: String, html: String, slides: bool) -> Result<()> {
    let page = if slides {
        print::Page { width: 960.0, height: 540.0, margin: 0.0 }
    } else {
        print::Page { width: 595.0, height: 842.0, margin: 64.0 }
    };
    let project = current.get()?;
    write_outside(project.assets_dir(), Path::new(&dest), &print::to_pdf(&app, html, page)?)
}

#[derive(Deserialize)]
pub struct Png {
    base64: String,
    width: u32,
    height: u32,
}

#[tauri::command(async)]
pub fn export_docx(current: State<Current>, dest: String, text: String, images: HashMap<String, Png>, looks: docx::Looks) -> Result<()> {
    let images = images
        .into_iter()
        .map(|(k, i)| {
            let png = base64::engine::general_purpose::STANDARD.decode(i.base64).map_err(|e| e.to_string())?;
            Ok((k, docx::Image { png, width: i.width, height: i.height }))
        })
        .collect::<Result<_>>()?;
    write_outside(current.get()?.assets_dir(), Path::new(&dest), &docx::build(&text, &images, &looks)?)
}

#[tauri::command(async)]
pub fn reveal(app: AppHandle, path: String) -> Result<()> {
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}
