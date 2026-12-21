//! v1.3.3 through the command API: tag colors, chat groups and the saved
//! view of each list.

use kelume_api::{Api, ErrorCode, ItemColor, ItemKind, ListName};
use kelume_kernel::DataDir;

async fn api_with_chats(tmp: &tempfile::TempDir, n: usize) -> (Api, kelume_ai::testing::MockOllama, Vec<String>) {
    let mock = kelume_ai::testing::MockOllama::start().await;
    let api = Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap();
    api.set_ollama_url(mock.url().as_str()).unwrap();
    let mut ids = Vec::new();
    for i in 0..n {
        let text = format!("Chat number {i}");
        ids.push(api.send_message(None, "ollama", "qwen3:8b", &text, &[], &[], |_| {}).await.unwrap().conversation_id);
    }
    (api, mock, ids)
}

#[tokio::test]
async fn a_tag_keeps_its_color_and_shows_it_in_the_tag_list() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 1).await;
    api.set_tags(ItemKind::Chat, &ids[0], &["work".into()]).unwrap();
    let work = api.tags().unwrap().remove(0);
    assert_eq!(work.color, None);
    let after = api.set_tag_color(&work.id, Some(ItemColor::Violet)).unwrap();
    assert_eq!(after[0].color, Some(ItemColor::Violet));
    assert_eq!(api.set_tag_color(&work.id, None).unwrap()[0].color, None);
    assert_eq!(api.set_tag_color("missing", Some(ItemColor::Red)).unwrap_err().code, ErrorCode::NotFound);
}

