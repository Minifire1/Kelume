//! v1.3.2 through the command API: the chat trash, the 30-day clean-up of
//! both trashes, and working on many chats or notes at once.

use kelume_api::{Api, ApprovalAnswer, AuditFilter, ErrorCode, ItemKind, Scope, TRASH_DAYS};
use kelume_kernel::DataDir;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

fn dir(tmp: &tempfile::TempDir) -> DataDir {
    DataDir::at(tmp.path().join("data"))
}

async fn api_with_chats(tmp: &tempfile::TempDir, n: usize) -> (Api, kelume_ai::testing::MockOllama, Vec<String>) {
    let mock = kelume_ai::testing::MockOllama::start().await;
    let api = Api::open(dir(tmp), "0.0.0-test").unwrap();
    api.set_ollama_url(mock.url().as_str()).unwrap();
    let mut ids = Vec::new();
    for i in 0..n {
        let text = format!("Chat number {i}");
        ids.push(api.send_message(None, "ollama", "qwen3:8b", &text, &[], &[], |_| {}).await.unwrap().conversation_id);
    }
    (api, mock, ids)
}

fn audit_actions(api: &Api) -> Vec<String> {
    let mut rows: Vec<_> =
        api.audit_log(AuditFilter::default()).unwrap().entries.into_iter().map(|e| e.action).collect();
    rows.reverse();
    rows
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

#[tokio::test]
async fn a_trashed_chat_leaves_the_list_keeps_its_messages_and_comes_back() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 2).await;
    api.set_tags(ItemKind::Chat, &ids[0], &["work".into()]).unwrap();

    assert_eq!(api.trash_items(ItemKind::Chat, &ids[..1]).unwrap(), 1);
    assert_eq!(api.trash_items(ItemKind::Chat, &ids[..1]).unwrap(), 0, "already there");
    let listed: Vec<_> = api.conversations("").unwrap().into_iter().map(|c| c.id).collect();
    assert_eq!(listed, [ids[1].clone()]);
    let trash = api.trashed_conversations().unwrap();
    assert_eq!(trash.len(), 1);
    assert!(trash[0].trashed_at.is_some());
    assert_eq!(api.messages(&ids[0]).unwrap().len(), 2, "messages are kept");
    assert_eq!(api.tags().unwrap()[0].chats, 0, "trashed chats are not counted");

    // Nothing new happens in a chat in the trash.
    let refused = api.send_message(Some(&ids[0]), "ollama", "qwen3:8b", "more", &[], &[], |_| {}).await.unwrap_err();
    assert_eq!(refused.code, ErrorCode::InvalidInput);
    assert_eq!(api.rename_conversation(&ids[0], "New").unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(api.set_tags(ItemKind::Chat, &ids[0], &[]).unwrap_err().code, ErrorCode::NotFound);

    assert_eq!(api.restore_items(ItemKind::Chat, &ids[..1]).unwrap(), 1);
    assert_eq!(api.conversations("").unwrap().len(), 2);
    assert!(api.trashed_conversations().unwrap().is_empty());
    assert_eq!(api.labels().unwrap()[0].tags, ["work"], "labels come back with it");
    let actions = audit_actions(&api);
    assert_eq!(actions.iter().filter(|a| *a == "conversation.trash").count(), 2, "moved out and back, never asked");
}

#[tokio::test]
async fn deleting_a_selection_for_good_asks_once_and_only_from_the_trash() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 3).await;

    let refused = api.delete_items(ItemKind::Chat, &ids).unwrap_err();
    assert_eq!(refused.code, ErrorCode::InvalidInput, "not in the trash yet");
    api.trash_items(ItemKind::Chat, &ids).unwrap();

    let asked = api.delete_items(ItemKind::Chat, &ids[..2]).unwrap_err();
    let request = asked.approval.expect("asks");
    assert_eq!(request.action, "conversation.delete");
    assert!(request.summary.contains("2 conversations"), "{}", request.summary);
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    assert_eq!(api.delete_items(ItemKind::Chat, &ids[..2]).unwrap(), 2);
    assert_eq!(api.messages(&ids[0]).unwrap_err().code, ErrorCode::NotFound);

    let request = api.empty_chat_trash().unwrap_err().approval.expect("asks");
    assert!(request.summary.contains("1 conversation "), "{}", request.summary);
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    assert_eq!(api.empty_chat_trash().unwrap(), 1);
    assert_eq!(api.empty_chat_trash().unwrap(), 0, "an empty trash does not ask");
    assert!(api.trashed_conversations().unwrap().is_empty());
}

