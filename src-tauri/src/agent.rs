//! Agent 插件：把匯入的正文分段問模型，照它說的整理；也照使用者說的改一段或寫一段。
//! 只在四個時候連出去：按了「取得清單」或「測試連線」、打開插件後匯入，以及使用者請它寫。不會自己去探任何位址。
//! 金鑰只放在系統的鑰匙圈；介面只知道有沒有，拿不回來。

use can_content_core::language::say;
use can_content_core::{pen, tidy, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;
use tauri::ipc::Channel;

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Maker {
    Gemini,
    Openai,
    Deepseek,
    /// 用它自己的接法，不是 OpenAI 的
    Ollama,
    /// 中轉、自己架的、別家的：只要照 OpenAI 的接法
    Custom,
}

/// 連到哪裡、用哪個模型。網址由使用者填，預設值在介面那邊
#[derive(Clone, Deserialize)]
pub struct Link {
    maker: Maker,
    url: String,
    #[serde(default)]
    model: String,
}

impl Link {
    /// 貼上來的網址常常多一截，或少了前面
    fn new(self) -> Result<Link> {
        let mut url = self.url.trim().trim_end_matches('/');
        for tail in ["/chat/completions", "/models", "/api/chat", "/api/tags"] {
            url = url.strip_suffix(tail).unwrap_or(url);
        }
        if self.maker == Maker::Ollama {
            url = ["/v1", "/api"].iter().find_map(|t| url.strip_suffix(t)).unwrap_or(url);
        }
        if url.is_empty() {
            return Err(say("還沒有填網址", "There’s no URL yet").into());
        }
        let url = if url.contains("://") { url.to_string() } else { format!("{}://{url}", if near(url) { "http" } else { "https" }) };
        if !(url.starts_with("http://") || url.starts_with("https://")) || host(&url).is_empty() || url.ends_with(':') {
            return Err(say("網址要以 https:// 或 http:// 開頭", "The URL must start with https:// or http://").into());
        }
        Ok(Link { url, model: self.model.trim().into(), ..self })
    }
}

fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |x| x.1);
    let rest = rest.split(['/', '?', '#']).next().unwrap_or("");
    let rest = rest.rsplit('@').next().unwrap_or("");
    match rest.strip_prefix('[') {
        Some(six) => six.split(']').next().unwrap_or(""),
        None => rest.split(':').next().unwrap_or(""),
    }
}

/// 這台電腦或同一個網路裡的，不走代理，也一次只問一份
fn near(url: &str) -> bool {
    use std::net::IpAddr;
    let h = host(url);
    match h.parse::<IpAddr>() {
        Ok(IpAddr::V4(a)) => a.is_loopback() || a.is_private() || a.is_link_local(),
        Ok(IpAddr::V6(a)) => a.is_loopback(),
        Err(_) => h == "localhost" || h.ends_with(".local"),
    }
}

impl Maker {
    fn id(self) -> &'static str {
        match self {
            Maker::Gemini => "gemini",
            Maker::Openai => "openai",
            Maker::Deepseek => "deepseek",
            Maker::Ollama => "ollama",
            Maker::Custom => "custom",
        }
    }
    /// 官方的一定要金鑰；自己架的有的要、有的不要
    fn needs_key(self) -> bool {
        !matches!(self, Maker::Ollama | Maker::Custom)
    }
    /// 便宜又夠用的小模型排前面；型號一直在換，所以看名字，不寫死
    fn rank(self, name: &str) -> usize {
        let order: &[&str] = match self {
            Maker::Gemini => &["flash-lite-latest", "flash-lite", "flash"],
            Maker::Openai => &["nano", "mini"],
            Maker::Deepseek => &["flash", "chat"],
            Maker::Ollama | Maker::Custom => &[],
        };
        order.iter().position(|w| name.contains(w)).unwrap_or(order.len()) * 2 + usize::from(name.contains("preview"))
    }
}

/// 不是拿來處理文字的
const OTHER: [&str; 17] = [
    "embed", "image", "tts", "audio", "realtime", "transcribe", "whisper", "dall-e", "moderation", "live", "veo", "imagen", "sora", "search", "codex", "robotics", "computer-use",
];

