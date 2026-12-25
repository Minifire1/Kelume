//! Thin Tauri wrappers: each command forwards to one `Api` method.
//! Keep logic out of here so it stays testable without a webview.

use kelume_api::{
    ApiError, AppInfo, ApprovalAnswer, AuditChain, AuditExport, AuditFilter, AuditPage, Behaviours, ChatEvent,
    CloudStatus, CloudUsage, Conversation, CustomColors, DataExport, Diagnostics, Folder, Grant, ItemColor, ItemKind,
    ItemLabels, KeyCheck, Message, MotionPreference, Note, NoteSummary, NoteVersion, NoteVersionText, NotesExport,
    OllamaStatus, Preferences, ReplyLength, ReplyTime, SearchHit, SearchIndexStatus, SoundPreferences, TagInfo,
    TextSize, ThemePreference, UpdateStatus,
};
use kelume_api::{ChatGroup, ListName, SelectionExport, SmartList, TrashRetention};
use kelume_api::{DuplicateGroup, ItemTitle, MergeAddition, MergedNotes, NoteLinks, Relinked, SummaryProgress};
use kelume_api::{ImportPreview, ImportProgress, ImportResult, Printable};
use tauri::State;
use tauri::ipc::Channel;
use tauri_plugin_dialog::DialogExt;

use crate::Core;

#[tauri::command]
pub fn app_info(core: State<'_, Core>) -> Result<AppInfo, ApiError> {
    core.api()?.app_info()
}

#[tauri::command]
pub fn preferences(core: State<'_, Core>) -> Result<Preferences, ApiError> {
    core.api()?.preferences()
}

#[tauri::command]
pub fn set_theme(core: State<'_, Core>, theme: ThemePreference) -> Result<Preferences, ApiError> {
    core.api()?.set_theme(theme)
}

#[tauri::command]
pub fn set_motion(core: State<'_, Core>, motion: MotionPreference) -> Result<Preferences, ApiError> {
    core.api()?.set_motion(motion)
}

#[tauri::command]
pub fn set_colors(core: State<'_, Core>, colors: CustomColors) -> Result<Preferences, ApiError> {
    core.api()?.set_colors(colors)
}

#[tauri::command]
pub fn set_sound(core: State<'_, Core>, sound: SoundPreferences) -> Result<Preferences, ApiError> {
    core.api()?.set_sound(sound)
}

#[tauri::command]
pub fn set_behaviours(core: State<'_, Core>, behaviours: Behaviours) -> Result<Preferences, ApiError> {
    core.api()?.set_behaviours(behaviours)
}

#[tauri::command]
pub fn set_text_size(core: State<'_, Core>, size: TextSize) -> Result<Preferences, ApiError> {
    core.api()?.set_text_size(size)
}

/// Saves the zoom and applies it to the window that asked. Returns the zoom
/// that is now in effect.
#[tauri::command]
pub fn set_zoom<R: tauri::Runtime>(
    core: State<'_, Core>,
    webview: tauri::Webview<R>,
    zoom: u16,
) -> Result<u16, ApiError> {
    let zoom = core.api()?.set_zoom(zoom)?;
    crate::apply_zoom(&webview, zoom);
    Ok(zoom)
}

#[tauri::command]
pub fn set_last_conversation(core: State<'_, Core>, conversation_id: Option<String>) -> Result<(), ApiError> {
    core.api()?.set_last_conversation(conversation_id.as_deref())
}

#[tauri::command]
pub fn set_reply_length(core: State<'_, Core>, length: ReplyLength) -> Result<Preferences, ApiError> {
    core.api()?.set_reply_length(length)
}

#[tauri::command]
pub fn set_close_to_tray(core: State<'_, Core>, enabled: bool) -> Result<Preferences, ApiError> {
    core.api()?.set_close_to_tray(enabled)
}

#[tauri::command]
pub fn set_update_check(core: State<'_, Core>, enabled: bool) -> Result<Preferences, ApiError> {
    core.api()?.set_update_check(enabled)
}

