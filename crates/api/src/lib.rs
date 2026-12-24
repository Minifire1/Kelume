//! The command API between the UI and the Rust core.
//!
//! The Tauri shell exposes each public method of [`Api`] as one command and
//! nothing else, so the UI can only do what this crate allows. Every type
//! that crosses the boundary derives `TS`; running `cargo test` regenerates
//! `apps/desktop/src/api/bindings`, and CI fails if the committed copy is
//! out of date.

mod cloud;
mod diagnostics;
mod duplicates;
mod error;
mod export;
mod images;
mod import;
mod links;
mod notes;
mod organize;
mod permissions;
mod print;
mod suggest;
mod summary;
mod trash;
mod types;
mod updates;
mod view;

use std::sync::{Arc, Mutex};

use kelume_ai::{Anthropic, Ollama, SecretStore, SystemStore};
use kelume_chat::{Backend, Chat, CloudCall, Outgoing, Spending};
use kelume_kernel::{DataDir, Egress, parse_local_url};
use kelume_knowledge::{Notes, images_as_words};
use kelume_security::{AUDIT_LOG_RESOURCE, Action, Permit, Request, Security, Subject as Actor};
use kelume_store::{AuditQuery, Store};

pub use cloud::{
    BudgetInfo, CloudConsent, CloudModelInfo, CloudStatus, CloudUsage, ConsentMessage, KeyCheck, MAX_CAP_CENTS,
    UsageEntry, usd,
};
pub use diagnostics::{DataCounts, Diagnostics};
pub use duplicates::{DuplicateGroup, DuplicateNote, MergeAddition, MergedNotes};
pub use error::{ApiError, ErrorCode};
pub use export::{DataExport, EXPORT_FORMAT};
pub use import::{ImportPreview, ImportProgress, ImportResult};
pub use links::{Backlink, NoteLinks, OutgoingLink, Relinked};
pub use notes::{
    Folder, NOTES_EXPORT_RESOURCE, Note, NoteSummary, NoteVersion, NoteVersionText, NotesExport, SearchHit,
    SearchIndexStatus,
};
pub use organize::{
    ChatGroup, ItemColor, ItemKind, ItemLabels, ItemTitle, MAX_GROUP_CHARS, MAX_SMART_LIST_CHARS, MAX_SMART_LISTS,
    MAX_SUGGESTED_TAGS, MAX_TAG_CHARS, MAX_TAGS_PER_ITEM, SmartList, TagInfo, group_name, tag_name,
};
pub use permissions::{
    ApprovalAnswer, ApprovalChoice, ApprovalRequest, AuditChain, AuditEntry, AuditExport, AuditFilter, AuditPage,
    Grant, Scope, Subject, Tier,
};
pub use print::Printable;
pub use summary::SummaryProgress;
pub use trash::{
    CONVERSATIONS_EXPORT_RESOURCE, MAX_SELECTION, SELECTION_RESOURCE, SelectionExport, TRASH_DAYS, TrashRetention,
};
pub use types::{
    AppInfo, AttachmentKind, Behaviours, ChatEvent, ColorSet, Conversation, CustomColors, Message, MessageAttachment,
    MessageRole, MessageStatus, MessageUsage, ModelInfo, MotionPreference, OllamaState, OllamaStatus, Preferences,
    ReplyLength, ReplyTime, SoundPreferences, ThemePreference,
};
pub use updates::{GITHUB_API, RECHECK_AFTER_MS, RELEASES_REPO, UpdateStatus, Version};
pub use view::{ListName, MAX_LIST_VIEW_BYTES, TextSize, WindowPlace, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN, ZOOM_STEPS};

/// Bumped on any breaking change to a command or a type in this crate.
pub const API_VERSION: u32 = 28;

/// Audit rows returned per page.
pub const AUDIT_PAGE_SIZE: u32 = 200;

const THEME_KEY: &str = "ui.theme";
const MOTION_KEY: &str = "ui.motion";
/// JSON of [`CustomColors`] (v1.2.1).
const COLORS_KEY: &str = "ui.colors";
const SOUND_KEY: &str = "ui.sound";
/// JSON of [`Behaviours`] (v1.2.2).
const BEHAVIOURS_KEY: &str = "ui.behaviours";
const OLLAMA_URL_KEY: &str = "ollama.url";
/// "on" when the close button hides Kelume to the tray (v1.2.5). Off when missing.
const CLOSE_TO_TRAY_KEY: &str = "window.close_to_tray";
const DEFAULT_MODEL_KEY: &str = "chat.default_model";
/// Set once the welcome screen has been closed. Any value counts.
const WELCOME_KEY: &str = "app.welcome_done";

pub struct Api {
    store: Arc<Store>,
    chat: Chat,
    notes: Notes,
    security: Security,
    egress: Egress,
    data_dir: DataDir,
    app_version: String,
    /// Where provider keys live: Windows Credential Manager.
    secrets: Box<dyn SecretStore>,
    anthropic: Anthropic,
    spending: Spending,
    /// Whether api.anthropic.com answered last time Kelume looked.
    online: Mutex<Option<bool>>,
    /// Where the update check asks for the latest release.
    releases_base: kelume_kernel::Url,
    /// The last update check since Kelume started. Not saved: a new start
    /// checks again.
    update: Mutex<Option<updates::Checked>>,
    /// Summaries of chats being written (v1.4.2).
    summaries: summary::Running,
    /// The folder picked to import from, looked through and waiting for the go-ahead (v1.4.3).
    import: Mutex<Option<import::Found>>,
}

/// Where cloud requests go and where their keys are kept. The real API and
/// Windows Credential Manager, unless a test says otherwise.
pub struct CloudConfig {
    pub secrets: Box<dyn SecretStore>,
    /// The API's base address; `None` for the real one.
    pub anthropic_base: Option<kelume_kernel::Url>,
    /// Where the update check looks; `None` for GitHub's API.
    pub releases_base: Option<kelume_kernel::Url>,
}

impl Default for CloudConfig {
    fn default() -> Self {
        Self { secrets: Box::new(SystemStore), anthropic_base: None, releases_base: None }
    }
}

impl CloudConfig {
    /// A fake API at `base` (on this PC) and keys kept in memory: for tests
    /// and the end-to-end suite only.
    pub fn in_memory(base: kelume_kernel::Url) -> Self {
        Self { secrets: Box::new(kelume_ai::MemoryStore::default()), anthropic_base: Some(base), releases_base: None }
    }

    /// Sends the update check to a fake GitHub at `base` (on this PC).
    pub fn with_releases(mut self, base: kelume_kernel::Url) -> Self {
        self.releases_base = Some(base);
        self
    }
}

impl Api {
    /// Opens the database in `data_dir` (creating and migrating it if needed).
    pub fn open(data_dir: DataDir, app_version: impl Into<String>) -> Result<Self, ApiError> {
        Self::open_with(data_dir, app_version, CloudConfig::default())
    }

