//! Domain layer: Markdown notes.
//!
//! A note is a title and its Markdown text, kept in SQLite with a version
//! history (decision D3; the CRDT form is not in V1). [`Notes`] owns the
//! rules: what a valid title, text and folder name are, when a save starts a
//! new version, that a save never overwrites text newer than the one the
//! editor started from, and that every write and delete needs a permit from
//! `kelume-security`. Deleting goes through the trash. Note titles and text
//! are never logged.

mod export;
mod image_details;
mod images;
mod import;
mod links;
mod similar;
mod snippet;

use std::collections::HashMap;
use std::sync::Arc;

use kelume_security::{Action, Clock, Permit};
use kelume_store::{
    FolderRow, IMAGE_ID_CHARS, IMAGE_SCHEME, ImageRow, IndexStatus, NoteRow, NoteSummaryRow, NoteVersionRow, SaveNote,
    SaveOutcome, Store, StoreError,
};

pub use export::{export_text, file_stem, folder_dir_name};
pub use images::{MAX_IMAGE_BYTES, image_file_name, image_mime, images_as_words, with_image_files};
pub use import::{IMAGE_EXTENSIONS, ImportedText, read_markdown};
pub use similar::percent_alike;
pub use snippet::snippet;

/// Longest title, in characters.
pub const MAX_TITLE_CHARS: usize = 200;
/// Largest note text, in bytes (UTF-8). Far beyond any hand-written note;
/// it only stops a runaway paste from bloating the database.
pub const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Longest folder name, in characters.
pub const MAX_FOLDER_NAME_CHARS: usize = 80;
/// Most mentions shown for one linking note.
const MAX_MENTIONS: usize = 5;
/// Saves made within this long of a version's first save are folded into
/// it, so typing does not create a version per keystroke.
pub const VERSION_WINDOW_MS: i64 = 10 * 60 * 1000;
/// Most search results returned.
pub const SEARCH_LIMIT: u32 = 50;
/// How deep folders may nest (a top-level folder is level 1).
pub const MAX_FOLDER_DEPTH: usize = 8;
/// The resource a `note.write` permit names when creating a note or folder.
pub const NEW_RESOURCE: &str = "notes";
/// The resource a `note.delete` permit names when emptying the trash.
pub const TRASH_RESOURCE: &str = "trash";
/// The title a note gets when none is given.
pub const UNTITLED: &str = "Untitled";

#[derive(Debug, thiserror::Error)]
pub enum NotesError {
    #[error("This note no longer exists.")]
    NotFound,
    #[error("This folder no longer exists.")]
    FolderNotFound,
    #[error("This version of the note no longer exists.")]
    VersionNotFound,
    #[error("This note is in the trash. Restore it first.")]
    InTrash,
    #[error("Only a note in the trash can be deleted for good. Move it to the trash first.")]
    NotInTrash,
    #[error("A title can be at most {MAX_TITLE_CHARS} characters.")]
    TitleTooLong,
    #[error("The note is too long ({bytes} bytes; the limit is {MAX_BODY_BYTES}).")]
    BodyTooLong { bytes: usize },
    #[error("The image is too large ({} MB; the limit is {} MB).", .bytes.div_ceil(1024 * 1024), MAX_IMAGE_BYTES / 1024 / 1024)]
    ImageTooLarge { bytes: usize },
    #[error("Only PNG, JPEG, GIF and WebP images can be kept in a note.")]
    NotAnImage,
    #[error("This image is no longer kept.")]
    ImageNotFound,
    #[error("A folder name needs at least one character and at most {MAX_FOLDER_NAME_CHARS}.")]
    InvalidFolderName,
    #[error("There is already a folder with that name here.")]
    FolderExists,
    #[error("Folders can be at most {MAX_FOLDER_DEPTH} levels deep.")]
    FolderTooDeep,
    #[error("A folder cannot be moved into itself or into a folder inside it.")]
    FolderIntoItself,
    #[error("The folder still holds {notes} notes and {folders} folders. Move or delete them first.")]
    FolderNotEmpty { notes: u32, folders: u32 },
    /// The note was saved from somewhere else since the editor loaded it.
    /// Nothing was written; the note as it is now is attached.
    #[error("This note was changed somewhere else since you opened it (it is now at revision {}).", .0.revision)]
    Conflict(Box<NoteRow>),
    /// The caller's permit does not cover this action. A bug in the caller,
    /// never something the user can cause.
    #[error("This action was not authorized.")]
    NotAuthorized,
    #[error(transparent)]
    Store(#[from] StoreError),
}

pub type Result<T> = std::result::Result<T, NotesError>;

/// A note that matched a search, with a short piece of its text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchHit {
    pub note: NoteSummaryRow,
    /// Plain text around the first match (or the start of the note).
    pub snippet: String,
}

