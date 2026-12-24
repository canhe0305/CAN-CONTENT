//! 自動留底：每次要蓋掉磁碟上的內容之前，先決定要不要把它留下來。使用者什麼都不必做。
//! - 隔了一陣子、或是一次刪掉一大段：留一筆，在「回到之前」裡找得到。
//! - 放了一小時以上又回來改：留成看得見的一版（`versions.rs`）。
//! - 舊的自己變稀；看得見的版本、取過名字的、匯入前後的永遠不動。
use crate::history::{self, Replayed, State};
use crate::project::{Doc, Project};
use crate::{versions, Result};
use chrono::{DateTime, Duration, Local, Utc};
use std::collections::HashSet;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{Instant, SystemTime};

/// 一直在寫的時候，隔多久留一筆
const SPACING: std::time::Duration = std::time::Duration::from_secs(10 * 60);
/// 放了多久再回來，算是新的一輪
const SITTING: std::time::Duration = std::time::Duration::from_secs(60 * 60);
/// 一次少掉這麼多字，刪之前先留
const CUT: usize = 80;
/// 和上一版差不到這麼多字，不另外算一版
const SMALL: usize = 40;

/// 同一份文件可能有兩個視窗開著；讀歷史到接上新的一筆之間不能有別人插進來
pub(crate) fn gate() -> MutexGuard<'static, ()> {
    static GATE: Mutex<()> = Mutex::new(());
    GATE.lock().unwrap_or_else(|e| e.into_inner())
}

/// 這次打開之後寫過沒有
#[derive(Default)]
pub(crate) struct Writing {
    began: Option<Instant>,
    /// 寫過，但最後的樣子還沒有留底
    loose: bool,
}

fn age(path: &Path) -> Option<std::time::Duration> {
    let at = path.metadata().ok()?.modified().ok()?;
    // 時鐘往回調過：當作很久以前
    Some(at.elapsed().unwrap_or(std::time::Duration::MAX))
}

pub(crate) fn blank(s: &State) -> bool {
    let pages = s.slides.as_deref().and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok());
    s.main.as_deref().unwrap_or("").trim().is_empty() && pages.is_none_or(|v| v["slides"].as_array().is_none_or(Vec::is_empty))
}

/// 去掉頭尾一樣的，剩下不同的那一段
fn differing<'a>(old: &'a str, new: &'a str) -> (String, String) {
    let (a, b) = (old.as_bytes(), new.as_bytes());
    let head = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let tail = a[head..].iter().rev().zip(b[head..].iter().rev()).take_while(|(x, y)| x == y).count();
    let cut = |t: &[u8]| String::from_utf8_lossy(&t[head..t.len() - tail]).into_owned();
    (cut(a), cut(b))
}

fn pages(json: &str) -> (HashSet<String>, usize) {
    fn words(v: &serde_json::Value) -> usize {
        match v {
            serde_json::Value::String(s) => s.chars().count(),
            serde_json::Value::Array(a) => a.iter().map(words).sum(),
            serde_json::Value::Object(o) => o.values().map(words).sum(),
            _ => 0,
        }
    }
    let v: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    let all = v["slides"].as_array().into_iter().flatten();
    (all.filter_map(|s| Some(s["id"].as_str()?.to_string())).collect(), words(&v))
}

/// 這次存下去會不會少掉一大段，或少掉整頁投影片
fn loses(doc: Doc, old: &str, new: &str) -> bool {
    if doc == Doc::Slides {
        let ((was, before), (now, after)) = (pages(old), pages(new));
        return !was.is_subset(&now) || before >= after + CUT;
    }
    let (gone, came) = differing(old, new);
    gone.chars().count() >= CUT && !came.contains(gone.trim())
}

/// b 裡的每一行 a 都有：從 a 之後只是一直在刪，a 已經夠了
fn covers(a: &State, b: &State) -> bool {
    let lines = |s: &State| [&s.main, &s.slides].into_iter().flatten().flat_map(|t| t.lines()).map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect::<HashSet<_>>();
    lines(b).is_subset(&lines(a))
}

