//! v1.4.1 through the command API: images kept with notes.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use kelume_api::{Api, ApprovalAnswer, ErrorCode, ItemKind, Scope};
use kelume_kernel::DataDir;
use rusqlite::Connection;

/// Small enough to write out; only the first bytes decide the type.
const PNG: &str = "iVBORw0KGgoAAAAA"; // the PNG signature and four zero bytes
const GIF: &str = "R0lGODlhAQABAAAAACw=";

fn open(tmp: &tempfile::TempDir) -> Api {
    Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap()
}

fn note(api: &Api, title: &str, body: &str) -> String {
    let made = api.create_note(None, title).unwrap();
    api.save_note(&made.id, made.revision, title, body).unwrap().id
}

fn write(api: &Api, id: &str, body: &str) {
    let now = api.note(id).unwrap();
    api.save_note(id, now.revision, &now.title, body).unwrap();
}

fn id_of(address: &str) -> &str {
    address.strip_prefix("kelume-image:").unwrap()
}

fn delete_for_good(api: &Api, id: &str) {
    api.trash_note(id).unwrap();
    let request = api.delete_note(id).unwrap_err().approval.unwrap();
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    api.delete_note(id).unwrap();
}

fn approve<T>(api: &Api, run: impl Fn() -> Result<T, kelume_api::ApiError>) -> T {
    let request = run().err().expect("asks first").approval.unwrap();
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    run().unwrap()
}

#[test]
fn an_image_is_kept_once_and_shown_as_a_data_address() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let (a, b) = (note(&api, "A", ""), note(&api, "B", ""));
    let address = api.add_note_image(&a, PNG).unwrap();
    assert_eq!(api.add_note_image(&b, PNG).unwrap(), address, "the same picture has one address");
    assert_eq!(api.note_image(id_of(&address)).unwrap(), format!("data:image/png;base64,{PNG}"));
    assert_eq!(api.note(&a).unwrap().revision, 1, "keeping an image does not save the note");
}

#[test]
fn a_photo_is_kept_without_where_it_was_taken() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let id = note(&api, "A", "");
    let place = b"\xff\xfe\x00\x0fGPS 12.3456 N";
    let photo = [b"\xff\xd8".as_slice(), place, b"\xff\xd9"].concat();
    let address = api.add_note_image(&id, &STANDARD.encode(photo)).unwrap();
    let shown = format!("data:image/jpeg;base64,{}", STANDARD.encode(b"\xff\xd8\xff\xd9"));
    assert_eq!(api.note_image(id_of(&address)).unwrap(), shown);
}

#[test]
fn only_real_images_of_a_sensible_size_for_a_live_note_are_kept() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let id = note(&api, "A", "");
    // <svg onload=alert(1)>
    for bad in ["PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+", "not base64!", ""] {
        assert_eq!(api.add_note_image(&id, bad).unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    let huge = format!("{PNG}{}", "AAAA".repeat(4 * 1024 * 1024));
    assert_eq!(api.add_note_image(&id, &huge).unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(api.add_note_image("missing", PNG).unwrap_err().code, ErrorCode::NotFound);
    api.trash_note(&id).unwrap();
    assert_eq!(api.add_note_image(&id, PNG).unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(api.note_image("0123456789abcdef0123456789abcdef").unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn an_image_goes_with_the_last_note_that_shows_it() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let (a, b) = (note(&api, "A", ""), note(&api, "B", ""));
    let shared = api.add_note_image(&a, PNG).unwrap();
    let own = api.add_note_image(&a, GIF).unwrap();
    write(&api, &a, &format!("![]({shared}) ![]({own})"));
    write(&api, &b, &format!("![copied]({shared})"));

    delete_for_good(&api, &a);
    assert!(api.note_image(id_of(&shared)).is_ok(), "B still shows it");
    assert_eq!(api.note_image(id_of(&own)).unwrap_err().code, ErrorCode::NotFound);
    delete_for_good(&api, &b);
    assert_eq!(api.note_image(id_of(&shared)).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn images_no_version_shows_are_cleared_at_a_later_start() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let id = note(&api, "A", "");
    let kept = api.add_note_image(&id, PNG).unwrap();
    let stray = api.add_note_image(&id, GIF).unwrap();
    write(&api, &id, &format!("![]({kept})"));
    drop(api);

    let api = open(&tmp);
    assert!(api.note_image(id_of(&stray)).is_ok(), "a fresh one may be in a note not saved yet");
    drop(api);
    let db = Connection::open(tmp.path().join("data").join("kelume.db")).unwrap();
    db.execute("UPDATE note_images SET added_at_ms = 0", []).unwrap();
    drop(db);
    let api = open(&tmp);
    assert_eq!(api.note_image(id_of(&stray)).unwrap_err().code, ErrorCode::NotFound);
    assert!(api.note_image(id_of(&kept)).is_ok());
}

#[test]
fn exports_put_the_images_next_to_the_notes() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let id = note(&api, "Trip", "");
    let address = api.add_note_image(&id, PNG).unwrap();
    let gone = "kelume-image:0123456789abcdef0123456789abcdef";
    write(&api, &id, &format!("![map]({address})\n\n![lost]({gone})"));
    let file = format!("images/{}.png", id_of(&address));
    let expected = format!("# Trip\n\n![map]({file})\n\n![lost]({gone})\n");

    let one = approve(&api, || api.export_note(&id));
    assert_eq!(std::fs::read_to_string(&one.path).unwrap(), expected);
    let dir = std::path::Path::new(&one.path).parent().unwrap();
    assert_eq!(std::fs::read(dir.join(&file)).unwrap(), b"\x89PNG\r\n\x1a\n\0\0\0\0");

    let picked = approve(&api, || api.export_items(ItemKind::Note, std::slice::from_ref(&id)));
    assert!(std::path::Path::new(&picked.path).join(&file).exists());

    let all = approve(&api, || api.export_all_data());
    let zip = std::fs::read(&all.path).unwrap();
    let name = format!("notes/{file}");
    assert!(zip.windows(name.len()).any(|w| w == name.as_bytes()), "the full export holds the image");
}