#[tauri::command]
pub async fn check_for_update(core: State<'_, Core>, force: bool) -> Result<UpdateStatus, ApiError> {
    core.api()?.check_for_update(force).await
}

#[tauri::command]
pub fn open_release_page(core: State<'_, Core>, version: Option<String>) -> Result<(), ApiError> {
    core.api()?.open_release_page(version.as_deref())
}

#[tauri::command]
pub fn finish_whats_new(core: State<'_, Core>) -> Result<Preferences, ApiError> {
    core.api()?.finish_whats_new()
}

#[tauri::command]
pub fn set_ollama_url(core: State<'_, Core>, url: String) -> Result<Preferences, ApiError> {
    core.api()?.set_ollama_url(&url)
}

#[tauri::command]
pub async fn ollama_status(core: State<'_, Core>) -> Result<OllamaStatus, ApiError> {
    core.api()?.ollama_status().await
}

#[tauri::command]
pub async fn load_model(core: State<'_, Core>, model: String) -> Result<(), ApiError> {
    core.api()?.load_model(&model).await
}

#[tauri::command]
pub async fn unload_model(core: State<'_, Core>, model: String) -> Result<(), ApiError> {
    core.api()?.unload_model(&model).await
}

#[tauri::command]
pub fn conversations(core: State<'_, Core>, query: String) -> Result<Vec<Conversation>, ApiError> {
    core.api()?.conversations(&query)
}

#[tauri::command]
pub fn messages(core: State<'_, Core>, conversation_id: String) -> Result<Vec<Message>, ApiError> {
    core.api()?.messages(&conversation_id)
}

// One argument per field the UI sends; a struct would only rename them.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn send_message(
    core: State<'_, Core>,
    conversation_id: Option<String>,
    provider: String,
    model: String,
    text: String,
    notes: Vec<String>,
    search_chats: Option<bool>,
    exclude: Vec<String>,
    on_event: Channel<ChatEvent>,
) -> Result<Message, ApiError> {
    core.api()?
        .send_message_with(
            conversation_id.as_deref(),
            &provider,
            &model,
            &text,
            &notes,
            search_chats.unwrap_or(false),
            &exclude,
            forward(on_event),
        )
        .await
}

#[tauri::command]
pub async fn retry_reply(
    core: State<'_, Core>,
    conversation_id: String,
    provider: Option<String>,
    model: Option<String>,
    exclude: Vec<String>,
    on_event: Channel<ChatEvent>,
) -> Result<Message, ApiError> {
    core.api()?.retry_reply(&conversation_id, provider.as_deref(), model.as_deref(), &exclude, forward(on_event)).await
}

#[tauri::command]
pub async fn edit_message(
    core: State<'_, Core>,
    conversation_id: String,
    message_id: String,
    text: String,
    exclude: Vec<String>,
    on_event: Channel<ChatEvent>,
) -> Result<Message, ApiError> {
    core.api()?.edit_message(&conversation_id, &message_id, &text, &exclude, forward(on_event)).await
}

#[tauri::command]
pub async fn continue_reply(
    core: State<'_, Core>,
    conversation_id: String,
    exclude: Vec<String>,
    on_event: Channel<ChatEvent>,
) -> Result<Message, ApiError> {
    core.api()?.continue_reply(&conversation_id, &exclude, forward(on_event)).await
}

#[tauri::command]
pub fn stop_reply(core: State<'_, Core>, conversation_id: String) -> Result<bool, ApiError> {
    Ok(core.api()?.stop_reply(&conversation_id))
}

#[tauri::command]
pub async fn name_conversation(
    core: State<'_, Core>,
    conversation_id: String,
) -> Result<Option<Conversation>, ApiError> {
    core.api()?.name_conversation(&conversation_id).await
}