    pub fn open_with(data_dir: DataDir, app_version: impl Into<String>, cloud: CloudConfig) -> Result<Self, ApiError> {
        data_dir.ensure()?;
        let store = Arc::new(Store::open(&data_dir.database_path())?);
        let chat = Chat::new(store.clone())?;
        let notes = Notes::new(store.clone(), std::sync::Arc::new(system_now_ms));
        // Checks the audit chain; a broken chain is reported, not fatal.
        let security = Security::open(store.clone())?;
        let egress = Egress::new();
        let anthropic = match cloud.anthropic_base {
            Some(base) => Anthropic::with_base(egress.clone(), base),
            None => Anthropic::new(egress.clone()),
        };
        // A saved key is registered with the log redactor before anything
        // could print it.
        if let Ok(Some(key)) = cloud.secrets.get(kelume_ai::anthropic::PROVIDER) {
            kelume_kernel::register_secret(&key);
        }
        let api = Self {
            store,
            chat,
            notes,
            security,
            egress,
            data_dir,
            app_version: app_version.into(),
            secrets: cloud.secrets,
            anthropic,
            spending: Spending::default(),
            online: Mutex::new(None),
            releases_base: cloud
                .releases_base
                .unwrap_or_else(|| kelume_kernel::Url::parse(GITHUB_API).expect("a valid address")),
            update: Mutex::new(None),
            summaries: summary::Running::default(),
            import: Mutex::new(None),
        };
        // Clears out what has been in the trash for 30 days. A failure here
        // must not stop Kelume from opening; the next trash listing retries.
        if let Err(err) = api.expire_trash() {
            tracing::warn!(code = ?err.code, "the trash could not be cleared");
        }
        api.drop_stray_images();
        Ok(api)
    }

    pub fn app_info(&self) -> Result<AppInfo, ApiError> {
        Ok(AppInfo {
            api_version: API_VERSION,
            app_version: self.app_version.clone(),
            schema_version: self.store.schema_version()?,
            data_dir: self.data_dir.root().display().to_string(),
            logs_dir: self.data_dir.logs_dir().display().to_string(),
            audit_chain: self.security.chain_status().into(),
        })
    }

    pub fn preferences(&self) -> Result<Preferences, ApiError> {
        let theme = match self.store.get_setting(THEME_KEY)? {
            None => ThemePreference::default(),
            Some(raw) => ThemePreference::parse(&raw).unwrap_or_else(|| {
                tracing::warn!(value = %raw, "unknown stored theme, using the default");
                ThemePreference::default()
            }),
        };
        let motion = match self.store.get_setting(MOTION_KEY)? {
            None => MotionPreference::default(),
            Some(raw) => MotionPreference::parse(&raw).unwrap_or_else(|| {
                tracing::warn!(value = %raw, "unknown stored motion setting, using the default");
                MotionPreference::default()
            }),
        };
        let colors = match self.store.get_setting(COLORS_KEY)? {
            None => CustomColors::default(),
            Some(raw) => serde_json::from_str::<CustomColors>(&raw)
                .map_err(|e| e.to_string())
                .and_then(|c| c.normalized().map_err(|bad| format!("bad colour {bad}")))
                .unwrap_or_else(|reason| {
                    tracing::warn!(%reason, "unreadable stored colours, using Kelume's own");
                    CustomColors::default()
                }),
        };
        let sound = match self.store.get_setting(SOUND_KEY)? {
            None => SoundPreferences::default(),
            Some(raw) => serde_json::from_str::<SoundPreferences>(&raw)
                .ok()
                .filter(|s| s.volume <= SoundPreferences::MAX_VOLUME)
                .unwrap_or_else(|| {
                    tracing::warn!(value = %raw, "unreadable stored sound setting, using the default");
                    SoundPreferences::default()
                }),
        };
        let behaviours = match self.store.get_setting(BEHAVIOURS_KEY)? {
            None => Behaviours::default(),
            Some(raw) => serde_json::from_str::<Behaviours>(&raw).unwrap_or_else(|_| {
                tracing::warn!(value = %raw, "unreadable stored behaviours, using the default");
                Behaviours::default()
            }),
        };
        Ok(Preferences {
            behaviours,
            theme,
            motion,
            colors,
            sound,
            text_size: self.stored_text_size()?,
            zoom: self.zoom()?,
            last_conversation: self.last_conversation()?,
            ollama_url: self.ollama()?.base_url().as_str().trim_end_matches('/').to_owned(),
            default_model: self.store.get_setting(DEFAULT_MODEL_KEY)?,
            welcome_done: self.store.get_setting(WELCOME_KEY)?.is_some(),
            reply_length: self.chat.reply_length()?.into(),
            update_check: self.update_check_enabled()?,
            close_to_tray: self.close_to_tray()?,
            last_seen_version: self.store.get_setting(updates::SEEN_KEY)?,
            show_whats_new: updates::show_whats_new(
                self.store.get_setting(WELCOME_KEY)?.is_some(),
                &self.app_version,
                self.store.get_setting(updates::SEEN_KEY)?.as_deref(),
            ),
        })
    }

    /// Whether the close button hides Kelume to the tray instead of quitting
    /// (v1.2.5). Off unless the user turned it on.
    pub fn close_to_tray(&self) -> Result<bool, ApiError> {
        Ok(self.store.get_setting(CLOSE_TO_TRAY_KEY)?.as_deref() == Some("on"))
    }

    /// Settings › Window › Close to tray (v1.2.5).
    pub fn set_close_to_tray(&self, enabled: bool) -> Result<Preferences, ApiError> {
        self.write_setting(CLOSE_TO_TRAY_KEY, if enabled { "on" } else { "off" })?;
        tracing::info!(enabled, "close to tray setting saved");
        self.preferences()
    }

    fn update_check_enabled(&self) -> Result<bool, ApiError> {
        Ok(self.store.get_setting(updates::CHECK_KEY)?.as_deref() != Some("off"))
    }

    /// Turns the automatic update check on or off. **Check now** works
    /// either way.
    pub fn set_update_check(&self, enabled: bool) -> Result<Preferences, ApiError> {
        self.write_setting(updates::CHECK_KEY, if enabled { "on" } else { "off" })?;
        tracing::info!(enabled, "update check setting saved");
        self.preferences()
    }

    /// Whether a newer Kelume is out. With `force` unset this is the
    /// automatic check: it sends nothing while the setting is off, and
    /// reuses an answer younger than [`RECHECK_AFTER_MS`]. With `force` set
    /// (the user pressed **Check now**) it always asks GitHub. Never fails
    /// because GitHub is unreachable: that is shown in the status.
    pub async fn check_for_update(&self, force: bool) -> Result<UpdateStatus, ApiError> {
        let enabled = self.update_check_enabled()?;
        let now = system_now_ms();
        let cached = self.update.lock().expect("update lock").clone();
        let fresh = cached.as_ref().is_some_and(|c| now - c.at_ms < RECHECK_AFTER_MS && c.result.is_ok());
        if !force && (!enabled || fresh) {
            return Ok(updates::status(enabled, &self.app_version, cached.as_ref()));
        }
        let result = updates::fetch_latest(&self.egress, &self.releases_base).await;
        match &result {
            Ok(Some(release)) => tracing::info!(latest = %release.version, "update check done"),
            Ok(None) => tracing::info!("update check done: no release published"),
            Err(message) => tracing::info!(%message, "update check failed"),
        }
        let checked = updates::Checked { at_ms: now, result };
        let status = updates::status(enabled, &self.app_version, Some(&checked));
        *self.update.lock().expect("update lock") = Some(checked);
        Ok(status)
    }