#[tokio::test]
async fn both_trashes_clear_themselves_after_thirty_days() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 1).await;
    let note = api.create_note(None, "Old").unwrap();
    let kept = api.create_note(None, "Kept").unwrap();
    api.trash_items(ItemKind::Chat, &ids).unwrap();
    api.trash_items(ItemKind::Note, std::slice::from_ref(&note.id)).unwrap();

    let days = i64::from(TRASH_DAYS);
    assert_eq!(api.expire_trash_at(now_ms() + (days - 1) * DAY_MS).unwrap(), 0, "a day left");
    assert_eq!(api.expire_trash_at(now_ms() + (days + 1) * DAY_MS).unwrap(), 2);
    assert!(api.trashed_conversations().unwrap().is_empty());
    assert!(api.trashed_notes().unwrap().is_empty());
    assert_eq!(api.note(&kept.id).unwrap().title, "Kept", "nothing outside the trash goes");
    assert!(audit_actions(&api).contains(&"trash.expire".to_owned()));
    let retention = api.trash_retention().unwrap();
    assert_eq!(retention.days, TRASH_DAYS);
}

#[test]
fn notes_already_in_the_trash_get_their_full_thirty_days_after_the_upgrade() {
    let tmp = tempfile::tempdir().unwrap();
    let api = Api::open(dir(&tmp), "0.0.0-test").unwrap();
    let note = api.create_note(None, "From long ago").unwrap();
    api.trash_note(&note.id).unwrap();
    drop(api);
    // As if the note went in a year ago, before the 30-day rule existed.
    let db = rusqlite::Connection::open(tmp.path().join("data").join("kelume.db")).unwrap();
    db.execute("UPDATE notes SET trashed_at_ms = trashed_at_ms - 365 * 86400000", []).unwrap();
    drop(db);

    let api = Api::open(dir(&tmp), "0.0.0-test").unwrap();
    assert_eq!(api.trashed_notes().unwrap().len(), 1, "kept on the first start");
    let days = i64::from(TRASH_DAYS);
    assert_eq!(api.expire_trash_at(now_ms() + (days + 1) * DAY_MS).unwrap(), 1, "goes once 30 days have passed");
}

#[tokio::test]
async fn a_selection_is_tagged_and_exported_together() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 2).await;
    api.set_tags(ItemKind::Chat, &ids[0], &["old".into(), "keep".into()]).unwrap();

    let labels = api.tag_items(ItemKind::Chat, &ids, &["#Work".into()], &["old".into()]).unwrap();
    assert_eq!(labels[0].tags, ["keep", "Work"]);
    assert_eq!(labels[1].tags, ["Work"]);
    let too_many: Vec<String> = (0..12).map(|i| format!("t{i}")).collect();
    let refused = api.tag_items(ItemKind::Chat, &ids, &too_many, &[]).unwrap_err();
    assert_eq!(refused.code, ErrorCode::InvalidInput);
    assert_eq!(api.labels().unwrap().iter().map(|l| l.tags.len()).sum::<usize>(), 3, "nothing changed");

    let request = api.export_items(ItemKind::Chat, &ids).unwrap_err().approval.expect("asks");
    assert!(request.summary.contains("2 conversations"));
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    let export = api.export_items(ItemKind::Chat, &ids).unwrap();
    assert_eq!(export.items, 2);
    let files: Vec<_> = std::fs::read_dir(&export.path).unwrap().map(|e| e.unwrap().path()).collect();
    assert_eq!(files.len(), 2);
    let text = std::fs::read_to_string(&files[0]).unwrap();
    assert!(text.starts_with("# "), "a transcript: {text}");

    let a = api.create_note(None, "Alpha").unwrap();
    let b = api.create_note(None, "Beta").unwrap();
    let notes = [a.id.clone(), b.id.clone()];
    let request = api.export_items(ItemKind::Note, &notes).unwrap_err().approval.expect("asks");
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    assert_eq!(api.export_items(ItemKind::Note, &notes).unwrap().items, 2);
    api.trash_items(ItemKind::Note, &notes[..1]).unwrap();
    assert_eq!(api.export_items(ItemKind::Note, &notes).unwrap_err().code, ErrorCode::InvalidInput, "trashed");
}