#[tauri::command]
pub fn rename_conversation(
    core: State<'_, Core>,
    conversation_id: String,
    title: String,
) -> Result<Conversation, ApiError> {
    core.api()?.rename_conversation(&conversation_id, &title)
}

#[tauri::command]
pub fn set_conversation_model(
    core: State<'_, Core>,
    conversation_id: String,
    provider: String,
    model: String,
) -> Result<Conversation, ApiError> {
    core.api()?.set_conversation_model(&conversation_id, &provider, &model)
}

#[tauri::command]
pub fn delete_conversation(core: State<'_, Core>, conversation_id: String) -> Result<(), ApiError> {
    core.api()?.delete_conversation(&conversation_id)
}

/// Answers an approval request the core raised. There is deliberately no
/// command that creates a grant directly, and none takes a subject.
#[tauri::command]
pub fn answer_approval(
    core: State<'_, Core>,
    request_id: String,
    answer: ApprovalAnswer,
) -> Result<Option<Grant>, ApiError> {
    core.api()?.answer_approval(&request_id, answer)
}

#[tauri::command]
pub fn grants(core: State<'_, Core>) -> Result<Vec<Grant>, ApiError> {
    core.api()?.grants()
}

#[tauri::command]
pub fn revoke_grant(core: State<'_, Core>, grant_id: String) -> Result<Grant, ApiError> {
    core.api()?.revoke_grant(&grant_id)
}

#[tauri::command]
pub fn audit_log(core: State<'_, Core>, filter: AuditFilter) -> Result<AuditPage, ApiError> {
    core.api()?.audit_log(filter)
}

#[tauri::command]
pub fn verify_audit_log(core: State<'_, Core>) -> Result<AuditChain, ApiError> {
    core.api()?.verify_audit_log()
}

#[tauri::command]
pub fn export_audit_log(core: State<'_, Core>) -> Result<AuditExport, ApiError> {
    core.api()?.export_audit_log()
}

#[tauri::command]
pub async fn cloud_status(core: State<'_, Core>) -> Result<CloudStatus, ApiError> {
    core.api()?.cloud_status().await
}

/// Takes the key once; no command ever returns it.
#[tauri::command]
pub async fn save_anthropic_key(core: State<'_, Core>, key: String) -> Result<CloudStatus, ApiError> {
    core.api()?.save_anthropic_key(&key).await
}

#[tauri::command]
pub async fn check_anthropic_key(core: State<'_, Core>) -> Result<KeyCheck, ApiError> {
    core.api()?.check_anthropic_key().await
}

#[tauri::command]
pub fn remove_anthropic_key(core: State<'_, Core>) -> Result<CloudStatus, ApiError> {
    core.api()?.remove_anthropic_key()
}

#[tauri::command]
pub fn set_spend_cap(core: State<'_, Core>, cents: u32) -> Result<CloudStatus, ApiError> {
    core.api()?.set_spend_cap(cents)
}

#[tauri::command]
pub fn reply_times(core: State<'_, Core>, since: String) -> Result<Vec<ReplyTime>, ApiError> {
    core.api()?.reply_times(&since)
}

#[tauri::command]
pub fn cloud_usage(core: State<'_, Core>) -> Result<CloudUsage, ApiError> {
    core.api()?.cloud_usage()
}

#[tauri::command]
pub fn folders(core: State<'_, Core>) -> Result<Vec<Folder>, ApiError> {
    core.api()?.folders()
}

#[tauri::command]
pub fn create_folder(core: State<'_, Core>, parent_id: Option<String>, name: String) -> Result<Folder, ApiError> {
    core.api()?.create_folder(parent_id.as_deref(), &name)
}

#[tauri::command]
pub fn rename_folder(core: State<'_, Core>, folder_id: String, name: String) -> Result<Folder, ApiError> {
    core.api()?.rename_folder(&folder_id, &name)
}

#[tauri::command]
pub fn delete_folder(core: State<'_, Core>, folder_id: String) -> Result<(), ApiError> {
    core.api()?.delete_folder(&folder_id)
}

