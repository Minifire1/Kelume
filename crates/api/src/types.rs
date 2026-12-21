use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the Settings screen shows about this installation.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppInfo {
    pub api_version: u32,
    pub app_version: String,
    pub schema_version: u32,
    pub data_dir: String,
    pub logs_dir: String,
    /// The audit chain check made when Kelume started (or last re-checked).
    pub audit_chain: crate::AuditChain,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ThemePreference {
    /// Follow the Windows light/dark setting.
    #[default]
    System,
    Light,
    Dark,
}

impl ThemePreference {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        [Self::System, Self::Light, Self::Dark].into_iter().find(|t| t.as_str() == value)
    }
}

/// When a reply was written, for the Home screen's activity ring (v1.2).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReplyTime {
    /// ISO 8601, UTC.
    pub at: String,
    /// Written by a cloud model.
    pub cloud: bool,
}

/// How much the interface moves (v1.2). `System` follows the Windows
/// "Animation effects" setting; `Full` and `Reduced` override it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum MotionPreference {
    #[default]
    System,
    Full,
    Reduced,
}

impl MotionPreference {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Full => "full",
            Self::Reduced => "reduced",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        [Self::System, Self::Full, Self::Reduced].into_iter().find(|m| m.as_str() == value)
    }
}

/// How long replies should be (v1.1.1). Each length is an instruction to
/// the model and a limit on how much it may write.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ReplyLength {
    /// A few sentences, unless the question needs more.
    Short,
    /// No instruction: the model decides.
    #[default]
    Normal,
    /// Full answers with explanations and examples.
    Long,
}

impl From<kelume_ai::ReplyLength> for ReplyLength {
    fn from(l: kelume_ai::ReplyLength) -> Self {
        match l {
            kelume_ai::ReplyLength::Short => Self::Short,
            kelume_ai::ReplyLength::Normal => Self::Normal,
            kelume_ai::ReplyLength::Long => Self::Long,
        }
    }
}

impl From<ReplyLength> for kelume_ai::ReplyLength {
    fn from(l: ReplyLength) -> Self {
        match l {
            ReplyLength::Short => Self::Short,
            ReplyLength::Normal => Self::Normal,
            ReplyLength::Long => Self::Long,
        }
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Preferences {
    pub theme: ThemePreference,
    /// How much the interface animates (v1.2).
    pub motion: MotionPreference,
    /// Where Kelume looks for Ollama. Always an address on this PC.
    pub ollama_url: String,
    /// The model last used to send a message; new conversations start with it.
    pub default_model: Option<String>,
    /// False until the welcome screen has been closed once (M5).
    pub welcome_done: bool,
    pub reply_length: ReplyLength,
    /// Whether Kelume checks GitHub for a newer release by itself (v1.1.4).
    pub update_check: bool,
    /// The close button hides Kelume to the tray instead of quitting (v1.2.5). Off by default.
    pub close_to_tray: bool,
    /// The version whose "What's new" was last closed; `None` before 1.1.4.
    pub last_seen_version: Option<String>,
    /// Open the "What's new" panel now: this version is newer than the last
    /// one whose notes were closed.
    pub show_whats_new: bool,
    /// Colours picked in Settings > Appearance > Colors (v1.2.1).
    pub colors: CustomColors,
    /// Interface sounds, Settings > Appearance > Sound (v1.2.1).
    pub sound: SoundPreferences,
    /// Settings > Appearance > Text size (v1.2.1).
    pub text_size: crate::TextSize,
    /// Zoom in percent (v1.2.1): Ctrl + mouse wheel, Ctrl + plus/minus, Ctrl+0.
    pub zoom: u16,
    /// The chat that was open when Kelume last closed, if it still exists (v1.2.1).
    pub last_conversation: Option<String>,
    /// Settings > Appearance > Advanced (v1.2.2).
    pub behaviours: Behaviours,
}

/// Small behaviours that can be switched off, kept together under one
/// folded Advanced panel in Settings > Appearance (v1.2.2). All on by default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Behaviours {
    /// While a local model is loaded, its light keeps a slow idle movement instead of coming to rest.
    pub idle_animation: bool,
    /// Each sound varies a little in pitch, brightness and timing every time it plays.
    pub sound_variation: bool,
    /// A small notice when a reply finishes while Chat is not on screen.
    pub reply_notice: bool,
}

impl Default for Behaviours {
    fn default() -> Self {
        Self { idle_animation: true, sound_variation: true, reply_notice: true }
    }
}

/// Interface sounds (v1.2.1). The sounds themselves are made in the window;
/// only whether they play and how loud is stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SoundPreferences {
    pub enabled: bool,
    /// 0 to 100.
    pub volume: u8,
}

impl SoundPreferences {
    pub const MAX_VOLUME: u8 = 100;
}

impl Default for SoundPreferences {
    fn default() -> Self {
        Self { enabled: true, volume: 60 }
    }
}

/// The user's own colours, one set per light/dark mode (v1.2.1). A role
/// left `None` keeps Kelume's own colour for that mode.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CustomColors {
    pub dark: ColorSet,
    pub light: ColorSet,
}