#[cfg(target_os = "macos")]
mod safe {
    use super::*;
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
    const SERVICE: &str = "app.can.content.agent";
    pub fn get(m: Maker) -> Option<String> {
        String::from_utf8(get_generic_password(SERVICE, m.id()).ok()?).ok()
    }
    /// 只問有沒有，不讀內容，系統就不會跳出來問
    pub fn has(m: Maker) -> bool {
        use security_framework::item::{ItemClass, ItemSearchOptions};
        ItemSearchOptions::new().class(ItemClass::generic_password()).service(SERVICE).account(m.id()).load_attributes(true).search().is_ok_and(|r| !r.is_empty())
    }
    pub fn set(m: Maker, key: &str) -> Result<()> {
        if key.is_empty() {
            // 本來就沒有也算清掉了
            let _ = delete_generic_password(SERVICE, m.id());
            return Ok(());
        }
        set_generic_password(SERVICE, m.id(), key.as_bytes()).map_err(|e| say(format!("存不進鑰匙圈：{e}"), format!("Couldn’t save to the Keychain: {e}")))
    }
}
#[cfg(windows)]
mod safe {
    use super::*;
    use windows::Win32::Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_FLAGS, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};
    use windows_core::{HSTRING, PWSTR};

    fn target(m: Maker) -> HSTRING {
        HSTRING::from(format!("app.can.content.agent/{}", m.id()))
    }
    pub fn get(m: Maker) -> Option<String> {
        let name = target(m);
        let mut ptr: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe {
            CredReadW(&name, CRED_TYPE_GENERIC, None, &mut ptr).ok()?;
            let cred = &*ptr;
            let out = (!cred.CredentialBlob.is_null() && cred.CredentialBlobSize > 0)
                .then(|| std::slice::from_raw_parts(cred.CredentialBlob, cred.CredentialBlobSize as usize).to_vec())
                .and_then(|b| String::from_utf8(b).ok());
            CredFree(ptr as *const _);
            out
        }
    }
    pub fn has(m: Maker) -> bool {
        get(m).is_some()
    }
    pub fn set(m: Maker, key: &str) -> Result<()> {
        let name = target(m);
        if key.is_empty() {
            let _ = unsafe { CredDeleteW(&name, CRED_TYPE_GENERIC, None) };
            return Ok(());
        }
        let mut name_w: Vec<u16> = format!("app.can.content.agent/{}", m.id()).encode_utf16().chain(std::iter::once(0)).collect();
        let mut user_w: Vec<u16> = m.id().encode_utf16().chain(std::iter::once(0)).collect();
        let mut blob = key.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Flags: CRED_FLAGS(0),
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(name_w.as_mut_ptr()),
            Comment: PWSTR::null(),
            LastWritten: Default::default(),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            AttributeCount: 0,
            Attributes: std::ptr::null_mut(),
            TargetAlias: PWSTR::null(),
            UserName: PWSTR(user_w.as_mut_ptr()),
        };
        unsafe { CredWriteW(&cred, 0) }
            .map_err(|e| say(format!("存不進 Windows 認證管理員：{e}"), format!("Couldn’t save to Windows Credential Manager: {e}")))
    }
}
#[cfg(target_os = "linux")]
mod safe {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    const SERVICE: &str = "app.can.content.agent";
    pub fn get(m: Maker) -> Option<String> {
        let out = Command::new("secret-tool")
            .args(["lookup", "service", SERVICE, "account", m.id()])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let s = String::from_utf8(out.stdout).ok()?;
        let trimmed = s.trim_end_matches(['\r', '\n']);
        (!trimmed.is_empty()).then(|| trimmed.to_string())
    }
    pub fn has(m: Maker) -> bool {
        get(m).is_some()
    }
    pub fn set(m: Maker, key: &str) -> Result<()> {
        if key.is_empty() {
            let _ = Command::new("secret-tool")
                .args(["clear", "service", SERVICE, "account", m.id()])
                .output();
            return Ok(());
        }
        let label = format!("CAN CONTENT ({})", m.id());
        let mut child = Command::new("secret-tool")
            .args(["store", "--label", &label, "service", SERVICE, "account", m.id()])
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| say(format!("找不到 secret-tool，無法儲存金鑰：{e}"), format!("secret-tool isn’t available to save the key: {e}")))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(key.as_bytes()).map_err(|e| say(format!("寫入金鑰失敗：{e}"), format!("Couldn’t write the key: {e}")))?;
        }
        let out = child.wait_with_output().map_err(|e| say(format!("存不進系統鑰匙圈：{e}"), format!("Couldn’t save to the keyring: {e}")))?;
        if out.status.success() {
            Ok(())
        } else {
            let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(say(format!("存不進系統鑰匙圈：{msg}"), format!("Couldn’t save to the keyring: {msg}")))
        }
    }
}
#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
mod safe {
    use super::*;
    pub fn get(_: Maker) -> Option<String> {
        None
    }
    pub fn has(_: Maker) -> bool {
        false
    }
    pub fn set(_: Maker, _: &str) -> Result<()> {
        Err(say("這個平台尚未支援儲存金鑰", "Saving a key isn’t supported on this platform yet").into())
    }
}