#[tauri::command]
pub fn notes(core: State<'_, Core>) -> Result<Vec<NoteSummary>, ApiError> {
    core.api()?.notes()
}

#[tauri::command]
pub fn note(core: State<'_, Core>, note_id: String) -> Result<Note, ApiError> {
    core.api()?.note(&note_id)
}

#[tauri::command]
pub fn create_note(core: State<'_, Core>, folder_id: Option<String>, title: String) -> Result<Note, ApiError> {
    core.api()?.create_note(folder_id.as_deref(), &title)
}

#[tauri::command]
pub fn save_note(
    core: State<'_, Core>,
    note_id: String,
    base_revision: i64,
    title: String,
    body: String,
) -> Result<Note, ApiError> {
    core.api()?.save_note(&note_id, base_revision, &title, &body)
}

#[tauri::command]
pub fn move_folder(core: State<'_, Core>, folder_id: String, parent_id: Option<String>) -> Result<Folder, ApiError> {
    core.api()?.move_folder(&folder_id, parent_id.as_deref())
}

#[tauri::command]
pub fn move_note(core: State<'_, Core>, note_id: String, folder_id: Option<String>) -> Result<Note, ApiError> {
    core.api()?.move_note(&note_id, folder_id.as_deref())
}

#[tauri::command]
pub fn delete_note(core: State<'_, Core>, note_id: String) -> Result<(), ApiError> {
    core.api()?.delete_note(&note_id)
}

#[tauri::command]
pub fn note_history(core: State<'_, Core>, note_id: String) -> Result<Vec<NoteVersion>, ApiError> {
    core.api()?.note_history(&note_id)
}

#[tauri::command]
pub fn note_version(core: State<'_, Core>, version_id: String) -> Result<NoteVersionText, ApiError> {
    core.api()?.note_version(&version_id)
}

#[tauri::command]
pub fn restore_note_version(
    core: State<'_, Core>,
    note_id: String,
    version_id: String,
    base_revision: i64,
) -> Result<Note, ApiError> {
    core.api()?.restore_note_version(&note_id, &version_id, base_revision)
}

#[tauri::command]
pub fn search_notes(core: State<'_, Core>, query: String) -> Result<Vec<SearchHit>, ApiError> {
    core.api()?.search_notes(&query)
}

#[tauri::command]
pub fn search_index_status(core: State<'_, Core>) -> Result<SearchIndexStatus, ApiError> {
    core.api()?.search_index_status()
}

#[tauri::command]
pub fn rebuild_search_index(core: State<'_, Core>) -> Result<SearchIndexStatus, ApiError> {
    core.api()?.rebuild_search_index()
}

#[tauri::command]
pub fn export_note(core: State<'_, Core>, note_id: String) -> Result<NotesExport, ApiError> {
    core.api()?.export_note(&note_id)
}

#[tauri::command]
pub fn export_notes(core: State<'_, Core>, folder_id: Option<String>) -> Result<NotesExport, ApiError> {
    core.api()?.export_notes(folder_id.as_deref())
}

#[tauri::command]
pub fn trashed_notes(core: State<'_, Core>) -> Result<Vec<NoteSummary>, ApiError> {
    core.api()?.trashed_notes()
}

#[tauri::command]
pub fn trash_note(core: State<'_, Core>, note_id: String) -> Result<Note, ApiError> {
    core.api()?.trash_note(&note_id)
}

#[tauri::command]
pub fn restore_note(core: State<'_, Core>, note_id: String) -> Result<Note, ApiError> {
    core.api()?.restore_note(&note_id)
}

#[tauri::command]
pub fn empty_trash(core: State<'_, Core>) -> Result<u32, ApiError> {
    core.api()?.empty_trash()
}

#[tauri::command]
pub fn finish_welcome(core: State<'_, Core>) -> Result<Preferences, ApiError> {
    core.api()?.finish_welcome()
}

