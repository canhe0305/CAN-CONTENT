//! 「Word 原檔」插件：留著匯入時的那份 .docx，之後把改過的字放回去，版面、字體、頁首與註解都是原來的。
//! 正文不加任何記號；哪一段對哪一段，每次都從原檔重新算。放不回去的逐段說明，絕不硬改。
mod inline;
mod package;
mod pair;
mod sheet;
mod why;

use can_content_core::blocks::{analyze, Block};
use can_content_core::fsio::{atomic_write, err, sha256};
use can_content_core::language::say;
use can_content_core::merge::Media;
use can_content_core::{word, Result};
use inline::{fold, Unit};
use package::Package;
use pair::{alike, grams, kind, pair, Pair};
use serde::Serialize;
use sheet::{Edit, Sheet};
use std::collections::{HashMap, HashSet};
use std::path::Path;
pub use why::Why;

// ── 收著原檔 ─────────────────────────────────────────────

/// 和 `_assets` 並列。不放進 `_assets` 才不會被當成沒用到的圖片，也不放在最外層，免得又被當成待匯入的檔案
pub const FOLDER: &str = "_word";

/// 原封不動收進文件的資料夾，回傳相對路徑。同一份再收一次還是同一個；同名但內容不同的加上哈希
pub fn keep(root: &Path, name: &str, original: &[u8]) -> Result<String> {
    let name = name.rsplit(['/', '\\']).next().unwrap_or("");
    let stem = name.rsplit_once('.').map_or(name, |n| n.0);
    let clean: String = stem.chars().map(|c| if c.is_control() || r#":*?"<>|"#.contains(c) { ' ' } else { c }).take(60).collect();
    let stem = match clean.trim_matches(['.', ' ', '~']) {
        "" => "Word",
        s => s,
    };
    let sha = sha256(original);
    let names = [format!("{FOLDER}/{stem}.docx"), format!("{FOLDER}/{stem}-{}.docx", &sha[..8]), format!("{FOLDER}/{stem}-{sha}.docx")];
    for path in names {
        match std::fs::read(root.join(&path)) {
            Ok(old) if old == original => return Ok(path),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let dir = root.join(FOLDER);
                std::fs::create_dir_all(&dir).map_err(|e| err(&dir, e))?;
                atomic_write(&root.join(&path), original)?;
                return Ok(path);
            }
            Err(e) => return Err(err(&root.join(&path), e)),
        }
    }
    Err(say("原檔命名衝突", "Another original already has this name").into())
}

/// 這份文件收著哪些原檔，按檔名排序
pub fn kept(root: &Path) -> Vec<String> {
    let all = std::fs::read_dir(root.join(FOLDER)).into_iter().flatten().flatten();
    let names = all.filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned());
    let mut out: Vec<String> = names.filter(|n| !n.starts_with(['.', '~']) && n.to_lowercase().ends_with(".docx")).map(|n| format!("{FOLDER}/{n}")).collect();
    out.sort();
    out
}

