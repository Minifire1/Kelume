//! v1.4.3 through the command API: import from a folder of Markdown files,
//! and a single chat or note as a file or on paper.

use std::fs;
use std::path::Path;

use kelume_api::{Api, ApiError, ApprovalAnswer, AuditFilter, ErrorCode, ImportPreview, ItemKind, Scope};
use kelume_kernel::DataDir;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n-a-small-picture";

fn write(root: &Path, path: &str, bytes: &[u8]) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn api(tmp: &tempfile::TempDir) -> Api {
    Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap()
}

fn approve<T: std::fmt::Debug>(api: &Api, run: impl Fn() -> Result<T, ApiError>) -> T {
    let request = run().unwrap_err().approval.expect("asks first");
    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
    run().unwrap()
}

#[test]
fn an_obsidian_vault_becomes_a_notes_folder() {
    let tmp = tempfile::tempdir().unwrap();
    let vault = tmp.path().join("My vault");
    write(&vault, ".obsidian/app.json", b"{}");
    write(&vault, ".trash/Old.md", b"gone");
    write(&vault, "Trip.md", b"---\ntags: [travel, work/2027, 'c++']\n---\nWith [[people/Ada]].\n\n![[map.png]]");
    write(&vault, "people/Ada.md", b"![](../files/map.png) and ![[lost.png]]");
    write(&vault, "people/Bad.md", b"\xff\xfe\x00");
    write(&vault, "files/map.png", PNG);
    write(&vault, "files/fake.png", b"<svg>");
    write(&vault, "files/talk.mp3", b"...");
    write(tmp.path(), "outside.png", PNG);
    write(&vault, "a/b/c/d/e/f/g/h/Deep.md", b"![](../../../../../../../../../outside.png) ![[fake.png]]");

    let api = api(&tmp);
    assert_eq!(api.import_notes(|_| {}).unwrap_err().code, ErrorCode::InvalidInput, "nothing picked");
    let preview = api.scan_import(&vault).unwrap();
    let expected =
        ImportPreview { name: "My vault".into(), obsidian: true, notes: 4, folders: 2, images: 2, other_files: 1 };
    assert_eq!(preview, expected);
    assert!(api.notes().unwrap().is_empty(), "looking changes nothing");

    let mut steps = 0;
    let done = api.import_notes(|_| steps += 1).unwrap();
    assert_eq!((done.folder.as_str(), done.notes, done.images, steps), ("My vault", 3, 1, 4));
    assert_eq!(done.more_problems, 0);
    let mut problems = done.problems.clone();
    problems.sort();
    assert_eq!(
        problems,
        [
            "Trip.md: some tags were left out",
            "a/b/c/d/e/f/g/h/Deep.md: ../../../../../../../../../outside.png was not found or cannot be kept",
            "a/b/c/d/e/f/g/h/Deep.md: fake.png was not found or cannot be kept",
            "people/Ada.md: lost.png was not found or cannot be kept",
            "people/Bad.md: the file is not UTF-8 text",
        ]
    );

    let find = |title: &str| {
        let id = api.notes().unwrap().into_iter().find(|n| n.title == title).unwrap().id;
        api.note(&id).unwrap()
    };
    let trip = find("Trip");
    assert_eq!(trip.folder_id.as_deref(), Some(done.folder_id.as_str()));
    let image = trip.body.split("](").nth(1).unwrap().trim_end_matches(')').to_owned();
    assert_eq!(trip.body, format!("With [[Ada]].\n\n![]({image})"));
    assert!(api.note_image(image.strip_prefix("kelume-image:").unwrap()).unwrap().starts_with("data:image/png;"));
    assert!(find("Ada").body.starts_with(&format!("![]({image}) and ![[lost.png]]")));
    assert_eq!(api.note_links(&trip.id).unwrap().links_to[0].note.as_ref().unwrap().title, "Ada");
    let labels = api.labels().unwrap();
    assert_eq!(labels.iter().find(|l| l.id == trip.id).unwrap().tags, ["travel", "work-2027"]);
    assert_eq!(api.search_notes("Trip").unwrap().len(), 1, "searchable at once");
    let deepest = api.folders().unwrap().into_iter().find(|f| f.name == "g").unwrap();
    assert_eq!(find("Deep").folder_id, Some(deepest.id), "eight levels at most");
    assert!(api.folders().unwrap().iter().all(|f| f.name != "files"), "no folder without notes");

    let audit = api.audit_log(AuditFilter::default()).unwrap().entries;
    assert_eq!(audit.iter().filter(|r| r.action == "note.write").count(), 1, "one import, one row");

    // Again: a second folder, and nothing of the first is touched.
    api.scan_import(&vault).unwrap();
    assert_eq!(api.import_notes(|_| {}).unwrap().folder, "My vault 2");
    assert_eq!(api.note(&trip.id).unwrap().revision, 1);
}

