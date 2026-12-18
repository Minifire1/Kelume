//! v1.3.0 through the command API: pins, color marks and tags on chats and
//! notes.

use kelume_api::{Api, ErrorCode, ItemColor, ItemKind};
use kelume_kernel::DataDir;

fn api_in(tmp: &tempfile::TempDir) -> Api {
    Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap()
}

#[test]
fn a_note_can_be_pinned_colored_and_tagged_and_keeps_them_through_the_trash() {
    let tmp = tempfile::tempdir().unwrap();
    let api = api_in(&tmp);
    let note = api.create_note(None, "Plans").unwrap();

    let pinned = api.set_pinned(ItemKind::Note, &note.id, true).unwrap();
    let at = pinned.pinned_at.clone().expect("pinned");
    assert_eq!(api.set_pinned(ItemKind::Note, &note.id, true).unwrap().pinned_at, Some(at), "keeps its place");
    api.set_color(ItemKind::Note, &note.id, Some(ItemColor::Green)).unwrap();
    let labels =
        api.set_tags(ItemKind::Note, &note.id, &["#Work".into(), " road trip ".into(), "work".into()]).unwrap();
    assert_eq!(labels.tags, ["road-trip", "Work"]);
    assert_eq!(labels.color, Some(ItemColor::Green));

    api.trash_note(&note.id).unwrap();
    assert_eq!(api.set_pinned(ItemKind::Note, &note.id, false).unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(api.tags().unwrap().iter().map(|t| t.notes).sum::<u32>(), 0, "trashed notes are not counted");
    api.restore_note(&note.id).unwrap();
    let all = api.labels().unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].tags, ["road-trip", "Work"]);
}

#[test]
fn bad_input_is_refused_and_unknown_items_are_not_found() {
    let tmp = tempfile::tempdir().unwrap();
    let api = api_in(&tmp);
    assert_eq!(api.set_color(ItemKind::Chat, "missing", None).unwrap_err().code, ErrorCode::NotFound);
    let note = api.create_note(None, "N").unwrap();
    assert_eq!(api.set_tags(ItemKind::Note, &note.id, &["a/b".into()]).unwrap_err().code, ErrorCode::InvalidInput);
    let many: Vec<String> = (0..13).map(|i| format!("t{i}")).collect();
    assert_eq!(api.set_tags(ItemKind::Note, &note.id, &many).unwrap_err().code, ErrorCode::InvalidInput);
    assert!(api.labels().unwrap().is_empty(), "a refused change writes nothing");
}

#[test]
fn renaming_a_tag_onto_another_joins_them_and_deleting_keeps_the_items() {
    let tmp = tempfile::tempdir().unwrap();
    let api = api_in(&tmp);
    let a = api.create_note(None, "A").unwrap();
    let b = api.create_note(None, "B").unwrap();
    api.set_tags(ItemKind::Note, &a.id, &["idea".into()]).unwrap();
    api.set_tags(ItemKind::Note, &b.id, &["ideas".into()]).unwrap();
    let idea = api.tags().unwrap().into_iter().find(|t| t.name == "idea").unwrap();

    let after = api.rename_tag(&idea.id, "Ideas").unwrap();
    assert_eq!(after.iter().map(|t| (t.name.as_str(), t.notes)).collect::<Vec<_>>(), [("ideas", 2)]);
    assert_eq!(api.rename_tag(&idea.id, "x").unwrap_err().code, ErrorCode::NotFound);

    assert!(api.delete_tag(&after[0].id).unwrap().is_empty());
    assert!(api.labels().unwrap().is_empty());
    assert_eq!(api.notes().unwrap().len(), 2, "the notes stay");
}
