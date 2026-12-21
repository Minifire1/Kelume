//! How the window looks and where it was left (v1.2.1): text size, zoom,
//! window size and place, and the last open chat. Since v1.3.3 also how
//! each list was last sorted and filtered.
//!
//! Text size is a setting the user picks in Settings, so it goes through
//! `write_setting` and the audit log like every other setting. Zoom, the
//! window's place and the last open chat are *view state*: they change many
//! times a minute (a mouse wheel, dragging the window, clicking through
//! chats), carry no user content and grant nothing, so they are written to
//! fixed keys without an audit row, the same way a conversation's title is.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Api, ApiError, ErrorCode, Preferences};

pub(crate) const TEXT_SIZE_KEY: &str = "ui.text_size";
const ZOOM_KEY: &str = "view.zoom";
const WINDOW_KEY: &str = "view.window";
const LAST_CONVERSATION_KEY: &str = "view.last_conversation";

/// The most a list's saved view may take, as JSON.
pub const MAX_LIST_VIEW_BYTES: usize = 8 * 1024;

/// A list that remembers its own sort, filter and folded groups (v1.3.3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ListName {
    Chats,
    Notes,
}

impl ListName {
    fn key(self) -> &'static str {
        match self {
            Self::Chats => "view.list.chats",
            Self::Notes => "view.list.notes",
        }
    }
}

/// How big the interface text is (v1.2.1). Scales every font size and the
/// spacing tied to it; zoom scales everything, pictures included.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum TextSize {
    Small,
    #[default]
    Default,
    Large,
    Larger,
}

impl TextSize {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Small => "small",
            Self::Default => "default",
            Self::Large => "large",
            Self::Larger => "larger",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        [Self::Small, Self::Default, Self::Large, Self::Larger].into_iter().find(|t| t.as_str() == value)
    }
}

/// Zoom levels, in percent, that Ctrl + mouse wheel and Ctrl + plus/minus
/// step through. Any whole percentage in between is accepted too.
pub const ZOOM_STEPS: [u16; 11] = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
pub const ZOOM_MIN: u16 = ZOOM_STEPS[0];
pub const ZOOM_MAX: u16 = ZOOM_STEPS[ZOOM_STEPS.len() - 1];
pub const ZOOM_DEFAULT: u16 = 100;

/// Where the main window was when Kelume last closed, in physical pixels.
/// Whether that place is still on a screen is for the shell to decide,
/// since only it knows the monitors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowPlace {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl WindowPlace {
    /// Generous bounds: anything outside them is a corrupt value, not a screen.
    const MAX_SIDE: u32 = 32_768;
    const MAX_OFFSET: i32 = 100_000;

    fn is_sane(&self) -> bool {
        (1..=Self::MAX_SIDE).contains(&self.width)
            && (1..=Self::MAX_SIDE).contains(&self.height)
            && self.x.abs() <= Self::MAX_OFFSET
            && self.y.abs() <= Self::MAX_OFFSET
    }
}

impl Api {
    pub(crate) fn stored_text_size(&self) -> Result<TextSize, ApiError> {
        Ok(match self.store.get_setting(TEXT_SIZE_KEY)? {
            None => TextSize::default(),
            Some(raw) => TextSize::parse(&raw).unwrap_or_else(|| {
                tracing::warn!(value = %raw, "unknown stored text size, using the default");
                TextSize::default()
            }),
        })
    }

    pub fn set_text_size(&self, size: TextSize) -> Result<Preferences, ApiError> {
        self.write_setting(TEXT_SIZE_KEY, size.as_str())?;
        tracing::info!(size = size.as_str(), "text size saved");
        self.preferences()
    }

    /// The saved zoom in percent; 100 when none was saved or it is unreadable.
    pub fn zoom(&self) -> Result<u16, ApiError> {
        Ok(self
            .store
            .get_setting(ZOOM_KEY)?
            .and_then(|raw| raw.parse::<u16>().ok())
            .filter(|z| (ZOOM_MIN..=ZOOM_MAX).contains(z))
            .unwrap_or(ZOOM_DEFAULT))
    }