fn alike(a: &State, b: &State) -> bool {
    let (gone, came) = differing(a.main.as_deref().unwrap_or(""), b.main.as_deref().unwrap_or(""));
    a.slides == b.slides && gone.chars().count().max(came.chars().count()) < SMALL
}

/// 哪些留著。一天內的全留；兩星期內一小時一筆；更早的一天一筆，都留那段時間最後的樣子。刪除前的留滿一個月
fn thinned(past: &[Replayed], now: DateTime<Utc>) -> Vec<bool> {
    let mut seen = HashSet::new();
    let mut keep: Vec<bool> = past
        .iter()
        .rev()
        .enumerate()
        .map(|(i, r)| {
            let r = &r.record;
            let own = matches!(r.trigger.as_str(), "auto" | "before_delete" | "before_outside" | "before_rollback") || r.trigger.starts_with("rollback_to:");
            let Ok(at) = DateTime::parse_from_rfc3339(&r.timestamp) else { return true };
            let age = now - at.with_timezone(&Utc);
            let whole = if r.trigger == "before_delete" { Duration::days(30) } else { Duration::days(1) };
            if i == 0 || !own || !r.label.is_empty() || age < whole {
                return true;
            }
            let form = if age < Duration::days(14) { "%Y%m%d%H" } else { "%Y%m%d" };
            seen.insert(at.with_timezone(&Local).format(form).to_string())
        })
        .collect();
    keep.reverse();
    keep
}

impl Project {
    /// Daily 天天都在寫，不編號，只在背後留底
    pub fn quiet(mut self) -> Self {
        self.quiet = true;
        self
    }

    /// 上次問之後有沒有多一版，左邊的清單才知道要重讀
    pub fn grew(&self) -> bool {
        self.grew.swap(false, std::sync::atomic::Ordering::Relaxed)
    }

    pub fn versions_dir(&self) -> std::path::PathBuf {
        versions::place(self.main_path(), self.meta_dir())
    }

    /// 蓋掉之前。留不成不能擋住存檔，所以不回報錯誤
    pub(crate) fn before_write(&self, writing: &mut Writing, doc: Doc, disk: Option<(&str, &str)>) {
        let first = writing.began.is_none();
        let began = *writing.began.get_or_insert_with(Instant::now);
        writing.loose = true;
        let Some((old, new)) = disk else { return };
        let due = first || age(&self.meta_dir().join(history::FILE)).unwrap_or_else(|| began.elapsed()) >= SPACING;
        let cut = loses(doc, old, new);
        if due || cut {
            let _ = self.hold(due, cut);
        }
    }

    /// 離開這份文件：最後的樣子也留底，之後別的程式改了它還找得回來
    pub fn rest(&self) -> Result<()> {
        let mut known = self.lock();
        if !std::mem::take(&mut known.writing.loose) {
            return Ok(());
        }
        let _gate = gate();
        let (past, now) = (history::replay_at(self.meta_dir())?, self.on_disk()?);
        if !blank(&now) && past.last().is_none_or(|r| r.state.as_ref() != Some(&now)) {
            self.note(&past, &now, "", "auto", self.touched())?;
        }
        Ok(())
    }

    /// 現在就留成一版；和已有的一版一樣就不重複，回傳 false
    pub fn keep_version(&self) -> Result<bool> {
        let _known = self.lock();
        let _gate = gate();
        let (past, now) = (history::replay_at(self.meta_dir())?, self.on_disk()?);
        Ok(!blank(&now) && self.number(&past, &now, self.touched(), true)?)
    }

    /// 打開看得見的一版。內容和留下時一樣的，找得到當時的投影片，也能整份還原；自己改過的就只有字
    pub fn version_at(&self, path: &Path) -> Result<(Option<String>, String)> {
        let _known = self.lock();
        if !versions::list(&self.versions_dir()).iter().any(|(_, p)| p == path) {
            return Err(crate::language::say("找不到這個版本", "Can’t find this version").into());
        }
        let text = versions::read(path, self.main_path())?;
        let n = versions::number(&path.file_stem().unwrap_or_default().to_string_lossy());
        let past = history::replay_at(self.meta_dir())?;
        let same = past.iter().rev().find(|r| versions::number(&r.record.label) == n && r.state.as_ref().is_some_and(|s| s.main.as_deref() == Some(&text)));
        Ok((same.map(|r| r.record.id.clone()), text.replace("\r\n", "\n")))
    }

