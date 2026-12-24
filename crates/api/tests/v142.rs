//! v1.4.2 through the command API: a chat summarized into a note.

use std::time::Duration;

use kelume_ai::testing::{ChatScript, MockOllama};
use kelume_api::{Api, AuditFilter, ErrorCode, SummaryProgress};
use kelume_kernel::DataDir;

async fn api_with_chat(tmp: &tempfile::TempDir, texts: &[String]) -> (Api, MockOllama, String) {
    let mock = MockOllama::start().await;
    let api = Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap();
    api.set_ollama_url(mock.url().as_str()).unwrap();
    let mut id: Option<String> = None;
    for text in texts {
        mock.script(ChatScript::reply(&["Noted."]));
        let reply = api.send_message(id.as_deref(), "ollama", "qwen3:8b", text, &[], &[], |_| {}).await.unwrap();
        id = Some(reply.conversation_id);
    }
    (api, mock, id.unwrap())
}

#[tokio::test]
async fn a_chat_becomes_a_note_in_its_folder() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, mock, id) = api_with_chat(&tmp, &["Plan the Lisbon trip".into()]).await;
    let folder = api.create_folder(None, "Trips").unwrap();
    api.set_chat_folder(std::slice::from_ref(&id), Some(&folder.id)).unwrap();
    mock.script(ChatScript::reply(&["# Lisbon\n\nA trip was planned.\n\n", "## Key points\n- May"]));

    let mut steps = Vec::new();
    let note = api.summarize_chat(&id, |p| steps.push(p)).await.unwrap().expect("not stopped");
    assert_eq!(steps, [SummaryProgress { done: 0, total: 1 }]);
    assert_eq!(note.title, "Summary: Plan the Lisbon trip");
    assert_eq!(note.folder_id.as_deref(), Some(folder.id.as_str()));
    assert!(note.body.starts_with("A trip was planned.\n\n## Key points\n- May\n\n---\n\nSummary of the chat"));
    assert!(note.body.contains("written by qwen3:8b on this PC on 2"));
    let asked = mock.chat_requests().last().unwrap().to_string();
    assert!(asked.contains("User: Plan the Lisbon trip") && asked.contains("Assistant: Noted."));
    assert_eq!(api.messages(&id).unwrap().len(), 2, "the chat is as it was");
    let rows = api.audit_log(AuditFilter::default()).unwrap().entries;
    assert_eq!((rows[0].action.as_str(), rows[1].action.as_str()), ("note.write", "provider.send"));
}

#[tokio::test]
async fn a_long_chat_is_read_in_parts_and_nothing_is_left_out() {
    let tmp = tempfile::tempdir().unwrap();
    let texts: Vec<String> = (0..4).map(|i| format!("marker-{i} {}", "word ".repeat(2000))).collect();
    let (api, mock, id) = api_with_chat(&tmp, &texts).await;
    let before = mock.chat_requests().len();
    for text in ["points one", "points two", "points three", "points four", "All of it."] {
        mock.script(ChatScript::reply(&[text]));
    }
    let mut steps = Vec::new();
    let note = api.summarize_chat(&id, |p| steps.push((p.done, p.total))).await.unwrap().unwrap();
    assert_eq!(steps, [(0, 5), (1, 5), (2, 5), (3, 5), (4, 5)]);
    assert!(note.body.starts_with("All of it."));
    let asked: Vec<String> = mock.chat_requests()[before..].iter().map(ToString::to_string).collect();
    for i in 0..4 {
        assert_eq!(asked.iter().filter(|r| r.contains(&format!("marker-{i}"))).count(), 1);
    }
    assert!(asked[4].contains("points one") && asked[4].contains("points four"));
    assert!(asked.iter().all(|r| r.len() < 18_000), "each request fits the model's context");
}

#[tokio::test]
async fn a_stopped_or_failed_summary_makes_no_note() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, mock, id) = api_with_chat(&tmp, &["Hello".into()]).await;
    mock.script(ChatScript::StallAfter(vec!["Half a".into()]));
    let (stopped, second, _) = tokio::join!(
        api.summarize_chat(&id, |_| {}),
        async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            api.summarize_chat(&id, |_| {}).await
        },
        async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            assert!(api.stop_summary(&id));
        }
    );
    assert!(stopped.unwrap().is_none());
    assert_eq!(second.unwrap_err().code, ErrorCode::InvalidInput, "one at a time");
    assert!(!api.stop_summary(&id), "nothing left to stop");

    mock.script(ChatScript::reply(&["  "]));
    assert_eq!(api.summarize_chat(&id, |_| {}).await.unwrap_err().code, ErrorCode::Ollama);
    assert!(api.notes().unwrap().is_empty());
    assert_eq!(api.summarize_chat("missing", |_| {}).await.unwrap_err().code, ErrorCode::NotFound);
}