    /// Opens a release page in the default browser: `version`'s, or the
    /// list of all releases. The address is built by Kelume from a checked
    /// version, never taken from GitHub's answer.
    pub fn open_release_page(&self, version: Option<&str>) -> Result<(), ApiError> {
        let version = match version {
            None => None,
            Some(text) => Some(
                Version::parse(text)
                    .ok_or_else(|| ApiError::new(ErrorCode::InvalidInput, format!("\"{text}\" is not a version.")))?,
            ),
        };
        updates::open_in_browser(&updates::release_page(version))
    }

    /// Records that this version's "What's new" was closed, so it is not
    /// opened again until the next update.
    pub fn finish_whats_new(&self) -> Result<Preferences, ApiError> {
        if self.store.get_setting(updates::SEEN_KEY)?.as_deref() != Some(self.app_version.as_str()) {
            self.write_setting(updates::SEEN_KEY, &self.app_version)?;
            tracing::info!(version = %self.app_version, "what's new closed");
        }
        self.preferences()
    }

    /// Sets how long replies should be. Applies to every reply written from
    /// now on, local and cloud.
    pub fn set_reply_length(&self, length: ReplyLength) -> Result<Preferences, ApiError> {
        let length = kelume_ai::ReplyLength::from(length);
        self.write_setting(kelume_chat::REPLY_LENGTH_KEY, length.as_str())?;
        tracing::info!(length = length.as_str(), "reply length saved");
        self.preferences()
    }

    /// Records that the welcome screen was closed, so it is not shown again.
    pub fn finish_welcome(&self) -> Result<Preferences, ApiError> {
        if self.store.get_setting(WELCOME_KEY)?.is_none() {
            self.write_setting(WELCOME_KEY, "1")?;
            tracing::info!("welcome screen closed");
        }
        // A new installation has nothing "new" to show after the welcome.
        self.finish_whats_new()
    }

    pub fn set_theme(&self, theme: ThemePreference) -> Result<Preferences, ApiError> {
        self.write_setting(THEME_KEY, theme.as_str())?;
        tracing::info!(theme = theme.as_str(), "theme preference saved");
        self.preferences()
    }

    pub fn set_motion(&self, motion: MotionPreference) -> Result<Preferences, ApiError> {
        self.write_setting(MOTION_KEY, motion.as_str())?;
        tracing::info!(motion = motion.as_str(), "motion preference saved");
        self.preferences()
    }

    /// Saves the user's colours. Each one must be `#rrggbb`; a role left
    /// empty keeps Kelume's own colour.
    pub fn set_colors(&self, colors: CustomColors) -> Result<Preferences, ApiError> {
        let colors = colors.normalized().map_err(|bad| {
            ApiError::new(ErrorCode::InvalidInput, format!("\"{bad}\" is not a colour like #ff8c4d."))
        })?;
        let json = serde_json::to_string(&colors).expect("colours serialize");
        self.write_setting(COLORS_KEY, &json)?;
        tracing::info!(custom = colors != CustomColors::default(), "colours saved");
        self.preferences()
    }

    /// Saves the small behaviour switches (Settings > Appearance > Advanced).
    pub fn set_behaviours(&self, behaviours: Behaviours) -> Result<Preferences, ApiError> {
        let json = serde_json::to_string(&behaviours).expect("behaviours serialize");
        self.write_setting(BEHAVIOURS_KEY, &json)?;
        tracing::info!(?behaviours, "behaviours saved");
        self.preferences()
    }

    /// Turns interface sounds on or off and sets their volume (0 to 100).
    pub fn set_sound(&self, sound: SoundPreferences) -> Result<Preferences, ApiError> {
        if sound.volume > SoundPreferences::MAX_VOLUME {
            return Err(ApiError::new(ErrorCode::InvalidInput, "The volume must be between 0 and 100."));
        }
        let json = serde_json::to_string(&sound).expect("sound settings serialize");
        self.write_setting(SOUND_KEY, &json)?;
        tracing::info!(enabled = sound.enabled, volume = sound.volume, "sound preference saved");
        self.preferences()
    }

    /// Changes where Kelume looks for Ollama. Only addresses on this PC are accepted.
    pub fn set_ollama_url(&self, url: &str) -> Result<Preferences, ApiError> {
        let parsed = parse_local_url(url)?;
        let normalized = parsed.as_str().trim_end_matches('/');
        self.write_setting(OLLAMA_URL_KEY, normalized)?;
        tracing::info!(url = normalized, "Ollama address saved");
        self.preferences()
    }

    /// Asks Ollama for its version and installed models. Never fails because
    /// Ollama is missing: that is a state to show, not an error.
    /// Loads an installed local model into memory now (v1.2.3, Home's model
    /// shelf), at the context size a new chat would use, so the first reply
    /// does not wait for it. Sends no user content. A name Ollama does not
    /// list is refused before anything is sent.
    pub async fn load_model(&self, model: &str) -> Result<(), ApiError> {
        let ollama = self.ollama()?;
        let failed = |e: kelume_ai::AiError| ApiError::new(ErrorCode::Ollama, e.to_string());
        let installed = ollama.models().await.map_err(failed)?;
        if !installed.iter().any(|m| m.name == model) {
            return Err(ApiError::new(ErrorCode::NotFound, format!("Ollama has no model called {model}.")));
        }
        let num_ctx = kelume_ai::context_window(self.chat.reply_length()?, &[]);
        ollama.load(model, num_ctx).await.map_err(failed)?;
        tracing::info!(model, "model loaded from Home");
        Ok(())
    }

    /// Frees an installed local model's memory now (v1.2.5, Home's model
    /// shelf). Sends no user content. A name Ollama does not list is refused
    /// before anything is sent.
    pub async fn unload_model(&self, model: &str) -> Result<(), ApiError> {
        let ollama = self.ollama()?;
        let failed = |e: kelume_ai::AiError| ApiError::new(ErrorCode::Ollama, e.to_string());
        let installed = ollama.models().await.map_err(failed)?;
        if !installed.iter().any(|m| m.name == model) {
            return Err(ApiError::new(ErrorCode::NotFound, format!("Ollama has no model called {model}.")));
        }
        ollama.unload(model).await.map_err(failed)?;
        tracing::info!(model, "model unloaded from Home");
        Ok(())
    }

    pub async fn ollama_status(&self) -> Result<OllamaStatus, ApiError> {
        let ollama = self.ollama()?;
        let address = ollama.base_url().as_str().trim_end_matches('/').to_owned();
        let result = async { Ok::<_, kelume_ai::AiError>((ollama.version().await?, ollama.models().await?)) }.await;
        Ok(match result {
            Ok((version, models)) => {
                // Only a hint for the interface: failing to ask is not an error.
                let loaded = ollama.loaded().await.unwrap_or_default();
                OllamaStatus {
                    address,
                    state: OllamaState::Ready,
                    version: Some(version),
                    models: models.into_iter().map(Into::into).collect(),
                    unload_times: loaded.iter().filter_map(|m| m.expires_at.clone()).collect(),
                    loaded_models: loaded.into_iter().map(|m| m.name).collect(),
                    message: None,
                }
            }
            Err(err) => {
                let state = match err {
                    kelume_ai::AiError::Unreachable { .. } => OllamaState::Unreachable,
                    _ => OllamaState::Error,
                };
                tracing::info!(?state, "Ollama is not available");
                OllamaStatus {
                    address,
                    state,
                    version: None,
                    models: Vec::new(),
                    loaded_models: Vec::new(),
                    unload_times: Vec::new(),
                    message: Some(err.to_string()),
                }
            }
        })
    }