/// 系統設的代理。直接連不上的地方，瀏覽器都是走它
#[cfg(target_os = "macos")]
fn proxy() -> Option<ureq::Proxy> {
    let out = std::process::Command::new("/usr/sbin/scutil").arg("--proxy").output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let get = |k: &str| text.lines().find_map(|l| l.trim().strip_prefix(k)?.trim().strip_prefix(':').map(|v| v.trim().to_string()));
    let of = |kind: &str| (get(&format!("{kind}Enable"))? == "1").then(|| Some((get(&format!("{kind}Proxy"))?, get(&format!("{kind}Port"))?)))?;
    let (host, port) = of("HTTPS").or_else(|| of("HTTP"))?;
    ureq::Proxy::new(&format!("http://{host}:{port}")).ok()
}
#[cfg(windows)]
fn proxy() -> Option<ureq::Proxy> {
    if let Some(p) = ureq::Proxy::try_from_env() {
        return Some(p);
    }
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
    use windows_core::w;
    let subkey = w!(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings");
    let mut enabled: u32 = 0;
    let mut len: u32 = std::mem::size_of::<u32>() as u32;
    let err = unsafe { RegGetValueW(HKEY_CURRENT_USER, subkey, w!("ProxyEnable"), RRF_RT_REG_DWORD, None, Some(&mut enabled as *mut u32 as *mut _), Some(&mut len)) };
    if err.is_err() || enabled == 0 {
        return None;
    }
    let mut bytes: u32 = 0;
    let err = unsafe { RegGetValueW(HKEY_CURRENT_USER, subkey, w!("ProxyServer"), RRF_RT_REG_SZ, None, None, Some(&mut bytes)) };
    if err.is_err() || bytes < 2 {
        return None;
    }
    let mut buf = vec![0u16; (bytes as usize + 1) / 2];
    let err = unsafe { RegGetValueW(HKEY_CURRENT_USER, subkey, w!("ProxyServer"), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut _), Some(&mut bytes)) };
    if err.is_err() {
        return None;
    }
    let raw = String::from_utf16_lossy(&buf).trim_end_matches('\0').trim().to_string();
    // 可能是 "127.0.0.1:7890" 或 "http=127.0.0.1:7890;https=127.0.0.1:7890"
    let pick = |scheme: &str| raw.split(';').find_map(|p| p.trim().strip_prefix(&format!("{scheme}=")));
    let addr = pick("https").or_else(|| pick("http")).unwrap_or(&raw).trim();
    if addr.is_empty() {
        return None;
    }
    let url = if addr.contains("://") { addr.to_string() } else { format!("http://{addr}") };
    ureq::Proxy::new(&url).ok()
}
#[cfg(not(any(target_os = "macos", windows)))]
fn proxy() -> Option<ureq::Proxy> {
    ureq::Proxy::try_from_env()
}

#[cfg(not(target_os = "macos"))]
pub fn system_proxy() -> Option<ureq::Proxy> {
    proxy()
}

/// 沒有成功：HTTP 的代碼（沒連上是 0）與對方說的話
type Trouble = (u16, String);

/// 先照系統的代理走，代理沒開著就直接連；近的不走代理
fn call(link: &Link, key: Option<&str>, path: &str, body: Option<&Value>, wait: u64) -> std::result::Result<Value, Trouble> {
    match proxy().filter(|_| !near(&link.url)) {
        Some(p) => match send(link, key, path, body, wait, Some(p)) {
            Err((0, why)) if !why.contains("timeout") => send(link, key, path, body, wait, None),
            r => r,
        },
        None => send(link, key, path, body, wait, None),
    }
}

fn send(link: &Link, key: Option<&str>, path: &str, body: Option<&Value>, wait: u64, proxy: Option<ureq::Proxy>) -> std::result::Result<Value, Trouble> {
    let agent: ureq::Agent = ureq::Agent::config_builder().proxy(proxy).timeout_global(Some(Duration::from_secs(wait))).http_status_as_error(false).build().into();
    let url = format!("{}{path}", link.url);
    let auth = key.map(|k| format!("Bearer {k}"));
    let sent = match body {
        Some(b) => {
            let r = agent.post(&url);
            auth.iter().fold(r, |r, a| r.header("Authorization", a)).send_json(b)
        }
        None => {
            let r = agent.get(&url);
            auth.iter().fold(r, |r, a| r.header("Authorization", a)).call()
        }
    };
    let mut res = sent.map_err(|e| (0, e.to_string()))?;
    let code = res.status().as_u16();
    let text = res.body_mut().read_to_string().map_err(|e| (0, e.to_string()))?;
    let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if code < 300 {
        // 網址填錯時常常拿到一整頁網頁
        return if value.is_object() { Ok(value) } else { Err((code, String::new())) };
    }
    Err((code, said(&value)))
}

/// 一次回答是怎麼結束的
#[derive(Debug, PartialEq)]
enum End {
    Done,
    /// 到了那個模型一次能寫的長度
    Cut,
    /// 沒說完就斷了
    Broken,
    /// 使用者不要了
    Stopped,
}

/// 一邊寫一邊拿。each 回傳 false 就停下；還沒拿到字就連不上時，才改成不走代理
fn pour(link: &Link, key: Option<&str>, path: &str, body: &Value, each: &mut dyn FnMut(&str) -> bool) -> std::result::Result<End, Trouble> {
    match proxy().filter(|_| !near(&link.url)) {
        Some(p) => match pour_by(link, key, path, body, Some(p), each) {
            Err((0, why)) if !why.contains("timeout") => pour_by(link, key, path, body, None, each),
            r => r,
        },
        None => pour_by(link, key, path, body, None, each),
    }
}

