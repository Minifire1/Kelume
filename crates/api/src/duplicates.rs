//! Near-identical notes and merging them (v1.3.5). Everything is worked out
//! on this PC, with no model.
//!
//! Merging never asks, because nothing is lost: the kept note's earlier text
//! stays in its history, and the other notes go to the trash for 30 days.

use kelume_knowledge::{MergePlan, percent_alike, snippet};
use kelume_security::{Action, Request, Subject as Actor};
use kelume_store::{NoteRow, NoteSummaryRow};
use serde::Serialize;
use ts_rs::TS;

use crate::organize::MAX_TAGS_PER_ITEM;
use crate::{Api, ApiError, ErrorCode, ItemKind, Note, NoteSummary};

/// One note of a group of near-identical ones.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DuplicateNote {
    pub note: NoteSummary,
    /// The start of its text, as plain text.
    pub snippet: String,
    pub words: u32,
    /// How alike its text is to the first note of the group, in percent;
    /// 100 only if the texts are the same.
    pub alike: u32,
}

/// Notes with near-identical text, the most recently changed first.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DuplicateGroup {
    pub notes: Vec<DuplicateNote>,
}

/// What merging would add to the kept note from one of the others.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MergeAddition {
    pub note_id: String,
    pub title: String,
    /// Markdown the kept note does not have yet; null if there is none.
    pub text: Option<String>,
}

/// A finished merge, with what it takes to undo it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MergedNotes {
    pub note: Note,
    /// The kept note's version from before the merge; null if its text did
    /// not change.
    pub previous_version_id: Option<String>,
    /// The notes moved to the trash.
    pub trashed: Vec<String>,
    /// Tags the kept note took over from the others.
    pub added_tags: Vec<String>,
}

fn to_summary(note: &NoteRow) -> NoteSummary {
    NoteSummaryRow {
        id: note.id.clone(),
        folder_id: note.folder_id.clone(),
        title: note.title.clone(),
        revision: note.revision,
        created_at_ms: note.created_at_ms,
        updated_at_ms: note.updated_at_ms,
        trashed_at_ms: note.trashed_at_ms,
    }
    .into()
}

impl Api {
    /// Groups of near-identical notes (not in the trash). Notes with no
    /// text are left out.
    pub fn duplicate_notes(&self) -> Result<Vec<DuplicateGroup>, ApiError> {
        let groups = self.notes.duplicates()?;
        tracing::info!(groups = groups.len(), "looked for duplicate notes");
        Ok(groups
            .into_iter()
            .map(|group| DuplicateGroup {
                notes: group
                    .iter()
                    .map(|n| DuplicateNote {
                        note: to_summary(n),
                        snippet: snippet(&n.body, ""),
                        words: n.body.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)).count()
                            as u32,
                        alike: percent_alike(&group[0].body, &n.body),
                    })
                    .collect(),
            })
            .collect())
    }

    /// What merging the other notes into `keep_id` would add to it. Writes
    /// nothing.
    pub fn preview_merge(&self, keep_id: &str, other_ids: &[String]) -> Result<Vec<MergeAddition>, ApiError> {
        let plan = self.merge_plan(keep_id, other_ids)?;
        Ok(plan
            .additions
            .into_iter()
            .map(|a| MergeAddition { note_id: a.note_id, title: a.title, text: a.text })
            .collect())
    }

    /// Merges the other notes into `keep_id`: what only they say is added at
    /// its end, it takes their tags (up to the limit for one note), and they
    /// go to the trash. Its title, folder, pin and color stay.
    pub fn merge_notes(&self, keep_id: &str, other_ids: &[String]) -> Result<MergedNotes, ApiError> {
        let plan = self.merge_plan(keep_id, other_ids)?;
        let permit = self.security.authorize(Request::new(Actor::User, Action::NoteWrite, keep_id))?;
        let before = self.notes.history(keep_id)?.into_iter().next().map(|v| v.id);
        let note = self.notes.write_merge(&permit, &plan)?;
        let changed = note.revision != plan.kept.revision;

        let mut tags = self.store.label(ItemKind::Note.into(), keep_id)?.tags;
        let mut added_tags = Vec::new();
        for other in &plan.additions {
            for tag in self.store.label(ItemKind::Note.into(), &other.note_id)?.tags {
                if tags.len() < MAX_TAGS_PER_ITEM && !tags.contains(&tag) {
                    tags.push(tag.clone());
                    added_tags.push(tag);
                }
            }
        }
        if !added_tags.is_empty() {
            self.set_tags(ItemKind::Note, keep_id, &tags)?;
        }

        let trashed: Vec<String> = plan.additions.into_iter().map(|a| a.note_id).collect();
        self.trash_items(ItemKind::Note, &trashed)?;
        Ok(MergedNotes { note: note.into(), previous_version_id: before.filter(|_| changed), trashed, added_tags })
    }

    fn merge_plan(&self, keep_id: &str, other_ids: &[String]) -> Result<MergePlan, ApiError> {
        let others = crate::trash::unique(other_ids)?;
        if others.iter().any(|id| id == keep_id) {
            return Err(ApiError::new(ErrorCode::InvalidInput, "A note cannot be merged into itself."));
        }
        Ok(self.notes.plan_merge(keep_id, &others)?)
    }
}