    /// Replies written since `since` (an ISO 8601 UTC time, such as the start
    /// of today on this PC), oldest first, at most 5,000. Read-only.
    pub fn reply_times(&self, since: &str) -> Result<Vec<ReplyTime>, ApiError> {
        if since.len() > 40 || !since.starts_with(|c: char| c.is_ascii_digit()) {
            return Err(ApiError::new(ErrorCode::InvalidInput, "since must be an ISO 8601 time"));
        }
        Ok(self.store.reply_times_since(since, 5_000)?.into_iter().map(|(at, cloud)| ReplyTime { at, cloud }).collect())
    }

    /// Conversations whose title contains `query`, most recent first.
    pub fn conversations(&self, query: &str) -> Result<Vec<Conversation>, ApiError> {
        Ok(self.chat.conversations(query)?.into_iter().map(Into::into).collect())
    }

    pub fn messages(&self, conversation_id: &str) -> Result<Vec<Message>, ApiError> {
        let rows = self.chat.messages(conversation_id)?;
        let usage = self.store.conversation_usage(conversation_id)?;
        Ok(rows.into_iter().map(|row| Message::from(row).with_usage(&usage)).collect())
    }

    /// Sends a message (starting a new conversation when `conversation_id`
    /// is `None`) to `provider`'s `model` and streams the reply to
    /// `on_event`. Returns the reply in its final state: complete, stopped
    /// or failed with an explanation.
    ///
    /// A cloud model first returns `approval_required` with the consent
    /// screen; `exclude` lists messages the user left out of it.
    ///
    /// `notes` attaches notes by id: a copy of each, as it is now, is saved
    /// with the message and sent with it (and with the conversation's later
    /// messages). For a cloud model the copies are part of what the consent
    /// screen shows and the approval is bound to.
    // Each argument is one part of the command as the UI sends it.
    #[allow(clippy::too_many_arguments)]
    pub async fn send_message(
        &self,
        conversation_id: Option<&str>,
        provider: &str,
        model: &str,
        text: &str,
        notes: &[String],
        exclude: &[String],
        on_event: impl FnMut(ChatEvent) + Send,
    ) -> Result<Message, ApiError> {
        self.send_message_with(conversation_id, provider, model, text, notes, false, exclude, on_event).await
    }

    /// [`Api::send_message`], and when `search_chats` is set, Kelume first
    /// searches the user's other chats for what the message is about and
    /// sends excerpts of the best matches with it (see
    /// [`kelume_chat::Chat::find_in_chats`]). They are saved with the message
    /// like attached notes, and for a cloud model the consent screen shows
    /// them in full before anything leaves the PC. Finding nothing refuses
    /// the send, so the user is never left guessing whether it searched.
    #[allow(clippy::too_many_arguments)]
    pub async fn send_message_with(
        &self,
        conversation_id: Option<&str>,
        provider: &str,
        model: &str,
        text: &str,
        notes: &[String],
        search_chats: bool,
        exclude: &[String],
        mut on_event: impl FnMut(ChatEvent) + Send,
    ) -> Result<Message, ApiError> {
        let route = self.route(provider, model, conversation_id.is_none(), false)?;
        let mut attachments = self.attachments(notes)?;
        if search_chats {
            let found = self.chat.find_in_chats(text, conversation_id)?;
            if found.is_empty() {
                return Err(kelume_chat::ChatError::NoChatsFound.into());
            }
            attachments.extend(found);
        }
        let chats: Vec<String> = attachments
            .iter()
            .filter(|a| a.kind == kelume_store::AttachmentKind::Chat)
            .map(|a| a.note_id.clone())
            .collect();
        let outgoing = Outgoing { text, attachments };
        let mut sink = |update: kelume_chat::Update| on_event(update.into());
        if !route.cloud {
            let ollama = self.ollama()?;
            let permit = self.authorize_send(conversation_id)?;
            self.record_shared_notes(notes, conversation_id)?;
            self.record_shared_chats(&chats, conversation_id)?;
            let reply = self
                .chat
                .send_with(Backend::Local(&ollama), &permit, conversation_id, &route, outgoing, &mut sink)
                .await?;
            self.remember_model(&route.model)?;
            return Ok(reply.into());
        }
        let plan = self.chat.plan_send(conversation_id, &route.model, outgoing.clone(), exclude)?;
        let approved = self.approve_cloud(&plan, &route, conversation_id, exclude)?;
        self.record_shared_notes(notes, conversation_id)?;
        self.record_shared_chats(&chats, conversation_id)?;
        let call =
            CloudCall { client: &self.anthropic, key: &approved.key, exclude, reservation: approved.reservation };
        let reply = self
            .chat
            .send_with(Backend::Cloud(call), &approved.permit, conversation_id, &route, outgoing, &mut sink)
            .await?;
        self.finish_cloud_reply(reply)
    }

    /// Copies of the notes to attach, in the order given, each once. Notes
    /// in the trash cannot be attached.
    fn attachments(&self, note_ids: &[String]) -> Result<Vec<kelume_store::AttachmentRow>, ApiError> {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for id in note_ids.iter().filter(|id| seen.insert(id.as_str())) {
            let note = self.notes.note(id)?;
            if note.trashed_at_ms.is_some() {
                return Err(kelume_knowledge::NotesError::InTrash.into());
            }
            out.push(kelume_store::AttachmentRow {
                kind: kelume_store::AttachmentKind::Note,
                note_id: note.id,
                title: note.title,
                revision: note.revision,
                body: images_as_words(&note.body),
            });
        }
        if out.len() > kelume_chat::MAX_ATTACHMENTS {
            return Err(kelume_chat::ChatError::TooManyAttachments.into());
        }
        Ok(out)
    }

    /// Records which notes go to a model with a message: one `note.share`
    /// row per note, once the send itself is allowed.
    fn record_shared_notes(&self, note_ids: &[String], conversation_id: Option<&str>) -> Result<(), ApiError> {
        let mut seen = std::collections::HashSet::new();
        for id in note_ids.iter().filter(|id| seen.insert(id.as_str())) {
            let mut request = Request::new(Actor::User, Action::NoteShare, id);
            if let Some(c) = conversation_id {
                request = request.in_conversation(c);
            }
            self.security.authorize(request)?;
        }
        Ok(())
    }

    /// Records which other chats a message carries excerpts of: one
    /// `chat.share` row per conversation, once the send itself is allowed.
    fn record_shared_chats(&self, chat_ids: &[String], conversation_id: Option<&str>) -> Result<(), ApiError> {
        for id in chat_ids {
            let mut request = Request::new(Actor::User, Action::ChatShare, id);
            if let Some(c) = conversation_id {
                request = request.in_conversation(c);
            }
            self.security.authorize(request)?;
        }
        Ok(())
    }

