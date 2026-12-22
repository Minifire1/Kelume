//! v1.3.5 through the command API: duplicate notes and merging, chats in
//! note folders, and renaming many items at once.

use kelume_api::{Api, AuditFilter, ErrorCode, ItemKind, ItemTitle};
use kelume_kernel::DataDir;

const TEXT: &str = "Book the train to Turin for Friday morning and tell Ada.\n\n- pack the charger\n- bring the blue folder\n- water the plants before leaving";

fn open(tmp: &tempfile::TempDir) -> Api {
    Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap()
}

fn note(api: &Api, title: &str, body: &str) -> String {
    let made = api.create_note(None, title).unwrap();
    api.save_note(&made.id, made.revision, title, body).unwrap().id
}

fn title(id: &str, title: &str) -> ItemTitle {
    ItemTitle { id: id.into(), title: title.into() }
}

#[test]
fn near_identical_notes_are_found_merged_and_can_be_put_back() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let first = note(&api, "Trip", TEXT);
    let copy = note(&api, "Trip (copy)", &format!("{TEXT}\n- call the hotel"));
    note(&api, "Shopping", "Milk, bread and a new lamp for the desk.");
    note(&api, "Empty", "");
    note(&api, "Empty too", "");
    api.set_tags(ItemKind::Note, &first, &["travel".into()]).unwrap();
    api.set_tags(ItemKind::Note, &copy, &["Travel".into(), "ada".into()]).unwrap();

    let groups = api.duplicate_notes().unwrap();
    assert_eq!(groups.len(), 1);
    let mut found: Vec<_> = groups[0].notes.iter().map(|d| d.note.id.clone()).collect();
    found.sort();
    let mut expected = vec![first.clone(), copy.clone()];
    expected.sort();
    assert_eq!(found, expected);
    assert_eq!(groups[0].notes[0].alike, 100, "compared with itself");
    assert!((80..100).contains(&groups[0].notes[1].alike));

    let others = std::slice::from_ref(&copy);
    let preview = api.preview_merge(&first, others).unwrap();
    assert_eq!(preview[0].text.as_deref(), Some("- call the hotel"));
    assert_eq!(api.note(&first).unwrap().body, TEXT, "a preview writes nothing");

    let merged = api.merge_notes(&first, others).unwrap();
    assert_eq!(merged.note.body, format!("{TEXT}\n\n## From \u{201c}Trip (copy)\u{201d}\n\n- call the hotel\n"));
    assert_eq!(merged.note.title, "Trip");
    assert_eq!((merged.trashed.as_slice(), merged.added_tags.as_slice()), (others, &["ada".to_owned()][..]));
    let tags = |id: &str| api.labels().unwrap().into_iter().find(|l| l.id == id).unwrap().tags;
    assert_eq!(tags(&first), ["ada", "travel"]);
    assert!(api.note(&copy).unwrap().trashed_at.is_some());
    assert!(api.duplicate_notes().unwrap().is_empty());
    let audited = api.audit_log(AuditFilter::default()).unwrap().entries;
    assert!(audited[..2].iter().all(|e| e.action == "note.write"), "one row for each note");

    // What the UI's Undo does.
    api.restore_items(ItemKind::Note, &merged.trashed).unwrap();
    let version = merged.previous_version_id.unwrap();
    let back = api.restore_note_version(&first, &version, merged.note.revision).unwrap();
    assert_eq!(back.body, TEXT);
}

#[test]
fn merging_the_same_text_only_moves_the_copy_to_the_trash() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let first = note(&api, "Trip", TEXT);
    let copy = note(&api, "Trip 2", TEXT);
    let revision = api.note(&first).unwrap().revision;
    let merged = api.merge_notes(&first, std::slice::from_ref(&copy)).unwrap();
    assert_eq!((merged.note.revision, merged.previous_version_id), (revision, None));

    let refused = |keep: &str, other: &str| api.merge_notes(keep, &[other.to_owned()]).unwrap_err().code;
    assert_eq!(refused(&first, &first), ErrorCode::InvalidInput);
    assert_eq!(refused(&first, &copy), ErrorCode::InvalidInput, "the copy is in the trash");
    assert_eq!(refused(&first, "missing"), ErrorCode::NotFound);
    assert_eq!(api.merge_notes(&first, &[]).unwrap_err().code, ErrorCode::InvalidInput);
}

#[test]
fn many_notes_are_renamed_or_none() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let (a, b) = (note(&api, "Draft one", "A"), note(&api, "Draft two", "B"));

    let bad = [title(&a, "Final one"), title(&b, "  ")];
    assert_eq!(api.rename_items(ItemKind::Note, &bad).unwrap_err().code, ErrorCode::InvalidInput);
    let gone = [title(&a, "Final one"), title("missing", "x")];
    assert_eq!(api.rename_items(ItemKind::Note, &gone).unwrap_err().code, ErrorCode::NotFound);
    let twice = [title(&a, "x"), title(&a, "y")];
    assert_eq!(api.rename_items(ItemKind::Note, &twice).unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(api.note(&a).unwrap().title, "Draft one", "nothing changed");

    let before = api.rename_items(ItemKind::Note, &[title(&a, " Final one "), title(&b, "Draft two")]).unwrap();
    assert_eq!(before, [title(&a, "Draft one")], "only what changed");
    let renamed = api.note(&a).unwrap();
    assert_eq!((renamed.title.as_str(), renamed.body.as_str()), ("Final one", "A"));
    api.rename_items(ItemKind::Note, &before).unwrap();
    assert_eq!(api.note(&a).unwrap().title, "Draft one");
}

#[tokio::test]
async fn chats_can_sit_in_a_note_folder_and_be_renamed_together() {
    let tmp = tempfile::tempdir().unwrap();
    let mock = kelume_ai::testing::MockOllama::start().await;
    let api = open(&tmp);
    api.set_ollama_url(mock.url().as_str()).unwrap();
    let mut ids = Vec::new();
    for text in ["one", "two"] {
        ids.push(api.send_message(None, "ollama", "qwen3:8b", text, &[], &[], |_| {}).await.unwrap().conversation_id);
    }
    let folder = api.create_folder(None, "Trip").unwrap();

    let moved = api.set_chat_folder(&ids, Some(&folder.id)).unwrap();
    assert!(moved.iter().all(|l| l.folder.as_deref() == Some(folder.id.as_str())));
    assert_eq!(api.set_chat_folder(&ids, Some("missing")).unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(api.set_chat_folder(&["missing".into()], None).unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(api.conversations("").unwrap().len(), 2, "they stay in the chat list");
    assert!(api.set_chat_folder(&ids[..1], None).unwrap()[0].folder.is_none());

    api.delete_folder(&folder.id).unwrap();
    assert!(api.labels().unwrap().is_empty());
    assert_eq!(api.conversations("").unwrap().len(), 2, "deleting the folder deletes no chat");

    let before = api.rename_items(ItemKind::Chat, &[title(&ids[0], "2027 one"), title(&ids[1], "2027 two")]).unwrap();
    assert_eq!(before.len(), 2);
    let titles: Vec<_> = api.conversations("").unwrap().into_iter().map(|c| c.title).collect();
    assert!(titles.contains(&"2027 one".to_owned()) && titles.contains(&"2027 two".to_owned()));
}