#[tauri::command]
pub fn save_reply_as_note(
    core: State<'_, Core>,
    message_id: String,
    folder_id: Option<String>,
) -> Result<Note, ApiError> {
    core.api()?.save_reply_as_note(&message_id, folder_id.as_deref())
}

#[tauri::command]
pub fn export_all_data(core: State<'_, Core>) -> Result<DataExport, ApiError> {
    core.api()?.export_all_data()
}

#[tauri::command]
pub async fn diagnostics(core: State<'_, Core>) -> Result<Diagnostics, ApiError> {
    core.api()?.diagnostics().await
}

#[tauri::command]
pub async fn save_diagnostics(core: State<'_, Core>) -> Result<DataExport, ApiError> {
    core.api()?.save_diagnostics().await
}

/// Sends reply progress to the webview. If the window is gone the reply
/// still finishes and is saved; there is just nobody to show it to.
fn forward<T: tauri::ipc::IpcResponse + Send + 'static>(channel: Channel<T>) -> impl FnMut(T) + Send {
    move |event| {
        let _ = channel.send(event);
    }
}

/// Opens the channel the notification-area menu sends New chat and New note
/// through (v1.2.4). Calling it again, after a reload, replaces the old one.
#[tauri::command]
pub fn watch_tray(inbox: State<'_, crate::TrayInbox>, on_action: Channel<crate::TrayAction>) {
    inbox.subscribe(on_action);
}

#[tauri::command]
pub fn labels(core: State<'_, Core>) -> Result<Vec<ItemLabels>, ApiError> {
    core.api()?.labels()
}

#[tauri::command]
pub fn set_pinned(core: State<'_, Core>, kind: ItemKind, id: String, pinned: bool) -> Result<ItemLabels, ApiError> {
    core.api()?.set_pinned(kind, &id, pinned)
}

#[tauri::command]
pub fn set_color(
    core: State<'_, Core>,
    kind: ItemKind,
    id: String,
    color: Option<ItemColor>,
) -> Result<ItemLabels, ApiError> {
    core.api()?.set_color(kind, &id, color)
}

#[tauri::command]
pub fn set_tags(core: State<'_, Core>, kind: ItemKind, id: String, tags: Vec<String>) -> Result<ItemLabels, ApiError> {
    core.api()?.set_tags(kind, &id, &tags)
}

#[tauri::command]
pub fn tags(core: State<'_, Core>) -> Result<Vec<TagInfo>, ApiError> {
    core.api()?.tags()
}

#[tauri::command]
pub fn rename_tag(core: State<'_, Core>, tag_id: String, name: String) -> Result<Vec<TagInfo>, ApiError> {
    core.api()?.rename_tag(&tag_id, &name)
}

#[tauri::command]
pub fn delete_tag(core: State<'_, Core>, tag_id: String) -> Result<Vec<TagInfo>, ApiError> {
    core.api()?.delete_tag(&tag_id)
}

#[tauri::command]
pub fn trashed_conversations(core: State<'_, Core>) -> Result<Vec<Conversation>, ApiError> {
    core.api()?.trashed_conversations()
}

#[tauri::command]
pub fn trash_retention(core: State<'_, Core>) -> Result<TrashRetention, ApiError> {
    core.api()?.trash_retention()
}

#[tauri::command]
pub fn trash_items(core: State<'_, Core>, kind: ItemKind, ids: Vec<String>) -> Result<u32, ApiError> {
    core.api()?.trash_items(kind, &ids)
}

#[tauri::command]
pub fn restore_items(core: State<'_, Core>, kind: ItemKind, ids: Vec<String>) -> Result<u32, ApiError> {
    core.api()?.restore_items(kind, &ids)
}

#[tauri::command]
pub fn delete_items(core: State<'_, Core>, kind: ItemKind, ids: Vec<String>) -> Result<u32, ApiError> {
    core.api()?.delete_items(kind, &ids)
}

