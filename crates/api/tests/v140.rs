//! v1.4.0 through the command API: links between notes, and links that
//! follow a renamed note.

use kelume_api::{Api, AuditFilter, ItemKind, ItemTitle, Relinked};
use kelume_kernel::DataDir;

fn open(tmp: &tempfile::TempDir) -> Api {
    Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap()
}

fn note(api: &Api, title: &str, body: &str) -> String {
    let made = api.create_note(None, title).unwrap();
    api.save_note(&made.id, made.revision, title, body).unwrap().id
}

fn retitle(api: &Api, id: &str, title: &str) {
    let now = api.note(id).unwrap();
    api.save_note(id, now.revision, title, &now.body).unwrap();
}

fn body(api: &Api, id: &str) -> String {
    api.note(id).unwrap().body
}

#[test]
fn a_note_shows_what_links_to_it_and_what_it_links_to() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let trip = note(&api, "Trip", "Ask [[Ada]], then [[ada|her]] again. [[Trip]] and [[Not yet]], [[not yet]].");
    let ada = note(&api, "Ada", "Likes trains. `[[Trip]]` is code.");
    let diary = note(&api, "Diary", "# Monday\n\n- planned the [[trip#Day 1|journey]] with **[[Ada]]**\n- [[TRIP]]");

    let links = api.note_links(&trip).unwrap();
    assert_eq!(links.linked_from.len(), 1, "neither code nor its own link counts");
    assert_eq!(links.linked_from[0].note.id, diary);
    assert_eq!(links.linked_from[0].links, 2);
    assert_eq!(links.linked_from[0].mentions, ["planned the journey with Ada", "TRIP"]);
    let to: Vec<_> = links.links_to.iter().map(|l| (l.title.as_str(), l.note.as_ref().map(|n| n.id.clone()))).collect();
    assert_eq!(to, [("Ada", Some(ada.clone())), ("Trip", Some(trip.clone())), ("Not yet", None)]);

    api.trash_note(&diary).unwrap();
    assert!(api.note_links(&trip).unwrap().linked_from.is_empty(), "notes in the trash do not count");
    api.trash_note(&ada).unwrap();
    assert!(api.note_links(&trip).unwrap().links_to[0].note.is_none());
}

#[test]
fn links_follow_a_new_title_without_moving_the_note_up_the_list() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let trip = note(&api, "Trip", "About the [[Trip]]");
    let diary = note(&api, "Diary", "The [[trip#Day 1|journey]], `[[Trip]]`, [[Trip ]] and [[Other]]");
    let before = api.note(&diary).unwrap();

    retitle(&api, &trip, "Trip to Turin");
    assert_eq!(api.relink_note(&trip, "Trip").unwrap(), Relinked { notes: 1, left_behind: false, own_links: true });
    let after = api.note(&diary).unwrap();
    assert_eq!(after.body, "The [[Trip to Turin#Day 1|journey]], `[[Trip]]`, [[Trip to Turin ]] and [[Other]]");
    assert_eq!((after.updated_at, after.revision), (before.updated_at, before.revision + 1));
    assert_eq!(body(&api, &trip), "About the [[Trip]]", "the open note is left to the editor");
    let last = &api.audit_log(AuditFilter::default()).unwrap().entries[0];
    assert_eq!((last.action.as_str(), last.resource.as_str()), ("note.write", diary.as_str()));
    assert_eq!(api.search_notes("turin").unwrap().len(), 2, "the search index has the new text");
    assert_eq!(api.relink_note(&trip, "Trip").unwrap().notes, 0, "asking again changes nothing");
}

#[test]
fn links_stay_when_the_new_title_could_not_name_the_note() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    note(&api, "Plan", "");
    let trip = note(&api, "Trip", "");
    let diary = note(&api, "Diary", "[[Trip]]");
    for title in ["plan", "Trip | Turin"] {
        retitle(&api, &trip, title);
        assert_eq!(api.relink_note(&trip, "Trip").unwrap(), Relinked { notes: 0, left_behind: true, own_links: false });
        assert_eq!(body(&api, &diary), "[[Trip]]");
    }

    // A second note with the title was never what the link meant.
    let first = note(&api, "Trip", "");
    let second = note(&api, "Trip", "After the first [[Trip]]");
    retitle(&api, &second, "Elsewhere");
    assert_eq!(api.relink_note(&second, "Trip").unwrap(), Relinked { notes: 0, left_behind: false, own_links: false });
    assert_eq!(api.note_links(&first).unwrap().linked_from.len(), 2);
}

#[test]
fn renaming_many_notes_takes_their_links_along_and_back() {
    let tmp = tempfile::tempdir().unwrap();
    let api = open(&tmp);
    let a = note(&api, "A", "I am [[A]]");
    let b = note(&api, "B", "");
    let c = note(&api, "C", "[[A]] then [[B]]");
    let swap = [ItemTitle { id: a.clone(), title: "B".into() }, ItemTitle { id: b, title: "A".into() }];
    let undo = api.rename_items(ItemKind::Note, &swap).unwrap();
    assert_eq!((body(&api, &a), body(&api, &c)), ("I am [[B]]".into(), "[[B]] then [[A]]".into()));
    api.rename_items(ItemKind::Note, &undo).unwrap();
    assert_eq!((body(&api, &a), body(&api, &c)), ("I am [[A]]".into(), "[[A]] then [[B]]".into()));
}
