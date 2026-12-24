//! 「Word 原檔」插件：匯入時留下原檔，之後把改過的字存成另一份 Word。怎麼放回去在 `crates/word-original`。

use crate::document::Current;
use crate::transfer::Importing;
use can_content_core::export::write_outside;
use can_content_core::language::say;
use can_content_core::project::Project;
use can_content_core::Result;
use can_word_original::{keep, kept, plan, write, write_partial, Why, FOLDER};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::State;

/// 還是同一份文件才做：問的時候可能已經換到別份
fn opened(current: &Current, root: &str) -> Result<Arc<Project>> {
    let project = current.get()?;
    if project.root() != Path::new(root) {
        return Err(say("已經換到別的文件", "Another document was opened").into());
    }
    Ok(project)
}

/// 只在匯入寫好之後叫；內容是真的匯入的那一份，不是現在磁碟上的
#[tauri::command(async)]
pub fn original_keep(current: State<Current>, importing: State<Importing>, root: String, path: PathBuf) -> Result<()> {
    let project = opened(&current, &root)?;
    let bytes = importing.take(&path).ok_or(say("找不到剛匯入的檔案", "The imported file is no longer available"))?;
    keep(project.root(), &path.file_name().unwrap_or_default().to_string_lossy(), &bytes).map(drop)
}

/// 這份文件留著哪些原檔，只有檔名
#[tauri::command(async)]
pub fn originals(current: State<Current>, root: String) -> Result<Vec<String>> {
    Ok(names(opened(&current, &root)?.root()))
}

fn names(root: &Path) -> Vec<String> {
    kept(root).iter().filter_map(|p| Some(p.strip_prefix(FOLDER)?.trim_start_matches('/').to_string())).collect()
}

/// 只讀得到清單上的檔案
fn read(root: &Path, name: &str) -> Result<Vec<u8>> {
    if !names(root).iter().any(|n| n == name) {
        return Err(say(format!("找不到原檔 {name}"), format!("Can’t find the original {name}")));
    }
    std::fs::read(root.join(FOLDER).join(name)).map_err(|e| say(format!("無法讀取：{e}"), format!("Can’t read it: {e}")))
}

/// 放不回去的一處
#[derive(Debug, Serialize)]
pub struct Place {
    /// main.md 的行號，1 起算；刪掉的段落是它原本該在的地方
    line: usize,
    /// 正文裡的那一段；刪掉的是原檔裡的
    text: String,
    why: String,
}

#[derive(Debug, Serialize)]
pub struct Check {
    /// 整份都不能改的原因
    locked: Option<String>,
    /// 放得回去的有幾處
    fits: usize,
    stuck: Vec<Place>,
}

#[tauri::command(async)]
pub fn original_check(current: State<Current>, root: String, name: String, text: String) -> Result<Check> {
    check(opened(&current, &root)?.root(), &name, &text)
}

fn check(root: &Path, name: &str, text: &str) -> Result<Check> {
    let plan = plan(&read(root, name)?, text)?;
    let mut stuck = plan.stuck();
    // 搬走的一段，原處與新的地方各算一次；看得到的是新的地方那一段
    let mut moved: Vec<String> = stuck.iter().filter(|p| p.why == Some(Why::Moved)).filter_map(|p| p.now.clone()).collect();
    stuck.retain(|p| {
        let gone = p.was.as_ref().filter(|_| p.why == Some(Why::Moved) && p.now.is_none());
        let twin = gone.and_then(|was| moved.iter().position(|m| m.trim() == was.trim()));
        twin.map(|i| moved.swap_remove(i)).is_none()
    });
    let stuck = stuck.into_iter().map(|p| Place { line: p.start, text: p.now.or(p.was).unwrap_or_default(), why: p.reason.unwrap_or_default() });
    Ok(Check { fits: plan.changed().len(), stuck: stuck.collect(), locked: plan.locked })
}

/// 存成專案外的另一份 Word，回傳有幾處仍是原檔的樣子。partial：看過清單之後，放得回去的先存
#[tauri::command(async)]
pub fn original_save(current: State<Current>, root: String, name: String, text: String, dest: PathBuf, partial: bool) -> Result<usize> {
    save(opened(&current, &root)?.root(), &name, &text, &dest, partial)
}