#[tauri::command]
pub fn empty_chat_trash(core: State<'_, Core>) -> Result<u32, ApiError> {
    core.api()?.empty_chat_trash()
}

#[tauri::command]
pub fn export_items(core: State<'_, Core>, kind: ItemKind, ids: Vec<String>) -> Result<SelectionExport, ApiError> {
    core.api()?.export_items(kind, &ids)
}

#[tauri::command]
pub fn tag_items(
    core: State<'_, Core>,
    kind: ItemKind,
    ids: Vec<String>,
    add: Vec<String>,
    remove: Vec<String>,
) -> Result<Vec<ItemLabels>, ApiError> {
    core.api()?.tag_items(kind, &ids, &add, &remove)
}

#[tauri::command]
pub fn set_tag_color(
    core: State<'_, Core>,
    tag_id: String,
    color: Option<ItemColor>,
) -> Result<Vec<TagInfo>, ApiError> {
    core.api()?.set_tag_color(&tag_id, color)
}

#[tauri::command]
pub fn chat_groups(core: State<'_, Core>) -> Result<Vec<ChatGroup>, ApiError> {
    core.api()?.chat_groups()
}

#[tauri::command]
pub fn create_chat_group(core: State<'_, Core>, name: String) -> Result<ChatGroup, ApiError> {
    core.api()?.create_chat_group(&name)
}

#[tauri::command]
pub fn rename_chat_group(core: State<'_, Core>, group_id: String, name: String) -> Result<Vec<ChatGroup>, ApiError> {
    core.api()?.rename_chat_group(&group_id, &name)
}

#[tauri::command]
pub fn delete_chat_group(core: State<'_, Core>, group_id: String) -> Result<Vec<ChatGroup>, ApiError> {
    core.api()?.delete_chat_group(&group_id)
}

#[tauri::command]
pub fn set_chat_group(
    core: State<'_, Core>,
    ids: Vec<String>,
    group_id: Option<String>,
) -> Result<Vec<ItemLabels>, ApiError> {
    core.api()?.set_chat_group(&ids, group_id.as_deref())
}

#[tauri::command]
pub fn list_view(core: State<'_, Core>, list: ListName) -> Result<Option<String>, ApiError> {
    core.api()?.list_view(list)
}

#[tauri::command]
pub fn set_list_view(core: State<'_, Core>, list: ListName, state: String) -> Result<(), ApiError> {
    core.api()?.set_list_view(list, &state)
}

#[tauri::command]
pub fn set_archived(
    core: State<'_, Core>,
    kind: ItemKind,
    ids: Vec<String>,
    archived: bool,
) -> Result<Vec<ItemLabels>, ApiError> {
    core.api()?.set_archived(kind, &ids, archived)
}

#[tauri::command]
pub fn smart_lists(core: State<'_, Core>) -> Result<Vec<SmartList>, ApiError> {
    core.api()?.smart_lists()
}

#[tauri::command]
pub fn create_smart_list(
    core: State<'_, Core>,
    kind: ItemKind,
    name: String,
    filter: String,
) -> Result<SmartList, ApiError> {
    core.api()?.create_smart_list(kind, &name, &filter)
}

#[tauri::command]
pub fn delete_smart_list(core: State<'_, Core>, smart_list_id: String) -> Result<Vec<SmartList>, ApiError> {
    core.api()?.delete_smart_list(&smart_list_id)
}

#[tauri::command]
pub async fn suggest_tags(core: State<'_, Core>, kind: ItemKind, id: String) -> Result<Vec<String>, ApiError> {
    core.api()?.suggest_tags(kind, &id).await
}

/// Compares every note, so it runs off the main thread.
#[tauri::command(async)]
pub fn duplicate_notes(core: State<'_, Core>) -> Result<Vec<DuplicateGroup>, ApiError> {
    core.api()?.duplicate_notes()
}

