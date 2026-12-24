//! The Tauri shell for Kelume.
//!
//! Startup order: resolve the data folder, start logging, open the core.
//! If the core cannot open (for example the database comes from a newer
//! Kelume), the window still opens and every command returns that error,
//! so the UI can explain it instead of the app vanishing.

mod commands;
mod tray;
mod window;

pub use tray::{TrayAction, TrayInbox};
pub use window::{apply_zoom, fits_a_screen};

use kelume_api::{Api, ApiError, CloudConfig};
use kelume_kernel::{DataDir, LogGuard, Redactor, init_logging};

/// What the commands run against: the open core, or the reason it failed.
pub enum Core {
    Ready(Box<Api>),
    Failed(ApiError),
}

impl Core {
    pub fn open(data_dir: DataDir) -> Self {
        match Api::open_with(data_dir, env!("CARGO_PKG_VERSION"), cloud_config()) {
            Ok(api) => Self::Ready(Box::new(api)),
            Err(err) => {
                tracing::error!(code = ?err.code, error = %err, "core failed to start");
                Self::Failed(err)
            }
        }
    }

    pub fn api(&self) -> Result<&Api, ApiError> {
        match self {
            Self::Ready(api) => Ok(api),
            Self::Failed(err) => Err(err.clone()),
        }
    }
}

/// Registers the command handlers. Shared by the real app and the tests.
pub fn with_commands<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder.manage(TrayInbox::default()).invoke_handler(tauri::generate_handler![
        commands::app_info,
        commands::preferences,
        commands::set_theme,
        commands::set_motion,
        commands::set_colors,
        commands::set_sound,
        commands::set_behaviours,
        commands::set_text_size,
        commands::set_close_to_tray,
        commands::set_zoom,
        commands::set_last_conversation,
        commands::set_ollama_url,
        commands::ollama_status,
        commands::load_model,
        commands::unload_model,
        commands::conversations,
        commands::reply_times,
        commands::messages,
        commands::send_message,
        commands::retry_reply,
        commands::edit_message,
        commands::continue_reply,
        commands::stop_reply,
        commands::name_conversation,
        commands::rename_conversation,
        commands::set_conversation_model,
        commands::delete_conversation,
        commands::answer_approval,
        commands::grants,
        commands::revoke_grant,
        commands::audit_log,
        commands::verify_audit_log,
        commands::export_audit_log,
        commands::cloud_status,
        commands::save_anthropic_key,
        commands::check_anthropic_key,
        commands::remove_anthropic_key,
        commands::set_spend_cap,
        commands::cloud_usage,
        commands::folders,
        commands::create_folder,
        commands::rename_folder,
        commands::move_folder,
        commands::delete_folder,
        commands::notes,
        commands::note,
        commands::create_note,
        commands::save_note,
        commands::move_note,
        commands::delete_note,
        commands::note_history,
        commands::note_version,
        commands::restore_note_version,
        commands::search_notes,
        commands::search_index_status,
        commands::rebuild_search_index,
        commands::export_note,
        commands::export_notes,
        commands::trashed_notes,
        commands::trash_note,
        commands::restore_note,
        commands::empty_trash,
        commands::finish_welcome,
        commands::save_reply_as_note,
        commands::export_all_data,
        commands::diagnostics,
        commands::save_diagnostics,
        commands::set_reply_length,
        commands::set_update_check,
        commands::check_for_update,
        commands::open_release_page,
        commands::finish_whats_new,
        commands::watch_tray,
        commands::labels,
        commands::set_pinned,
        commands::set_color,
        commands::set_tags,
        commands::tags,
        commands::rename_tag,
        commands::delete_tag,
        commands::trashed_conversations,
        commands::trash_retention,
        commands::trash_items,
        commands::restore_items,
        commands::delete_items,
        commands::empty_chat_trash,
        commands::export_items,
        commands::tag_items,
        commands::set_tag_color,
        commands::chat_groups,
        commands::create_chat_group,
        commands::rename_chat_group,
        commands::delete_chat_group,
        commands::set_chat_group,
        commands::list_view,
        commands::set_list_view,
        commands::set_archived,
        commands::smart_lists,
        commands::create_smart_list,
        commands::delete_smart_list,
        commands::suggest_tags,
        commands::duplicate_notes,
        commands::preview_merge,
        commands::merge_notes,
        commands::set_chat_folder,
        commands::rename_items,
        commands::note_links,
        commands::relink_note,
        commands::add_note_image,
        commands::note_image,
        commands::summarize_chat,
        commands::stop_summary,
        commands::choose_import_folder,
        commands::import_notes,
        commands::printable,
    ])
}