#[tokio::test]
async fn chats_go_into_a_group_and_stay_when_it_is_deleted() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 3).await;
    let trip = api.create_chat_group("  Road  trip ").unwrap();
    assert_eq!(trip.name, "Road trip");
    assert_eq!(api.create_chat_group("road TRIP").unwrap_err().code, ErrorCode::InvalidInput, "one name once");

    let moved = api.set_chat_group(&ids[..2], Some(&trip.id)).unwrap();
    assert!(moved.iter().all(|l| l.group.as_deref() == Some(trip.id.as_str())));
    assert_eq!(api.chat_groups().unwrap()[0].chats, 2);
    assert_eq!(
        api.set_chat_group(&[ids[2].clone(), "missing".into()], Some(&trip.id)).unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(api.chat_groups().unwrap()[0].chats, 2, "a missing chat stops the whole move");
    assert_eq!(api.set_chat_group(&ids[2..], Some("nope")).unwrap_err().code, ErrorCode::NotFound);

    let other = api.create_chat_group("Work").unwrap();
    assert_eq!(api.rename_chat_group(&other.id, "road trip").unwrap_err().code, ErrorCode::InvalidInput);
    let renamed = api.rename_chat_group(&trip.id, "Road Trip").unwrap();
    assert!(renamed.iter().any(|g| g.name == "Road Trip"), "a change of case is fine");

    api.set_chat_group(&ids[..1], None).unwrap();
    api.delete_chat_group(&trip.id).unwrap();
    assert!(api.labels().unwrap().iter().all(|l| l.group.is_none()));
    assert_eq!(api.conversations("").unwrap().len(), 3, "deleting a group deletes no chat");
    assert_eq!(api.delete_chat_group(&trip.id).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn each_list_remembers_its_own_view() {
    let tmp = tempfile::tempdir().unwrap();
    let api = Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap();
    assert_eq!(api.list_view(ListName::Chats).unwrap(), None);
    api.set_list_view(ListName::Chats, r#"{"sort":"title"}"#).unwrap();
    api.set_list_view(ListName::Notes, r#"{"tag":"work"}"#).unwrap();
    assert_eq!(api.list_view(ListName::Chats).unwrap().as_deref(), Some(r#"{"sort":"title"}"#));
    assert_eq!(api.list_view(ListName::Notes).unwrap().as_deref(), Some(r#"{"tag":"work"}"#));
    assert_eq!(api.set_list_view(ListName::Notes, "[1]").unwrap_err().code, ErrorCode::InvalidInput);
    let huge = format!(r#"{{"x":"{}"}}"#, "a".repeat(9000));
    assert_eq!(api.set_list_view(ListName::Notes, &huge).unwrap_err().code, ErrorCode::InvalidInput);
    drop(api);
    let api = Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap();
    assert_eq!(api.list_view(ListName::Chats).unwrap().as_deref(), Some(r#"{"sort":"title"}"#), "kept on restart");
}

#[tokio::test]
async fn archived_items_stay_and_come_back() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, _mock, ids) = api_with_chats(&tmp, 2).await;
    let archived = api.set_archived(ItemKind::Chat, &ids, true).unwrap();
    assert!(archived.iter().all(|l| l.archived_at.is_some()));
    assert_eq!(api.conversations("").unwrap().len(), 2, "archived chats are not deleted");
    assert_eq!(
        api.set_archived(ItemKind::Chat, &[ids[0].clone(), "missing".into()], false).unwrap_err().code,
        ErrorCode::NotFound
    );
    api.set_archived(ItemKind::Chat, &ids, false).unwrap();
    assert!(api.labels().unwrap().is_empty());
}

#[test]
fn smart_lists_are_saved_per_list_with_their_filter() {
    let tmp = tempfile::tempdir().unwrap();
    let api = Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap();
    let work = api.create_smart_list(ItemKind::Chat, " Work  chats ", r#"{"tag":"work"}"#).unwrap();
    assert_eq!(work.name, "Work chats");
    assert_eq!(
        api.create_smart_list(ItemKind::Chat, "work CHATS", "{}").unwrap_err().code,
        ErrorCode::InvalidInput,
        "one name once per list"
    );
    api.create_smart_list(ItemKind::Note, "Work chats", "{}").unwrap();
    assert_eq!(api.create_smart_list(ItemKind::Note, "Bad", "[]").unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(api.smart_lists().unwrap().len(), 2);
    assert_eq!(api.delete_smart_list(&work.id).unwrap().len(), 1);
    assert_eq!(api.delete_smart_list(&work.id).unwrap_err().code, ErrorCode::NotFound);
}

#[tokio::test]
async fn the_local_model_suggests_tags_the_item_does_not_have() {
    let tmp = tempfile::tempdir().unwrap();
    let (api, mock, ids) = api_with_chats(&tmp, 1).await;
    api.set_tags(ItemKind::Chat, &ids[0], &["Travel".into()]).unwrap();
    mock.script(kelume_ai::testing::ChatScript::reply(&["travel, Lisbon, food tips"]));
    let ideas = api.suggest_tags(ItemKind::Chat, &ids[0]).await.unwrap();
    assert_eq!(ideas, ["lisbon", "food-tips"]);
    let asked = mock.chat_requests().last().unwrap().to_string();
    assert!(asked.contains("Chat number 0"), "the model read the chat");
    assert!(asked.contains("Travel"), "existing tags are offered");
    assert_eq!(api.labels().unwrap()[0].tags, ["Travel"], "nothing is tagged until accepted");

    let note = api.create_note(None, "Empty").unwrap();
    let fresh = tempfile::tempdir().unwrap();
    let other = Api::open(DataDir::at(fresh.path().join("data")), "0.0.0-test").unwrap();
    let lone = other.create_note(None, "Lone").unwrap();
    assert_eq!(other.suggest_tags(ItemKind::Note, &lone.id).await.unwrap_err().code, ErrorCode::InvalidInput);
    mock.script(kelume_ai::testing::ChatScript::reply(&["notes"]));
    assert_eq!(
        api.suggest_tags(ItemKind::Note, &note.id).await.unwrap(),
        ["notes"],
        "the default model writes for notes"
    );
}
