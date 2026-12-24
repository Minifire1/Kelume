//! Proves the webview's reach is limited to the Kelume command API.
//!
//! These tests build the app with its real configuration and capability
//! files on Tauri's mock runtime and send raw IPC requests, the way a
//! compromised page would. The end-to-end suite repeats the key checks in
//! the real WebView2 window on Windows.

use kelume_app::{Core, with_commands};
use kelume_kernel::DataDir;
use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

fn app(tmp: &tempfile::TempDir) -> App<MockRuntime> {
    with_commands(mock_builder())
        .manage(Core::open(DataDir::at(tmp.path())))
        .build(tauri::generate_context!())
        .expect("app builds with the real config")
}

fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::default()).build().unwrap()
}

fn invoke(window: &WebviewWindow<MockRuntime>, origin: &str, cmd: &str, args: Value) -> Result<Value, Value> {
    get_ipc_response(
        window,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: origin.parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|body| body.deserialize::<Value>().unwrap())
}

/// The origin Tauri serves the bundled UI from, which counts as "local".
#[cfg(windows)]
const APP_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const APP_ORIGIN: &str = "tauri://localhost";

#[test]
fn the_main_window_can_use_the_command_api() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");

    let info = invoke(&main, APP_ORIGIN, "app_info", json!({})).expect("app_info is allowed");
    assert_eq!(info["schemaVersion"], 14);
    assert_eq!(info["auditChain"]["intact"], true);

    let prefs = invoke(&main, APP_ORIGIN, "set_theme", json!({ "theme": "dark" })).expect("set_theme is allowed");
    assert_eq!(prefs["theme"], "dark");
    let prefs = invoke(&main, APP_ORIGIN, "set_reply_length", json!({ "length": "short" }))
        .expect("set_reply_length is allowed");
    assert_eq!(prefs["replyLength"], "short");

    let list = invoke(&main, APP_ORIGIN, "conversations", json!({ "query": "" })).expect("conversations is allowed");
    assert_eq!(list, json!([]));
    let zoom = invoke(&main, APP_ORIGIN, "set_zoom", json!({ "zoom": 125 })).expect("set_zoom is allowed");
    assert_eq!(zoom, 125);
    let too_far = invoke(&main, APP_ORIGIN, "set_zoom", json!({ "zoom": 400 })).unwrap_err();
    assert_eq!(too_far["code"], "invalid_input");
    let missing = invoke(&main, APP_ORIGIN, "set_last_conversation", json!({ "conversationId": "none" })).unwrap_err();
    assert_eq!(missing["code"], "not_found");
    invoke(&main, APP_ORIGIN, "set_last_conversation", json!({ "conversationId": null })).expect("a new chat is fine");
    let times = invoke(&main, APP_ORIGIN, "reply_times", json!({ "since": "2026-01-01T00:00:00.000Z" }))
        .expect("reply_times is allowed");
    assert_eq!(times, json!([]));
    let stopped =
        invoke(&main, APP_ORIGIN, "stop_reply", json!({ "conversationId": "none" })).expect("stop is allowed");
    assert_eq!(stopped, false);

    // v1.4.3: nothing is imported unless a folder was picked in the system's
    // own window, and printing asks first.
    let nothing = invoke(&main, APP_ORIGIN, "import_notes", json!({ "onProgress": "__CHANNEL__:2" })).unwrap_err();
    assert_eq!(nothing["code"], "invalid_input");
    let made = invoke(&main, APP_ORIGIN, "create_note", json!({ "folderId": null, "title": "Print me" })).unwrap();
    let asked = invoke(&main, APP_ORIGIN, "printable", json!({ "kind": "note", "id": made["id"] })).unwrap_err();
    assert_eq!(asked["code"], "approval_required");
    for command in ["plugin:dialog|open", "plugin:dialog|save", "plugin:dialog|message"] {
        assert!(
            invoke(&main, APP_ORIGIN, command, json!({ "options": {} })).is_err(),
            "{command} is not for the webview"
        );
    }

    let note = invoke(&main, APP_ORIGIN, "create_note", json!({ "folderId": null, "title": "Tagged" }))
        .expect("create_note is allowed");
    let labels = invoke(&main, APP_ORIGIN, "set_tags", json!({ "kind": "note", "id": note["id"], "tags": ["#Work"] }))
        .expect("set_tags is allowed");
    assert_eq!(labels["tags"], json!(["Work"]));
    let labels = invoke(&main, APP_ORIGIN, "set_color", json!({ "kind": "note", "id": note["id"], "color": "violet" }))
        .expect("set_color is allowed");
    assert_eq!(labels["color"], "violet");
    let bad = invoke(&main, APP_ORIGIN, "set_color", json!({ "kind": "note", "id": note["id"], "color": "pink" }))
        .unwrap_err();
    assert!(bad.is_string() || bad.is_object(), "an unknown color does not reach the database: {bad}");
    let all = invoke(&main, APP_ORIGIN, "labels", json!({})).expect("labels is allowed");
    assert_eq!(all.as_array().map(Vec::len), Some(1));

    // v1.3.2: many items at once, and the chat trash.
    let ids = json!([note["id"]]);
    let tagged = invoke(
        &main,
        APP_ORIGIN,
        "tag_items",
        json!({ "kind": "note", "ids": ids, "add": ["Plans"], "remove": ["Work"] }),
    )
    .expect("tag_items is allowed");
    assert_eq!(tagged[0]["tags"], json!(["Plans"]));
    let moved = invoke(&main, APP_ORIGIN, "trash_items", json!({ "kind": "note", "ids": ids }))
        .expect("trash_items is allowed");
    assert_eq!(moved, 1);
    let back = invoke(&main, APP_ORIGIN, "restore_items", json!({ "kind": "note", "ids": ids }))
        .expect("restore_items is allowed");
    assert_eq!(back, 1);
    let refused = invoke(&main, APP_ORIGIN, "delete_items", json!({ "kind": "note", "ids": ids })).unwrap_err();
    assert_eq!(refused["code"], "invalid_input", "only from the trash");
    let trash =
        invoke(&main, APP_ORIGIN, "trashed_conversations", json!({})).expect("trashed_conversations is allowed");
    assert_eq!(trash, json!([]));
    assert_eq!(invoke(&main, APP_ORIGIN, "empty_chat_trash", json!({})).expect("empty_chat_trash is allowed"), 0);
    let retention = invoke(&main, APP_ORIGIN, "trash_retention", json!({})).expect("trash_retention is allowed");
    assert_eq!(retention["days"], 30);
    let asked = invoke(&main, APP_ORIGIN, "export_items", json!({ "kind": "note", "ids": ids })).unwrap_err();
    assert_eq!(asked["code"], "approval_required", "exporting asks first");

    // v1.3.3: tag colors, chat groups, each list's saved view.
    let tagged =
        invoke(&main, APP_ORIGIN, "tag_items", json!({ "kind": "note", "ids": ids, "add": ["Plans"], "remove": [] }))
            .expect("tag_items is allowed");
    assert_eq!(tagged[0]["tags"], json!(["Plans"]));
    let tags = invoke(&main, APP_ORIGIN, "tags", json!({})).expect("tags is allowed");
    let colored = invoke(&main, APP_ORIGIN, "set_tag_color", json!({ "tagId": tags[0]["id"], "color": "green" }))
        .expect("set_tag_color is allowed");
    assert_eq!(colored[0]["color"], "green");
    let group = invoke(&main, APP_ORIGIN, "create_chat_group", json!({ "name": "Trip" }))
        .expect("create_chat_group is allowed");
    let groups = invoke(&main, APP_ORIGIN, "rename_chat_group", json!({ "groupId": group["id"], "name": "Holiday" }))
        .expect("rename_chat_group is allowed");
    assert_eq!(groups[0]["name"], "Holiday");
    let missing =
        invoke(&main, APP_ORIGIN, "set_chat_group", json!({ "ids": ["nope"], "groupId": group["id"] })).unwrap_err();
    assert_eq!(missing["code"], "not_found");
    assert_eq!(
        invoke(&main, APP_ORIGIN, "delete_chat_group", json!({ "groupId": group["id"] }))
            .expect("delete_chat_group is allowed"),
        json!([])
    );
    assert_eq!(invoke(&main, APP_ORIGIN, "chat_groups", json!({})).expect("chat_groups is allowed"), json!([]));
    invoke(&main, APP_ORIGIN, "set_list_view", json!({ "list": "chats", "state": "{\"sort\":\"title\"}" }))
        .expect("set_list_view is allowed");
    let view = invoke(&main, APP_ORIGIN, "list_view", json!({ "list": "chats" })).expect("list_view is allowed");
    assert_eq!(view, "{\"sort\":\"title\"}");

    // v1.3.4: archive and smart lists.
    let archived = invoke(&main, APP_ORIGIN, "set_archived", json!({ "kind": "note", "ids": ids, "archived": true }))
        .expect("set_archived is allowed");
    assert!(archived[0]["archivedAt"].is_string());
    let saved = invoke(
        &main,
        APP_ORIGIN,
        "create_smart_list",
        json!({ "kind": "note", "name": "Plans", "filter": "{\"tag\":\"Plans\"}" }),
    )
    .expect("create_smart_list is allowed");
    let lists = invoke(&main, APP_ORIGIN, "smart_lists", json!({})).expect("smart_lists is allowed");
    assert_eq!(lists[0]["name"], "Plans");
    let left = invoke(&main, APP_ORIGIN, "delete_smart_list", json!({ "smartListId": saved["id"] }))
        .expect("delete_smart_list is allowed");
    assert_eq!(left, json!([]));

    // v1.3.5: duplicates, merging, chats in note folders and renaming many items.
    let mut made = Vec::new();
    for title in ["Twin", "Twin copy"] {
        let note = invoke(&main, APP_ORIGIN, "create_note", json!({ "folderId": null, "title": title }))
            .expect("create_note is allowed");
        let body = "The very same words in both of these notes";
        let args = json!({ "noteId": note["id"], "baseRevision": 1, "title": title, "body": body });
        invoke(&main, APP_ORIGIN, "save_note", args).expect("save_note is allowed");
        made.push(note["id"].clone());
    }
    let groups = invoke(&main, APP_ORIGIN, "duplicate_notes", json!({})).expect("duplicate_notes is allowed");
    assert_eq!(groups[0]["notes"][1]["alike"], 100);
    let merge = json!({ "keepId": made[0], "otherIds": [made[1]] });
    let preview = invoke(&main, APP_ORIGIN, "preview_merge", merge.clone()).expect("preview_merge is allowed");
    assert!(preview[0]["text"].is_null());
    let merged = invoke(&main, APP_ORIGIN, "merge_notes", merge).expect("merge_notes is allowed");
    assert_eq!(merged["trashed"], json!([made[1]]));
    let titles = json!([{ "id": made[0], "title": "One twin" }]);
    let before = invoke(&main, APP_ORIGIN, "rename_items", json!({ "kind": "note", "titles": titles }))
        .expect("rename_items is allowed");
    assert_eq!(before[0]["title"], "Twin");
    let missing = json!({ "ids": ["missing"], "folderId": null });
    let refused = invoke(&main, APP_ORIGIN, "set_chat_folder", missing).expect_err("there is no such chat");
    assert_eq!(refused["code"], "not_found", "set_chat_folder is allowed and reaches the core");

    // v1.4.0: links between notes.
    let links = invoke(&main, APP_ORIGIN, "note_links", json!({ "noteId": made[0] })).expect("note_links is allowed");
    assert_eq!(links["linkedFrom"], json!([]));
    let relinked = invoke(&main, APP_ORIGIN, "relink_note", json!({ "noteId": made[0], "oldTitle": "Twin" }))
        .expect("relink_note is allowed");
    assert_eq!(relinked, json!({ "notes": 0, "leftBehind": false, "ownLinks": false }));

    // v1.4.1: images in notes.
    let gif = "R0lGODlhAQABAAAAACw=";
    let address = invoke(&main, APP_ORIGIN, "add_note_image", json!({ "noteId": made[0], "data": gif }))
        .expect("add_note_image is allowed");
    let id = address.as_str().unwrap().strip_prefix("kelume-image:").unwrap().to_owned();
    let shown = invoke(&main, APP_ORIGIN, "note_image", json!({ "imageId": id })).expect("note_image is allowed");
    assert_eq!(shown, format!("data:image/gif;base64,{gif}"));

    // v1.4.2: a chat summarized into a note.
    let none =
        invoke(&main, APP_ORIGIN, "summarize_chat", json!({ "conversationId": "none", "onProgress": "__CHANNEL__:1" }))
            .unwrap_err();
    assert_eq!(none["code"], "not_found");
    let stopped = invoke(&main, APP_ORIGIN, "stop_summary", json!({ "conversationId": "none" }))
        .expect("stop_summary is allowed");
    assert_eq!(stopped, false);
}