// ── 逐段的結果 ───────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Same,
    /// 改了字，可以放回去
    Changed,
    /// 放不回去，看 `why`
    Stuck,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Paragraph {
    pub state: State,
    /// main.md 的行號，1 起算、含首尾。刪掉的段落是它原本該在的地方
    pub start: usize,
    pub end: usize,
    pub why: Option<Why>,
    /// 給人看的原因
    pub reason: Option<String>,
    /// 原檔裡的樣子（Markdown）；沒變的不附
    pub was: Option<String>,
    pub now: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Plan {
    /// 整份都不能改的原因
    pub locked: Option<String>,
    pub paragraphs: Vec<Paragraph>,
}

impl Plan {
    fn of(&self, state: State) -> Vec<Paragraph> {
        self.paragraphs.iter().filter(|p| p.state == state).cloned().collect()
    }
    pub fn changed(&self) -> Vec<Paragraph> {
        self.of(State::Changed)
    }
    pub fn stuck(&self) -> Vec<Paragraph> {
        self.of(State::Stuck)
    }
}

/// 沒有寫出任何東西
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Refusal {
    pub reason: String,
    pub places: Vec<Paragraph>,
}

impl From<String> for Refusal {
    fn from(reason: String) -> Self {
        Refusal { reason, places: vec![] }
    }
}

#[derive(Debug)]
pub struct Partial {
    pub bytes: Vec<u8>,
    /// 沒有放回去的，在這份 Word 裡仍是原檔的樣子
    pub left: Vec<Paragraph>,
}

/// 每一段能不能放回去。已經實際寫過一次並讀回來確認，和 `write` 的結果一致
pub fn plan(original: &[u8], main_md: &str) -> Result<Plan> {
    prepare(original, main_md).map(|p| p.0)
}

/// 全部放得回去才寫。字沒有變就是原檔，一個位元組都不差
pub fn write(original: &[u8], main_md: &str) -> std::result::Result<Vec<u8>, Refusal> {
    let (plan, bytes) = prepare(original, main_md)?;
    let places = plan.stuck();
    match (plan.locked, places.len()) {
        (_, 0) => Ok(bytes),
        (Some(reason), _) => Err(Refusal { reason, places }),
        (_, n) => Err(Refusal { reason: say(format!("有 {n} 處放不回原來的 Word，沒有寫出檔案"), format!("Nothing was written: {n} place(s) can’t be put back into the original Word file")), places }),
    }
}

/// 放得回去的先放，其餘保持原檔的樣子並列出來。給使用者看過 `left`、同意之後才用
pub fn write_partial(original: &[u8], main_md: &str) -> std::result::Result<Partial, Refusal> {
    let (plan, bytes) = prepare(original, main_md)?;
    let left = plan.stuck();
    match plan.locked {
        Some(reason) if !left.is_empty() => Err(Refusal { reason, places: left }),
        _ => Ok(Partial { bytes, left }),
    }
}

// ── 怎麼做到的 ───────────────────────────────────────────

/// 一份 Markdown：每一塊，和標題與段落裡的字
struct Reading {
    blocks: Vec<Block>,
    units: HashMap<usize, Vec<Unit>>,
}

impl Reading {
    fn new(md: &str) -> Self {
        Reading { blocks: analyze(md).blocks, units: inline::read(md) }
    }
    fn units(&self, i: usize) -> &[Unit] {
        self.units.get(&self.blocks[i].start_line).map_or(&[], Vec::as_slice)
    }
}

/// 和匯入時同一個讀法。圖片只算檔名；路徑無效，所以不會碰到任何檔案
fn read(docx: &[u8]) -> Result<String> {
    Ok(word::read(docx, &mut Media::new(Path::new("\0")))?.0)
}

/// 註腳編號帶著檔案的哈希、站內連結帶著標題的字，檔案一改就會變，比對時不看
fn steady(md: &str, docx: &[u8]) -> String {
    let md = md.replace(&format!("[^{}-", &sha256(docx)[..4]), "[^");
    let mut parts = md.split("](#");
    let mut out = parts.next().unwrap_or("").to_string();
    for p in parts {
        out.push_str("](#");
        out.push_str(p.find(')').map_or(p, |i| &p[i..]));
    }
    out
}

struct Work<'a> {
    package: Package<'a>,
    sheet: Sheet,
    original: &'a [u8],
    /// 原檔讀出來的樣子
    base: Reading,
    /// 同上，去掉會隨檔案變的部分，每一塊的哈希
    hashes: Vec<String>,
}