#[tauri::command]
pub fn preview_merge(
    core: State<'_, Core>,
    keep_id: String,
    other_ids: Vec<String>,
) -> Result<Vec<MergeAddition>, ApiError> {
    core.api()?.preview_merge(&keep_id, &other_ids)
}

#[tauri::command]
pub fn merge_notes(core: State<'_, Core>, keep_id: String, other_ids: Vec<String>) -> Result<MergedNotes, ApiError> {
    core.api()?.merge_notes(&keep_id, &other_ids)
}

#[tauri::command]
pub fn set_chat_folder(
    core: State<'_, Core>,
    ids: Vec<String>,
    folder_id: Option<String>,
) -> Result<Vec<ItemLabels>, ApiError> {
    core.api()?.set_chat_folder(&ids, folder_id.as_deref())
}

#[tauri::command]
pub fn rename_items(core: State<'_, Core>, kind: ItemKind, titles: Vec<ItemTitle>) -> Result<Vec<ItemTitle>, ApiError> {
    core.api()?.rename_items(kind, &titles)
}

/// Reads every note that has links, so it runs off the main thread.
#[tauri::command(async)]
pub fn note_links(core: State<'_, Core>, note_id: String) -> Result<NoteLinks, ApiError> {
    core.api()?.note_links(&note_id)
}

#[tauri::command(async)]
pub fn relink_note(core: State<'_, Core>, note_id: String, old_title: String) -> Result<Relinked, ApiError> {
    core.api()?.relink_note(&note_id, &old_title)
}

/// `data` is the image in Base64. Decodes megabytes, so off the main thread.
#[tauri::command(async)]
pub fn add_note_image(core: State<'_, Core>, note_id: String, data: String) -> Result<String, ApiError> {
    core.api()?.add_note_image(&note_id, &data)
}

#[tauri::command(async)]
pub fn note_image(core: State<'_, Core>, image_id: String) -> Result<String, ApiError> {
    core.api()?.note_image(&image_id)
}

/// Resolves with null if the user stopped it.
#[tauri::command]
pub async fn summarize_chat(
    core: State<'_, Core>,
    conversation_id: String,
    on_progress: Channel<SummaryProgress>,
) -> Result<Option<Note>, ApiError> {
    core.api()?.summarize_chat(&conversation_id, forward(on_progress)).await
}

#[tauri::command]
pub fn stop_summary(core: State<'_, Core>, conversation_id: String) -> Result<bool, ApiError> {
    Ok(core.api()?.stop_summary(&conversation_id))
}

/// Opens Windows' folder window and looks through the folder picked. Null if
/// none was. The path stays in the core: the webview can neither name one nor
/// see it. Waits for the user, so it runs off the main thread.
#[tauri::command(async)]
pub fn choose_import_folder<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    core: State<'_, Core>,
) -> Result<Option<ImportPreview>, ApiError> {
    let api = core.api()?;
    pick_folder(&window).map(|folder| api.scan_import(&folder)).transpose()
}

fn pick_folder<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> Option<std::path::PathBuf> {
    // The end-to-end suite cannot click a Windows dialog.
    #[cfg(feature = "e2e-devtools")]
    if let Some(folder) = std::env::var_os("KELUME_E2E_IMPORT_DIR") {
        return Some(folder.into());
    }
    window
        .dialog()
        .file()
        .set_parent(window)
        .set_title("Pick an Obsidian vault or a folder of Markdown files")
        .blocking_pick_folder()?
        .into_path()
        .ok()
}

/// Reads every file in the folder picked last, so off the main thread.
#[tauri::command(async)]
pub fn import_notes(core: State<'_, Core>, on_progress: Channel<ImportProgress>) -> Result<ImportResult, ApiError> {
    core.api()?.import_notes(forward(on_progress))
}

#[tauri::command]
pub fn printable(core: State<'_, Core>, kind: ItemKind, id: String) -> Result<Printable, ApiError> {
    core.api()?.printable(kind, &id)
}