fn save(root: &Path, name: &str, text: &str, dest: &Path, partial: bool) -> Result<usize> {
    let original = read(root, name)?;
    let (bytes, left) = if partial {
        write_partial(&original, text).map(|p| (p.bytes, p.left.len()))
    } else {
        write(&original, text).map(|b| (b, 0))
    }
    .map_err(|e| e.reason)?;
    write_outside(root, dest, &bytes)?;
    Ok(left)
}

#[cfg(test)]
#[path = "../../crates/word-original/examples/sample.rs"]
#[allow(dead_code)]
mod sample;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transfer::written;
    use can_content_core::merge::{Draft, Target};
    use can_content_core::watch::watch;
    use can_content_core::{audit, history, merge, shelf};
    use std::io::Read;
    use std::sync::mpsc::channel;
    use std::time::Duration;

    fn parts(docx: &[u8]) -> Vec<(String, Vec<u8>)> {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(docx)).unwrap();
        (0..z.len())
            .map(|i| {
                let mut f = z.by_index(i).unwrap();
                let mut b = vec![];
                f.read_to_end(&mut b).unwrap();
                (String::from_utf8(f.name_raw().to_vec()).unwrap(), b)
            })
            .collect()
    }
    /// 主文件去掉文字節點的字
    fn frame(xml: &[u8]) -> String {
        let xml = std::str::from_utf8(xml).unwrap();
        xml.split("<w:t").map(|p| p.split_once("</w:t>").map_or(p.to_string(), |(_, rest)| rest.to_string())).collect::<Vec<_>>().join("<w:t")
    }

    /// 拖進一份 Word：資料夾裡是原版、正文和第一版，左邊看起來仍是一份文件
    #[test]
    fn a_dropped_word_file_becomes_a_folder_with_the_original_and_version_one() {
        let home = tempfile::tempdir().unwrap();
        let home = std::fs::canonicalize(home.path()).unwrap();
        let docx = sample::docx();
        let from = home.join("述職.docx");
        std::fs::write(&from, &docx).unwrap();
        let lib = home.join("文件");
        let root = shelf::create(&lib, "述職").unwrap();
        let project = Project::open(&root).unwrap();
        let mut draft = Draft::new(&root);
        draft.office(&from);
        let main = draft.sources[0].text();
        project.apply_import(&draft, &[Target::Main], "", &main).unwrap();
        crate::transfer::originals(&root, &draft.sources, &[Target::Main]);
        assert_eq!(std::fs::read(root.join("述職（原版）.docx")).unwrap(), docx);
        assert_eq!(std::fs::read_to_string(root.join("版本 1.md")).unwrap(), main);
        assert_eq!(std::fs::read_to_string(root.join("main.md")).unwrap(), main);
        let all = shelf::list_dir(&lib).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].kind, shelf::TreeKind::Bundle);
        assert_eq!(all[0].children.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["版本 1", "述職（原版）.docx"]);
        assert!(merge::scan(&root).unwrap().is_empty());
        assert!(from.is_file(), "外面的那一份不動");
    }

    /// 匯入 → 留著 → 改字 → 存回去，走的就是各個命令做的事
    #[test]
    fn an_import_keeps_the_original_and_only_the_edited_words_change() {
        let home = tempfile::tempdir().unwrap();
        let home = std::fs::canonicalize(home.path()).unwrap();
        let docx = sample::docx();
        let from = home.join("報告.docx");
        std::fs::write(&from, &docx).unwrap();
        let root = home.join("文件/報告");
        std::fs::create_dir_all(&root).unwrap();
        let project = Arc::new(Project::open(&root).unwrap());

        let mut draft = Draft::new(&root);
        draft.office(&from);
        draft.office(&from);
        let main = draft.sources[0].text();
        // 讀完之後，外面的檔案被改掉、甚至不見了
        std::fs::remove_file(&from).unwrap();
        let targets = [Target::Main, Target::Skip];
        project.apply_import(&draft, &targets, "", &main).unwrap();
        let mut filed = written(draft.sources, &targets);
        assert_eq!(filed.len(), 1, "沒進正文的不留");
        let (path, bytes) = filed.pop().unwrap();
        assert_eq!((&path, &bytes), (&from, &docx));

        // 監看著的時候收進去：不算有人改了文件
        let (tx, rx) = channel();
        let watching = watch(project.clone(), move |e| drop(tx.send(format!("{e:?}")))).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        while rx.try_recv().is_ok() {}
        let versions = std::fs::read(root.join(history::FILE)).unwrap();
        keep(&root, "報告.docx", &bytes).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(800)).is_err());
        drop(watching);
        assert_eq!(std::fs::read(root.join("_word/報告.docx")).unwrap(), docx);
        assert_eq!(std::fs::read_to_string(root.join("main.md")).unwrap(), main, "正文沒有多任何記號");
        assert_eq!(std::fs::read(root.join(history::FILE)).unwrap(), versions);
        assert!(audit::audit(&root).unwrap().iter().all(|a| a.path.starts_with("_assets/")));
        assert!(merge::scan(&root).unwrap().is_empty());
        assert_eq!(shelf::browse(&home.join("文件")).unwrap().folders.iter().filter(|f| f.document).count(), 1);
        assert!(shelf::is_library(&home.join("文件")) && !shelf::is_library(&root));
        assert!(std::fs::remove_dir(&root).is_err(), "收回空文件時不會動到它");
        assert_eq!(names(&root), ["報告.docx"]);

        // 改三段：標題、混合格式、有註解與註腳的
        let mut text = main.clone();
        for (a, b) in sample::EDITS {
            assert_eq!(text.matches(a).count(), 1, "{a}\n{text}");
            text = text.replace(a, b);
        }
        let c = check(&root, "報告.docx", &text).unwrap();
        assert_eq!((c.locked, c.fits, c.stuck.len()), (None, 3, 0));
        let out = home.join("改好.docx");
        assert_eq!(save(&root, "報告.docx", &text, &out, false).unwrap(), 0);
        let (a, b) = (parts(&docx), parts(&std::fs::read(&out).unwrap()));
        assert_eq!(a.iter().map(|p| &p.0).collect::<Vec<_>>(), b.iter().map(|p| &p.0).collect::<Vec<_>>());
        for ((name, was), (_, now)) in a.iter().zip(&b) {
            if name == "word/document.xml" {
                assert!(was != now && frame(was) == frame(now), "只有字不同");
            } else {
                assert_eq!(was, now, "{name}");
            }
        }
        let mut again = Draft::new(&root);
        again.office(&out);
        let tagless = |s: &str| s.split("[^").map(|p| p.split_once('-').map_or(p, |x| x.1).to_string()).collect::<Vec<_>>().join("[^");
        assert_eq!(tagless(&again.sources[0].text()), tagless(&text));

        // 有放不回去的：說出哪一行、為什麼；全部才存的不寫，看過之後其餘照存
        let more = text.replace("三月", "四月") + "\n\n最後加的一段。";
        let c = check(&root, "報告.docx", &more).unwrap();
        assert_eq!((c.fits, c.stuck.len()), (3, 2));
        assert_eq!((c.stuck[1].line, c.stuck[1].text.as_str()), (more.lines().count(), "最後加的一段。"));
        assert!(c.stuck[0].text.contains("四月") && c.stuck[0].why.contains("表格"));
        let second = home.join("其餘.docx");
        assert!(save(&root, "報告.docx", &more, &second, false).is_err() && !second.exists());
        assert_eq!(save(&root, "報告.docx", &more, &second, true).unwrap(), 2);
        assert_eq!(std::fs::read(&second).unwrap(), std::fs::read(&out).unwrap());

        // 搬走的一段只說一次，指著新的地方；真的刪掉的指著原本的位置
        let (first, rest) = text.split_once("\n\n").unwrap();
        let c = check(&root, "報告.docx", &format!("{rest}\n\n{first}")).unwrap();
        assert_eq!(c.stuck.iter().filter(|p| p.text == first).count(), 1, "{c:#?}");
        let c = check(&root, "報告.docx", &main.replace("最後一段是一般的字，前面的圖片與表格都留在原來的位置。", "")).unwrap();
        assert!(c.fits == 0 && c.stuck.len() == 1 && c.stuck[0].text.starts_with("最後一段"));

        // 只能寫到外面，也只讀得到清單上的原檔；原檔始終沒有變
        assert!(save(&root, "報告.docx", &text, &root.join("_word/報告.docx"), false).is_err());
        assert!(check(&root, "../main.md", &text).is_err());
        assert_eq!(std::fs::read(root.join("_word/報告.docx")).unwrap(), docx);
    }
}