/// One colour per role, each `#rrggbb`. Roles map to the design tokens in
/// `apps/desktop/src/styles/tokens.css`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
#[ts(export)]
pub struct ColorSet {
    /// Buttons, the active item, the local model and the living graphics.
    pub accent: Option<String>,
    /// Headings.
    pub title: Option<String>,
    /// Body text.
    pub text: Option<String>,
    /// Names and emphasis.
    pub text_strong: Option<String>,
    /// Hints, times and other secondary text.
    pub text_muted: Option<String>,
    /// The main working area.
    pub background: Option<String>,
    /// Side bar, top bar and status strip.
    pub frame: Option<String>,
    /// Inputs, menus and selected items.
    pub panel: Option<String>,
    /// Dividing lines.
    pub line: Option<String>,
    /// Cloud models and cost.
    pub cloud: Option<String>,
    /// Errors and dangerous actions.
    pub danger: Option<String>,
}

impl ColorSet {
    fn values_mut(&mut self) -> [&mut Option<String>; 11] {
        [
            &mut self.accent,
            &mut self.title,
            &mut self.text,
            &mut self.text_strong,
            &mut self.text_muted,
            &mut self.background,
            &mut self.frame,
            &mut self.panel,
            &mut self.line,
            &mut self.cloud,
            &mut self.danger,
        ]
    }
}

impl CustomColors {
    /// Checks every colour is `#rrggbb` and stores it in lower case.
    /// Returns the first bad value.
    pub fn normalized(mut self) -> Result<Self, String> {
        for set in [&mut self.dark, &mut self.light] {
            for value in set.values_mut().into_iter().flatten() {
                let ok =
                    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit());
                if !ok {
                    return Err(value.clone());
                }
                *value = value.to_ascii_lowercase();
            }
        }
        Ok(self)
    }
}

