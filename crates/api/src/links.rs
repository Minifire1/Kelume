//! `[[wikilinks]]` between notes (v1.4.0): what links to a note, and links
//! that follow a note when its title changes.

use kelume_security::{Action, Request, Subject as Actor};
use serde::Serialize;
use ts_rs::TS;

use crate::{Api, ApiError, NoteSummary};

/// Another note that links to a note.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Backlink {
    pub note: NoteSummary,
    /// How many links it has to the note.
    pub links: u32,
    /// Plain text around the first few of them.
    pub mentions: Vec<String>,
}

/// A note this one links to, by the title written in the link.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OutgoingLink {
    pub title: String,
    /// Null if there is no such note, or it is in the trash.
    pub note: Option<NoteSummary>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NoteLinks {
    /// The notes that link to it, the most recently changed first.
    pub linked_from: Vec<Backlink>,
    /// The notes it links to, in order, each once.
    pub links_to: Vec<OutgoingLink>,
}

/// What happened to the links to a renamed note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Relinked {
    /// How many notes had their links changed.
    pub notes: u32,
    /// Some links keep the old title: an older note already has the new
    /// one, or it holds characters a link cannot (`|`, `[[` or `]]`).
    pub left_behind: bool,
    /// The renamed note links to itself. Its open editor should give those
    /// links the new title.
    pub own_links: bool,
}

impl Api {
    pub fn note_links(&self, note_id: &str) -> Result<NoteLinks, ApiError> {
        let links = self.notes.links(note_id)?;
        Ok(NoteLinks {
            linked_from: links
                .linked_from
                .into_iter()
                .map(|b| Backlink { note: b.note.into(), links: b.links, mentions: b.mentions })
                .collect(),
            links_to: links
                .links_to
                .into_iter()
                .map(|l| OutgoingLink { title: l.title, note: l.note.map(Into::into) })
                .collect(),
        })
    }

    /// Gives links to a note its present title, after it was renamed from
    /// `old_title`. The editor calls this once the user is done with the
    /// title, not on every save while they type. The note's own links to
    /// itself are left to the editor, which has them open.
    pub fn relink_note(&self, note_id: &str, old_title: &str) -> Result<Relinked, ApiError> {
        self.notes.live_note(note_id)?;
        self.relink(&[(note_id.to_owned(), old_title.to_owned())], Some(note_id))
    }

    /// One audit row for each note whose text changes.
    pub(crate) fn relink(&self, renamed: &[(String, String)], except: Option<&str>) -> Result<Relinked, ApiError> {
        let plan = self.notes.plan_relink(renamed, except)?;
        for (note, body) in &plan.changes {
            let permit = self.security.authorize(Request::new(Actor::User, Action::NoteWrite, note.id.as_str()))?;
            self.notes.write_relink(&permit, note, body)?;
        }
        tracing::info!(notes = plan.changes.len(), left_behind = plan.left_behind, "links followed a new title");
        Ok(Relinked { notes: plan.changes.len() as u32, left_behind: plan.left_behind, own_links: plan.own_links })
    }
}
