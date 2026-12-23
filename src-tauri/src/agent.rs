//! Agent 插件：把匯入的正文分段問模型，照它說的整理。只有打開插件、選好哪一家之後才會連網。
//! 金鑰只放在系統的鑰匙圈；介面只知道有沒有，拿不回來。

use can_input_core::language::say;
use can_input_core::{tidy, Result};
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
    /// 本機，不用金鑰，文字不離開這台電腦
    Ollama,
}

impl Maker {
    fn base(self) -> &'static str {
        match self {
            Maker::Gemini => "https://generativelanguage.googleapis.com/v1beta/openai",
            Maker::Openai => "https://api.openai.com/v1",
            Maker::Deepseek => "https://api.deepseek.com",
            Maker::Ollama => "http://127.0.0.1:11434",
        }
    }
    fn id(self) -> &'static str {
        match self {
            Maker::Gemini => "gemini",
            Maker::Openai => "openai",
            Maker::Deepseek => "deepseek",
            Maker::Ollama => "ollama",
        }
    }
    /// 便宜又夠用的小模型排前面；型號一直在換，所以看名字，不寫死
    fn rank(self, name: &str) -> usize {
        let order: &[&str] = match self {
            Maker::Gemini => &["flash-lite-latest", "flash-lite", "flash"],
            Maker::Openai => &["nano", "mini"],
            Maker::Deepseek => &["flash", "chat"],
            Maker::Ollama => &[],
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
    const SERVICE: &str = "app.can.input.agent";
    pub fn get(m: Maker) -> Option<String> {
        String::from_utf8(get_generic_password(SERVICE, m.id()).ok()?).ok()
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
#[cfg(not(target_os = "macos"))]
mod safe {
    use super::*;
    pub fn get(_: Maker) -> Option<String> {
        None
    }
    pub fn set(_: Maker, _: &str) -> Result<()> {
        Err(say("目前只有 macOS 能存金鑰", "Saving a key only works on macOS for now").into())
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
#[cfg(not(target_os = "macos"))]
fn proxy() -> Option<ureq::Proxy> {
    ureq::Proxy::try_from_env()
}

/// 先照系統的代理走，代理沒開著就直接連；本機的不走代理
fn call(m: Maker, key: Option<&str>, path: &str, body: Option<&Value>, wait: u64) -> std::result::Result<Value, (u16, String)> {
    match proxy().filter(|_| m != Maker::Ollama) {
        Some(p) => match send(m, key, path, body, wait, Some(p)) {
            Err((0, why)) if !why.contains("timeout") => send(m, key, path, body, wait, None),
            r => r,
        },
        None => send(m, key, path, body, wait, None),
    }
}

fn send(m: Maker, key: Option<&str>, path: &str, body: Option<&Value>, wait: u64, proxy: Option<ureq::Proxy>) -> std::result::Result<Value, (u16, String)> {
    let agent: ureq::Agent = ureq::Agent::config_builder().proxy(proxy).timeout_global(Some(Duration::from_secs(wait))).http_status_as_error(false).build().into();
    let url = format!("{}{path}", m.base());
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
        return Ok(value);
    }
    // Gemini 會包成陣列
    let v = value.get(0).unwrap_or(&value);
    let said = v["error"]["message"].as_str().or(v["error"].as_str()).unwrap_or("").lines().next().unwrap_or("").chars().take(160).collect();
    Err((code, said))
}

fn explain(m: Maker, (code, said): (u16, String)) -> String {
    match code {
        0 if m == Maker::Ollama => say("Ollama 沒有開著", "Ollama isn’t running").into(),
        0 => say("連不上網路", "Couldn’t connect").into(),
        401 | 403 => say("金鑰不正確", "The key isn’t valid").into(),
        // Gemini 的金鑰不對時回 400
        400 if said.to_lowercase().contains("api key") => say("金鑰不正確", "The key isn’t valid").into(),
        402 => say("帳戶裡沒有餘額了", "The account has no credit left").into(),
        429 => say("用得太快，或額度用完了", "Too many requests, or the quota is used up").into(),
        _ if said.is_empty() => say(format!("對方回報錯誤 {code}"), format!("The service reported error {code}")),
        _ => said,
    }
}

fn models(m: Maker, key: Option<&str>) -> Result<Vec<String>> {
    let local = m == Maker::Ollama;
    let v = call(m, key, if local { "/api/tags" } else { "/models" }, None, if local { 4 } else { 20 }).map_err(|e| explain(m, e))?;
    let list = v[if local { "models" } else { "data" }].as_array().cloned().unwrap_or_default();
    let mut all: Vec<(usize, i64, String)> = list
        .iter()
        .filter_map(|x| {
            let name = x[if local { "name" } else { "id" }].as_str()?;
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
    maker == Maker::Ollama || safe::get(maker).is_some()
}

/// 存金鑰；先確認能用才存。空的就是清掉
#[tauri::command(async)]
pub fn agent_key(maker: Maker, key: String) -> Result<Vec<String>> {
    let key = key.trim();
    let found = if key.is_empty() { vec![] } else { models(maker, Some(key))? };
    safe::set(maker, key)?;
    Ok(found)
}

/// 這一家現在有哪些模型，最適合的在最前面
#[tauri::command(async)]
pub fn agent_models(maker: Maker) -> Result<Vec<String>> {
    models(maker, key_of(maker)?.as_deref())
}

fn key_of(m: Maker) -> Result<Option<String>> {
    if m == Maker::Ollama {
        return Ok(None);
    }
    safe::get(m).map(Some).ok_or(say("還沒有金鑰", "There’s no key yet").into())
}

fn answer(m: Maker, key: Option<&str>, model: &str, ask: &str) -> std::result::Result<String, (u16, String)> {
    let messages = json!([{ "role": "system", "content": tidy::RULES }, { "role": "user", "content": ask }]);
    if m == Maker::Ollama {
        // 用它自己的接法才能指定讀得下多長，預設常常太短
        let body = json!({ "model": model, "messages": messages, "stream": false, "think": false, "options": { "num_ctx": 8192, "temperature": 0 } });
        let v = match call(m, None, "/api/chat", Some(&body), 300) {
            // 不會想的模型不認得 think
            Err((400, _)) => {
                let mut plain = body.clone();
                plain.as_object_mut().unwrap().remove("think");
                call(m, None, "/api/chat", Some(&plain), 300)?
            }
            r => r?,
        };
        return Ok(v["message"]["content"].as_str().unwrap_or("").into());
    }
    let plain = json!({ "model": model, "messages": messages });
    // 這件事不用想很久；各家關掉的方法不同，不認得時就照預設
    let mut quick = plain.clone();
    match m {
        Maker::Deepseek => quick["thinking"] = json!({ "type": "disabled" }),
        _ => quick["reasoning_effort"] = json!("none"),
    }
    let v = match call(m, key, "/chat/completions", Some(&quick), 90) {
        Err((400 | 422, _)) => call(m, key, "/chat/completions", Some(&plain), 120)?,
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
pub fn agent_tidy(maker: Maker, model: String, text: String, old: String, each: Channel<Change>) -> Result<()> {
    let round = ROUND.fetch_add(1, Ordering::SeqCst) + 1;
    let key = key_of(maker)?;
    let pieces = tidy::pieces(&text, &old);
    let next = AtomicUsize::new(0);
    let failed = std::sync::Mutex::new(None);
    let live = || ROUND.load(Ordering::SeqCst) == round && failed.lock().unwrap().is_none();
    std::thread::scope(|s| {
        // 本機一次只算得動一份
        for _ in 0..if maker == Maker::Ollama { 1 } else { 4 } {
            s.spawn(|| loop {
                let Some(p) = pieces.get(next.fetch_add(1, Ordering::SeqCst)).filter(|_| live()) else { return };
                let mut reply = answer(maker, key.as_deref(), &model, &p.ask);
                if matches!(reply, Err((0 | 429 | 500..=599, _))) && live() {
                    std::thread::sleep(Duration::from_secs(2));
                    reply = answer(maker, key.as_deref(), &model, &p.ask);
                }
                match reply {
                    Ok(r) if live() => {
                        if let Some((after, _)) = tidy::apply(&p.before, &old, &r) {
                            let _ = each.send(Change { at: p.at, before: p.before.clone(), after });
                        }
                    }
                    Ok(_) => return,
                    Err(e) => return *failed.lock().unwrap() = Some(explain(maker, e)),
                }
            });
        }
    });
    failed.into_inner().unwrap().map_or(Ok(()), Err)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cheap_ones_come_first() {
        let pick = |m: Maker, names: &[&'static str]| names.iter().copied().min_by_key(|n| m.rank(n)).unwrap();
        assert_eq!(pick(Maker::Gemini, &["gemini-3-pro", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-4-flash-lite-preview"]), "gemini-3.5-flash-lite");
        assert_eq!(pick(Maker::Openai, &["gpt-6", "gpt-5.4-mini", "gpt-5.4-nano"]), "gpt-5.4-nano");
        assert_eq!(pick(Maker::Deepseek, &["deepseek-v4-pro", "deepseek-v4-flash"]), "deepseek-v4-flash");
    }

    /// 假的 Ollama：第一次說不認得 think，第二次才答
    #[test]
    fn asks_again_without_what_it_does_not_know() {
        use std::io::{Read, Write};
        let Ok(server) = std::net::TcpListener::bind("127.0.0.1:11434") else { return };
        let seen = std::thread::spawn(move || {
            [("400 Bad Request", r#"{"error":"does not support thinking"}"#), ("200 OK", r#"{"message":{"content":"J 1 2"}}"#)].map(|(status, body)| {
                let (mut s, _) = server.accept().unwrap();
                let mut got = String::new();
                let mut buf = [0; 65536];
                while !got.contains("num_ctx") {
                    let n = s.read(&mut buf).unwrap();
                    got += &String::from_utf8_lossy(&buf[..n]);
                }
                write!(s, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                got
            })
        });
        assert_eq!(answer(Maker::Ollama, None, "m", "1 a"), Ok("J 1 2".into()));
        let [first, second] = seen.join().unwrap();
        assert!(first.contains("\"think\"") && !second.contains("\"think\""));
        assert!(!second.to_lowercase().contains("authorization"));
    }

    /// 要連網，也會碰鑰匙圈：`cargo test -p can-input -- --ignored`
    #[test]
    #[ignore]
    fn the_real_services_say_the_key_is_wrong() {
        for m in [Maker::Gemini, Maker::Openai, Maker::Deepseek] {
            assert_eq!(models(m, Some("not-a-key")), Err(say("金鑰不正確", "The key isn’t valid").into()));
        }
    }
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn the_keychain_keeps_and_forgets() {
        use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
        let (s, a) = ("app.can.input.agent.test", "test");
        set_generic_password(s, a, b"one").unwrap();
        set_generic_password(s, a, b"two").unwrap();
        assert_eq!(get_generic_password(s, a).unwrap(), b"two");
        delete_generic_password(s, a).unwrap();
        assert!(get_generic_password(s, a).is_err());
    }
}