/// What merging would add to the kept note from one of the others.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeAddition {
    pub note_id: String,
    pub title: String,
    /// Markdown found in that note and not in the kept one (nor added from
    /// a note before it). `None` if it has nothing new.
    pub text: Option<String>,
}

/// A merge worked out but not written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergePlan {
    pub kept: NoteRow,
    /// One per other note, in the order given.
    pub additions: Vec<MergeAddition>,
    /// The kept note's text with every addition.
    pub body: String,
}

/// Another note that links to a note (v1.4.0).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Backlink {
    pub note: NoteSummaryRow,
    /// How many links it has to the note.
    pub links: u32,
    /// Plain text around the first few of them.
    pub mentions: Vec<String>,
}

/// A note a text links to, by the title written in the link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutgoingLink {
    pub title: String,
    /// `None` if there is no such note (or it is in the trash).
    pub note: Option<NoteSummaryRow>,
}

/// A note's links in both directions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteLinks {
    /// Most recently changed first. A note's links to itself do not count.
    pub linked_from: Vec<Backlink>,
    /// In the order they appear, each note once.
    pub links_to: Vec<OutgoingLink>,
}

/// New texts for the notes whose links should follow renamed notes, worked
/// out but not written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelinkPlan {
    /// Each note as it is, with its new text.
    pub changes: Vec<(NoteRow, String)>,
    /// Some links were left with the old title, because the new one cannot
    /// name the renamed note: an older note has it, or no link can hold it.
    pub left_behind: bool,
    /// The `except` note links to itself by an old title, and those links
    /// should follow too.
    pub own_links: bool,
}

pub struct Notes {
    store: Arc<Store>,
    clock: Clock,
}

fn require(permit: &Permit, action: Action, resource: &str) -> Result<()> {
    if permit.covers(action, resource) { Ok(()) } else { Err(NotesError::NotAuthorized) }
}

fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}

fn summary(note: &NoteRow) -> NoteSummaryRow {
    NoteSummaryRow {
        id: note.id.clone(),
        folder_id: note.folder_id.clone(),
        title: note.title.clone(),
        revision: note.revision,
        created_at_ms: note.created_at_ms,
        updated_at_ms: note.updated_at_ms,
        trashed_at_ms: note.trashed_at_ms,
    }
}

/// An empty or blank title becomes [`UNTITLED`].
fn clean_title(title: &str) -> Result<String> {
    let title = title.trim();
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(NotesError::TitleTooLong);
    }
    Ok(if title.is_empty() { UNTITLED.to_owned() } else { title.to_owned() })
}

fn check_body(body: &str) -> Result<()> {
    if body.len() > MAX_BODY_BYTES { Err(NotesError::BodyTooLong { bytes: body.len() }) } else { Ok(()) }
}

impl Notes {
    pub fn new(store: Arc<Store>, clock: Clock) -> Self {
        Self { store, clock }
    }

    fn now(&self) -> i64 {
        (self.clock)()
    }

    // ---- Folders ----

    /// Every folder, by name. Each one names its parent.
    pub fn folders(&self) -> Result<Vec<FolderRow>> {
        Ok(self.store.folders()?)
    }

    pub fn folder(&self, id: &str) -> Result<FolderRow> {
        self.store.folder(id)?.ok_or(NotesError::FolderNotFound)
    }