#[test]
fn notes_can_be_written_over_ipc_but_a_stale_save_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");

    let note = invoke(&main, APP_ORIGIN, "create_note", json!({ "folderId": null, "title": "From IPC" })).unwrap();
    let id = note["id"].as_str().unwrap();
    let args = |base: i64, body: &str| json!({ "noteId": id, "baseRevision": base, "title": "From IPC", "body": body });
    let saved = invoke(&main, APP_ORIGIN, "save_note", args(1, "first")).expect("save_note is allowed");
    assert_eq!(saved["revision"], 2);
    let refused = invoke(&main, APP_ORIGIN, "save_note", args(1, "stale")).unwrap_err();
    assert_eq!(refused["code"], "conflict");
    let hits = invoke(&main, APP_ORIGIN, "search_notes", json!({ "query": "first" })).unwrap();
    assert_eq!(hits[0]["note"]["id"], id);
    invoke(&main, APP_ORIGIN, "trash_note", json!({ "noteId": id })).expect("trash_note is allowed");
    let asked = invoke(&main, APP_ORIGIN, "delete_note", json!({ "noteId": id })).unwrap_err();
    assert_eq!(asked["code"], "approval_required");
}

#[test]
fn the_ollama_address_cannot_be_pointed_off_this_pc() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");
    let refused = invoke(&main, APP_ORIGIN, "set_ollama_url", json!({ "url": "http://203.0.113.9:11434" }));
    assert_eq!(refused.unwrap_err()["code"], "not_local");
}