    /// Saves a finished reply as a new note, titled after its conversation,
    /// in `folder_id` if given (otherwise outside any folder).
    pub fn save_reply_as_note(&self, message_id: &str, folder_id: Option<&str>) -> Result<Note, ApiError> {
        let (conversation, reply) = self.chat.reply(message_id)?;
        let permit =
            self.security.authorize(Request::new(Actor::User, Action::NoteWrite, kelume_knowledge::NEW_RESOURCE))?;
        let title: String = conversation.title.chars().take(kelume_knowledge::MAX_TITLE_CHARS).collect();
        let note = self.notes.create(&permit, folder_id, &title, &reply.content)?;
        tracing::info!(message = message_id, note = %note.id, "reply saved as a note");
        Ok(note.into())
    }

    /// Writes a new reply in place of the last one: "Retry" after a failed or
    /// interrupted reply, "Regenerate" after a finished or stopped one.
    /// With no `provider` the conversation's own model writes it; a cloud
    /// model here is a one-off ("Try with Claude") that leaves the
    /// conversation's model as it was, and asks for consent like a send.
    pub async fn retry_reply(
        &self,
        conversation_id: &str,
        provider: Option<&str>,
        model: Option<&str>,
        exclude: &[String],
        mut on_event: impl FnMut(ChatEvent) + Send,
    ) -> Result<Message, ApiError> {
        let conversation = self.chat.conversation(conversation_id)?;
        let provider = provider.unwrap_or(&conversation.provider);
        let model = match model.or(conversation.model.as_deref()) {
            Some(model) => model.to_owned(),
            None => return Err(kelume_chat::ChatError::NoModel.into()),
        };
        let escalation = provider != conversation.provider;
        let route = self.route(provider, &model, false, escalation)?;
        let mut sink = |update: kelume_chat::Update| on_event(update.into());
        if !route.cloud {
            let ollama = self.ollama()?;
            let permit = self.authorize_send(Some(conversation_id))?;
            return Ok(self
                .chat
                .retry_with(Backend::Local(&ollama), &permit, conversation_id, &route, &mut sink)
                .await?
                .into());
        }
        let plan = self.chat.plan_retry(conversation_id, &route.model, exclude)?;
        let approved = self.approve_cloud(&plan, &route, Some(conversation_id), exclude)?;
        let call =
            CloudCall { client: &self.anthropic, key: &approved.key, exclude, reservation: approved.reservation };
        let reply =
            self.chat.retry_with(Backend::Cloud(call), &approved.permit, conversation_id, &route, &mut sink).await?;
        self.finish_cloud_reply(reply)
    }

    /// Replaces one of the user's messages with `text` and writes a new reply
    /// with the conversation's model ("Edit and resend"). Every message after
    /// the edited one is deleted. A cloud model asks for consent first, like
    /// a send; `exclude` lists messages the user left out of it.
    pub async fn edit_message(
        &self,
        conversation_id: &str,
        message_id: &str,
        text: &str,
        exclude: &[String],
        mut on_event: impl FnMut(ChatEvent) + Send,
    ) -> Result<Message, ApiError> {
        let route = self.conversation_route(conversation_id)?;
        let mut sink = |update: kelume_chat::Update| on_event(update.into());
        if !route.cloud {
            let ollama = self.ollama()?;
            let permit = self.authorize_send(Some(conversation_id))?;
            return Ok(self
                .chat
                .edit_with(Backend::Local(&ollama), &permit, conversation_id, message_id, &route, text, &mut sink)
                .await?
                .into());
        }
        let plan = self.chat.plan_edit(conversation_id, message_id, &route.model, text, exclude)?;
        let approved = self.approve_cloud(&plan, &route, Some(conversation_id), exclude)?;
        let call =
            CloudCall { client: &self.anthropic, key: &approved.key, exclude, reservation: approved.reservation };
        let reply = self
            .chat
            .edit_with(Backend::Cloud(call), &approved.permit, conversation_id, message_id, &route, text, &mut sink)
            .await?;
        self.finish_cloud_reply(reply)
    }

    /// Continues the last reply after it was cut off at its length limit,
    /// with the conversation's model. What the model writes is added to the
    /// same reply. A cloud model asks for consent first.
    pub async fn continue_reply(
        &self,
        conversation_id: &str,
        exclude: &[String],
        mut on_event: impl FnMut(ChatEvent) + Send,
    ) -> Result<Message, ApiError> {
        let route = self.conversation_route(conversation_id)?;
        let mut sink = |update: kelume_chat::Update| on_event(update.into());
        if !route.cloud {
            let ollama = self.ollama()?;
            let permit = self.authorize_send(Some(conversation_id))?;
            return Ok(self
                .chat
                .continue_with(Backend::Local(&ollama), &permit, conversation_id, &route, &mut sink)
                .await?
                .into());
        }
        let plan = self.chat.plan_continue(conversation_id, &route.model, exclude)?;
        let approved = self.approve_cloud(&plan, &route, Some(conversation_id), exclude)?;
        let call =
            CloudCall { client: &self.anthropic, key: &approved.key, exclude, reservation: approved.reservation };
        let reply =
            self.chat.continue_with(Backend::Cloud(call), &approved.permit, conversation_id, &route, &mut sink).await?;
        self.finish_cloud_reply(reply)
    }

    /// Where the conversation's own model is.
    fn conversation_route(&self, conversation_id: &str) -> Result<kelume_chat::Route, ApiError> {
        let conversation = self.chat.conversation(conversation_id)?;
        let model = conversation.model.ok_or(kelume_chat::ChatError::NoModel)?;
        self.route(&conversation.provider, &model, false, false)
    }

    fn finish_cloud_reply(&self, reply: kelume_store::MessageRow) -> Result<Message, ApiError> {
        self.note_cloud_outcome(reply.error_code.as_deref());
        let usage = self.store.conversation_usage(&reply.conversation_id)?;
        Ok(Message::from(reply).with_usage(&usage))
    }

    /// Stops the reply being written in the conversation. Returns false if none was.
    pub fn stop_reply(&self, conversation_id: &str) -> bool {
        self.chat.stop(conversation_id)
    }

    /// Lets the conversation's local model title it after the first reply.
    /// `None` when the title stays as it is (see [`kelume_chat::Chat::name`]).
    pub async fn name_conversation(&self, conversation_id: &str) -> Result<Option<Conversation>, ApiError> {
        let ollama = self.ollama()?;
        let permit = self.authorize_send(Some(conversation_id))?;
        Ok(self.chat.name(&ollama, &permit, conversation_id).await?.map(Into::into))
    }

    pub fn rename_conversation(&self, conversation_id: &str, title: &str) -> Result<Conversation, ApiError> {
        Ok(self.chat.rename(conversation_id, title)?.into())
    }

    /// Picks the model for the conversation's next replies. Picking a cloud
    /// model sends nothing: every cloud request still asks first.
    pub fn set_conversation_model(
        &self,
        conversation_id: &str,
        provider: &str,
        model: &str,
    ) -> Result<Conversation, ApiError> {
        let route = self.route(provider, model, false, false)?;
        let conversation = self.chat.set_model(conversation_id, &route.provider, &route.model)?;
        if !route.cloud {
            self.remember_model(&route.model)?;
        }
        Ok(conversation.into())
    }

