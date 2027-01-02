//! One chat or note to print or save as a PDF (v1.4.3). The webview lays it
//! out and Windows' print window saves the PDF, so the file goes where the
//! user picks. Asks first, like every export.

use chrono::{DateTime, Local};
use kelume_security::{Action, Request, Subject as Actor};
use serde::Serialize;
use ts_rs::TS;

use crate::export::transcript_with;
use crate::notes::NOTES_EXPORT_RESOURCE;
use crate::organize::ItemKind;
use crate::trash::CONVERSATIONS_EXPORT_RESOURCE;
use crate::{Api, ApiError};

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Printable {
    pub title: String,
    /// Markdown, without the title.
    pub body: String,
}

impl Api {
    pub fn printable(&self, kind: ItemKind, id: &str) -> Result<Printable, ApiError> {
        let (what, resource, page) = match kind {
            ItemKind::Note => {
                let note = self.notes.live_note(id)?;
                ("note", NOTES_EXPORT_RESOURCE, Printable { title: note.title, body: note.body })
            }
            ItemKind::Chat => {
                let chat = self.chat.conversation(id)?;
                if chat.trashed_at_ms.is_some() {
                    return Err(kelume_chat::ChatError::InTrash.into());
                }
                let text = transcript_with(&chat, &self.chat.messages(id)?, local_time);
                let body = text.split_once("\n\n").map_or("", |(_, body)| body).to_owned();
                ("chat", CONVERSATIONS_EXPORT_RESOURCE, Printable { title: chat.title, body })
            }
        };
        self.security.authorize(Request::new(Actor::User, Action::DataExport, resource).summary(format!(
            "Print the {what} \u{201c}{}\u{201d}, or save it as a PDF where you choose.",
            page.title
        )))?;
        tracing::info!(what, "opened for printing");
        Ok(page)
    }
}

/// "24 Dec 2026 14:02", in this PC's time zone.
fn local_time(iso: &str) -> String {
    DateTime::parse_from_rfc3339(iso)
        .map_or_else(|_| iso.to_owned(), |t| t.with_timezone(&Local).format("%-d %b %Y %H:%M").to_string())
}
