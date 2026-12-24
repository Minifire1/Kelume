//! The trash for chats and the work done on many items at once (v1.3.2).
//!
//! Chats now go to a trash like notes do, and both trashes clear
//! themselves: an item is deleted for good 30 days after it went in. The
//! 30 days count from when this rule arrived at the earliest
//! (`trash.expires_from_ms`, written by schema 10), so nothing already in
//! the notes trash disappears on the first start of this version.
//!
//! Moving to the trash and back never asks, because nothing is lost.
//! Deleting for good and exporting ask once for the whole selection.

use std::collections::HashSet;

use kelume_knowledge::file_stem;
use kelume_security::{Action, Permit, Request, Subject as Actor, iso_utc};
use serde::Serialize;
use ts_rs::TS;

use crate::export::transcript;
use crate::notes::{NOTES_EXPORT_RESOURCE, create_new_dir};
use crate::{Api, ApiError, Conversation, ErrorCode, ItemKind, create_new_file};

/// How long an item stays in the trash before it is deleted for good.
pub const TRASH_DAYS: u32 = 30;
/// The most items one selection command takes.
pub const MAX_SELECTION: usize = 1000;
/// The resource a `conversation.delete`, `note.delete` or `data.export`
/// permit names when it covers several items picked together.
pub const SELECTION_RESOURCE: &str = "selection";
/// The resource of a `data.export` permit for conversations.
pub const CONVERSATIONS_EXPORT_RESOURCE: &str = "conversations";
/// The resource of a `conversation.delete` or `trash.expire` permit for
/// the whole trash.
pub const TRASH_RESOURCE: &str = kelume_knowledge::TRASH_RESOURCE;

const EXPIRES_FROM_KEY: &str = "trash.expires_from_ms";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// How the trash keeps things, for the line each trash shows.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TrashRetention {
    /// Items are deleted for good this many days after they went in.
    pub days: u32,
    /// The days count from this moment at the earliest (when this version
    /// first started), so read an item's last day as
    /// `max(trashedAt, countsFrom) + days`.
    pub counts_from: String,
}

/// Files written for a selection.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SelectionExport {
    /// The folder holding the files, or the one file of a single chat.
    pub path: String,
    pub items: u32,
}

/// The ids once each, in the order given, refusing an empty or huge list.
pub(crate) fn unique(ids: &[String]) -> Result<Vec<String>, ApiError> {
    if ids.is_empty() {
        return Err(ApiError::new(ErrorCode::InvalidInput, "Pick at least one item."));
    }
    if ids.len() > MAX_SELECTION {
        return Err(ApiError::new(ErrorCode::InvalidInput, format!("Pick at most {MAX_SELECTION} items at once.")));
    }
    let mut seen = HashSet::new();
    Ok(ids.iter().filter(|id| seen.insert(id.as_str())).cloned().collect())
}

fn plural(n: usize, one: &str, many: &str) -> String {
    if n == 1 { format!("1 {one}") } else { format!("{n} {many}") }
}

impl Api {
    pub fn trash_retention(&self) -> Result<TrashRetention, ApiError> {
        Ok(TrashRetention { days: TRASH_DAYS, counts_from: iso_utc(self.expires_from()?) })
    }

    /// Conversations in the trash, most recently trashed first. Clears out
    /// what has been there for 30 days first.
    pub fn trashed_conversations(&self) -> Result<Vec<Conversation>, ApiError> {
        self.expire_trash()?;
        Ok(self.chat.trash()?.into_iter().map(Into::into).collect())
    }

    /// Moves chats or notes to the trash. A reply being written in a chat
    /// is stopped. Items already there are left as they are. Returns how
    /// many were moved.
    pub fn trash_items(&self, kind: ItemKind, ids: &[String]) -> Result<u32, ApiError> {
        let ids = unique(ids)?;
        let mut moved = 0;
        for id in &ids {
            match kind {
                ItemKind::Chat => {
                    if self.chat.conversation(id)?.trashed_at_ms.is_some() {
                        continue;
                    }
                    let permit = self.security.authorize(Request::new(Actor::User, Action::ConversationTrash, id))?;
                    self.chat.move_to_trash(&permit, id)?;
                }
                ItemKind::Note => {
                    if self.notes.note(id)?.trashed_at_ms.is_some() {
                        continue;
                    }
                    let permit = self.security.authorize(Request::new(Actor::User, Action::NoteWrite, id))?;
                    self.notes.move_to_trash(&permit, id)?;
                }
            }
            moved += 1;
        }
        Ok(moved)
    }