    /// Deletes a conversation in the trash and its messages for good
    /// (since v1.3.2 a conversation goes to the trash first, with
    /// [`Api::trash_items`]). Sensitive: the first call returns
    /// `approval_required` unless a grant covers it.
    pub fn delete_conversation(&self, conversation_id: &str) -> Result<(), ApiError> {
        let conversation = self.chat.conversation(conversation_id)?;
        if conversation.trashed_at_ms.is_none() {
            return Err(kelume_chat::ChatError::NotInTrash.into());
        }
        let permit = self.security.authorize(
            Request::new(Actor::User, Action::ConversationDelete, conversation_id).summary(format!(
                "Delete the conversation \u{201c}{}\u{201d} and all its messages for good. This cannot be undone.",
                conversation.title
            )),
        )?;
        Ok(self.chat.delete(&permit, conversation_id)?)
    }

    /// Answers an approval request the core raised. The UI can only answer
    /// requests the core created, and only with a scope the request offered;
    /// the answer is always the user's.
    pub fn answer_approval(&self, request_id: &str, answer: ApprovalAnswer) -> Result<Option<Grant>, ApiError> {
        Ok(self.security.answer(request_id, answer.into())?.map(Into::into))
    }

    /// Standing permissions, newest first.
    pub fn grants(&self) -> Result<Vec<Grant>, ApiError> {
        Ok(self.security.grants()?.into_iter().map(Into::into).collect())
    }

    /// Withdraws a standing permission. The next matching action asks again.
    pub fn revoke_grant(&self, grant_id: &str) -> Result<Grant, ApiError> {
        Ok(self.security.revoke(Actor::User, grant_id)?.into())
    }

    /// A page of the audit log, newest first.
    pub fn audit_log(&self, filter: AuditFilter) -> Result<AuditPage, ApiError> {
        let non_empty = |v: Option<String>| v.filter(|s| !s.trim().is_empty());
        let mut entries = self.security.audit_rows(&AuditQuery {
            action: non_empty(filter.action),
            decision: non_empty(filter.decision),
            before_seq: filter.before_seq,
            limit: AUDIT_PAGE_SIZE + 1,
        })?;
        let more = entries.len() > AUDIT_PAGE_SIZE as usize;
        entries.truncate(AUDIT_PAGE_SIZE as usize);
        Ok(AuditPage {
            entries: entries.into_iter().map(Into::into).collect(),
            more,
            actions: self.security.audit_actions()?,
        })
    }

    /// Checks the whole audit chain again.
    pub fn verify_audit_log(&self) -> Result<AuditChain, ApiError> {
        Ok(self.security.verify_chain()?.into())
    }

    /// Writes the audit log as a CSV file in the data folder's `exports`
    /// folder. Sensitive: asks first. Never overwrites an existing file.
    pub fn export_audit_log(&self) -> Result<AuditExport, ApiError> {
        let permit = self.security.authorize(
            Request::new(Actor::User, Action::DataExport, AUDIT_LOG_RESOURCE)
                .summary("Save the whole audit log as a CSV file in Kelume's data folder."),
        )?;
        let dir = self.data_dir.exports_dir();
        std::fs::create_dir_all(&dir).map_err(kelume_security::SecurityError::from)?;
        let stamp = kelume_security::iso_utc(self.security.now_ms()).replace([':', '.'], "-");
        let (path, file) = create_new_file(&dir, &format!("audit-log-{stamp}"), "csv")?;
        let mut out = std::io::BufWriter::new(file);
        let rows = self.security.export_audit_csv(&permit, &mut out)?;
        std::io::Write::flush(&mut out).map_err(kelume_security::SecurityError::from)?;
        tracing::info!(rows, "audit log exported");
        Ok(AuditExport { path: path.display().to_string(), rows })
    }

    /// Writes a setting after authorizing it. Every settings write goes
    /// through here.
    pub(crate) fn write_setting(&self, key: &str, value: &str) -> Result<(), ApiError> {
        let _permit = self.security.authorize(Request::new(Actor::User, Action::SettingsWrite, key))?;
        self.store.set_setting(key, value)?;
        Ok(())
    }

    /// Remembers the model for new conversations, only when it changed, so
    /// sending a message does not record a settings change every time.
    fn remember_model(&self, model: &str) -> Result<(), ApiError> {
        let model = model.trim();
        if self.store.get_setting(DEFAULT_MODEL_KEY)?.as_deref() != Some(model) {
            self.write_setting(DEFAULT_MODEL_KEY, model)?;
        }
        Ok(())
    }

    /// Sending to the local Ollama is ordinary for the user: allowed and
    /// recorded, never asked. Cloud sends go through `approve_cloud`.
    fn authorize_send(&self, conversation_id: Option<&str>) -> Result<Permit, ApiError> {
        let mut request = Request::new(Actor::User, Action::ProviderSend, kelume_chat::OLLAMA_PROVIDER);
        if let Some(id) = conversation_id {
            request = request.in_conversation(id);
        }
        Ok(self.security.authorize(request)?)
    }

    /// The Ollama client for the address in settings.
    fn ollama(&self) -> Result<Ollama, ApiError> {
        let stored = self.store.get_setting(OLLAMA_URL_KEY)?;
        let url = stored
            .as_deref()
            .and_then(|raw| {
                parse_local_url(raw)
                    .inspect_err(|e| tracing::warn!(error = %e, "stored Ollama address is unusable, using the default"))
                    .ok()
            })
            .unwrap_or_else(|| parse_local_url(Ollama::DEFAULT_URL).expect("the default address is local"));
        Ok(Ollama::new(self.egress.clone(), url))
    }
}

fn system_now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or_default()
}