/// Whether Ollama answers at the configured address, and what it has installed.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OllamaStatus {
    pub address: String,
    pub state: OllamaState,
    pub version: Option<String>,
    pub models: Vec<ModelInfo>,
    /// Installed models Ollama holds in memory right now (awake). Empty when
    /// none is, or when this Ollama version cannot say.
    pub loaded_models: Vec<String>,
    /// When Ollama will unload each loaded model if nothing uses it, as
    /// Ollama writes the time (RFC 3339). The interface looks again just
    /// after the earliest, so "in memory" does not go stale (v1.2.5).
    pub unload_times: Vec<String>,
    /// What went wrong, written for the user, when `state` is not `ready`.
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OllamaState {
    Ready,
    /// Nothing answers at the address: Ollama is not running.
    Unreachable,
    /// Something answered, but not as expected.
    Error,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ModelInfo {
    pub name: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub parameter_size: Option<String>,
    pub quantization: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Conversation {
    pub id: String,
    pub title: String,
    /// `ollama` (on this PC) or `anthropic` (cloud).
    pub provider: String,
    pub model: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// When it was moved to the trash; left out if it is not there.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub trashed_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum MessageRole {
    User,
    Assistant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum MessageStatus {
    Complete,
    Streaming,
    Stopped,
    Failed,
    Interrupted,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Message {
    pub id: String,
    pub conversation_id: String,
    pub role: MessageRole,
    pub content: String,
    /// Reasoning from a thinking model, kept apart from the answer.
    pub thinking: Option<String>,
    /// The model that wrote a reply.
    pub model: Option<String>,
    /// The provider that wrote a reply: `ollama` or `anthropic`.
    pub provider: Option<String>,
    /// Why the router sent the reply where it did, in one line, such as
    /// "Local: qwen3:8b, chosen for this conversation".
    pub route_reason: Option<String>,
    /// What a cloud reply used and cost.
    pub usage: Option<MessageUsage>,
    /// Notes attached to a user's message, as they were when it was sent.
    pub attachments: Vec<MessageAttachment>,
    pub status: MessageStatus,
    /// Why a reply failed, as a stable code: `ollama_unreachable`,
    /// `model_not_found`, `ollama_error`, `ollama_stalled`, `interrupted`,
    /// `not_ollama`, `not_local`, or for cloud models `no_key`,
    /// `credential_error`, `unknown_model`, `cloud_unreachable`, `cloud_auth`,
    /// `cloud_forbidden`, `cloud_rate_limited`, `cloud_overloaded`,
    /// `cloud_rejected`, `cloud_error`, `cloud_stalled`, `cloud_refused` or
    /// `payload_mismatch`.
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    #[ts(type = "number | null")]
    pub eval_count: Option<u64>,
    #[ts(type = "number | null")]
    pub eval_duration_ms: Option<u64>,
    /// The reply stopped at its length limit, so it can be continued.
    pub cut_off: bool,
    pub created_at: String,
}

/// What went with a message: a note, which the model received as it was at
/// `revision` (the note itself may have changed or gone since), or an
/// excerpt of another chat found by searching (`kind` `chat`; `note_id` is
/// that conversation's id and `revision` is 0).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MessageAttachment {
    pub kind: AttachmentKind,
    pub note_id: String,
    pub title: String,
    #[ts(type = "number")]
    pub revision: i64,
    /// Length of the text sent, in characters.
    pub chars: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum AttachmentKind {
    Note,
    Chat,
}

/// Tokens and cost of one cloud reply (all its requests, when it was
/// continued).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MessageUsage {
    /// Prompt tokens, cached ones included.
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
    /// Billionths of a US dollar.
    #[ts(type = "number")]
    pub cost_nano_usd: i64,
    /// True when the reply was cut off and the count is Kelume's estimate.
    pub estimated: bool,
}

impl Message {
    /// Adds what the message's cloud requests used, from the conversation's
    /// usage rows. A continued reply has one row per request.
    pub(crate) fn with_usage(mut self, rows: &[kelume_store::UsageRow]) -> Self {
        self.usage = rows.iter().filter(|u| u.message_id.as_deref() == Some(self.id.as_str())).fold(None, |sum, u| {
            let sum =
                sum.unwrap_or(MessageUsage { input_tokens: 0, output_tokens: 0, cost_nano_usd: 0, estimated: false });
            Some(MessageUsage {
                input_tokens: sum.input_tokens + u.input_tokens + u.cache_read_tokens + u.cache_write_tokens,
                output_tokens: sum.output_tokens + u.output_tokens,
                cost_nano_usd: sum.cost_nano_usd + u.cost_nano_usd,
                estimated: sum.estimated || u.estimated,
            })
        });
        self
    }
}

/// Progress of a reply, sent over the channel given to `send_message`,
/// `retry_reply`, `edit_message` and `continue_reply`. The command's return
/// value is the final message.
// One `Started` per reply; boxing it would only add an allocation.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ChatEvent {
    /// The user's message is saved and the reply has begun. When a reply is
    /// continued, `reply` is that reply with the text it already has.
    Started {
        conversation: Conversation,
        user: Option<Message>,
        reply: Message,
    },
    Thinking {
        text: String,
    },
    Content {
        text: String,
    },
}

impl From<kelume_store::ConversationRow> for Conversation {
    fn from(row: kelume_store::ConversationRow) -> Self {
        Self {
            id: row.id,
            title: row.title,
            provider: row.provider,
            model: row.model,
            created_at: row.created_at,
            updated_at: row.updated_at,
            trashed_at: row.trashed_at_ms.map(kelume_security::iso_utc),
        }
    }
}

impl From<kelume_store::MessageRow> for Message {
    fn from(row: kelume_store::MessageRow) -> Self {
        use kelume_store::{MessageRole as R, MessageStatus as S};
        Self {
            id: row.id,
            conversation_id: row.conversation_id,
            role: match row.role {
                R::User => MessageRole::User,
                R::Assistant => MessageRole::Assistant,
            },
            content: row.content,
            thinking: row.thinking,
            model: row.model,
            provider: row.provider,
            route_reason: row.route_reason,
            usage: None,
            attachments: row
                .attachments
                .into_iter()
                .map(|a| MessageAttachment {
                    kind: match a.kind {
                        kelume_store::AttachmentKind::Note => AttachmentKind::Note,
                        kelume_store::AttachmentKind::Chat => AttachmentKind::Chat,
                    },
                    chars: a.body.chars().count() as u32,
                    note_id: a.note_id,
                    title: a.title,
                    revision: a.revision,
                })
                .collect(),
            status: match row.status {
                S::Complete => MessageStatus::Complete,
                S::Streaming => MessageStatus::Streaming,
                S::Stopped => MessageStatus::Stopped,
                S::Failed => MessageStatus::Failed,
                S::Interrupted => MessageStatus::Interrupted,
            },
            error_code: row.error_code,
            error_message: row.error_message,
            eval_count: row.eval_count,
            eval_duration_ms: row.eval_duration_ms,
            cut_off: row.cut_off,
            created_at: row.created_at,
        }
    }
}

impl From<kelume_ai::ModelInfo> for ModelInfo {
    fn from(m: kelume_ai::ModelInfo) -> Self {
        Self { name: m.name, size_bytes: m.size_bytes, parameter_size: m.parameter_size, quantization: m.quantization }
    }
}

impl From<kelume_chat::Update> for ChatEvent {
    fn from(update: kelume_chat::Update) -> Self {
        match update {
            kelume_chat::Update::Started { conversation, user, reply } => {
                Self::Started { conversation: conversation.into(), user: user.map(Into::into), reply: reply.into() }
            }
            kelume_chat::Update::Thinking(text) => Self::Thinking { text },
            kelume_chat::Update::Content(text) => Self::Content { text },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_round_trips_through_its_stored_form() {
        for t in [ThemePreference::System, ThemePreference::Light, ThemePreference::Dark] {
            assert_eq!(ThemePreference::parse(t.as_str()), Some(t));
            assert_eq!(serde_json::to_value(t).unwrap(), t.as_str());
        }
        assert_eq!(ThemePreference::parse("purple"), None);
        for m in [MotionPreference::System, MotionPreference::Full, MotionPreference::Reduced] {
            assert_eq!(MotionPreference::parse(m.as_str()), Some(m));
        }
        assert_eq!(MotionPreference::parse("wobbly"), None);
    }
}