fn pour_by(link: &Link, key: Option<&str>, path: &str, body: &Value, proxy: Option<ureq::Proxy>, each: &mut dyn FnMut(&str) -> bool) -> std::result::Result<End, Trouble> {
    use std::io::BufRead;
    let agent: ureq::Agent = ureq::Agent::config_builder().proxy(proxy).timeout_connect(Some(Duration::from_secs(20))).timeout_global(Some(Duration::from_secs(300))).http_status_as_error(false).build().into();
    let mut req = agent.post(format!("{}{path}", link.url));
    if let Some(k) = key {
        req = req.header("Authorization", format!("Bearer {k}"));
    }
    let res = req.send_json(body).map_err(|e| (0, e.to_string()))?;
    let code = res.status().as_u16();
    let mut lines = std::io::BufReader::new(res.into_body().into_reader()).lines();
    if code >= 300 {
        let text: String = lines.map_while(|l| l.ok()).take(200).collect::<Vec<_>>().join("\n");
        let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        return Err((code, said(&value)));
    }
    let (mut whole, mut any) = (String::new(), false);
    let mut think = Thoughts::default();
    let mut end = End::Broken;
    for line in &mut lines {
        // 說到一半斷線
        let Ok(line) = line else { return Ok(End::Broken) };
        let data = line.trim().strip_prefix("data:").map_or(line.trim(), str::trim);
        if data == "[DONE]" {
            return Ok(if end == End::Broken { End::Done } else { end });
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            // 不照規矩一塊一塊給的，整份收下再看
            if !any && whole.len() < 4_000_000 {
                whole.push_str(&line);
            }
            continue;
        };
        if !v["error"].is_null() {
            return Err((code, said(&v)));
        }
        let (now, why) = if v["choices"].is_array() {
            let c = &v["choices"][0];
            (c["delta"]["content"].as_str().or(c["message"]["content"].as_str()), c["finish_reason"].as_str())
        } else {
            (v["message"]["content"].as_str(), v["done"].as_bool().unwrap_or(false).then(|| v["done_reason"].as_str().unwrap_or("stop")))
        };
        if let Some(now) = now.filter(|s| !s.is_empty()) {
            any = true;
            let now = think.without(now);
            if !now.is_empty() && !each(&now) {
                return Ok(End::Stopped);
            }
        }
        if let Some(why) = why {
            end = if why == "length" { End::Cut } else { End::Done };
        }
    }
    if !any && end == End::Broken {
        // 縮排過的一整份 JSON
        let v: Value = serde_json::from_str(&whole).unwrap_or(Value::Null);
        let Some(all) = v["choices"][0]["message"]["content"].as_str().or(v["message"]["content"].as_str()) else { return Err((code, String::new())) };
        each(&think.without(all));
        end = if v["choices"][0]["finish_reason"] == "length" { End::Cut } else { End::Done };
    }
    Ok(end)
}

/// 有的模型把想的過程也寫在回答開頭的 <think> 裡，那不是要放進文件的
#[derive(Default)]
struct Thoughts {
    held: String,
    past: bool,
}
impl Thoughts {
    fn without(&mut self, now: &str) -> String {
        const OPEN: &str = "<think>";
        if self.past {
            return now.into();
        }
        self.held.push_str(now);
        let at = self.held.trim_start();
        if at.starts_with(OPEN) {
            let Some((_, rest)) = at.split_once("</think>") else { return String::new() };
            self.past = true;
            return rest.trim_start().into();
        }
        if OPEN.starts_with(at) {
            return String::new();
        }
        self.past = true;
        std::mem::take(&mut self.held)
    }
}

/// 對方說的那一句。Gemini 會包成陣列
fn said(value: &Value) -> String {
    let v = value.get(0).unwrap_or(value);
    v["error"]["message"].as_str().or(v["error"].as_str()).or(v["message"].as_str()).unwrap_or("").lines().next().unwrap_or("").chars().take(160).collect()
}