pub fn run() {
    let started = std::time::Instant::now();
    let (core, _log_guard) = start_core();

    with_commands(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .manage(core)
        .setup(move |app| {
            window::restore_main(app.handle());
            tray::install(app.handle());
            tracing::info!(elapsed_ms = started.elapsed().as_millis() as u64, "shell ready");
            Ok(())
        })
        .on_window_event(|window, event| {
            window::on_event(window, event);
            tray::on_window_event(window, event);
        })
        .run(context())
        .expect("error while running Kelume");
}

fn context() -> tauri::Context {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(feature = "e2e-devtools")]
    enable_devtools_port(&mut context);
    context
}

/// Opens the WebView2 DevTools port for the end-to-end suite (test builds only).
#[cfg(feature = "e2e-devtools")]
fn enable_devtools_port(context: &mut tauri::Context) {
    let Some(port) = std::env::var("KELUME_E2E_DEVTOOLS_PORT").ok().and_then(|p| p.parse::<u16>().ok()) else {
        return;
    };
    tracing::warn!(port, "test build: WebView2 DevTools port enabled");
    // Keep wry's defaults (it drops them when custom arguments are given).
    let args = format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}");
    for window in &mut context.config_mut().app.windows {
        window.additional_browser_args = Some(args.clone());
    }
}

/// The real Anthropic API, GitHub and Windows Credential Manager. Test
/// builds can point at fake APIs on this PC instead, with keys kept in
/// memory.
fn cloud_config() -> CloudConfig {
    #[allow(unused_mut)]
    let mut config = CloudConfig::default();
    #[cfg(feature = "e2e-devtools")]
    {
        let env_url = |name: &str| std::env::var(name).ok().and_then(|u| kelume_kernel::Url::parse(&u).ok());
        if let Some(url) = env_url("KELUME_E2E_ANTHROPIC_URL") {
            tracing::warn!(%url, "test build: cloud requests go to a fake API");
            config = CloudConfig::in_memory(url);
        }
        // A test build never asks the real GitHub: without a fake, the
        // update check goes to a closed port on this PC and fails.
        let releases = env_url("KELUME_E2E_RELEASES_URL")
            .unwrap_or_else(|| kelume_kernel::Url::parse("http://127.0.0.1:9").expect("valid"));
        tracing::warn!(url = %releases, "test build: the update check goes to a fake GitHub");
        config = config.with_releases(releases);
    }
    config
}

fn start_core() -> (Core, Option<LogGuard>) {
    let data_dir = match DataDir::resolve() {
        Ok(dir) => dir,
        Err(err) => return (Core::Failed(err.into()), None),
    };
    if let Err(err) = data_dir.ensure() {
        return (Core::Failed(err.into()), None);
    }
    // Logging failure must not stop the app; it only loses diagnostics.
    let guard = match init_logging(&data_dir.logs_dir(), Redactor::default()) {
        Ok(guard) => Some(guard),
        Err(err) => {
            eprintln!("Kelume: logging disabled: {err}");
            None
        }
    };
    tracing::info!(version = env!("CARGO_PKG_VERSION"), data_dir = %data_dir.root().display(), "starting");
    if let Some(old) = data_dir.moved_from() {
        tracing::info!(from = %old.display(), "moved the data folder over from the old OMNIA name");
    }
    (Core::open(data_dir), guard)
}
