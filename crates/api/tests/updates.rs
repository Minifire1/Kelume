//! v1.1.4 through the command API: the update check against a fake GitHub,
//! its setting, and the "What's new" panel after an upgrade.

use std::sync::{Arc, Mutex};

use kelume_api::{Api, AuditFilter, CloudConfig, RELEASES_REPO};
use kelume_kernel::{DataDir, Url};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// A fake api.github.com: answers every request with the queued status and
/// body (200 and the last one set), and records each request's head.
struct FakeGithub {
    url: Url,
    answer: Arc<Mutex<(u16, String)>>,
    requests: Arc<Mutex<Vec<String>>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for FakeGithub {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl FakeGithub {
    async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let answer = Arc::new(Mutex::new((200, release("v1.1.3"))));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let (a, r) = (answer.clone(), requests.clone());
        let task = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                r.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).into_owned());
                let (status, body) = a.lock().unwrap().clone();
                let head = format!(
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(format!("{head}{body}").as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });
        Self { url, answer, requests, task }
    }

    fn answer(&self, status: u16, body: String) {
        *self.answer.lock().unwrap() = (status, body);
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

fn release(tag: &str) -> String {
    format!(
        r#"{{"tag_name":"{tag}","draft":false,"prerelease":false,"published_at":"2026-12-20T09:00:00Z","body":"Notes","html_url":"https://example.com/elsewhere"}}"#
    )
}

fn open(dir: &std::path::Path, version: &str, github: &FakeGithub) -> Api {
    let config = CloudConfig::default().with_releases(github.url.clone());
    Api::open_with(DataDir::at(dir), version, config).unwrap()
}

#[tokio::test]
async fn tells_when_a_newer_release_is_out() {
    let tmp = tempfile::tempdir().unwrap();
    let github = FakeGithub::start().await;
    let api = open(tmp.path(), "1.1.4", &github);
    assert!(api.preferences().unwrap().update_check, "on by default");

    let status = api.check_for_update(false).await.unwrap();
    assert_eq!((status.latest.as_deref(), status.available), (Some("1.1.3"), false));
    assert!(status.checked_at.is_some() && status.error.is_none());

    // One anonymous request: the right path, a bare User-Agent, no token,
    // nothing about this PC or the installed version.
    let sent = github.requests();
    assert_eq!(sent.len(), 1);
    let head = sent[0].to_ascii_lowercase();
    assert!(head.starts_with(&format!("get /repos/{}/releases/latest ", RELEASES_REPO.to_ascii_lowercase())), "{head}");
    assert!(head.contains("\r\nuser-agent: kelume\r\n"), "{head}");
    assert!(!head.contains("authorization") && !head.contains("cookie") && !head.contains("1.1.4"), "{head}");

    // Within the recheck window the automatic check reuses the answer;
    // Check now asks again.
    github.answer(200, release("v1.2.0"));
    assert_eq!(api.check_for_update(false).await.unwrap().latest.as_deref(), Some("1.1.3"));
    assert_eq!(github.requests().len(), 1);
    let status = api.check_for_update(true).await.unwrap();
    assert_eq!((status.latest.as_deref(), status.available), (Some("1.2.0"), true));
    assert_eq!(status.published_at.as_deref(), Some("2026-12-20T09:00:00Z"));
    assert_eq!(github.requests().len(), 2);
}

#[tokio::test]
async fn sends_nothing_while_switched_off() {
    let tmp = tempfile::tempdir().unwrap();
    let github = FakeGithub::start().await;
    let api = open(tmp.path(), "1.1.4", &github);
    assert!(!api.set_update_check(false).unwrap().update_check);
    let rows = api.audit_log(AuditFilter::default()).unwrap().entries;
    assert_eq!((rows[0].action.as_str(), rows[0].resource.as_str()), ("settings.write", "updates.check"));

    let status = api.check_for_update(false).await.unwrap();
    assert!(!status.enabled && status.checked_at.is_none());
    assert!(github.requests().is_empty(), "no request while off");
    // Check now still works, on purpose.
    assert_eq!(api.check_for_update(true).await.unwrap().latest.as_deref(), Some("1.1.3"));
    assert_eq!(github.requests().len(), 1);
    // The setting survives a restart.
    drop(api);
    assert!(!open(tmp.path(), "1.1.4", &github).preferences().unwrap().update_check);
}

#[tokio::test]
async fn failures_are_a_state_not_an_error() {
    let tmp = tempfile::tempdir().unwrap();
    let github = FakeGithub::start().await;
    let api = open(tmp.path(), "1.1.4", &github);

    github.answer(403, r#"{"message":"API rate limit exceeded"}"#.into());
    let status = api.check_for_update(false).await.unwrap();
    assert!(status.error.as_deref().unwrap().contains("limiting"), "{status:?}");
    assert!(!status.available && status.latest.is_none());
    // A failed check is retried by the next automatic one.
    github.answer(200, release("v1.1.5"));
    assert!(api.check_for_update(false).await.unwrap().available);

    github.answer(404, r#"{"message":"Not Found"}"#.into());
    let none = api.check_for_update(true).await.unwrap();
    assert!(none.error.is_none() && none.latest.is_none(), "no release yet is not an error");

    github.answer(200, release("v2.0.0-beta.1"));
    assert!(api.check_for_update(true).await.unwrap().error.unwrap().contains("not a version"));

    // Nothing listening at all.
    let closed = CloudConfig::default().with_releases(Url::parse("http://127.0.0.1:9").unwrap());
    let other = tempfile::tempdir().unwrap();
    let offline = Api::open_with(DataDir::at(other.path()), "1.1.4", closed).unwrap();
    assert!(offline.check_for_update(true).await.unwrap().error.unwrap().contains("could not be reached"));
}

#[tokio::test]
async fn whats_new_opens_once_after_an_upgrade() {
    let tmp = tempfile::tempdir().unwrap();
    let github = FakeGithub::start().await;

    // A fresh install shows the welcome screen, and nothing "new" after it.
    let api = open(tmp.path(), "1.1.4", &github);
    assert!(!api.preferences().unwrap().show_whats_new);
    let prefs = api.finish_welcome().unwrap();
    assert!(!prefs.show_whats_new);
    assert_eq!(prefs.last_seen_version.as_deref(), Some("1.1.4"));
    drop(api);

    // The next version opens it once.
    let api = open(tmp.path(), "1.1.5", &github);
    assert!(api.preferences().unwrap().show_whats_new);
    let prefs = api.finish_whats_new().unwrap();
    assert!(!prefs.show_whats_new);
    assert_eq!(prefs.last_seen_version.as_deref(), Some("1.1.5"));
    let writes = api.audit_log(AuditFilter::default()).unwrap().entries.len();
    api.finish_whats_new().unwrap();
    assert_eq!(api.audit_log(AuditFilter::default()).unwrap().entries.len(), writes, "closing again writes nothing");
    drop(api);

    // Going back to an older version shows nothing.
    assert!(!open(tmp.path(), "1.1.4", &github).preferences().unwrap().show_whats_new);
}

#[tokio::test]
async fn upgrading_from_before_1_1_4_shows_whats_new() {
    let tmp = tempfile::tempdir().unwrap();
    let github = FakeGithub::start().await;
    // 1.1.3 closed the welcome screen but never recorded a version.
    let dir = DataDir::at(tmp.path());
    dir.ensure().unwrap();
    let store = kelume_store::Store::open(&dir.database_path()).unwrap();
    store.set_setting("app.welcome_done", "1").unwrap();
    drop(store);
    let prefs = open(tmp.path(), "1.1.4", &github).preferences().unwrap();
    assert!(prefs.welcome_done && prefs.show_whats_new && prefs.last_seen_version.is_none());
}

#[test]
fn release_pages_take_only_versions() {
    let tmp = tempfile::tempdir().unwrap();
    let api = Api::open(DataDir::at(tmp.path()), "1.1.4").unwrap();
    for bad in ["https://evil.example", "1.2", "v1.2.0 && calc", ""] {
        assert!(api.open_release_page(Some(bad)).is_err(), "{bad}");
    }
}