/// 說清楚是哪一種，並留著對方的原話：同樣是「不行」，金鑰、網址、地區與餘額要改的地方不一樣
fn explain(link: &Link, (code, said): Trouble) -> String {
    let h = host(&link.url);
    let what: String = match code {
        0 if said.contains("timeout") => return say(format!("{h} 太久沒有回應"), format!("{h} took too long to answer")),
        0 => return say(format!("連不上 {h}"), format!("Couldn’t connect to {h}")),
        200..=299 => return say(format!("{h} 回的不是模型的答覆，檢查一下網址"), format!("{h} didn’t answer like a model service. Check the URL")),
        401 => say("金鑰不正確", "The key isn’t valid").into(),
        // Gemini 的金鑰不對時回 400
        400 if said.to_lowercase().contains("api key") => say("金鑰不正確", "The key isn’t valid").into(),
        402 => say("帳戶裡沒有餘額了", "The account has no credit left").into(),
        403 => say(format!("{h} 拒絕了，可能是權限或地區"), format!("{h} refused. It may be permissions or your region")),
        404 | 405 => say("找不到，檢查一下網址與模型", "Not found. Check the URL and model").into(),
        429 => say("用得太快，或額度用完了", "Too many requests, or the quota is used up").into(),
        _ => say(format!("{h} 回報錯誤"), format!("{h} reported an error")),
    };
    if said.is_empty() { format!("{what} ({code})") } else { format!("{what} ({code}): {said}") }
}

fn models(link: &Link, key: Option<&str>) -> Result<Vec<String>> {
    let m = link.maker;
    let own = m == Maker::Ollama;
    let v = call(link, key, if own { "/api/tags" } else { "/models" }, None, 20).map_err(|e| explain(link, e))?;
    let list = v[if own { "models" } else { "data" }].as_array().cloned().unwrap_or_default();
    let mut all: Vec<(usize, i64, String)> = list
        .iter()
        .filter_map(|x| {
            let name = x[if own { "name" } else { "id" }].as_str()?;
            let name = name.strip_prefix("models/").unwrap_or(name).to_string();
            (!OTHER.iter().any(|o| name.contains(o))).then(|| (m.rank(&name), -x["created"].as_i64().unwrap_or(0), name))
        })
        .collect();
    // 同一種裡面，新的在前
    all.sort_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)).then_with(|| b.2.cmp(&a.2)));
    Ok(all.into_iter().map(|x| x.2).collect())
}

/// 有沒有存過金鑰
#[tauri::command(async)]
pub fn agent_ready(maker: Maker) -> bool {
    safe::has(maker)
}

/// 貼上來的金鑰：去掉前後的引號、Bearer，和看不見的字
fn clean(key: &str) -> String {
    let key = key.trim().trim_matches(['"', '\'', '`']);
    key.strip_prefix("Bearer ").unwrap_or(key).chars().filter(char::is_ascii_graphic).collect()
}

/// 存金鑰，不連網；能不能用由「測試連線」說。空的就是清掉
#[tauri::command(async)]
pub fn agent_key(maker: Maker, key: String) -> Result<()> {
    safe::set(maker, &clean(&key))
}

/// 這個網址有哪些模型，最適合的在最前面
#[tauri::command(async)]
pub fn agent_models(link: Link) -> Result<Vec<String>> {
    let link = link.new()?;
    models(&link, key_of(link.maker)?.as_deref())
}

/// 真的請這個模型說一句話，回傳花了幾毫秒
#[tauri::command(async)]
pub fn agent_test(link: Link) -> Result<u64> {
    let link = link.new()?;
    let key = key_of(link.maker)?;
    let from = std::time::Instant::now();
    let said = answer(&link, key.as_deref(), "Reply with the single word OK.", "OK?").map_err(|e| explain(&link, e))?;
    if said.trim().is_empty() {
        return Err(explain(&link, (200, String::new())));
    }
    Ok(from.elapsed().as_millis() as u64)
}

fn key_of(m: Maker) -> Result<Option<String>> {
    match safe::get(m) {
        None if m.needs_key() => Err(say("還沒有金鑰", "There’s no key yet").into()),
        key => Ok(key),
    }
}

fn answer(link: &Link, key: Option<&str>, rules: &str, ask: &str) -> std::result::Result<String, Trouble> {
    let model = &link.model;
    let messages = json!([{ "role": "system", "content": rules }, { "role": "user", "content": ask }]);
    if link.maker == Maker::Ollama {
        // 用它自己的接法才能指定讀得下多長，預設常常太短
        let body = json!({ "model": model, "messages": messages, "stream": false, "think": false, "options": { "num_ctx": 8192, "temperature": 0 } });
        let v = match call(link, key, "/api/chat", Some(&body), 300) {
            // 不會想的模型不認得 think
            Err((400, _)) => {
                let mut plain = body.clone();
                plain.as_object_mut().unwrap().remove("think");
                call(link, key, "/api/chat", Some(&plain), 300)?
            }
            r => r?,
        };
        return Ok(v["message"]["content"].as_str().unwrap_or("").into());
    }
    let plain = json!({ "model": model, "messages": messages });
    // 不知道是誰，就不說它可能不認得的話
    if link.maker == Maker::Custom {
        let v = call(link, key, "/chat/completions", Some(&plain), 120)?;
        return Ok(v["choices"][0]["message"]["content"].as_str().unwrap_or("").into());
    }
    // 這件事不用想很久；各家關掉的方法不同，不認得時就照預設
    let mut quick = plain.clone();
    match link.maker {
        Maker::Deepseek => quick["thinking"] = json!({ "type": "disabled" }),
        _ => quick["reasoning_effort"] = json!("none"),
    }
    let v = match call(link, key, "/chat/completions", Some(&quick), 90) {
        Err((400 | 422, _)) => call(link, key, "/chat/completions", Some(&plain), 120)?,
        r => r?,
    };
    Ok(v["choices"][0]["message"]["content"].as_str().unwrap_or("").into())
}