impl Work<'_> {
    /// 每一塊出自原檔的第幾段；由好幾段組成的（列表、表格）不算
    fn sources(&self) -> HashMap<usize, usize> {
        let (xml, marks) = self.sheet.probe(&self.package.xml);
        // 站內連結的網址抄著標題的字，去掉才不會認成同一段
        let md = |b: Vec<u8>| Some(steady(&read(&b).ok()?, &b));
        let Some(md) = self.package.with(&xml).ok().and_then(md) else { return HashMap::new() };
        let blocks = analyze(&md).blocks;
        if blocks.iter().map(kind).ne(self.base.blocks.iter().map(kind)) {
            return HashMap::new();
        }
        let mut found = HashMap::new();
        let mut seen: HashMap<usize, usize> = HashMap::new();
        for (i, b) in blocks.iter().enumerate() {
            let from: HashSet<usize> = b.source.chars().filter_map(|c| marks.get(&c).copied()).collect();
            from.iter().for_each(|p| *seen.entry(*p).or_default() += 1);
            if let (1, Some(p)) = (from.len(), from.iter().next()) {
                found.insert(i, *p);
            }
        }
        found.retain(|_, p| seen[p] == 1);
        found
    }

    /// 寫出來、讀回去，改的正是要改的、別的都沒變，才算數
    fn build(&self, edits: &[&Swap], now: &Reading) -> Option<Vec<u8>> {
        let all: Vec<Edit> = edits.iter().flat_map(|s| s.edits.clone()).collect();
        let xml = self.sheet.apply(&self.package.xml, &all);
        let out = self.package.with(&xml).ok()?;
        if !self.package.holds(&out, &xml) {
            return None;
        }
        let back = Reading::new(&steady(&read(&out).ok()?, &out));
        let swaps: HashMap<usize, usize> = edits.iter().map(|s| (s.old, s.new)).collect();
        let good = back.blocks.len() == self.hashes.len()
            && back.blocks.iter().enumerate().all(|(i, b)| match swaps.get(&i) {
                Some(&j) => {
                    let tag = format!("{}-", &sha256(self.original)[..4]);
                    let mut want = fold(now.units(j));
                    for u in &mut want {
                        if let inline::What::Note(id) = &mut u.what {
                            *id = id.strip_prefix(&tag).unwrap_or(id).to_string();
                        }
                    }
                    kind(b) == kind(&now.blocks[j]) && fold(back.units(i)) == want
                }
                None => b.hash == self.hashes[i],
            });
        good.then_some(out)
    }

    /// 找出哪幾處寫回去會走樣：整批不行就對半分
    fn bad(&self, edits: &[&Swap], now: &Reading, out: &mut HashSet<usize>) {
        if edits.is_empty() || self.build(edits, now).is_some() {
            return;
        }
        if let [one] = edits {
            out.insert(one.old);
            return;
        }
        let (a, b) = edits.split_at(edits.len() / 2);
        self.bad(a, now, out);
        self.bad(b, now, out);
    }
}

/// 一段換一段
struct Swap {
    old: usize,
    new: usize,
    edits: Vec<Edit>,
}

/// 這一對能不能換；字其實沒變則是空的
fn swap(work: &Work, now: &Reading, sources: &HashMap<usize, usize>, i: usize, j: usize) -> std::result::Result<Vec<Edit>, Why> {
    let (a, b) = (&work.base.blocks[i], &now.blocks[j]);
    if kind(a) != kind(b) {
        return Err(Why::Kind);
    }
    match a.block_type {
        "heading" | "paragraph" => {}
        "list" => return Err(Why::List),
        "table" => return Err(Why::Table),
        "quote" => return Err(Why::Quote),
        "code" => return Err(Why::Code),
        "footnote" => return Err(Why::Footnote),
        "image" => return Err(Why::Picture),
        _ => return Err(Why::Other),
    }
    let spots = sources.get(&i).map_or(&[][..], |p| &work.sheet.paragraphs[*p]);
    inline::edits(work.base.units(i), now.units(j), spots, a.heading.is_some())
}

/// 改過的一段旁邊有新加（或刪掉）的，合起來反而更像原來那段：其實是拆開（或合併）
fn torn(pairs: &[Pair], base: &[Block], now: &[Block], why: &mut [Option<Why>]) {
    for at in 0..pairs.len() {
        let (Some(i), Some(j)) = pairs[at] else { continue };
        if base[i].hash == now[j].hash {
            continue;
        }
        for (split, reason) in [(true, Why::Split), (false, Why::Merged)] {
            let whole = grams(if split { &base[i].source } else { &now[j].source });
            let mut text = if split { now[j].source.clone() } else { base[i].source.clone() };
            let extra = |k: usize| match pairs[k] {
                (None, Some(n)) if split => Some(&now[n].source),
                (Some(o), None) if !split => Some(&base[o].source),
                _ => None,
            };
            let mut score = alike(&whole, &grams(&text));
            let mut hit = vec![];
            for k in (at + 1..pairs.len()).map_while(|k| extra(k).map(|s| (k, s, false))).chain((0..at).rev().map_while(|k| extra(k).map(|s| (k, s, true)))) {
                let joined = if k.2 { format!("{}{text}", k.1) } else { format!("{text}{}", k.1) };
                let next = alike(&whole, &grams(&joined));
                if next > score {
                    (score, text) = (next, joined);
                    hit.push(k.0);
                }
            }
            if !hit.is_empty() {
                hit.push(at);
                hit.into_iter().for_each(|k| why[k] = Some(reason));
            }
        }
    }
}