    /// The folder and the ones it sits in, from the top down.
    pub fn folder_path(&self, id: &str) -> Result<Vec<FolderRow>> {
        let all = self.store.folders()?;
        let mut path = Vec::new();
        let mut next = Some(id.to_owned());
        while let Some(id) = next {
            let folder = all.iter().find(|f| f.id == id).ok_or(NotesError::FolderNotFound)?.clone();
            next = folder.parent_id.clone();
            path.insert(0, folder);
            if path.len() > all.len() {
                break; // a loop cannot be stored, but never spin on one
            }
        }
        Ok(path)
    }

    fn clean_folder_name(&self, name: &str, parent: Option<&str>, except: Option<&str>) -> Result<String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > MAX_FOLDER_NAME_CHARS || name.chars().any(char::is_control) {
            return Err(NotesError::InvalidFolderName);
        }
        let taken = self.store.folders()?.iter().any(|f| {
            f.parent_id.as_deref() == parent
                && Some(f.id.as_str()) != except
                && f.name.to_lowercase() == name.to_lowercase()
        });
        if taken {
            return Err(NotesError::FolderExists);
        }
        Ok(name.to_owned())
    }

    /// A new folder, inside `parent_id` if given. Needs a `note.write`
    /// permit for [`NEW_RESOURCE`].
    pub fn create_folder(&self, permit: &Permit, parent_id: Option<&str>, name: &str) -> Result<FolderRow> {
        require(permit, Action::NoteWrite, NEW_RESOURCE)?;
        if let Some(parent) = parent_id
            && self.folder_path(parent)?.len() >= MAX_FOLDER_DEPTH
        {
            return Err(NotesError::FolderTooDeep);
        }
        let name = self.clean_folder_name(name, parent_id, None)?;
        let folder = self.store.create_folder(&new_id(), parent_id, &name, self.now())?;
        tracing::info!(folder = %folder.id, "folder created");
        Ok(folder)
    }

    /// Needs a `note.write` permit for the folder.
    pub fn rename_folder(&self, permit: &Permit, id: &str, name: &str) -> Result<FolderRow> {
        require(permit, Action::NoteWrite, id)?;
        let folder = self.folder(id)?;
        let name = self.clean_folder_name(name, folder.parent_id.as_deref(), Some(id))?;
        if !self.store.rename_folder(id, &name)? {
            return Err(NotesError::FolderNotFound);
        }
        self.folder(id)
    }

    /// Moves a folder, with its notes and folders, into `parent_id`, or to
    /// the top with `None`. Refused if that would put it inside itself,
    /// nest anything deeper than [`MAX_FOLDER_DEPTH`], or clash with a
    /// folder of the same name there. Needs a `note.write` permit for it.
    pub fn move_folder(&self, permit: &Permit, id: &str, parent_id: Option<&str>) -> Result<FolderRow> {
        require(permit, Action::NoteWrite, id)?;
        let folder = self.folder(id)?;
        if folder.parent_id.as_deref() == parent_id {
            return Ok(folder);
        }
        let all = self.store.folders()?;
        // How many levels the moved folder and the folders under it take up.
        let mut height = 1;
        let mut level = vec![id.to_owned()];
        while !level.is_empty() {
            let next: Vec<String> = all
                .iter()
                .filter(|f| f.parent_id.as_ref().is_some_and(|p| level.contains(p)))
                .map(|f| f.id.clone())
                .collect();
            if next.is_empty() {
                break;
            }
            height += 1;
            if height > all.len() {
                break; // a loop cannot be stored, but never spin on one
            }
            level = next;
        }
        let above = match parent_id {
            Some(parent) => {
                let path = self.folder_path(parent)?;
                if path.iter().any(|f| f.id == id) {
                    return Err(NotesError::FolderIntoItself);
                }
                path.len()
            }
            None => 0,
        };
        if above + height > MAX_FOLDER_DEPTH {
            return Err(NotesError::FolderTooDeep);
        }
        self.clean_folder_name(&folder.name, parent_id, Some(id))?;
        if !self.store.move_folder(id, parent_id)? {
            return Err(NotesError::FolderNotFound);
        }
        tracing::info!(folder = %id, "folder moved");
        self.folder(id)
    }

    /// Deletes a folder that holds no notes and no folders. Notes from it
    /// that are in the trash are restored outside any folder. Needs a
    /// `folder.delete` permit for it.
    pub fn delete_folder(&self, permit: &Permit, id: &str) -> Result<()> {
        require(permit, Action::FolderDelete, id)?;
        let folder = self.folder(id)?;
        if folder.notes > 0 || folder.folders > 0 {
            return Err(NotesError::FolderNotEmpty { notes: folder.notes, folders: folder.folders });
        }
        if !self.store.delete_folder(id)? {
            return Err(NotesError::FolderNotFound);
        }
        tracing::info!(folder = %id, "folder deleted");
        Ok(())
    }

    // ---- Notes ----

    /// Notes not in the trash, without their text, most recently changed first.
    pub fn notes(&self) -> Result<Vec<NoteSummaryRow>> {
        Ok(self.store.note_summaries(false)?)
    }

    /// Notes in the trash, most recently trashed first.
    pub fn trash(&self) -> Result<Vec<NoteSummaryRow>> {
        Ok(self.store.note_summaries(true)?)
    }

    pub fn note(&self, id: &str) -> Result<NoteRow> {
        self.store.note(id)?.ok_or(NotesError::NotFound)
    }

    /// The note, refusing one in the trash.
    pub fn live_note(&self, id: &str) -> Result<NoteRow> {
        let note = self.note(id)?;
        if note.trashed_at_ms.is_some() { Err(NotesError::InTrash) } else { Ok(note) }
    }

    /// A new note, empty unless `body` is given, in `folder_id` if set.
    /// Needs a `note.write` permit for [`NEW_RESOURCE`].
    pub fn create(&self, permit: &Permit, folder_id: Option<&str>, title: &str, body: &str) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, NEW_RESOURCE)?;
        let title = clean_title(title)?;
        check_body(body)?;
        if let Some(folder) = folder_id {
            self.folder(folder)?;
        }
        let now = self.now();
        self.insert(folder_id, title, body, now, now)
    }

    /// A note read from a file (v1.4.3), with the times the file had. Needs
    /// a `note.write` permit for [`NEW_RESOURCE`].
    pub fn import(
        &self,
        permit: &Permit,
        folder_id: &str,
        text: &ImportedText,
        created_at_ms: i64,
        changed_at_ms: i64,
    ) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, NEW_RESOURCE)?;
        let title = clean_title(&text.title)?;
        check_body(&text.body)?;
        let changed = changed_at_ms.clamp(0, self.now());
        self.insert(Some(folder_id), title, &text.body, created_at_ms.clamp(0, changed), changed)
    }

    fn insert(
        &self,
        folder_id: Option<&str>,
        title: String,
        body: &str,
        created_at_ms: i64,
        updated_at_ms: i64,
    ) -> Result<NoteRow> {
        let note = NoteRow {
            id: new_id(),
            folder_id: folder_id.map(str::to_owned),
            title,
            body: body.to_owned(),
            revision: 1,
            created_at_ms,
            updated_at_ms,
            trashed_at_ms: None,
        };
        let note = self.store.create_note(&note, &new_id())?;
        tracing::info!(note = %note.id, "note created");
        Ok(note)
    }

    /// Whether saving this title and text would change the note. A save
    /// that changes nothing is skipped (and needs no permit).
    pub fn is_unchanged(&self, id: &str, base_revision: i64, title: &str, body: &str) -> Result<bool> {
        let current = self.live_note(id)?;
        let title = clean_title(title)?;
        Ok(current.revision == base_revision && current.title == title && current.body == body)
    }

    /// Saves the title and text if the note is still at `base_revision`.
    /// Otherwise nothing is written and [`NotesError::Conflict`] carries the
    /// note as it is now. Needs a `note.write` permit for the note.
    pub fn save(&self, permit: &Permit, id: &str, base_revision: i64, title: &str, body: &str) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, id)?;
        let title = clean_title(title)?;
        check_body(body)?;
        let current = self.live_note(id)?;
        if current.revision == base_revision && current.title == title && current.body == body {
            return Ok(current);
        }
        let now = self.now();
        self.write(id, base_revision, &title, body, now, now.saturating_sub(VERSION_WINDOW_MS))
    }

    fn write(&self, id: &str, base: i64, title: &str, body: &str, now: i64, fold_since: i64) -> Result<NoteRow> {
        let version_id = new_id();
        self.write_row(SaveNote {
            id,
            base_revision: base,
            title,
            body,
            now_ms: now,
            updated_at_ms: now,
            version_id: &version_id,
            fold_since_ms: fold_since,
        })
    }

    fn write_row(&self, save: SaveNote<'_>) -> Result<NoteRow> {
        let (id, base) = (save.id, save.base_revision);
        match self.store.save_note(save)? {
            SaveOutcome::Saved(note) => {
                tracing::debug!(note = %id, revision = note.revision, "note saved");
                Ok(note)
            }
            SaveOutcome::Conflict(current) => {
                tracing::info!(note = %id, base, current = current.revision, "save refused: newer revision exists");
                Err(NotesError::Conflict(Box::new(current)))
            }
            SaveOutcome::NotFound => Err(NotesError::NotFound),
        }
    }

    /// Makes an earlier version the current text. The text it replaces stays
    /// in the history, so a restore can itself be undone. Like a save, it
    /// only happens if the note is still at `base_revision`, and needs a
    /// `note.write` permit for the note.
    pub fn restore(&self, permit: &Permit, id: &str, version_id: &str, base_revision: i64) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, id)?;
        self.live_note(id)?;
        let version = self.version(version_id)?;
        if version.note_id != id {
            return Err(NotesError::VersionNotFound);
        }
        let note = self.write(id, base_revision, &version.title, &version.body, self.now(), i64::MAX)?;
        tracing::info!(note = %id, version = %version_id, "version restored");
        Ok(note)
    }

    // ---- Duplicates (v1.3.5) ----

    /// Notes not in the trash whose texts are near-identical, in groups.
    /// Within a group, and between groups, the most recently changed comes
    /// first.
    pub fn duplicates(&self) -> Result<Vec<Vec<NoteRow>>> {
        let mut notes = self.store.all_notes()?;
        notes.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms).then_with(|| b.id.cmp(&a.id)));
        let texts: Vec<&str> = notes.iter().map(|n| n.body.as_str()).collect();
        let groups = similar::similar_groups(&texts);
        Ok(groups.into_iter().map(|g| g.into_iter().map(|i| notes[i].clone()).collect()).collect())
    }

    /// Works out what the kept note would become with the others merged
    /// into it: its own text, then what only the others say, each part under
    /// a heading naming the note it came from. Writes nothing.
    pub fn plan_merge(&self, keep_id: &str, other_ids: &[String]) -> Result<MergePlan> {
        let kept = self.live_note(keep_id)?;
        let mut body = kept.body.clone();
        let mut additions = Vec::with_capacity(other_ids.len());
        for id in other_ids {
            let other = self.live_note(id)?;
            let text = similar::only_in_other(&body, &other.body);
            if let Some(text) = &text {
                body = similar::with_addition(&body, &other.title, text);
            }
            additions.push(MergeAddition { note_id: other.id, title: other.title, text });
        }
        check_body(&body)?;
        Ok(MergePlan { kept, additions, body })
    }

    /// Writes a merge from [`Notes::plan_merge`] into the kept note. The
    /// text it had stays in the history as its own version. The other notes
    /// are not touched. Needs a `note.write` permit for the kept note.
    pub fn write_merge(&self, permit: &Permit, plan: &MergePlan) -> Result<NoteRow> {
        let kept = &plan.kept;
        require(permit, Action::NoteWrite, &kept.id)?;
        if plan.body == kept.body {
            return Ok(kept.clone());
        }
        let note = self.write(&kept.id, kept.revision, &kept.title, &plan.body, self.now(), i64::MAX)?;
        tracing::info!(note = %note.id, from = plan.additions.len(), "notes merged");
        Ok(note)
    }

    // ---- Links between notes (v1.4.0) ----

    /// Which notes link to this one, and which ones it links to.
    pub fn links(&self, id: &str) -> Result<NoteLinks> {
        let target = self.note(id)?;
        let all = self.store.note_summaries(false)?;
        let titles = links::Titles::new(all.iter().map(|n| (n.id.as_str(), n.title.as_str(), n.created_at_ms)));

        let mut linked_from = Vec::new();
        for note in self.store.notes_with_brackets()? {
            if note.id == id {
                continue;
            }
            let here: Vec<_> = links::wiki_links(&note.body)
                .into_iter()
                .filter(|l| titles.resolve(&note.body[l.target.clone()]).is_some_and(|(to, _)| to == id))
                .collect();
            if here.is_empty() {
                continue;
            }
            let mut mentions: Vec<String> = Vec::new();
            for link in &here {
                let text = snippet::around_link(&note.body, &link.range);
                if mentions.len() < MAX_MENTIONS && !mentions.contains(&text) {
                    mentions.push(text);
                }
            }
            linked_from.push(Backlink { note: summary(&note), links: here.len() as u32, mentions });
        }

        let mut links_to: Vec<OutgoingLink> = Vec::new();
        for link in links::wiki_links(&target.body) {
            let title = &target.body[link.target];
            let note = titles.resolve(title).and_then(|(to, _)| all.iter().find(|n| n.id == to));
            let seen = links_to.iter().any(|l| match (&l.note, note) {
                (Some(a), Some(b)) => a.id == b.id,
                (None, None) => l.title.to_lowercase() == title.to_lowercase(),
                _ => false,
            });
            if !seen {
                links_to.push(OutgoingLink { title: title.to_owned(), note: note.cloned() });
            }
        }
        Ok(NoteLinks { linked_from, links_to })
    }

    /// Works out which links have to change now that notes were renamed:
    /// `renamed` holds each one's id and the title it had. Links that meant
    /// one of them then are given its new title; their shown text and
    /// `#Heading` stay. The note `except` is open in an editor, which has to
    /// change its text itself: the plan only says whether it needs to.
    /// Writes nothing.
    pub fn plan_relink(&self, renamed: &[(String, String)], except: Option<&str>) -> Result<RelinkPlan> {
        let all = self.store.note_summaries(false)?;
        let old: HashMap<&str, &str> = renamed.iter().map(|(id, title)| (id.as_str(), title.as_str())).collect();
        let before = links::Titles::new(all.iter().map(|n| {
            let title = old.get(n.id.as_str()).copied().unwrap_or(&n.title);
            (n.id.as_str(), title, n.created_at_ms)
        }));
        let after = links::Titles::new(all.iter().map(|n| (n.id.as_str(), n.title.as_str(), n.created_at_ms)));

        let mut plan = RelinkPlan { changes: Vec::new(), left_behind: false, own_links: false };
        for note in self.store.notes_with_brackets()? {
            let mut body = String::with_capacity(note.body.len());
            let mut from = 0;
            for link in links::wiki_links(&note.body) {
                let Some((to, length)) = before.resolve(&note.body[link.target.clone()]) else { continue };
                if !old.contains_key(to) {
                    continue;
                }
                let title = &all.iter().find(|n| n.id == to).expect("resolved from this list").title;
                if after.note(title) != Some(to) || !links::can_link_to(title) {
                    plan.left_behind = true;
                    continue;
                }
                body.push_str(&note.body[from..link.target.start]);
                body.push_str(title);
                from = link.target.start + length;
            }
            body.push_str(&note.body[from..]);
            if Some(note.id.as_str()) == except {
                plan.own_links = body != note.body;
            } else if body != note.body {
                check_body(&body)?;
                plan.changes.push((note, body));
            }
        }
        Ok(plan)
    }

    /// Writes one change from [`Notes::plan_relink`]. The note keeps its
    /// place in the lists: its time of last change stays. Needs a
    /// `note.write` permit for it.
    pub fn write_relink(&self, permit: &Permit, note: &NoteRow, body: &str) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, &note.id)?;
        let now = self.now();
        let version_id = new_id();
        self.write_row(SaveNote {
            id: &note.id,
            base_revision: note.revision,
            title: &note.title,
            body,
            now_ms: now,
            updated_at_ms: note.updated_at_ms,
            version_id: &version_id,
            fold_since_ms: now.saturating_sub(VERSION_WINDOW_MS),
        })
    }

    /// Moves a note into a folder, or out of every folder with `None`.
    /// Needs a `note.write` permit for the note.
    pub fn move_to(&self, permit: &Permit, id: &str, folder_id: Option<&str>) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, id)?;
        self.live_note(id)?;
        if let Some(folder) = folder_id {
            self.folder(folder)?;
        }
        if !self.store.move_note(id, folder_id)? {
            return Err(NotesError::NotFound);
        }
        self.note(id)
    }

    /// Moves a note to the trash, where it can be restored from. Needs a
    /// `note.write` permit for the note.
    pub fn move_to_trash(&self, permit: &Permit, id: &str) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, id)?;
        self.live_note(id)?;
        self.store.set_note_trashed(id, Some(self.now()))?;
        tracing::info!(note = %id, "note moved to the trash");
        self.note(id)
    }

    /// Takes a note out of the trash. If its folder was deleted meanwhile
    /// it comes back outside any folder. Needs a `note.write` permit.
    pub fn restore_from_trash(&self, permit: &Permit, id: &str) -> Result<NoteRow> {
        require(permit, Action::NoteWrite, id)?;
        if self.note(id)?.trashed_at_ms.is_none() {
            return Err(NotesError::NotInTrash);
        }
        self.store.set_note_trashed(id, None)?;
        tracing::info!(note = %id, "note restored from the trash");
        self.note(id)
    }

    /// Deletes a note in the trash, with its history, for good. Needs a
    /// `note.delete` permit for it.
    pub fn delete(&self, permit: &Permit, id: &str) -> Result<()> {
        require(permit, Action::NoteDelete, id)?;
        if self.note(id)?.trashed_at_ms.is_none() {
            return Err(NotesError::NotInTrash);
        }
        if !self.store.delete_note(id)? {
            return Err(NotesError::NotFound);
        }
        tracing::info!(note = %id, "note deleted");
        Ok(())
    }

    /// Deletes every note in the trash for good. Needs a `note.delete`
    /// permit for [`TRASH_RESOURCE`]. Returns how many were deleted.
    pub fn empty_trash(&self, permit: &Permit) -> Result<u32> {
        require(permit, Action::NoteDelete, TRASH_RESOURCE)?;
        let mut deleted = 0;
        for note in self.trash()? {
            if self.store.delete_note(&note.id)? {
                deleted += 1;
            }
        }
        tracing::info!(deleted, "trash emptied");
        Ok(deleted)
    }

    /// Deletes several notes in the trash for good under one permit, whose
    /// resource names the batch (such as `selection`, or `trash` for the
    /// 30-day clean-up). Every id must be in the trash, or nothing is
    /// deleted. Returns how many were deleted.
    pub fn delete_batch(&self, permit: &Permit, batch: &str, ids: &[String]) -> Result<u32> {
        if ![Action::NoteDelete, Action::TrashExpire].iter().any(|a| permit.covers(*a, batch)) {
            return Err(NotesError::NotAuthorized);
        }
        for id in ids {
            if self.note(id)?.trashed_at_ms.is_none() {
                return Err(NotesError::NotInTrash);
            }
        }
        let mut deleted = 0;
        for id in ids {
            if self.store.delete_note(id)? {
                deleted += 1;
            }
        }
        tracing::info!(deleted, "notes deleted for good");
        Ok(deleted)
    }

    /// The note's versions, newest first. The newest equals the note.
    pub fn history(&self, id: &str) -> Result<Vec<NoteVersionRow>> {
        self.note(id)?;
        Ok(self.store.note_versions(id)?)
    }

    pub fn version(&self, version_id: &str) -> Result<NoteVersionRow> {
        self.store.note_version(version_id)?.ok_or(NotesError::VersionNotFound)
    }

    // ---- Images (v1.4.1) ----

    /// Keeps an image for a note and returns the address its Markdown shows
    /// it by. The note's text is not changed. Needs a `note.write` permit
    /// for the note.
    pub fn add_image(&self, permit: &Permit, note_id: &str, bytes: Vec<u8>) -> Result<String> {
        require(permit, Action::NoteWrite, note_id)?;
        self.live_note(note_id)?;
        self.keep_image(bytes)
    }

    /// Keeps an image for a note about to be imported (v1.4.3). Needs a
    /// `note.write` permit for [`NEW_RESOURCE`].
    pub fn import_image(&self, permit: &Permit, bytes: Vec<u8>) -> Result<String> {
        require(permit, Action::NoteWrite, NEW_RESOURCE)?;
        self.keep_image(bytes)
    }

    fn keep_image(&self, bytes: Vec<u8>) -> Result<String> {
        if bytes.len() > MAX_IMAGE_BYTES {
            return Err(NotesError::ImageTooLarge { bytes: bytes.len() });
        }
        let mime = image_mime(&bytes).ok_or(NotesError::NotAnImage)?.to_owned();
        let bytes = image_details::without_details(bytes, &mime);
        let id = blake3::hash(&bytes).to_hex()[..IMAGE_ID_CHARS].to_owned();
        let address = format!("{IMAGE_SCHEME}{id}");
        let size = bytes.len();
        self.store.add_image(&ImageRow { id, mime, bytes }, self.now())?;
        tracing::info!(bytes = size, "image kept");
        Ok(address)
    }

    pub fn image(&self, id: &str) -> Result<ImageRow> {
        self.store.image(id)?.ok_or(NotesError::ImageNotFound)
    }

    // ---- Search ----

    /// Notes (not in the trash) matching every word of `query`, each word
    /// possibly the start of a longer one, best first.
    pub fn search(&self, query: &str) -> Result<Vec<SearchHit>> {
        let rows = self.store.search_notes(query, SEARCH_LIMIT)?;
        Ok(rows
            .into_iter()
            .map(|row| SearchHit { snippet: snippet(&row.note.body, query), note: summary(&row.note) })
            .collect())
    }

    pub fn index_status(&self) -> Result<IndexStatus> {
        Ok(self.store.search_index_status()?)
    }

    /// Rebuilds the search index from the notes. Returns how many were indexed.
    pub fn rebuild_index(&self) -> Result<u32> {
        let indexed = self.store.rebuild_search_index()?;
        tracing::info!(indexed, "search index rebuilt");
        Ok(indexed)
    }

    // ---- Export ----

    /// The notes to export with the folder path each one goes in, relative
    /// to the export folder: every note not in the trash, or with
    /// `folder_id` the notes in that folder and the folders inside it
    /// (paths then start at that folder).
    pub fn export_set(&self, folder_id: Option<&str>) -> Result<Vec<(Vec<String>, NoteRow)>> {
        let folders = self.folders()?;
        let root = match folder_id {
            Some(id) => Some(self.folder(id)?),
            None => None,
        };
        let mut out = Vec::new();
        for note in self.store.all_notes()? {
            // Folder names from the note's folder up to the top.
            let mut names = Vec::new();
            let mut inside_root = root.is_none();
            let mut next = note.folder_id.clone();
            while let Some(id) = next {
                let Some(folder) = folders.iter().find(|f| f.id == id) else { break };
                names.insert(0, folder.name.clone());
                if root.as_ref().is_some_and(|r| r.id == folder.id) {
                    inside_root = true;
                    break;
                }
                next = folder.parent_id.clone();
                if names.len() > folders.len() {
                    break;
                }
            }
            if inside_root {
                out.push((names, note));
            }
        }
        Ok(out)
    }
}