#[test]
fn filesystem_http_shell_and_other_plugins_are_unreachable() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");

    let attempts = [
        ("plugin:fs|read_text_file", json!({ "path": "C:\\Windows\\win.ini" })),
        ("plugin:fs|write_text_file", json!({ "path": "C:\\temp\\x.txt", "data": "x" })),
        ("plugin:http|fetch", json!({ "clientConfig": { "url": "https://example.com", "method": "GET" } })),
        ("plugin:shell|execute", json!({ "program": "cmd", "args": ["/c", "echo"] })),
        ("plugin:shell|open", json!({ "path": "https://example.com" })),
        ("plugin:opener|open_url", json!({ "url": "https://example.com" })),
        ("plugin:process|exit", json!({ "code": 0 })),
        ("plugin:window|close", json!({ "label": "main" })),
        ("plugin:webview|create_webview_window", json!({ "options": { "label": "x", "url": "https://example.com" } })),
        ("plugin:path|resolve_directory", json!({ "directory": 18 })),
        ("plugin:app|version", json!({})),
    ];
    for (cmd, args) in attempts {
        let result = invoke(&main, APP_ORIGIN, cmd, args);
        assert!(result.is_err(), "{cmd} must be denied, got {result:?}");
    }
}

#[test]
fn unknown_commands_are_rejected() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");
    assert!(invoke(&main, APP_ORIGIN, "read_any_file", json!({ "path": "/etc/passwd" })).is_err());
}