#[test]
fn kelumes_own_export_comes_back_the_same_with_its_dates() {
    let tmp = tempfile::tempdir().unwrap();
    let api = api(&tmp);
    let folder = api.create_folder(None, "Trips").unwrap();
    let note = api.create_note(Some(&folder.id), "Plans: 2027?").unwrap();
    let address = api.add_note_image(&note.id, "iVBORw0KGgotYS1zbWFsbC1waWN0dXJl").unwrap();
    let body = format!("See [[Ada]] & more\n\n![A map]({address})\n\n```\n[[code/x]]\n```");
    api.save_note(&note.id, 1, "Plans: 2027?", &body).unwrap();
    let export = approve(&api, || api.export_notes(None));

    let file = fs::File::options().write(true).open(Path::new(&export.path).join("Trips/Plans 2027.md")).unwrap();
    let then = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000);
    file.set_modified(then).unwrap();
    drop(file);

    api.scan_import(Path::new(&export.path)).unwrap();
    let done = api.import_notes(|_| {}).unwrap();
    assert!(done.problems.is_empty(), "{:?}", done.problems);
    let copy = api.notes().unwrap().into_iter().find(|n| n.id != note.id).unwrap();
    assert_eq!((copy.title.as_str(), copy.updated_at.get(..10)), ("Plans: 2027?", Some("2020-09-13")));
    assert_eq!(copy.created_at, copy.updated_at);
    assert_eq!(api.note(&copy.id).unwrap().body, body);
}

#[test]
fn a_folder_without_notes_or_gone_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let api = api(&tmp);
    write(tmp.path(), "x/a.txt", b"text");
    assert_eq!(api.scan_import(&tmp.path().join("x")).unwrap().notes, 0);
    assert_eq!(api.import_notes(|_| {}).unwrap_err().code, ErrorCode::InvalidInput);
    assert!(api.folders().unwrap().is_empty());
    assert!(api.scan_import(&tmp.path().join("nowhere")).is_err());
}

#[tokio::test]
async fn one_chat_or_note_can_be_saved_or_printed_after_asking() {
    let tmp = tempfile::tempdir().unwrap();
    let mock = kelume_ai::testing::MockOllama::start().await;
    let api = api(&tmp);
    api.set_ollama_url(mock.url().as_str()).unwrap();
    let chat =
        api.send_message(None, "ollama", "qwen3:8b", "Plan the trip", &[], &[], |_| {}).await.unwrap().conversation_id;
    let file = approve(&api, || api.export_items(ItemKind::Chat, std::slice::from_ref(&chat)));
    assert!(file.path.ends_with("Plan the trip.md"), "{}", file.path);
    assert!(fs::read_to_string(&file.path).unwrap().starts_with("# Plan the trip\n"));

    let page = approve(&api, || api.printable(ItemKind::Chat, &chat));
    assert_eq!(page.title, "Plan the trip");
    assert!(page.body.starts_with("- Model: qwen3:8b") && page.body.contains("**You** · "));
    assert!(!page.body.contains("Z\n"), "times are local, not UTC stamps");

    let note = api.create_note(None, "Packing").unwrap();
    api.save_note(&note.id, 1, "Packing", "Socks").unwrap();
    let page = approve(&api, || api.printable(ItemKind::Note, &note.id));
    assert_eq!((page.title.as_str(), page.body.as_str()), ("Packing", "Socks"));
    api.trash_note(&note.id).unwrap();
    assert_eq!(api.printable(ItemKind::Note, &note.id).unwrap_err().code, ErrorCode::InvalidInput);
}