/// Creates `<stem>.<ext>` in `dir`, or `<stem>-2.<ext>` and so on if it
/// exists: an export never replaces an earlier file.
pub(crate) fn create_new_file(
    dir: &std::path::Path,
    stem: &str,
    ext: &str,
) -> Result<(std::path::PathBuf, std::fs::File), ApiError> {
    for n in 1..1000 {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let path = dir.join(name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(kelume_security::SecurityError::from(e).into()),
        }
    }
    Err(ApiError::new(ErrorCode::Storage, "Could not find a free file name for the export."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn api_in(tmp: &tempfile::TempDir) -> Api {
        Api::open(DataDir::at(tmp.path().join("data")), "0.0.0-test").unwrap()
    }

    #[test]
    fn first_run_creates_the_data_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let api = api_in(&tmp);
        let info = api.app_info().unwrap();
        assert_eq!(info.api_version, API_VERSION);
        assert_eq!(info.schema_version, kelume_store::LATEST_SCHEMA_VERSION);
        assert!(tmp.path().join("data/kelume.db").is_file());
        assert!(tmp.path().join("data/logs").is_dir());
    }

    #[test]
    fn theme_defaults_to_system_and_persists_across_runs() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().theme, ThemePreference::System);
            assert_eq!(api.set_theme(ThemePreference::Dark).unwrap().theme, ThemePreference::Dark);
        }
        assert_eq!(api_in(&tmp).preferences().unwrap().theme, ThemePreference::Dark);
    }

    #[test]
    fn text_size_defaults_and_persists_and_survives_junk() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().text_size, TextSize::Default);
            assert_eq!(api.set_text_size(TextSize::Larger).unwrap().text_size, TextSize::Larger);
        }
        let api = api_in(&tmp);
        assert_eq!(api.preferences().unwrap().text_size, TextSize::Larger);
        api.write_setting(view::TEXT_SIZE_KEY, "huge").unwrap();
        assert_eq!(api.preferences().unwrap().text_size, TextSize::Default);
    }

    #[test]
    fn zoom_is_remembered_within_limits_without_an_audit_row() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().zoom, 100);
            let before = api.audit_log(AuditFilter::default()).unwrap().entries.len();
            assert_eq!(api.set_zoom(125).unwrap(), 125);
            assert_eq!(api.set_zoom(125).unwrap(), 125);
            assert_eq!(api.audit_log(AuditFilter::default()).unwrap().entries.len(), before);
            assert_eq!(api.set_zoom(49).unwrap_err().code, ErrorCode::InvalidInput);
            assert_eq!(api.set_zoom(201).unwrap_err().code, ErrorCode::InvalidInput);
        }
        assert_eq!(api_in(&tmp).zoom().unwrap(), 125);
    }

    #[test]
    fn window_place_round_trips_and_rejects_impossible_values() {
        let tmp = tempfile::tempdir().unwrap();
        let place = WindowPlace { x: -1600, y: 40, width: 1400, height: 900, maximized: true };
        {
            let api = api_in(&tmp);
            assert_eq!(api.window_place().unwrap(), None);
            api.save_window_place(place).unwrap();
            let zero = WindowPlace { width: 0, ..place };
            assert_eq!(api.save_window_place(zero).unwrap_err().code, ErrorCode::InvalidInput);
            let far = WindowPlace { x: 1_000_000, ..place };
            assert_eq!(api.save_window_place(far).unwrap_err().code, ErrorCode::InvalidInput);
        }
        assert_eq!(api_in(&tmp).window_place().unwrap(), Some(place));
    }

    #[tokio::test]
    async fn the_last_open_chat_is_remembered_until_it_is_deleted() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, _mock) = api_with_mock(&tmp).await;
        assert_eq!(api.preferences().unwrap().last_conversation, None);
        let reply = api.send_message(None, "ollama", "qwen3:8b", "Hi", &[], &[], |_| {}).await.unwrap();
        let id = reply.conversation_id;
        api.set_last_conversation(Some(&id)).unwrap();
        assert_eq!(api.preferences().unwrap().last_conversation.as_deref(), Some(id.as_str()));
        assert_eq!(api.set_last_conversation(Some("missing")).unwrap_err().code, ErrorCode::NotFound);
        // In the trash it is no longer reopened, and back out it is again.
        api.trash_items(ItemKind::Chat, std::slice::from_ref(&id)).unwrap();
        assert_eq!(api.preferences().unwrap().last_conversation, None);
        assert_eq!(api.set_last_conversation(Some(&id)).unwrap_err().code, ErrorCode::NotFound);
        api.restore_items(ItemKind::Chat, std::slice::from_ref(&id)).unwrap();
        assert_eq!(api.preferences().unwrap().last_conversation.as_deref(), Some(id.as_str()));
        api.trash_items(ItemKind::Chat, std::slice::from_ref(&id)).unwrap();
        let request = api.delete_conversation(&id).unwrap_err().approval.unwrap();
        api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
        api.delete_conversation(&id).unwrap();
        assert_eq!(api.preferences().unwrap().last_conversation, None);
        api.set_last_conversation(None).unwrap();
        assert_eq!(api.preferences().unwrap().last_conversation, None);
    }

    #[test]
    fn close_to_tray_is_off_by_default_and_persists() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert!(!api.preferences().unwrap().close_to_tray);
            assert!(api.set_close_to_tray(true).unwrap().close_to_tray);
        }
        let api = api_in(&tmp);
        assert!(api.close_to_tray().unwrap(), "kept across restarts");
        assert!(!api.set_close_to_tray(false).unwrap().close_to_tray);
    }

    #[test]
    fn behaviours_default_on_persist_and_survive_junk() {
        let tmp = tempfile::tempdir().unwrap();
        let off = Behaviours { idle_animation: false, sound_variation: true, reply_notice: false };
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().behaviours, Behaviours::default());
            assert_eq!(api.set_behaviours(off).unwrap().behaviours, off);
        }
        let api = api_in(&tmp);
        assert_eq!(api.preferences().unwrap().behaviours, off);
        api.write_setting(BEHAVIOURS_KEY, "nonsense").unwrap();
        assert_eq!(api.preferences().unwrap().behaviours, Behaviours::default());
    }

    #[test]
    fn sound_defaults_on_at_sixty_and_persists_across_runs() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().sound, SoundPreferences { enabled: true, volume: 60 });
            let quiet = SoundPreferences { enabled: false, volume: 25 };
            assert_eq!(api.set_sound(quiet).unwrap().sound, quiet);
            let too_loud = SoundPreferences { enabled: true, volume: 101 };
            assert_eq!(api.set_sound(too_loud).unwrap_err().code, ErrorCode::InvalidInput);
        }
        assert_eq!(api_in(&tmp).preferences().unwrap().sound, SoundPreferences { enabled: false, volume: 25 });
    }

    #[test]
    fn an_unreadable_stored_sound_setting_falls_back_to_the_default() {
        let tmp = tempfile::tempdir().unwrap();
        let api = api_in(&tmp);
        api.write_setting(SOUND_KEY, "{\"enabled\":true,\"volume\":250}").unwrap();
        assert_eq!(api.preferences().unwrap().sound, SoundPreferences::default());
        api.write_setting(SOUND_KEY, "loud").unwrap();
        assert_eq!(api.preferences().unwrap().sound, SoundPreferences::default());
    }

    #[tokio::test]
    async fn reply_times_reports_when_replies_were_written() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, _mock) = api_with_mock(&tmp).await;
        assert!(api.reply_times("2000-01-01T00:00:00.000Z").unwrap().is_empty());
        assert_eq!(api.reply_times("nonsense").unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn motion_preference_defaults_to_system_and_persists() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().motion, MotionPreference::System);
            assert_eq!(api.set_motion(MotionPreference::Reduced).unwrap().motion, MotionPreference::Reduced);
        }
        assert_eq!(api_in(&tmp).preferences().unwrap().motion, MotionPreference::Reduced);
    }

    #[test]
    fn colors_default_to_none_persist_and_reject_bad_values() {
        let tmp = tempfile::tempdir().unwrap();
        {
            let api = api_in(&tmp);
            assert_eq!(api.preferences().unwrap().colors, CustomColors::default());
            let mut colors = CustomColors::default();
            colors.dark.accent = Some("#E5484D".into());
            colors.light.title = Some("#1f7a3a".into());
            let saved = api.set_colors(colors).unwrap().colors;
            assert_eq!(saved.dark.accent.as_deref(), Some("#e5484d"));
            assert_eq!(saved.light.title.as_deref(), Some("#1f7a3a"));
            assert_eq!(saved.dark.title, None);

            let mut bad = CustomColors::default();
            bad.dark.text = Some("red; background: url(x)".into());
            assert_eq!(api.set_colors(bad).unwrap_err().code, ErrorCode::InvalidInput);
        }
        let reopened = api_in(&tmp).preferences().unwrap().colors;
        assert_eq!(reopened.dark.accent.as_deref(), Some("#e5484d"));
        assert_eq!(reopened.light.title.as_deref(), Some("#1f7a3a"));
    }

    #[test]
    fn newer_database_is_reported_with_a_stable_code() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::at(tmp.path());
        dir.ensure().unwrap();
        {
            let conn = kelume_store::Store::open(&dir.database_path()).unwrap();
            drop(conn);
        }
        // Simulate a database written by a future version.
        bump_user_version(&dir.database_path(), 500);

        let err = Api::open(dir, "0.0.0-test").err().unwrap();
        assert_eq!(err.code, ErrorCode::SchemaTooNew);
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["code"], "schema_too_new");
    }

    async fn api_with_mock(tmp: &tempfile::TempDir) -> (Api, kelume_ai::testing::MockOllama) {
        let mock = kelume_ai::testing::MockOllama::start().await;
        let api = api_in(tmp);
        api.set_ollama_url(mock.url().as_str()).unwrap();
        (api, mock)
    }

    #[test]
    fn ollama_address_defaults_to_localhost_and_refuses_other_hosts() {
        let tmp = tempfile::tempdir().unwrap();
        let api = api_in(&tmp);
        assert_eq!(api.preferences().unwrap().ollama_url, "http://127.0.0.1:11434");

        let err = api.set_ollama_url("http://192.168.1.50:11434").unwrap_err();
        assert_eq!(err.code, ErrorCode::NotLocal);
        assert_eq!(api.set_ollama_url("ftp://localhost").unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(api.preferences().unwrap().ollama_url, "http://127.0.0.1:11434", "unchanged");

        assert_eq!(api.set_ollama_url(" localhost:11500 ").unwrap().ollama_url, "http://localhost:11500");
    }

    #[tokio::test]
    async fn load_model_loads_an_installed_model_and_refuses_others() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, mock) = api_with_mock(&tmp).await;
        api.load_model("qwen3:8b").await.unwrap();
        assert_eq!(api.ollama_status().await.unwrap().loaded_models, ["qwen3:8b"]);
        let load = &mock.chat_requests()[0];
        assert_eq!(load["messages"], serde_json::json!([]), "nothing is generated");
        assert!(load["options"]["num_ctx"].as_u64().unwrap() > 0);
        let err = api.load_model("nope:1b").await.unwrap_err();
        assert_eq!(mock.chat_requests().len(), 1, "an unknown name is refused before sending");
        assert_eq!(err.code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn unload_model_frees_an_installed_model_and_refuses_others() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, mock) = api_with_mock(&tmp).await;
        api.load_model("qwen3:8b").await.unwrap();
        api.unload_model("qwen3:8b").await.unwrap();
        assert!(api.ollama_status().await.unwrap().loaded_models.is_empty());
        assert_eq!(mock.chat_requests()[1]["keep_alive"], 0);
        let err = api.unload_model("nope:1b").await.unwrap_err();
        assert_eq!(mock.chat_requests().len(), 2, "an unknown name is refused before sending");
        assert_eq!(err.code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn status_lists_models_or_explains_that_ollama_is_not_running() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, mock) = api_with_mock(&tmp).await;
        mock.set_models(&["qwen3:8b", "gemma3:4b"]);
        let status = api.ollama_status().await.unwrap();
        assert_eq!(status.state, OllamaState::Ready);
        assert_eq!(status.version.as_deref(), Some("0.0.0-mock"));
        assert_eq!(status.models.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), ["gemma3:4b", "qwen3:8b"]);
        assert!(status.loaded_models.is_empty(), "installed is not loaded");
        mock.set_loaded(&["qwen3:8b"]);
        let status = api.ollama_status().await.unwrap();
        assert_eq!(status.loaded_models, ["qwen3:8b"]);
        assert_eq!(status.unload_times, [kelume_ai::testing::MockOllama::EXPIRES_AT]);

        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        api.set_ollama_url(&format!("127.0.0.1:{port}")).unwrap();
        let status = api.ollama_status().await.unwrap();
        assert_eq!(status.state, OllamaState::Unreachable);
        assert!(status.message.unwrap().contains("Ollama is not running"));
        assert!(status.models.is_empty());
        assert!(status.loaded_models.is_empty());
    }

    #[tokio::test]
    async fn a_conversation_survives_a_restart_and_remembers_the_model() {
        let tmp = tempfile::tempdir().unwrap();
        let conversation_id;
        {
            let (api, _mock) = api_with_mock(&tmp).await;
            let mut events = Vec::new();
            let reply = api
                .send_message(None, "ollama", "qwen3:8b", "Hello there", &[], &[], |e| events.push(e))
                .await
                .unwrap();
            assert_eq!(reply.status, MessageStatus::Complete);
            assert_eq!(reply.content, "Hello from the mock.");
            conversation_id = reply.conversation_id;

            let json: Vec<_> = events.iter().map(|e| serde_json::to_value(e).unwrap()).collect();
            assert_eq!(json[0]["kind"], "started");
            assert_eq!(json[0]["conversation"]["title"], "Hello there");
            assert_eq!(json[0]["reply"]["status"], "streaming");
            assert_eq!(json[1], serde_json::json!({ "kind": "content", "text": "Hello " }));
        }

        let api = api_in(&tmp);
        assert_eq!(api.preferences().unwrap().default_model.as_deref(), Some("qwen3:8b"));
        let list = api.conversations("").unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, conversation_id);
        let messages = api.messages(&conversation_id).unwrap();
        assert_eq!(messages.iter().map(|m| m.role).collect::<Vec<_>>(), [MessageRole::User, MessageRole::Assistant]);

        let renamed = api.rename_conversation(&conversation_id, "Greetings").unwrap();
        assert_eq!(renamed.title, "Greetings");
        assert_eq!(
            api.set_conversation_model(&conversation_id, "ollama", "gemma3:4b").unwrap().model.as_deref(),
            Some("gemma3:4b")
        );
        assert_eq!(api.delete_conversation(&conversation_id).unwrap_err().code, ErrorCode::InvalidInput);
        api.trash_items(ItemKind::Chat, std::slice::from_ref(&conversation_id)).unwrap();
        let asked = api.delete_conversation(&conversation_id).unwrap_err();
        assert_eq!(asked.code, ErrorCode::ApprovalRequired);
        let request = asked.approval.unwrap();
        api.answer_approval(&request.id, ApprovalAnswer::Allow { scope: Scope::Once }).unwrap();
        api.delete_conversation(&conversation_id).unwrap();
        assert_eq!(api.messages(&conversation_id).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(api.delete_conversation(&conversation_id).unwrap_err().code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn chat_errors_have_stable_codes() {
        let tmp = tempfile::tempdir().unwrap();
        let (api, _mock) = api_with_mock(&tmp).await;
        let err = api.send_message(None, "ollama", "qwen3:8b", "   ", &[], &[], |_| {}).await.unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidInput);
        assert_eq!(serde_json::to_value(&err).unwrap()["code"], "invalid_input");
        assert_eq!(api.rename_conversation("missing", "x").unwrap_err().code, ErrorCode::NotFound);
        assert!(!api.stop_reply("missing"));
    }

    fn bump_user_version(path: &std::path::Path, version: u32) {
        // The API crate has no SQLite access of its own; use the sqlite3
        // file format directly: user_version is a big-endian u32 at offset 60.
        let mut bytes = std::fs::read(path).unwrap();
        bytes[60..64].copy_from_slice(&version.to_be_bytes());
        std::fs::write(path, bytes).unwrap();
    }
}