    /// 舊的變稀，回傳拿掉幾筆
    pub fn thin(&self) -> Result<usize> {
        let _known = self.lock();
        let _gate = gate();
        self.thin_as_of(Utc::now())
    }

    pub fn thin_as_of(&self, now: DateTime<Utc>) -> Result<usize> {
        let past = history::replay_at(self.meta_dir())?;
        // 有損壞的就一筆都不動，後面的可能要靠它
        if past.iter().any(|r| r.state.is_none()) {
            return Ok(0);
        }
        history::retain(self.meta_dir(), &past, &thinned(&past, now))
    }

    fn on_disk(&self) -> Result<State> {
        history::current_at(self.main_path(), &self.slides_path())
    }

    /// 磁碟上的內容是什麼時候寫下的
    fn touched(&self) -> SystemTime {
        let of = |p: &Path| p.metadata().and_then(|m| m.modified()).ok();
        of(self.main_path()).max(of(&self.slides_path())).unwrap_or_else(SystemTime::now)
    }

    pub(crate) fn note(&self, past: &[Replayed], now: &State, label: &str, trigger: &str, at: SystemTime) -> Result<()> {
        self.write_note_meta();
        history::append_as(self.meta_dir(), past, now, label, trigger, at.into()).map(drop)
    }

    fn hold(&self, due: bool, cut: bool) -> Result<()> {
        let _gate = gate();
        let (past, now) = (history::replay_at(self.meta_dir())?, self.on_disk()?);
        if blank(&now) {
            return Ok(());
        }
        let at = self.touched();
        if due && at.elapsed().is_ok_and(|a| a >= SITTING) && self.number(&past, &now, at, false)? {
            return Ok(());
        }
        let last = past.last().and_then(|r| r.state.as_ref());
        if last == Some(&now) || (!due && last.is_some_and(|l| covers(l, &now))) {
            return Ok(());
        }
        self.note(&past, &now, "", if cut { "before_delete" } else { "auto" }, at)?;
        // 一直開著的文件，每天第一次留底時順便整理
        let day = |t: &str| DateTime::parse_from_rfc3339(t).map(|t| t.with_timezone(&Local).date_naive()).ok();
        if past.last().is_some_and(|r| day(&r.record.timestamp) != Some(Local::now().date_naive())) {
            self.thin_as_of(Utc::now())?;
        }
        Ok(())
    }

    /// 留成看得見的下一版。要先拿著 gate
    pub(crate) fn number(&self, past: &[Replayed], now: &State, at: SystemTime, asked: bool) -> Result<bool> {
        let same = |r: &&Replayed| r.state.as_ref() == Some(now);
        if self.quiet || past.iter().filter(|r| !r.record.label.is_empty()).any(|r| same(&r)) {
            return Ok(false);
        }
        let dir = self.versions_dir();
        let made = |r: &Replayed| versions::number(&r.record.label);
        let last = past.iter().rev().find(|r| made(r).is_some());
        if !asked && last.and_then(|r| r.state.as_ref()).is_some_and(|s| alike(s, now)) {
            return Ok(false);
        }
        let n = 1 + past.iter().filter_map(made).chain(versions::list(&dir).iter().map(|v| v.0)).max().unwrap_or(0);
        if let Some(text) = &now.main {
            versions::write(&dir, self.main_path(), n, text, at)?;
        }
        match past.last().filter(same) {
            // 內容剛好已經留過底，替它編號就好
            Some(r) => history::rename_at(self.meta_dir(), &r.record.id, &versions::name(n))?,
            None => self.note(past, now, &versions::name(n), "version", at)?,
        }
        self.grew.store(true, std::sync::atomic::Ordering::Relaxed);
        Ok(true)
    }
}