#[derive(Clone, Serialize)]
pub struct Change {
    at: usize,
    before: String,
    after: String,
}

/// 只有最近一次在整理；換了文件或再匯入，前一次就停
static ROUND: AtomicU64 = AtomicU64::new(0);

#[tauri::command(async)]
pub fn agent_stop() {
    ROUND.fetch_add(1, Ordering::SeqCst);
}

/// 一段好了就送一段，全部問完才回來。old 是匯入前的正文
#[tauri::command(async)]
pub fn agent_tidy(link: Link, text: String, old: String, each: Channel<Change>) -> Result<()> {
    let round = ROUND.fetch_add(1, Ordering::SeqCst) + 1;
    let link = link.new()?;
    let key = key_of(link.maker)?;
    let pieces = tidy::pieces(&text, &old);
    let next = AtomicUsize::new(0);
    let failed = std::sync::Mutex::new(None);
    let live = || ROUND.load(Ordering::SeqCst) == round && failed.lock().unwrap().is_none();
    std::thread::scope(|s| {
        // 自己的電腦一次只算得動一份
        for _ in 0..if near(&link.url) { 1 } else { 4 } {
            s.spawn(|| loop {
                let Some(p) = pieces.get(next.fetch_add(1, Ordering::SeqCst)).filter(|_| live()) else { return };
                let mut reply = answer(&link, key.as_deref(), tidy::RULES, &p.ask);
                if matches!(reply, Err((0 | 429 | 500..=599, _))) && live() {
                    std::thread::sleep(Duration::from_secs(2));
                    reply = answer(&link, key.as_deref(), tidy::RULES, &p.ask);
                }
                match reply {
                    Ok(r) if live() => {
                        if let Some((after, _)) = tidy::apply(&p.before, &old, &r) {
                            let _ = each.send(Change { at: p.at, before: p.before.clone(), after });
                        }
                    }
                    Ok(_) => return,
                    Err(e) => return *failed.lock().unwrap() = Some(explain(&link, e)),
                }
            });
        }
    });
    failed.into_inner().unwrap().map_or(Ok(()), Err)
}

/// 改一段或寫一段，字來了就送。寫完再回傳全文：一塊一塊送的可能比這個晚到，要以這份為準。
/// 沒寫完就是錯：介面不會拿半段去換掉原文
#[tauri::command(async)]
pub fn agent_write(link: Link, ask: pen::Ask, each: Channel<String>) -> Result<String> {
    let round = ROUND.fetch_add(1, Ordering::SeqCst) + 1;
    let link = link.new()?;
    let key = key_of(link.maker)?;
    let mut all = String::new();
    let end = write(&link, key.as_deref(), &ask, &mut |s| {
        all.push_str(s);
        ROUND.load(Ordering::SeqCst) == round && each.send(s.into()).is_ok()
    }).map_err(|e| explain(&link, e))?;
    match end {
        End::Done | End::Stopped => Ok(all),
        End::Cut => Err(say("太長了，它一次寫不完。少選幾段再試", "Too long for it to finish in one go. Select less and try again").into()),
        End::Broken => Err(say("寫到一半斷線了", "The connection dropped halfway").into()),
    }
}