fn prepare(original: &[u8], main_md: &str) -> Result<(Plan, Vec<u8>)> {
    let package = Package::open(original)?;
    let md = read(original)?;
    let base = Reading::new(&md);
    let hashes = analyze(&steady(&md, original)).blocks.into_iter().map(|b| b.hash).collect();
    let now = Reading::new(&main_md.trim_start_matches('\u{feff}').replace("\r\n", "\n"));
    let sheet = Sheet::read(&package.xml).ok_or(say("Word 正文無法解析", "Can’t read the text of this Word file"))?;
    let lock = package.lock.or(sheet.tracked.then_some(Why::Tracked));
    let work = Work { package, sheet, original, base, hashes };

    let pairs = pair(&work.base.blocks, &now.blocks);
    let same = |p: &Pair| matches!(p, (Some(i), Some(j)) if work.base.blocks[*i].hash == now.blocks[*j].hash);
    let mut why: Vec<Option<Why>> = vec![None; pairs.len()];
    torn(&pairs, &work.base.blocks, &now.blocks, &mut why);
    let gone: HashSet<&str> = pairs.iter().filter(|p| p.1.is_none()).map(|p| work.base.blocks[p.0.unwrap()].hash.as_str()).collect();
    let come: HashSet<&str> = pairs.iter().filter(|p| p.0.is_none()).map(|p| now.blocks[p.1.unwrap()].hash.as_str()).collect();

    let sources = if pairs.iter().all(same) || lock.is_some() { HashMap::new() } else { work.sources() };
    let mut swaps: Vec<Swap> = vec![];
    for (k, p) in pairs.iter().enumerate().filter(|(k, p)| why[*k].is_none() && !same(p)).collect::<Vec<_>>() {
        why[k] = match *p {
            (Some(i), None) => Some(if come.contains(work.base.blocks[i].hash.as_str()) { Why::Moved } else { Why::Removed }),
            (None, Some(j)) => Some(if gone.contains(now.blocks[j].hash.as_str()) { Why::Moved } else { Why::Added }),
            (Some(i), Some(j)) => match swap(&work, &now, &sources, i, j) {
                Ok(edits) if edits.is_empty() => None,
                Ok(edits) => {
                    swaps.push(Swap { old: i, new: j, edits });
                    None
                }
                Err(w) => Some(w),
            },
            _ => None,
        };
    }
    // 整份鎖住時，每一處改動都是同一個原因
    if let Some(lock) = lock {
        why.iter_mut().zip(&pairs).filter(|(w, p)| w.is_some() || !same(p)).for_each(|(w, _)| *w = Some(lock));
        swaps.clear();
    }

    let mut bytes = original.to_vec();
    if !swaps.is_empty() {
        let mut out = work.build(&swaps.iter().collect::<Vec<_>>(), &now);
        if out.is_none() {
            let mut bad = HashSet::new();
            work.bad(&swaps.iter().collect::<Vec<_>>(), &now, &mut bad);
            let good: Vec<&Swap> = swaps.iter().filter(|s| !bad.contains(&s.old)).collect();
            out = if good.is_empty() { None } else { work.build(&good, &now) };
            // 分開可以、合起來不行：一處都不動
            if out.is_none() {
                bad.extend(swaps.iter().map(|s| s.old));
            }
            why.iter_mut().zip(&pairs).filter(|(_, p)| p.0.is_some_and(|i| bad.contains(&i))).for_each(|(w, _)| *w = Some(Why::Differs));
            swaps.retain(|s| !bad.contains(&s.old));
        }
        bytes = out.unwrap_or(bytes);
    }

    let changed: HashSet<usize> = swaps.iter().map(|s| s.old).collect();
    let last = now.blocks.last().map_or(1, |b| b.end_line);
    let mut next = last;
    let mut paragraphs: Vec<Paragraph> = vec![];
    for (p, why) in pairs.iter().zip(&why).rev() {
        let (start, end) = p.1.map_or((next, next), |j| (now.blocks[j].start_line, now.blocks[j].end_line));
        next = start;
        let state = match (why, p.0) {
            (Some(_), _) => State::Stuck,
            (None, Some(i)) if changed.contains(&i) => State::Changed,
            _ => State::Same,
        };
        let show = |b: Option<&Block>| b.filter(|_| state != State::Same).map(|b| b.source.clone());
        paragraphs.push(Paragraph {
            state,
            start,
            end,
            why: *why,
            reason: why.map(Why::tell),
            was: show(p.0.map(|i| &work.base.blocks[i])),
            now: show(p.1.map(|j| &now.blocks[j])),
        });
    }
    paragraphs.reverse();
    Ok((Plan { locked: lock.map(Why::tell), paragraphs }, bytes))
}