    /// Takes chats or notes out of the trash (the undo for
    /// [`Api::trash_items`]). Items not in the trash are left as they are.
    /// Returns how many came back.
    pub fn restore_items(&self, kind: ItemKind, ids: &[String]) -> Result<u32, ApiError> {
        let ids = unique(ids)?;
        let mut restored = 0;
        for id in &ids {
            match kind {
                ItemKind::Chat => {
                    if self.chat.conversation(id)?.trashed_at_ms.is_none() {
                        continue;
                    }
                    let permit = self.security.authorize(Request::new(Actor::User, Action::ConversationTrash, id))?;
                    self.chat.restore_from_trash(&permit, id)?;
                }
                ItemKind::Note => {
                    if self.notes.note(id)?.trashed_at_ms.is_none() {
                        continue;
                    }
                    let permit = self.security.authorize(Request::new(Actor::User, Action::NoteWrite, id))?;
                    self.notes.restore_from_trash(&permit, id)?;
                }
            }
            restored += 1;
        }
        Ok(restored)
    }

    /// Deletes chats or notes in the trash for good. Sensitive: one
    /// approval covers the whole selection. Every item must be in the
    /// trash, or nothing is deleted. Returns how many were deleted.
    pub fn delete_items(&self, kind: ItemKind, ids: &[String]) -> Result<u32, ApiError> {
        let ids = unique(ids)?;
        let (action, title) = match kind {
            ItemKind::Chat => (Action::ConversationDelete, plural(ids.len(), "conversation", "conversations")),
            ItemKind::Note => (Action::NoteDelete, plural(ids.len(), "note", "notes")),
        };
        // Refuse before asking, so the prompt never names items that are
        // not in the trash.
        for id in &ids {
            let trashed = match kind {
                ItemKind::Chat => self.chat.conversation(id)?.trashed_at_ms.is_some(),
                ItemKind::Note => self.notes.note(id)?.trashed_at_ms.is_some(),
            };
            if !trashed {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    "Only items in the trash can be deleted for good. Move them to the trash first.",
                ));
            }
        }
        let what = match kind {
            ItemKind::Chat => "and all their messages",
            ItemKind::Note => "and their whole history",
        };
        let permit = self.security.authorize(
            Request::new(Actor::User, action, SELECTION_RESOURCE)
                .summary(format!("Delete {title} from the trash {what} for good. This cannot be undone.")),
        )?;
        match kind {
            ItemKind::Chat => Ok(self.chat.delete_batch(&permit, SELECTION_RESOURCE, &ids)?),
            ItemKind::Note => Ok(self.notes.delete_batch(&permit, SELECTION_RESOURCE, &ids)?),
        }
    }

    /// Deletes every conversation in the trash for good. Sensitive.
    /// Returns how many were deleted.
    pub fn empty_chat_trash(&self) -> Result<u32, ApiError> {
        let ids: Vec<String> = self.chat.trash()?.into_iter().map(|c| c.id).collect();
        if ids.is_empty() {
            return Ok(0);
        }
        let permit = self.security.authorize(
            Request::new(Actor::User, Action::ConversationDelete, TRASH_RESOURCE).summary(format!(
                "Delete the {} in the trash and all their messages for good. This cannot be undone.",
                plural(ids.len(), "conversation", "conversations")
            )),
        )?;
        Ok(self.chat.delete_batch(&permit, TRASH_RESOURCE, &ids)?)
    }

    /// Deletes chats and notes that have been in the trash for 30 days.
    /// Runs when Kelume starts and whenever a trash is listed. Returns how
    /// many items went.
    pub fn expire_trash(&self) -> Result<u32, ApiError> {
        self.expire_trash_at(self.security.now_ms())
    }

    /// [`Api::expire_trash`] as if it were `now_ms`; for tests.
    #[doc(hidden)]
    pub fn expire_trash_at(&self, now_ms: i64) -> Result<u32, ApiError> {
        let cutoff = now_ms - i64::from(TRASH_DAYS) * DAY_MS;
        if self.expires_from()? >= cutoff {
            return Ok(0);
        }
        let chats = self.store.conversations_trashed_before(cutoff)?;
        let notes = self.store.notes_trashed_before(cutoff)?;
        if chats.is_empty() && notes.is_empty() {
            return Ok(0);
        }
        let permit: Permit = self.security.authorize(
            Request::new(Actor::User, Action::TrashExpire, TRASH_RESOURCE).summary(format!(
                "Delete {} and {} that have been in the trash for {TRASH_DAYS} days.",
                plural(chats.len(), "conversation", "conversations"),
                plural(notes.len(), "note", "notes")
            )),
        )?;
        let mut deleted = 0;
        if !chats.is_empty() {
            deleted += self.chat.delete_batch(&permit, TRASH_RESOURCE, &chats)?;
        }
        if !notes.is_empty() {
            deleted += self.notes.delete_batch(&permit, TRASH_RESOURCE, &notes)?;
        }
        tracing::info!(chats = chats.len(), notes = notes.len(), "trash cleared after {TRASH_DAYS} days");
        Ok(deleted)
    }

    /// Writes the picked chats (as Markdown transcripts) or notes (as
    /// `.md` files) into a new folder in the data folder's `exports`
    /// folder; a single chat becomes one file there. Sensitive: one approval covers the selection. Items in the
    /// trash are refused.
    pub fn export_items(&self, kind: ItemKind, ids: &[String]) -> Result<SelectionExport, ApiError> {
        let ids = unique(ids)?;
        let exports = self.data_dir.exports_dir();
        let stamp = iso_utc(self.security.now_ms()).replace([':', '.'], "-");
        match kind {
            ItemKind::Chat => {
                let mut conversations = Vec::with_capacity(ids.len());
                for id in &ids {
                    let c = self.chat.conversation(id)?;
                    if c.trashed_at_ms.is_some() {
                        return Err(kelume_chat::ChatError::InTrash.into());
                    }
                    conversations.push(c);
                }
                self.security.authorize(
                    Request::new(Actor::User, Action::DataExport, CONVERSATIONS_EXPORT_RESOURCE).summary(format!(
                        "Save {} as Markdown in Kelume's data folder.",
                        plural(ids.len(), "conversation", "conversations")
                    )),
                )?;
                std::fs::create_dir_all(&exports).map_err(crate::notes::io_error)?;
                let single = conversations.len() == 1;
                let root = if single { exports } else { create_new_dir(&exports, &format!("chats-{stamp}"))? };
                let mut written = root.clone();
                for c in &conversations {
                    let messages = self.chat.messages(&c.id)?;
                    let day = c.created_at.get(..10).unwrap_or("undated");
                    let (path, mut file) = create_new_file(&root, &file_stem(&format!("{day} {}", c.title)), "md")?;
                    std::io::Write::write_all(&mut file, transcript(c, &messages).as_bytes())
                        .map_err(crate::notes::io_error)?;
                    if single {
                        written = path;
                    }
                }
                tracing::info!(conversations = conversations.len(), "conversations exported");
                Ok(SelectionExport { path: written.display().to_string(), items: conversations.len() as u32 })
            }
            ItemKind::Note => {
                let mut notes = Vec::with_capacity(ids.len());
                for id in &ids {
                    notes.push(self.notes.live_note(id)?);
                }
                self.security.authorize(
                    Request::new(Actor::User, Action::DataExport, NOTES_EXPORT_RESOURCE).summary(format!(
                        "Save {} as Markdown files in a new folder in Kelume's data folder.",
                        plural(ids.len(), "note", "notes")
                    )),
                )?;
                std::fs::create_dir_all(&exports).map_err(crate::notes::io_error)?;
                let root = create_new_dir(&exports, &format!("notes-{stamp}"))?;
                for note in &notes {
                    self.write_note(&root, note)?;
                }
                tracing::info!(notes = notes.len(), "notes exported");
                Ok(SelectionExport { path: root.display().to_string(), items: notes.len() as u32 })
            }
        }
    }

    /// When the 30 days started counting, at the earliest. Missing only on
    /// a database the migration did not write it into; then it is now.
    fn expires_from(&self) -> Result<i64, ApiError> {
        if let Some(ms) = self.store.get_setting(EXPIRES_FROM_KEY)?.and_then(|v| v.parse().ok()) {
            return Ok(ms);
        }
        let now = self.security.now_ms();
        self.store.set_setting(EXPIRES_FROM_KEY, &now.to_string())?;
        Ok(now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selections_are_deduplicated_in_order_and_bounded() {
        let ids = |v: &[&str]| v.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(unique(&ids(&["b", "a", "b"])).unwrap(), ids(&["b", "a"]));
        assert_eq!(unique(&[]).unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(unique(&vec!["x".to_owned(); MAX_SELECTION + 1]).unwrap_err().code, ErrorCode::InvalidInput);
    }
}