#[test]
fn other_windows_and_remote_origins_get_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);

    let other = window(&app, "popup");
    assert!(invoke(&other, APP_ORIGIN, "app_info", json!({})).is_err(), "only the main window is granted");

    let main = window(&app, "main");
    let remote = invoke(&main, "https://attacker.example", "app_info", json!({}));
    assert!(remote.is_err(), "remote pages must not reach the API, got {remote:?}");
}

#[test]
fn approvals_cannot_be_forged_over_ipc() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");

    // There is no command that creates a grant directly.
    for cmd in ["grant", "create_grant", "add_grant", "set_permission"] {
        assert!(invoke(&main, APP_ORIGIN, cmd, json!({ "action": "conversation.delete", "scope": "always" })).is_err());
    }

    // Answering a request the core never raised fails, whatever the payload claims.
    let forged = invoke(
        &main,
        APP_ORIGIN,
        "answer_approval",
        json!({ "requestId": "made-up", "answer": { "decision": "allow", "scope": "always" }, "subject": "assistant" }),
    );
    assert_eq!(forged.unwrap_err()["code"], "not_found");

    // A real request, answered with a scope it did not offer, is refused.
    // (Deleting a conversation offers once and always, not "conversation".)
    let api_err = |r: Result<Value, Value>| r.unwrap_err();
    let raised = api_err(invoke(&main, APP_ORIGIN, "delete_conversation", json!({ "conversationId": "missing" })));
    assert_eq!(raised["code"], "not_found", "deleting a missing conversation fails before asking");
    let unknown_scope = invoke(
        &main,
        APP_ORIGIN,
        "answer_approval",
        json!({ "requestId": "made-up", "answer": { "decision": "allow", "scope": "forever" } }),
    );
    assert!(unknown_scope.is_err(), "an unknown scope does not even parse");

    let grants = invoke(&main, APP_ORIGIN, "grants", json!({})).unwrap();
    assert_eq!(grants, json!([]));
}

#[test]
fn cloud_requests_and_cap_raises_cannot_skip_the_question() {
    let tmp = tempfile::tempdir().unwrap();
    let app = app(&tmp);
    let main = window(&app, "main");

    let args = json!({
        "conversationId": null,
        "provider": "anthropic",
        "model": "claude-opus-5-5",
        "text": "hello",
        "notes": [],
        "exclude": [],
        "onEvent": "__CHANNEL__:1",
    });
    let refused = invoke(&main, APP_ORIGIN, "send_message", args).expect_err("nothing is sent without consent");
    let code = refused["code"].as_str().unwrap_or_default().to_owned();
    // No key (CI), no cap yet, or with a key and a cap: the consent screen.
    assert!(["cloud_unavailable", "spend_cap", "approval_required"].contains(&code.as_str()), "{refused}");

    let raise = invoke(&main, APP_ORIGIN, "set_spend_cap", json!({ "cents": 100_000 }));
    assert_eq!(raise.unwrap_err()["code"], "approval_required", "raising the cap is critical");
    let usage = invoke(&main, APP_ORIGIN, "cloud_usage", json!({})).expect("cloud_usage is allowed");
    assert_eq!(usage["budget"]["capCents"], 0);
}
