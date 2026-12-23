use crate::fsio::{atomic_write, read_opt, remove_opt, sha256, Staged};
use crate::history::{self, State};
use crate::merge::{merge, Draft, Plan, Target};
use crate::{assets, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// 介面目前已知的磁碟版本。監聽回調只在磁碟哈希與此不同時才通知，
/// 因此自己的寫入天然不會回環，也不需要計時過期的登記表。
#[derive(Default)]
struct Known {
    main: Option<String>,
    slides: Option<String>,
}

impl Known {
    fn of(&mut self, doc: Doc) -> &mut Option<String> {
        match doc {
            Doc::Main => &mut self.main,
            Doc::Slides => &mut self.slides,
        }
    }
}

pub struct Project {
    root: PathBuf,
    /// 同時充當磁碟鎖：寫入與監聽讀取互斥，監聽不會讀到「已登記、未落盤」的中間態。
    known: Mutex<Known>,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Doc {
    Main,
    Slides,
}

/// 介面看到的一份檔案：main.md 統一為 LF，slides.json 統一為規範格式。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Content {
    pub text: Option<String>,
    /// 磁碟原始位元組的哈希
    pub sha: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub root: String,
    pub name: String,
    pub main: Content,
    pub slides: Content,
    pub slides_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SaveResult {
    Saved { sha: String },
    /// 磁碟已被外部改動，未寫入任何內容
    Conflict { text: String, sha: String },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum External {
    Main(Content),
    MainUnreadable { error: String },
    Slides(Content),
    /// 可能是外部工具寫到一半；保留記憶體中的有效版本並稍後重試
    SlidesInvalid { error: String },
    Assets { names: Vec<String> },
}

#[derive(Debug, Clone, Serialize)]
pub struct HistoryItem {
    pub id: String,
    pub timestamp: String,
    pub label: String,
    pub trigger: String,
    pub main_changed: bool,
    pub slides_changed: bool,
    pub restorable: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct VersionCompare {
    /// 該版本的正文
    pub main_then: String,
    pub slides_now: Option<String>,
    pub slides_then: Option<String>,
    pub main_changed: bool,
    pub slides_changed: bool,
}

fn sha_of(text: &str) -> String {
    sha256(text.as_bytes())
}

/// 磁碟原文轉為介面使用的形式
fn view(doc: Doc, raw: &str) -> Result<String> {
    match doc {
        Doc::Main => Ok(raw.replace("\r\n", "\n")),
        Doc::Slides => {
            let v: serde_json::Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
            if v["schema_version"] != 1 || !v["slides"].is_array() {
                return Err("不是 schema_version 1 的投影清單".into());
            }
            Ok(history::canonical_json(&v))
        }
    }
}

fn content(doc: Doc, raw: Option<&str>) -> Result<Content> {
    Ok(Content { text: raw.map(|t| view(doc, t)).transpose()?, sha: raw.map(sha_of) })
}

impl Project {
    pub fn open(root: &Path) -> Result<Self> {
        // 正規化路徑，否則 macOS 的 /var 與 /private/var 會讓監聽事件對不上
        let root = std::fs::canonicalize(root).map_err(|e| format!("無法開啟資料夾：{e}"))?;
        if !root.is_dir() {
            return Err("請選擇資料夾".into());
        }
        Ok(Project { root, known: Mutex::default() })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
    fn path(&self, doc: Doc) -> PathBuf {
        self.root.join(match doc {
            Doc::Main => "main.md",
            Doc::Slides => "slides.json",
        })
    }
    fn lock(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn load(&self) -> Result<Snapshot> {
        let mut known = self.lock();
        let main = content(Doc::Main, read_opt(&self.path(Doc::Main))?.as_deref())?;
        let raw = read_opt(&self.path(Doc::Slides))?;
        let sha = raw.as_deref().map(sha_of);
        let (slides, slides_error) = match content(Doc::Slides, raw.as_deref()) {
            Ok(c) => (c, None),
            Err(e) => (Content { text: None, sha: sha.clone() }, Some(e)),
        };
        // 壞掉的 slides.json 不登記為已知，修好後（即使哈希相同）監聽仍會通知
        known.slides = if slides_error.is_some() { None } else { sha };
        known.main = main.sha.clone();
        Ok(Snapshot {
            root: self.root.to_string_lossy().into(),
            name: self.root.file_name().unwrap_or_default().to_string_lossy().into(),
            main,
            slides,
            slides_error,
        })
    }

    /// base 是介面內容所依據的磁碟哈希；磁碟已變則拒絕覆寫。
    pub fn save(&self, doc: Doc, text: &str, base: Option<&str>) -> Result<SaveResult> {
        let mut known = self.lock();
        let path = self.path(doc);
        let mut out = view(doc, text)?;
        if let Some(raw) = read_opt(&path)? {
            let sha = sha_of(&raw);
            let disk = view(doc, &raw)
                .map_err(|e| format!("磁碟上的檔案目前無法解析，為避免覆蓋而未寫入（{e}）"))?;
            let same = disk == out;
            if same || base != Some(sha.as_str()) {
                *known.of(doc) = Some(sha.clone());
                return Ok(if same {
                    SaveResult::Saved { sha }
                } else {
                    SaveResult::Conflict { text: disk, sha }
                });
            }
            if doc == Doc::Main && raw.contains("\r\n") {
                out = out.replace('\n', "\r\n"); // 尊重檔案原有行尾
            }
        }
        let sha = sha_of(&out);
        atomic_write(&path, out.as_bytes())?;
        *known.of(doc) = Some(sha.clone());
        Ok(SaveResult::Saved { sha })
    }

    /// 接在正文最後面；檔案不存在就以 title 開頭。回傳加之前與之後的內容。
    pub fn append(&self, title: &str, text: &str) -> Result<(String, Content)> {
        let mut known = self.lock();
        let path = self.path(Doc::Main);
        let raw = read_opt(&path)?;
        let before = raw.as_deref().map(|r| view(Doc::Main, r)).transpose()?.unwrap_or_else(|| format!("# {title}\n"));
        let mut out = format!("{}\n\n{}\n", before.trim_end(), text.trim());
        if raw.is_some_and(|r| r.contains("\r\n")) {
            out = out.replace('\n', "\r\n");
        }
        atomic_write(&path, out.as_bytes())?;
        let now = content(Doc::Main, Some(&out))?;
        known.main = now.sha.clone();
        Ok((before, now))
    }

    /// 重新讀取磁碟，僅在與已知版本不同時回傳。
    pub fn poll(&self, doc: Doc) -> Option<External> {
        let mut known = self.lock();
        let raw = read_opt(&self.path(doc));
        if let Ok(t) = &raw {
            if t.as_deref().map(sha_of) == *known.of(doc) {
                return None;
            }
        }
        match (doc, raw.and_then(|t| content(doc, t.as_deref()))) {
            (_, Ok(c)) => {
                *known.of(doc) = c.sha.clone();
                Some(match doc {
                    Doc::Main => External::Main(c),
                    Doc::Slides => External::Slides(c),
                })
            }
            (Doc::Main, Err(error)) => Some(External::MainUnreadable { error }),
            (Doc::Slides, Err(error)) => Some(External::SlidesInvalid { error }),
        }
    }

    pub fn read_slides(&self) -> Result<Content> {
        let _guard = self.lock();
        content(Doc::Slides, read_opt(&self.path(Doc::Slides))?.as_deref())
    }

    /// 內容與上一筆快照相同時不寫入，回傳 false。
    pub fn snapshot(&self, label: &str, trigger: &str) -> Result<bool> {
        let _guard = self.lock();
        let past = history::replay(&self.root)?;
        let now = history::current(&self.root)?;
        let added = self.append_if_changed(&past, &now, label, trigger)?;
        // 內容沒變但取了名字，就是替最新的這一版命名
        if let (false, false, Some(last)) = (added, label.is_empty(), past.last()) {
            history::rename(&self.root, &last.record.id, label)?;
            return Ok(true);
        }
        Ok(added)
    }

    pub fn rename_version(&self, id: &str, label: &str) -> Result<()> {
        let _guard = self.lock();
        history::rename(&self.root, id, label)
    }

    /// 檔案已經被別的程式改掉，把改動前的內容留成一版；已經有同樣的一版就用那一版。回傳版本的 id。
    pub fn keep(&self, main: Option<String>, slides: Option<String>, label: &str) -> Result<String> {
        let _guard = self.lock();
        let slides = match slides {
            Some(t) => Some(history::canonical_json(&serde_json::from_str(&t).map_err(|e| e.to_string())?)),
            None => None,
        };
        let state = State { main, slides };
        let past = history::replay(&self.root)?;
        if let Some(r) = past.iter().rev().find(|r| r.state.as_ref() == Some(&state)) {
            return Ok(r.record.id.clone());
        }
        Ok(history::append(&self.root, &past, &state, label, "before_outside")?.id)
    }

    fn append_if_changed(
        &self,
        past: &[history::Replayed],
        now: &State,
        label: &str,
        trigger: &str,
    ) -> Result<bool> {
        let same = match past.last() {
            Some(r) => r.state.as_ref() == Some(now),
            None => *now == State::default(),
        };
        if !same {
            history::append(&self.root, past, now, label, trigger)?;
        }
        Ok(!same)
    }

    /// 由新到舊
    pub fn history(&self) -> Result<Vec<HistoryItem>> {
        let _guard = self.lock();
        let mut prev = (String::new(), String::new());
        let mut items = Vec::new();
        for r in history::replay(&self.root)? {
            let a = &r.record.artifacts;
            let now = (a.main_md.sha256.clone(), a.slides_json.sha256.clone());
            items.push(HistoryItem {
                main_changed: now.0 != prev.0,
                slides_changed: now.1 != prev.1,
                restorable: r.state.is_some(),
                id: r.record.id,
                timestamp: r.record.timestamp,
                label: r.record.label,
                trigger: r.record.trigger,
            });
            prev = now;
        }
        items.reverse();
        Ok(items)
    }

    fn state_of(past: &[history::Replayed], id: &str) -> Result<State> {
        let r = past.iter().find(|r| r.record.id == id).ok_or("找不到這個版本")?;
        r.state.clone().ok_or_else(|| "這個版本的哈希校驗未通過，已中止".into())
    }

    pub fn history_compare(&self, id: &str) -> Result<VersionCompare> {
        let _guard = self.lock();
        let then = Self::state_of(&history::replay(&self.root)?, id)?;
        let now = history::current(&self.root)?;
        Ok(VersionCompare {
            main_changed: now.main != then.main,
            main_then: then.main.unwrap_or_default(),
            slides_changed: now.slides != then.slides,
            slides_now: now.slides,
            slides_then: then.slides,
        })
    }

    /// 兩份檔案一起換；第二份失敗時把第一份復原
    fn write_both(&self, target: &State, main_only: bool) -> Result<()> {
        let old_main = read_opt(&self.path(Doc::Main))?;
        let main = stage(&self.path(Doc::Main), &target.main)?;
        let slides = if main_only { None } else { Some(stage(&self.path(Doc::Slides), &target.slides)?) };
        commit(&self.path(Doc::Main), main)?;
        if let Some(s) = slides {
            if let Err(e) = commit(&self.path(Doc::Slides), s) {
                let undo = match &old_main {
                    Some(t) => atomic_write(&self.path(Doc::Main), t.as_bytes()),
                    None => remove_opt(&self.path(Doc::Main)),
                };
                return Err(match undo {
                    Ok(()) => format!("寫入失敗，main.md 已復原：{e}"),
                    Err(u) => format!("寫入失敗：{e}；main.md 也未能復原：{u}"),
                });
            }
        }
        Ok(())
    }

    pub fn plan_import(&self, draft: &Draft, targets: &[Target], main: &str) -> Result<Plan> {
        let _guard = self.lock();
        let now = history::current(&self.root)?;
        Ok(merge(draft, main, now.slides.as_deref(), targets)?.plan)
    }

    /// 匯入前後各留一筆快照，因此隨時可以整批反悔。原始檔案不動。
    /// base 是用戶對照時看到的正文，main 是確認後的結果。
    pub fn apply_import(&self, draft: &Draft, targets: &[Target], base: &str, main: &str) -> Result<Plan> {
        let _guard = self.lock();
        let now = history::current(&self.root)?;
        if now.main.as_deref().unwrap_or("") != base {
            return Err("正文剛剛被改動，請關閉後重新匯入".into());
        }
        let m = merge(draft, main, now.slides.as_deref(), targets)?;
        if main == base && m.slides.is_none() {
            return Ok(m.plan);
        }
        let past = history::replay(&self.root)?;
        // 空專案也留一筆，否則沒有可以反悔的起點
        if past.last().is_none_or(|r| r.state.as_ref() != Some(&now)) {
            history::append(&self.root, &past, &now, "", "before_import")?;
        }
        for path in &m.images {
            if assets::import(&self.root, &draft.media.files[path])? != *path {
                return Err("_assets 在匯入期間被改動，請重新匯入".into());
            }
        }
        let target = State { main: if main == base { now.main } else { Some(main.into()) }, slides: m.slides.or(now.slides.clone()) };
        self.write_both(&target, target.slides == now.slides)?;
        let past = history::replay(&self.root)?;
        history::append(&self.root, &past, &target, "", "import_merge")?;
        Ok(m.plan)
    }

    pub fn compact_history(&self, keep: usize) -> Result<usize> {
        let _guard = self.lock();
        history::compact(&self.root, keep)
    }

    pub fn rollback(&self, id: &str, main_only: bool) -> Result<()> {
        let _guard = self.lock();
        let past = history::replay(&self.root)?;
        let mut target = Self::state_of(&past, id)?;
        let now = history::current(&self.root)?;
        if main_only {
            target.slides = now.slides.clone();
        }
        // 尚未存成快照的內容先入歷史，回滾本身因此永遠可以反悔
        self.append_if_changed(&past, &now, "", "before_rollback")?;

        self.write_both(&target, main_only)?;
        let past = history::replay(&self.root)?;
        history::append(&self.root, &past, &target, "", &format!("rollback_to:{id}"))?;
        Ok(())
    }
}

fn stage(path: &Path, text: &Option<String>) -> Result<Option<Staged>> {
    text.as_ref().map(|t| Staged::new(path, t.as_bytes())).transpose()
}

fn commit(path: &Path, staged: Option<Staged>) -> Result<()> {
    match staged {
        Some(s) => s.commit(),
        None => remove_opt(path),
    }
}
