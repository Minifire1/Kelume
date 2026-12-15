//! v1.1.3 through the command API: searching the user's other chats when
//! they ask, locally and under cloud consent, and titles that follow the
//! topic.

use kelume_ai::MemoryStore;
use kelume_ai::testing::{ChatScript, MockAnthropic, MockOllama};
use kelume_api::{Api, ApiError, ApprovalAnswer, AttachmentKind, AuditFilter, CloudConfig, ErrorCode, Scope};
use kelume_kernel::DataDir;

const MODEL: &str = "claude-sonnet-5-5";

struct Fixture {
    _tmp: tempfile::TempDir,
    api: Api,
    cloud: MockAnthropic,
    local: MockOllama,
}

async fn fixture() -> Fixture {
    let tmp = tempfile::tempdir().unwrap();
    let cloud = MockAnthropic::start().await;
    let local = MockOllama::start().await;
    let config = CloudConfig {
        secrets: Box::new(MemoryStore::default()),
        anthropic_base: Some(cloud.url()),
        releases_base: None,
    };
    let api = Api::open_with(DataDir::at(tmp.path().join("data")), "0.0.0-test", config).unwrap();
    api.set_ollama_url(local.url().as_str()).unwrap();
    Fixture { _tmp: tmp, api, cloud, local }
}

fn allow_once(api: &Api, err: ApiError) {
    assert_eq!(err.code, ErrorCode::ApprovalRequired, "{err:?}");
    api.answer_approval(&err.approval.unwrap().id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
}

fn shared_chats(api: &Api) -> Vec<String> {
    api.audit_log(AuditFilter::default())
        .unwrap()
        .entries
        .into_iter()
        .filter(|e| e.action == "chat.share")
        .map(|e| e.resource)
        .collect()
}

/// A finished local conversation about the Louvre; returns its id.
async fn louvre_chat(f: &Fixture) -> String {
    f.local.script(ChatScript::reply(&["Book the Louvre for Tuesday morning."]));
    f.api
        .send_message(None, "ollama", "qwen3:8b", "Louvre tickets for the Paris trip?", &[], &[], |_| {})
        .await
        .unwrap()
        .conversation_id
}

#[tokio::test]
async fn a_local_message_can_carry_what_a_search_of_other_chats_found() {
    let f = fixture().await;
    let paris = louvre_chat(&f).await;

    let ask = "When did we plan the Louvre tickets?";
    let reply = f.api.send_message_with(None, "ollama", "qwen3:8b", ask, &[], true, &[], |_| {}).await.unwrap();
    let sent = f.local.chat_requests()[1]["messages"][0]["content"].as_str().unwrap().to_owned();
    assert!(sent.contains("search their other chats"));
    assert!(sent.contains("Book the Louvre for Tuesday morning."));
    assert!(sent.ends_with(ask));

    let message = &f.api.messages(&reply.conversation_id).unwrap()[0];
    assert_eq!(message.content, ask, "the transcript shows the message as typed");
    assert_eq!(message.attachments.len(), 1);
    assert_eq!(message.attachments[0].kind, AttachmentKind::Chat);
    assert_eq!(message.attachments[0].note_id, paris);
    assert_eq!(shared_chats(&f.api), [paris]);

    // Nothing matching: refused, nothing saved or sent.
    let before = f.local.chat_requests().len();
    let err = f
        .api
        .send_message_with(None, "ollama", "qwen3:8b", "quantum chromodynamics", &[], true, &[], |_| {})
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
    assert!(err.message.contains("Search my chats"));
    assert_eq!(f.local.chat_requests().len(), before);
    assert_eq!(f.api.conversations("").unwrap().len(), 2);
}

#[tokio::test]
async fn excerpts_of_other_chats_go_to_the_cloud_only_after_consent_that_shows_them() {
    let f = fixture().await;
    f.api.save_anthropic_key(MockAnthropic::KEY).await.unwrap();
    allow_once(&f.api, f.api.set_spend_cap(500).unwrap_err());
    f.api.set_spend_cap(500).unwrap();
    let paris = louvre_chat(&f).await;
    let ask = "Remind me about the Louvre tickets";

    let err = f.api.send_message_with(None, "anthropic", MODEL, ask, &[], true, &[], |_| {}).await.unwrap_err();
    let consent = err.approval.clone().unwrap().consent.unwrap();
    assert_eq!(consent.messages[0].chats, ["Louvre tickets for the Paris trip?"]);
    assert!(consent.messages[0].attachments.is_empty());
    assert!(consent.body.contains("Book the Louvre for Tuesday morning."), "the exact body carries the excerpt");
    assert!(f.cloud.message_requests().is_empty());
    assert!(shared_chats(&f.api).is_empty(), "nothing is shared before the approval");

    allow_once(&f.api, err);
    f.api.send_message_with(None, "anthropic", MODEL, ask, &[], true, &[], |_| {}).await.unwrap();
    let body = String::from_utf8(f.cloud.message_requests()[0].body.clone()).unwrap();
    assert!(body.contains("Book the Louvre for Tuesday morning."));
    assert_eq!(shared_chats(&f.api), [paris]);
}

#[tokio::test]
async fn titles_follow_the_topic_but_a_renamed_chat_keeps_its_name() {
    let f = fixture().await;
    let id =
        f.api.send_message(None, "ollama", "qwen3:8b", "Plan Paris", &[], &[], |_| {}).await.unwrap().conversation_id;
    f.local.script(ChatScript::reply(&["Paris plans"]));
    assert_eq!(f.api.name_conversation(&id).await.unwrap().unwrap().title, "Paris plans");
    for text in ["two", "three", "Now my CV"] {
        f.api.send_message(Some(&id), "ollama", "qwen3:8b", text, &[], &[], |_| {}).await.unwrap();
    }
    f.local.script(ChatScript::reply(&["CV help"]));
    assert_eq!(f.api.name_conversation(&id).await.unwrap().unwrap().title, "CV help");

    f.api.rename_conversation(&id, "Mine").unwrap();
    for text in ["5", "6", "7", "8"] {
        f.api.send_message(Some(&id), "ollama", "qwen3:8b", text, &[], &[], |_| {}).await.unwrap();
    }
    assert!(f.api.name_conversation(&id).await.unwrap().is_none());
    assert_eq!(f.api.conversations("").unwrap()[0].title, "Mine");
}
