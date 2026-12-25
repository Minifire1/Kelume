//! Every command the webview can call is classified here, and every one
//! that changes settings, sends to a provider, deletes or writes files is
//! run and must leave a row in the audit log, which only `authorize()`
//! writes. A new command in `build.rs` that is missing from this table fails
//! the test, and so does a sensitive command that stops calling the checker.
//!
//! The commands in `src/commands.rs` are one-line forwards to the `Api`
//! method of the same name, so the methods are called directly here.

use kelume_api::{Api, ApprovalAnswer, AuditFilter, CloudConfig, Scope};
use kelume_kernel::DataDir;

enum Effect {
    /// Must record a decision for this action.
    Audited(&'static str),
    /// Touches no file, network or setting on its own; the reason says why.
    Exempt(&'static str),
}
use Effect::*;

const EFFECTS: &[(&str, Effect)] = &[
    (
        "watch_tray",
        Exempt("opens a channel the tray menu sends New chat and New note through; reads and writes nothing"),
    ),
    ("app_info", Exempt("reads installation facts")),
    ("preferences", Exempt("reads settings")),
    ("set_theme", Audited("settings.write")),
    ("set_motion", Audited("settings.write")),
    ("set_colors", Audited("settings.write")),
    ("set_sound", Audited("settings.write")),
    ("set_behaviours", Audited("settings.write")),
    ("set_text_size", Audited("settings.write")),
    ("set_close_to_tray", Audited("settings.write")),
    (
        "set_zoom",
        Exempt("view state: remembers a zoom between 50% and 200% and applies it to the window; grants nothing"),
    ),
    (
        "set_last_conversation",
        Exempt("view state: remembers which existing chat is open, like a title change; grants nothing"),
    ),
    ("set_ollama_url", Audited("settings.write")),
    (
        "ollama_status",
        Exempt(
            "asks the local Ollama for its version and models; sends no user content, and Egress refuses non-local hosts",
        ),
    ),
    (
        "load_model",
        Exempt(
            "asks the local Ollama to load a model it lists as installed; sends no user content, and Egress refuses non-local hosts",
        ),
    ),
    (
        "unload_model",
        Exempt(
            "asks the local Ollama to free a model it lists as installed; sends no user content, and Egress refuses non-local hosts",
        ),
    ),
    ("conversations", Exempt("reads the database")),
    ("reply_times", Exempt("reads the database")),
    ("messages", Exempt("reads the database")),
    ("send_message", Audited("provider.send")),
    ("retry_reply", Audited("provider.send")),
    ("edit_message", Audited("provider.send")),
    ("continue_reply", Audited("provider.send")),
    ("stop_reply", Exempt("stops a reply that was already authorized; sends nothing")),
    ("name_conversation", Audited("provider.send")),
    ("rename_conversation", Exempt("changes a title in the database only")),
    ("set_conversation_model", Audited("settings.write")),
    ("delete_conversation", Audited("conversation.delete")),
    ("answer_approval", Audited("conversation.delete")),
    ("grants", Exempt("reads the database")),
    ("revoke_grant", Audited("permission.revoke")),
    ("audit_log", Exempt("reads the database")),
    ("verify_audit_log", Exempt("reads the database")),
    ("export_audit_log", Audited("data.export")),
    (
        "cloud_status",
        Exempt(
            "reads settings and the credential store; while a key is saved, a HEAD request checks that api.anthropic.com answers, carrying no key and no content",
        ),
    ),
    ("save_anthropic_key", Audited("credential.write")),
    ("check_anthropic_key", Audited("provider.check")),
    ("remove_anthropic_key", Audited("credential.write")),
    ("set_spend_cap", Audited("spend_cap.raise")),
    ("cloud_usage", Exempt("reads the database")),
    ("folders", Exempt("reads the database")),
    ("create_folder", Audited("note.write")),
    ("rename_folder", Audited("note.write")),
    ("move_folder", Audited("note.write")),
    ("delete_folder", Audited("folder.delete")),
    ("notes", Exempt("reads the database")),
    ("note", Exempt("reads the database")),
    ("create_note", Audited("note.write")),
    ("save_note", Audited("note.write")),
    ("move_note", Audited("note.write")),
    ("delete_note", Audited("note.delete")),
    ("note_history", Exempt("reads the database")),
    ("note_version", Exempt("reads the database")),
    ("restore_note_version", Audited("note.write")),
    ("search_notes", Exempt("reads the database and the search index")),
    ("search_index_status", Exempt("reads the database and the search index")),
    ("rebuild_search_index", Exempt("rewrites the derived search index from the database; nothing leaves the PC")),
    ("export_note", Audited("data.export")),
    ("export_notes", Audited("data.export")),
    ("trashed_notes", Exempt("reads the database")),
    ("trash_note", Audited("note.write")),
    ("restore_note", Audited("note.write")),
    ("empty_trash", Audited("note.delete")),
    ("finish_welcome", Audited("settings.write")),
    ("set_reply_length", Audited("settings.write")),
    ("save_reply_as_note", Audited("note.write")),
    ("export_all_data", Audited("data.export")),
    (
        "diagnostics",
        Exempt(
            "reads the database, file sizes and the local Ollama's status; writes nothing and sends no user content",
        ),
    ),
    ("save_diagnostics", Audited("data.export")),
    ("set_update_check", Audited("settings.write")),
    (
        "check_for_update",
        Exempt(
            "one anonymous GET to api.github.com for the latest release, only while the setting is on or when the user presses Check now; sends no user content",
        ),
    ),
    (
        "open_release_page",
        Exempt(
            "hands a github.com release page address that Kelume builds itself to the default browser; sends nothing",
        ),
    ),
    ("finish_whats_new", Audited("settings.write")),
    ("labels", Exempt("reads the database")),
    ("tags", Exempt("reads the database")),
    ("set_pinned", Exempt("changes a pin in the database only, like a title change")),
    ("set_color", Exempt("changes a color mark in the database only, like a title change")),
    ("set_tags", Exempt("changes an item's tags in the database only, like a title change")),
    ("rename_tag", Exempt("changes a tag's name in the database only; no chat or note is changed or removed")),
    ("delete_tag", Exempt("takes a label off items in the database; no chat or note is changed or removed")),
    (
        "trashed_conversations",
        Exempt("reads the database; clearing out what is 30 days old records trash.expire itself, when anything goes"),
    ),
    ("trash_retention", Exempt("reads a setting")),
    ("trash_items", Audited("conversation.trash")),
    ("restore_items", Audited("conversation.trash")),
    ("delete_items", Audited("conversation.delete")),
    ("empty_chat_trash", Audited("conversation.delete")),
    ("export_items", Audited("data.export")),
    ("tag_items", Exempt("changes several items' tags in the database only, like set_tags")),
    ("set_tag_color", Exempt("changes a tag's color in the database only, like a title change")),
    ("chat_groups", Exempt("reads the database")),
    ("create_chat_group", Exempt("adds an empty group to the database")),
    ("rename_chat_group", Exempt("changes a group's name in the database only")),
    ("delete_chat_group", Exempt("removes a group; its chats stay, out of any group")),
    ("set_chat_group", Exempt("moves chats in or out of a group in the database only, like a title change")),
    ("list_view", Exempt("reads a view setting")),
    ("set_list_view", Exempt("view state, like the zoom: not audited")),
    ("set_archived", Exempt("hides or shows items in the lists; nothing is changed or removed")),
    ("smart_lists", Exempt("reads the database")),
    ("create_smart_list", Exempt("saves a filter in the database only")),
    ("delete_smart_list", Exempt("removes a saved filter; no chat or note changes")),
    ("suggest_tags", Audited("provider.send")),
    ("duplicate_notes", Exempt("reads the database and compares notes on this PC; sends nothing")),
    ("preview_merge", Exempt("reads two or more notes; writes nothing")),
    ("merge_notes", Audited("note.write")),
    ("set_chat_folder", Exempt("puts chats in or out of a note folder in the database only, like set_chat_group")),
    ("rename_items", Audited("note.write")),
    ("note_links", Exempt("reads the notes; writes nothing")),
    ("relink_note", Audited("note.write")),
    ("add_note_image", Audited("note.write")),
    ("note_image", Exempt("reads the database")),
    // Its requests to the model are recorded as provider.send; the note comes last.
    ("summarize_chat", Audited("note.write")),
    ("stop_summary", Exempt("stops a summary that was already authorized; sends nothing")),
    (
        "choose_import_folder",
        Exempt(
            "opens the system's folder window and lists the names in the folder the user picks there; writes nothing",
        ),
    ),
    ("import_notes", Audited("note.write")),
    ("printable", Audited("data.export")),
];

/// The command names declared in build.rs.
fn declared_commands() -> Vec<String> {
    let build = include_str!("../build.rs");
    let start = build.find("const COMMANDS").expect("build.rs declares COMMANDS");
    let list = &build[start..build[start..].find("];").unwrap() + start];
    list.split('"').skip(1).step_by(2).map(str::to_owned).collect()
}

#[test]
fn every_declared_command_is_classified() {
    let declared = declared_commands();
    assert!(declared.len() >= 52, "parsed {declared:?}");
    for name in &declared {
        assert!(EFFECTS.iter().any(|(n, _)| n == name), "{name} is not classified in EFFECTS");
    }
    for (name, effect) in EFFECTS {
        if let Exempt(reason) = effect {
            assert!(!reason.is_empty(), "{name} needs a reason to be exempt");
        }
        assert!(declared.iter().any(|d| d == name), "{name} is classified but not declared");
    }
}

/// A new conversation with one exchange, for scenarios that use one up.
async fn chat(api: &Api, text: &str) -> String {
    api.send_message(None, "ollama", "qwen3:8b", text, &[], &[], |_| {}).await.unwrap().conversation_id
}

fn last_row(api: &Api) -> Option<(i64, String)> {
    api.audit_log(AuditFilter::default()).unwrap().entries.first().map(|e| (e.seq, e.action.clone()))
}

#[tokio::test]
async fn every_sensitive_command_records_a_decision() {
    let tmp = tempfile::tempdir().unwrap();
    let mock = kelume_ai::testing::MockOllama::start().await;
    let cloud = kelume_ai::testing::MockAnthropic::start().await;
    let api = Api::open_with(DataDir::at(tmp.path()), "0.0.0-test", CloudConfig::in_memory(cloud.url())).unwrap();
    let url = mock.url().as_str().to_owned();
    api.set_ollama_url(&url).unwrap();
    let id = api.send_message(None, "ollama", "qwen3:8b", "setup", &[], &[], |_| {}).await.unwrap().conversation_id;
    let spare = api.send_message(None, "ollama", "qwen3:8b", "spare", &[], &[], |_| {}).await.unwrap().conversation_id;

    for (name, effect) in EFFECTS {
        let Audited(action) = effect else { continue };
        let before = last_row(&api).map(|r| r.0).unwrap_or(0);
        match *name {
            "set_theme" => drop(api.set_theme(kelume_api::ThemePreference::Dark).unwrap()),
            "set_motion" => drop(api.set_motion(kelume_api::MotionPreference::Reduced).unwrap()),
            "set_colors" => drop(api.set_colors(kelume_api::CustomColors::default()).unwrap()),
            "set_behaviours" => drop(api.set_behaviours(kelume_api::Behaviours::default()).unwrap()),
            "set_text_size" => drop(api.set_text_size(kelume_api::TextSize::Large).unwrap()),
            "set_close_to_tray" => drop(api.set_close_to_tray(true).unwrap()),
            "set_sound" => drop(api.set_sound(kelume_api::SoundPreferences { enabled: false, volume: 40 }).unwrap()),
            "set_ollama_url" => drop(api.set_ollama_url(&url).unwrap()),
            "send_message" => {
                drop(api.send_message(Some(&id), "ollama", "qwen3:8b", "hi", &[], &[], |_| {}).await.unwrap())
            }
            "retry_reply" => drop(api.retry_reply(&id, None, None, &[], |_| {}).await),
            "edit_message" => {
                let messages = api.messages(&id).unwrap();
                let mine = messages.iter().rev().find(|m| m.role == kelume_api::MessageRole::User).unwrap();
                drop(api.edit_message(&id, &mine.id, "edited", &[], |_| {}).await.unwrap());
            }
            "continue_reply" => {
                mock.script(kelume_ai::testing::ChatScript::CutOff(vec!["Half".into()]));
                drop(api.send_message(Some(&id), "ollama", "qwen3:8b", "long one", &[], &[], |_| {}).await.unwrap());
                let reply = api.continue_reply(&id, &[], |_| {}).await.unwrap();
                assert_eq!(reply.content, "Half".to_owned() + "Hello from the mock.");
            }
            "name_conversation" => {
                let named = api.name_conversation(&spare).await.unwrap().expect("titled");
                assert_eq!(named.title, "Hello from the mock");
            }
            "suggest_tags" => drop(api.suggest_tags(kelume_api::ItemKind::Chat, &id).await.unwrap()),
            "merge_notes" => {
                let (kept, copy) = (api.create_note(None, "Kept").unwrap(), api.create_note(None, "Copy").unwrap());
                api.merge_notes(&kept.id, &[copy.id]).unwrap();
            }
            "rename_items" => {
                let note = api.create_note(None, "Before").unwrap();
                let title = kelume_api::ItemTitle { id: note.id, title: "After".into() };
                api.rename_items(kelume_api::ItemKind::Note, &[title]).unwrap();
            }
            "set_reply_length" => drop(api.set_reply_length(kelume_api::ReplyLength::Short).unwrap()),
            "set_conversation_model" => drop(api.set_conversation_model(&id, "ollama", "gemma3:4b").unwrap()),
            "save_anthropic_key" => drop(api.save_anthropic_key(kelume_ai::testing::MockAnthropic::KEY).await.unwrap()),
            "check_anthropic_key" => assert!(api.check_anthropic_key().await.unwrap().ok),
            "remove_anthropic_key" => drop(api.remove_anthropic_key().unwrap()),
            "set_spend_cap" => {
                let request = api.set_spend_cap(100).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.set_spend_cap(100).unwrap();
            }
            "delete_conversation" => {
                api.trash_items(kelume_api::ItemKind::Chat, std::slice::from_ref(&spare)).unwrap();
                let request = api.delete_conversation(&spare).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.delete_conversation(&spare).unwrap();
            }
            "answer_approval" => {
                let other = chat(&api, "denied").await;
                api.trash_items(kelume_api::ItemKind::Chat, std::slice::from_ref(&other)).unwrap();
                let request = api.delete_conversation(&other).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Deny).unwrap();
            }
            "revoke_grant" => {
                let request = api.export_audit_log().unwrap_err().approval.unwrap();
                let grant =
                    api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Always }).unwrap().unwrap();
                api.revoke_grant(&grant.id).unwrap();
            }
            "delete_folder" => {
                let folder = api.create_folder(None, "Empty").unwrap();
                api.delete_folder(&folder.id).unwrap();
            }
            "create_folder" => drop(api.create_folder(None, "Made").unwrap()),
            "rename_folder" => {
                let folder = api.create_folder(None, "Before").unwrap();
                api.rename_folder(&folder.id, "After").unwrap();
            }
            "move_folder" => {
                let outer = api.create_folder(None, "Outer").unwrap();
                let inner = api.create_folder(None, "Inner").unwrap();
                api.move_folder(&inner.id, Some(&outer.id)).unwrap();
            }
            "create_note" => drop(api.create_note(None, "Made").unwrap()),
            "save_note" => {
                let note = api.create_note(None, "Saved").unwrap();
                api.save_note(&note.id, 1, "Saved", "text").unwrap();
            }
            "move_note" => {
                let note = api.create_note(None, "Moved").unwrap();
                api.move_note(&note.id, None).unwrap();
            }
            "restore_note_version" => {
                let note = api.create_note(None, "Restored").unwrap();
                let version = api.note_history(&note.id).unwrap()[0].id.clone();
                api.restore_note_version(&note.id, &version, 1).unwrap();
            }
            "trash_note" => {
                let note = api.create_note(None, "Trashed").unwrap();
                api.trash_note(&note.id).unwrap();
            }
            "restore_note" => {
                let note = api.create_note(None, "Back").unwrap();
                api.trash_note(&note.id).unwrap();
                api.restore_note(&note.id).unwrap();
            }
            "empty_trash" => {
                let note = api.create_note(None, "Emptied").unwrap();
                api.trash_note(&note.id).unwrap();
                let request = api.empty_trash().unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.empty_trash().unwrap();
            }
            "delete_note" => {
                let note = api.create_note(None, "Doomed").unwrap();
                api.trash_note(&note.id).unwrap();
                let request = api.delete_note(&note.id).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.delete_note(&note.id).unwrap();
            }
            "export_note" => {
                let note = api.create_note(None, "Exported").unwrap();
                let request = api.export_note(&note.id).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.export_note(&note.id).unwrap();
            }
            "export_notes" => {
                let request = api.export_notes(None).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.export_notes(None).unwrap();
            }
            "finish_welcome" => drop(api.finish_welcome().unwrap()),
            "set_update_check" => drop(api.set_update_check(false).unwrap()),
            "finish_whats_new" => {
                // finish_welcome already recorded this version as seen, so
                // the same data opened by a newer Kelume (the last scenario,
                // so the two never write in turn).
                let upgraded = Api::open(DataDir::at(tmp.path()), "99.0.0").unwrap();
                assert!(upgraded.preferences().unwrap().show_whats_new);
                assert!(!upgraded.finish_whats_new().unwrap().show_whats_new);
            }
            "save_reply_as_note" => {
                let reply =
                    api.send_message(Some(&id), "ollama", "qwen3:8b", "save me", &[], &[], |_| {}).await.unwrap();
                api.save_reply_as_note(&reply.id, None).unwrap();
            }
            "export_all_data" => {
                let request = api.export_all_data().unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.export_all_data().unwrap();
            }
            "save_diagnostics" => {
                let request = api.save_diagnostics().await.unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.save_diagnostics().await.unwrap();
            }
            "export_audit_log" => {
                let request = api.export_audit_log().unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                api.export_audit_log().unwrap();
            }
            "trash_items" => {
                let chat = chat(&api, "to the trash").await;
                assert_eq!(api.trash_items(kelume_api::ItemKind::Chat, &[chat]).unwrap(), 1);
            }
            "restore_items" => {
                let chat = chat(&api, "and back").await;
                api.trash_items(kelume_api::ItemKind::Chat, std::slice::from_ref(&chat)).unwrap();
                assert_eq!(api.restore_items(kelume_api::ItemKind::Chat, &[chat]).unwrap(), 1);
            }
            "delete_items" => {
                let chats = [chat(&api, "first of two").await, chat(&api, "second of two").await];
                api.trash_items(kelume_api::ItemKind::Chat, &chats).unwrap();
                let request = api.delete_items(kelume_api::ItemKind::Chat, &chats).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                assert_eq!(api.delete_items(kelume_api::ItemKind::Chat, &chats).unwrap(), 2);
            }
            "empty_chat_trash" => {
                let chat = chat(&api, "emptied").await;
                api.trash_items(kelume_api::ItemKind::Chat, &[chat]).unwrap();
                let request = api.empty_chat_trash().unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                assert!(api.empty_chat_trash().unwrap() >= 1);
            }
            "export_items" => {
                let ids = std::slice::from_ref(&id);
                let request = api.export_items(kelume_api::ItemKind::Chat, ids).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                assert_eq!(api.export_items(kelume_api::ItemKind::Chat, ids).unwrap().items, 1);
            }
            "relink_note" => {
                let renamed = api.create_note(None, "New title").unwrap().id;
                let linking = api.create_note(None, "Links").unwrap();
                api.save_note(&linking.id, linking.revision, "Links", "[[Old title]]").unwrap();
                assert_eq!(api.relink_note(&renamed, "Old title").unwrap().notes, 1);
            }
            "add_note_image" => {
                let note = api.create_note(None, "Pictures").unwrap();
                api.add_note_image(&note.id, "R0lGODlhAQABAAAAACw=").unwrap();
            }
            "import_notes" => {
                let vault = tempfile::tempdir().unwrap();
                std::fs::write(vault.path().join("Plan.md"), "Text").unwrap();
                api.scan_import(vault.path()).unwrap();
                assert_eq!(api.import_notes(|_| {}).unwrap().notes, 1);
            }
            "printable" => {
                let note = api.create_note(None, "to print").unwrap().id;
                let request = api.printable(kelume_api::ItemKind::Note, &note).unwrap_err().approval.unwrap();
                api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
                assert_eq!(api.printable(kelume_api::ItemKind::Note, &note).unwrap().title, "to print");
            }
            "summarize_chat" => {
                let long = chat(&api, "a chat to sum up").await;
                api.summarize_chat(&long, |_| {}).await.unwrap().unwrap();
            }
            other => panic!("no scenario for audited command {other}"),
        }
        let (seq, last) = last_row(&api).expect("a row was written");
        assert!(seq > before, "{name} wrote no audit row");
        assert_eq!(last, *action, "{name} must record {action}");
    }
}