fn write(link: &Link, key: Option<&str>, ask: &pen::Ask, each: &mut dyn FnMut(&str) -> bool) -> std::result::Result<End, Trouble> {
    let plain = json!({ "model": link.model, "stream": true, "messages": [{ "role": "system", "content": pen::rules(ask) }, { "role": "user", "content": pen::ask(ask) }] });
    let mut quick = plain.clone();
    let path = match link.maker {
        Maker::Ollama => {
            quick["think"] = json!(false);
            quick["options"] = json!({ "num_ctx": 16384 });
            "/api/chat"
        }
        Maker::Custom => "/chat/completions",
        Maker::Deepseek => {
            quick["thinking"] = json!({ "type": "disabled" });
            // 不說的話只給一半，整篇一起改就會寫不完
            quick["max_tokens"] = json!(8192);
            "/chat/completions"
        }
        _ => {
            quick["reasoning_effort"] = json!("none");
            "/chat/completions"
        }
    };
    match pour(link, key, path, &quick, each) {
        Err((400 | 422, _)) if quick != plain => pour(link, key, path, &plain, each),
        r => r,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn written(maker: Maker, answers: Vec<(&'static str, &'static str)>) -> (std::result::Result<End, Trouble>, String, Vec<String>) {
        let (url, seen) = fake(answers);
        let mut got = String::new();
        let ask = pen::Ask { text: "原文".into(), how: "改順".into(), ..Default::default() };
        let end = write(&link(maker, &url), Some("k"), &ask, &mut |s| (got.push_str(s), true).1);
        (end, got, seen.join().unwrap())
    }

    #[test]
    fn words_arrive_as_they_are_written() {
        let sse = "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n: keep-alive\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"改\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"好\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
        let (end, got, seen) = written(Maker::Deepseek, vec![("200 OK", sse)]);
        assert_eq!((end, got.as_str()), (Ok(End::Done), "改好"));
        assert!(seen[0].contains("\"stream\": true") && seen[0].contains("原文") && seen[0].contains("改順"), "{}", seen[0]);
        // 不認得多出來的選項，就照平常的再問一次
        let (end, got, seen) = written(Maker::Gemini, vec![("400 Bad Request", r#"[{"error":{"message":"reasoning_effort"}}]"#), ("200 OK", sse)]);
        assert_eq!((end, got.as_str(), seen[1].contains("reasoning_effort")), (Ok(End::Done), "改好", false));
        let own = "{\"message\":{\"content\":\"<thi\"},\"done\":false}\n{\"message\":{\"content\":\"nk>想</think>\\n\"},\"done\":false}\n{\"message\":{\"content\":\"字\"},\"done\":false}\n{\"message\":{\"content\":\"\"},\"done\":true,\"done_reason\":\"stop\"}\n";
        let (end, got, _) = written(Maker::Ollama, vec![("200 OK", own)]);
        assert_eq!((end, got.as_str()), (Ok(End::Done), "字"));
        // 不會一邊寫一邊給的
        let (end, got, _) = written(Maker::Custom, vec![("200 OK", "{\n \"choices\": [\n {\"message\": {\"content\": \"整份\"}}]\n}")]);
        assert_eq!((end, got.as_str()), (Ok(End::Done), "整份"));
    }

    #[test]
    fn half_an_answer_is_never_called_finished() {
        let half = "data: {\"choices\":[{\"delta\":{\"content\":\"一半\"}}]}\n\n";
        assert_eq!(written(Maker::Custom, vec![("200 OK", half)]).0, Ok(End::Broken));
        let cut = "data: {\"choices\":[{\"delta\":{\"content\":\"一半\"},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n";
        assert_eq!(written(Maker::Custom, vec![("200 OK", cut)]).0, Ok(End::Cut));
        let wrong = "data: {\"error\":{\"message\":\"overloaded\"}}\n\n";
        assert_eq!(written(Maker::Custom, vec![("200 OK", wrong)]).0, Err((200, "overloaded".into())));
        assert_eq!(written(Maker::Custom, vec![("402 Payment Required", r#"{"error":{"message":"no balance"}}"#)]).0, Err((402, "no balance".into())));
        assert!(written(Maker::Custom, vec![("200 OK", "<html>hi</html>")]).0.is_err());
    }
    #[test]
    fn cheap_ones_come_first() {
        let pick = |m: Maker, names: &[&'static str]| names.iter().copied().min_by_key(|n| m.rank(n)).unwrap();
        assert_eq!(pick(Maker::Gemini, &["gemini-3-pro", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-4-flash-lite-preview"]), "gemini-3.5-flash-lite");
        assert_eq!(pick(Maker::Openai, &["gpt-6", "gpt-5.4-mini", "gpt-5.4-nano"]), "gpt-5.4-nano");
        assert_eq!(pick(Maker::Deepseek, &["deepseek-v4-pro", "deepseek-v4-flash"]), "deepseek-v4-flash");
    }

    fn link(maker: Maker, url: &str) -> Link {
        Link { maker, url: url.into(), model: "m".into() }.new().unwrap()
    }

    /// 一個假的服務：照順序回答，並留下收到的話。用系統給的空位址，不碰別人的
    fn fake(answers: Vec<(&'static str, &'static str)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        let seen = std::thread::spawn(move || {
            answers
                .into_iter()
                .map(|(status, body)| {
                    let (mut s, _) = server.accept().unwrap();
                    let (mut got, mut buf) = (String::new(), [0; 65536]);
                    loop {
                        let n = s.read(&mut buf).unwrap();
                        got += &String::from_utf8_lossy(&buf[..n]);
                        let Some((head, rest)) = got.split_once("\r\n\r\n") else { continue };
                        let size = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:")?.trim().parse().ok()).unwrap_or(0);
                        if n == 0 || rest.len() >= size {
                            break;
                        }
                    }
                    write!(s, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                    got
                })
                .collect()
        });
        (url, seen)
    }

    /// 第一次說不認得 think，第二次才答
    #[test]
    fn asks_again_without_what_it_does_not_know() {
        let (url, seen) = fake(vec![("400 Bad Request", r#"{"error":"does not support thinking"}"#), ("200 OK", r#"{"message":{"content":"J 1 2"}}"#)]);
        assert_eq!(answer(&link(Maker::Ollama, &url), None, "r", "1 a"), Ok("J 1 2".into()));
        let seen = seen.join().unwrap();
        assert!(seen[0].contains("\"think\"") && !seen[1].contains("\"think\""));
        assert!(!seen[1].to_lowercase().contains("authorization"));
    }

    #[test]
    fn a_custom_address_gets_the_key_the_model_and_nothing_unusual() {
        let (url, seen) = fake(vec![("200 OK", r#"{"data":[{"id":"big"},{"id":"text-embed"}]}"#), ("200 OK", r#"{"choices":[{"message":{"content":"OK"}}]}"#)]);
        let l = link(Maker::Custom, &format!("{url}/v1/chat/completions"));
        assert_eq!(models(&l, Some("k")), Ok(vec!["big".into()]));
        assert_eq!(answer(&l, Some("k"), "r", "q"), Ok("OK".into()));
        let seen = seen.join().unwrap();
        assert!(seen[0].starts_with("GET /v1/models ") && seen[1].starts_with("POST /v1/chat/completions "));
        assert!(seen.iter().all(|s| s.to_lowercase().contains("authorization: bearer k")));
        assert!(!seen[1].contains("reasoning_effort") && !seen[1].contains("thinking"));
    }

    #[test]
    fn says_which_thing_is_wrong() {
        let (url, seen) = fake(vec![
            ("401 Unauthorized", r#"{"error":{"message":"bad key"}}"#),
            ("403 Forbidden", "<html>"),
            ("404 Not Found", r#"{"message":"no such model"}"#),
            ("200 OK", "<html>hello</html>"),
        ]);
        let l = link(Maker::Custom, &url);
        let said: Vec<String> = (0..4).map(|_| models(&l, None).unwrap_err()).collect();
        seen.join().unwrap();
        assert_eq!(said[0], "金鑰不正確 (401): bad key");
        assert!(said[1].contains("拒絕") && said[1].contains("403"), "{}", said[1]);
        assert!(said[2].contains("網址與模型") && said[2].contains("no such model"), "{}", said[2]);
        assert!(said[3].contains("檢查一下網址"), "{}", said[3]);
        // 已經沒有人在聽了
        assert!(models(&l, None).unwrap_err().contains("連不上 127.0.0.1"));
    }

    #[test]
    fn what_people_paste_is_put_right() {
        let url = |m: Maker, u: &str| Link { maker: m, url: u.into(), model: " m ".into() }.new().map(|l| l.url);
        assert_eq!(url(Maker::Deepseek, " https://api.deepseek.com/ ").unwrap(), "https://api.deepseek.com");
        assert_eq!(url(Maker::Custom, "relay.example.com/v1/chat/completions").unwrap(), "https://relay.example.com/v1");
        assert_eq!(url(Maker::Custom, "localhost:1234/v1").unwrap(), "http://localhost:1234/v1");
        assert_eq!(url(Maker::Ollama, "http://192.168.1.5:11434/v1/").unwrap(), "http://192.168.1.5:11434");
        for wrong in ["", "  ", "ftp://a.b", "https://"] {
            assert!(url(Maker::Custom, wrong).is_err(), "{wrong}");
        }
        assert_eq!(clean(" \"Bearer sk-a\u{200b}b\n\" "), "sk-ab");
        for (u, is) in [("http://127.0.0.1:1", true), ("http://[::1]:1/v1", true), ("http://10.0.0.2", true), ("http://mac.local:1", true), ("https://api.deepseek.com", false), ("http://localhost.evil.com", false), ("http://localhost@evil.com", false)] {
            assert_eq!(near(u), is, "{u}");
        }
    }

    /// 要連網，也會碰鑰匙圈：`cargo test -p can-content -- --ignored`
    #[test]
    #[ignore]
    fn the_real_services_say_the_key_is_wrong() {
        for (m, url) in [(Maker::Gemini, "https://generativelanguage.googleapis.com/v1beta/openai"), (Maker::Openai, "https://api.openai.com/v1"), (Maker::Deepseek, "https://api.deepseek.com")] {
            let said = models(&link(m, url), Some("not-a-key")).unwrap_err();
            assert!(said.starts_with(say("金鑰不正確", "The key isn’t valid")), "{said}");
        }
    }
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn the_keychain_keeps_and_forgets() {
        use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
        let (s, a) = ("app.can.content.agent.test", "test");
        set_generic_password(s, a, b"one").unwrap();
        set_generic_password(s, a, b"two").unwrap();
        assert_eq!(get_generic_password(s, a).unwrap(), b"two");
        use security_framework::item::{ItemClass, ItemSearchOptions};
        let has = || ItemSearchOptions::new().class(ItemClass::generic_password()).service(s).account(a).load_attributes(true).search().is_ok_and(|r| !r.is_empty());
        assert!(has());
        delete_generic_password(s, a).unwrap();
        assert!(!has());
        assert!(get_generic_password(s, a).is_err());
    }
}