    /// Saves the zoom (view state, not audited). The shell applies it to the
    /// window; this only remembers it.
    pub fn set_zoom(&self, percent: u16) -> Result<u16, ApiError> {
        if !(ZOOM_MIN..=ZOOM_MAX).contains(&percent) {
            return Err(ApiError::new(
                ErrorCode::InvalidInput,
                format!("Zoom must be between {ZOOM_MIN}% and {ZOOM_MAX}%."),
            ));
        }
        if self.zoom()? != percent {
            self.store.set_setting(ZOOM_KEY, &percent.to_string())?;
            tracing::debug!(percent, "zoom saved");
        }
        Ok(percent)
    }

    /// Where the window was left, if that was saved and is readable.
    pub fn window_place(&self) -> Result<Option<WindowPlace>, ApiError> {
        Ok(self
            .store
            .get_setting(WINDOW_KEY)?
            .and_then(|raw| serde_json::from_str::<WindowPlace>(&raw).ok())
            .filter(WindowPlace::is_sane))
    }

    /// Remembers where the window is (view state, not audited). Called by the
    /// shell, never by the webview.
    pub fn save_window_place(&self, place: WindowPlace) -> Result<(), ApiError> {
        if !place.is_sane() {
            return Err(ApiError::new(ErrorCode::InvalidInput, "That window size or position is not possible."));
        }
        let json = serde_json::to_string(&place).expect("window place serializes");
        self.store.set_setting(WINDOW_KEY, &json)?;
        tracing::debug!(?place, "window place saved");
        Ok(())
    }

    /// The chat that was open last, if it still exists.
    pub(crate) fn last_conversation(&self) -> Result<Option<String>, ApiError> {
        let Some(id) = self.store.get_setting(LAST_CONVERSATION_KEY)? else {
            return Ok(None);
        };
        if id.is_empty() {
            return Ok(None);
        }
        // A chat in the trash is not reopened.
        Ok(self.store.conversation(&id)?.filter(|c| c.trashed_at_ms.is_none()).map(|_| id))
    }

    /// Remembers which chat is open (`None`: a new, unsaved one), so Chat
    /// reopens it next time. View state, not audited. Only an existing
    /// conversation's id is accepted.
    pub fn set_last_conversation(&self, id: Option<&str>) -> Result<(), ApiError> {
        let value = match id {
            None => "",
            Some(id) => {
                if self.store.conversation(id)?.is_none_or(|c| c.trashed_at_ms.is_some()) {
                    return Err(ApiError::new(ErrorCode::NotFound, "That conversation no longer exists."));
                }
                id
            }
        };
        if self.store.get_setting(LAST_CONVERSATION_KEY)?.as_deref() != Some(value) {
            self.store.set_setting(LAST_CONVERSATION_KEY, value)?;
        }
        Ok(())
    }
}

impl Api {
    /// How the list was last sorted and filtered, as the JSON object the UI
    /// saved, or `None`. The UI checks each field, so a value from another
    /// version is read as far as it makes sense.
    pub fn list_view(&self, list: ListName) -> Result<Option<String>, ApiError> {
        Ok(self
            .store
            .get_setting(list.key())?
            .filter(|raw| serde_json::from_str::<serde_json::Value>(raw).is_ok_and(|v| v.is_object())))
    }

    /// Remembers how the list is sorted and filtered (view state, not
    /// audited, like the zoom). Must be a JSON object of at most
    /// [`MAX_LIST_VIEW_BYTES`].
    pub fn set_list_view(&self, list: ListName, state: &str) -> Result<(), ApiError> {
        if state.len() > MAX_LIST_VIEW_BYTES {
            return Err(ApiError::new(ErrorCode::InvalidInput, "That list view is too large to save."));
        }
        if !serde_json::from_str::<serde_json::Value>(state).is_ok_and(|v| v.is_object()) {
            return Err(ApiError::new(ErrorCode::InvalidInput, "A list view must be a JSON object."));
        }
        if self.store.get_setting(list.key())?.as_deref() != Some(state) {
            self.store.set_setting(list.key(), state)?;
        }
        Ok(())
    }
}
