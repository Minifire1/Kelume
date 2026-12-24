//! Notes from an Obsidian vault, or any folder of Markdown files (v1.4.3).
//!
//! Two steps. [`Api::scan_import`] only looks at names and says what is
//! there; [`Api::import_notes`] then reads the files. The webview never
//! names a folder: the app's own folder window does, and the choice stays in
//! the core. The folder is only read. Everything lands in one new notes
//! folder, so nothing in Kelume is changed or mixed up. Titles and paths are
//! never logged.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::PoisonError;
use std::time::UNIX_EPOCH;

use kelume_knowledge::{
    IMAGE_EXTENSIONS, MAX_BODY_BYTES, MAX_FOLDER_DEPTH, MAX_FOLDER_NAME_CHARS, MAX_IMAGE_BYTES, NEW_RESOURCE,
    read_markdown,
};
use kelume_security::{Action, Permit, Request, Subject as Actor};
use serde::Serialize;
use ts_rs::TS;

use crate::organize::{ItemKind, MAX_TAGS_PER_ITEM, tag_name};
use crate::{Api, ApiError, ErrorCode};

/// Most files and folders looked at, so picking a whole drive ends quickly.
const MAX_ENTRIES: usize = 50_000;
/// Most problems named one by one.
const MAX_PROBLEMS: usize = 50;

/// What a picked folder holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportPreview {
    pub name: String,
    /// It has Obsidian's own settings folder.
    pub obsidian: bool,
    pub notes: u32,
    /// Folders holding notes.
    pub folders: u32,
    pub images: u32,
    /// Files that are neither. They stay where they are.
    pub other_files: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportProgress {
    pub done: u32,
    pub total: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportResult {
    /// The new notes folder that holds everything.
    pub folder_id: String,
    pub folder: String,
    pub notes: u32,
    pub images: u32,
    /// What could not be taken over, such as "Trip.md: map.svg was not found".
    pub problems: Vec<String>,
    /// How many more there were.
    pub more_problems: u32,
}

struct NoteFile {
    /// The folders it sits in, from the picked one down.
    folders: Vec<String>,
    stem: String,
    path: PathBuf,
}

/// A folder that was looked through.
pub(crate) struct Found {
    preview: ImportPreview,
    notes: Vec<NoteFile>,
    /// By path from the picked folder, in lower case with `/`.
    images: HashMap<String, PathBuf>,
}

impl Api {
    /// Looks through a folder and remembers it for [`Api::import_notes`].
    pub fn scan_import(&self, root: &Path) -> Result<ImportPreview, ApiError> {
        let found = scan(root)?;
        let preview = found.preview.clone();
        *self.import.lock().unwrap_or_else(PoisonError::into_inner) = Some(found);
        Ok(preview)
    }

    /// Imports the folder looked through last. A file that cannot be read is
    /// left out and named in the result.
    pub fn import_notes(&self, mut on_progress: impl FnMut(ImportProgress)) -> Result<ImportResult, ApiError> {
        let found = self
            .import
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
            .ok_or_else(|| ApiError::new(ErrorCode::InvalidInput, "Pick a folder to import first."))?;
        if found.notes.is_empty() {
            return Err(ApiError::new(ErrorCode::InvalidInput, "This folder has no Markdown files (.md)."));
        }
        let permit = self.security.authorize(Request::new(Actor::User, Action::NoteWrite, NEW_RESOURCE))?;
        let root = self.import_folder(&permit, None, &found.preview.name)?;
        let mut run = Run {
            api: self,
            permit: &permit,
            images: &found.images,
            kept: HashMap::new(),
            folders: HashMap::from([(Vec::new(), root.0.clone())]),
            problems: Vec::new(),
        };
        let total = found.notes.len() as u32;
        let mut notes = 0;
        for (done, file) in found.notes.iter().enumerate() {
            on_progress(ImportProgress { done: done as u32, total });
            notes += u32::from(run.note(file)?);
        }
        let images = run.kept.values().flatten().collect::<std::collections::HashSet<_>>().len() as u32;
        let more_problems = run.problems.len().saturating_sub(MAX_PROBLEMS) as u32;
        run.problems.truncate(MAX_PROBLEMS);
        tracing::info!(notes, images, problems = run.problems.len(), "notes imported");
        Ok(ImportResult { folder_id: root.0, folder: root.1, notes, images, problems: run.problems, more_problems })
    }

    /// A new folder with this name, or `name 2` and so on if it is taken.
    fn import_folder(&self, permit: &Permit, parent: Option<&str>, name: &str) -> Result<(String, String), ApiError> {
        let clean: String = name.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
        let clean = Some(clean.trim()).filter(|n| !n.is_empty()).unwrap_or("Imported notes");
        let taken: Vec<String> = self
            .notes
            .folders()?
            .into_iter()
            .filter(|f| f.parent_id.as_deref() == parent)
            .map(|f| f.name.to_lowercase())
            .collect();
        let name = (1..)
            .map(|n| {
                let suffix = if n == 1 { String::new() } else { format!(" {n}") };
                let room = MAX_FOLDER_NAME_CHARS - suffix.len();
                clean.chars().take(room).collect::<String>().trim_end().to_owned() + &suffix
            })
            .find(|n| !taken.contains(&n.to_lowercase()))
            .expect("a free number exists");
        let folder = self.notes.create_folder(permit, parent, &name)?;
        Ok((folder.id, folder.name))
    }
}

/// One import under way.
struct Run<'a> {
    api: &'a Api,
    permit: &'a Permit,
    images: &'a HashMap<String, PathBuf>,
    /// The address each image got; `None` if it cannot be kept.
    kept: HashMap<PathBuf, Option<String>>,
    /// Notes folders made so far, by the folders they stand for.
    folders: HashMap<Vec<String>, String>,
    problems: Vec<String>,
}

impl Run<'_> {
    /// Whether the file became a note.
    fn note(&mut self, file: &NoteFile) -> Result<bool, ApiError> {
        let shown = file.folders.iter().map(String::as_str).chain([file.stem.as_str()]).collect::<Vec<_>>().join("/");
        let Some(text) = read_text(&file.path).unwrap_or_else(|reason| {
            self.problems.push(format!("{shown}.md: {reason}"));
            None
        }) else {
            return Ok(false);
        };
        let dir = file.folders.join("/").to_lowercase();
        let mut failed = None;
        let read = read_markdown(&file.stem, &text, |reference| {
            self.image(&dir, reference).unwrap_or_else(|e| {
                failed = Some(e);
                None
            })
        });
        if let Some(e) = failed {
            return Err(e);
        }
        for name in &read.missing {
            self.problems.push(format!("{shown}.md: {name} was not found or cannot be kept"));
        }
        if read.body.len() > MAX_BODY_BYTES {
            self.problems.push(format!("{shown}.md: the text is too long"));
            return Ok(false);
        }
        let folder = self.folder(&file.folders)?;
        let (created, changed) = file_times(&file.path).unwrap_or_else(|| {
            let now = self.api.security.now_ms();
            (now, now)
        });
        let note = self.api.notes.import(self.permit, &folder, &read, created, changed)?;
        let tags: Vec<String> =
            // Obsidian nests tags with a slash, which Kelume's cannot hold.
            read.tags.iter().filter_map(|t| tag_name(&t.replace('/', "-")).ok()).take(MAX_TAGS_PER_ITEM).collect();
        if tags.len() < read.tags.len() {
            self.problems.push(format!("{shown}.md: some tags were left out"));
        }
        if !tags.is_empty() {
            self.api.set_tags(ItemKind::Note, &note.id, &tags)?;
        }
        Ok(true)
    }

    /// The notes folder for these folders, made on first use. Deeper ones
    /// than Kelume allows share the last that fits.
    fn folder(&mut self, folders: &[String]) -> Result<String, ApiError> {
        let folders = &folders[..folders.len().min(MAX_FOLDER_DEPTH - 1)];
        if let Some(id) = self.folders.get(folders) {
            return Ok(id.clone());
        }
        let (name, above) = folders.split_last().expect("the top folder exists");
        let parent = self.folder(above)?;
        let (id, _) = self.api.import_folder(self.permit, Some(&parent), name)?;
        self.folders.insert(folders.to_vec(), id.clone());
        Ok(id)
    }

    /// Keeps the image a note in `dir` names. Only files found by the scan
    /// can match, so nothing outside the picked folder is ever read.
    fn image(&mut self, dir: &str, reference: &str) -> Result<Option<String>, ApiError> {
        let wanted = reference.replace('\\', "/").to_lowercase();
        let name = wanted.rsplit('/').next().unwrap_or(&wanted);
        let path = join(dir, &wanted)
            .and_then(|p| self.images.get(&p))
            .or_else(|| self.images.get(&join("", &wanted)?))
            // Obsidian names a picture without its folder, wherever it is.
            .or_else(|| {
                let same = self.images.iter().filter(|(p, _)| p.rsplit('/').next() == Some(name));
                same.min_by_key(|(p, _)| (p.matches('/').count(), p.len(), (*p).clone())).map(|(_, path)| path)
            });
        let Some(path) = path else { return Ok(None) };
        if let Some(known) = self.kept.get(path) {
            return Ok(known.clone());
        }
        let small = fs::metadata(path).is_ok_and(|m| m.len() <= MAX_IMAGE_BYTES as u64);
        let address = match small.then(|| fs::read(path)) {
            Some(Ok(bytes)) => match self.api.notes.import_image(self.permit, bytes) {
                Ok(address) => Some(address),
                // Not an image after all, whatever its name says.
                Err(kelume_knowledge::NotesError::NotAnImage) => None,
                Err(e) => return Err(e.into()),
            },
            _ => None,
        };
        self.kept.insert(path.clone(), address.clone());
        Ok(address)
    }
}

/// `path` as seen from `dir`, or `None` if it leads out of the folder.
fn join(dir: &str, path: &str) -> Option<String> {
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            name => parts.push(name),
        }
    }
    Some(parts.join("/"))
}

fn read_text(path: &Path) -> Result<Option<String>, &'static str> {
    let unreadable = "the file could not be read";
    if fs::metadata(path).map_err(|_| unreadable)?.len() > MAX_BODY_BYTES as u64 {
        return Err("the text is too long");
    }
    let bytes = fs::read(path).map_err(|_| unreadable)?;
    String::from_utf8(bytes).map(Some).map_err(|_| "the file is not UTF-8 text")
}

/// When the file was made and last changed, in milliseconds. A copied file
/// is "made" later than it was changed; then both are the change.
fn file_times(path: &Path) -> Option<(i64, i64)> {
    let meta = fs::metadata(path).ok()?;
    let ms = |t: std::time::SystemTime| t.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as i64);
    let changed = ms(meta.modified().ok()?)?;
    let created = meta.created().ok().and_then(ms).unwrap_or(changed);
    Some((created.min(changed), changed))
}

/// Lists the Markdown files and images in `root` and below. Hidden files and
/// folders (Obsidian's settings and trash, Git) are passed over, and links
/// to other places are not followed.
fn scan(root: &Path) -> Result<Found, ApiError> {
    let unreadable = |_| ApiError::new(ErrorCode::Storage, "This folder could not be read.");
    let name = root.file_name().map_or_else(|| "Imported notes".to_owned(), |n| n.to_string_lossy().into_owned());
    let mut notes = Vec::new();
    let mut images = HashMap::new();
    let mut other_files = 0;
    let mut seen = 0;
    let mut waiting = vec![(root.to_path_buf(), Vec::<String>::new())];
    while let Some((dir, folders)) = waiting.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if folders.is_empty() => return Err(unreadable(e)),
            Err(_) => {
                other_files += 1;
                continue;
            }
        };
        for entry in entries.flatten() {
            seen += 1;
            if seen > MAX_ENTRIES {
                return Err(ApiError::new(
                    ErrorCode::InvalidInput,
                    "This folder holds too many files. Pick the folder with your notes.",
                ));
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if file_name.starts_with('.') {
                continue;
            }
            if kind.is_dir() {
                let mut inner = folders.clone();
                inner.push(file_name);
                waiting.push((entry.path(), inner));
                continue;
            }
            let (stem, ext) = file_name.rsplit_once('.').unwrap_or((&file_name, ""));
            let ext = ext.to_lowercase();
            if !kind.is_file() {
                other_files += 1;
            } else if ext == "md" || ext == "markdown" {
                notes.push(NoteFile { folders: folders.clone(), stem: stem.to_owned(), path: entry.path() });
            } else if IMAGE_EXTENSIONS.contains(&ext.as_str()) {
                let mut path = folders.clone();
                path.push(file_name);
                images.insert(path.join("/").to_lowercase(), entry.path());
            } else {
                other_files += 1;
            }
        }
    }
    notes.sort_by_cached_key(|n| (n.folders.join("/").to_lowercase(), n.stem.to_lowercase()));
    let folders = notes.iter().map(|n| &n.folders).filter(|f| !f.is_empty()).collect::<std::collections::HashSet<_>>();
    let preview = ImportPreview {
        name,
        obsidian: root.join(".obsidian").is_dir(),
        notes: notes.len() as u32,
        folders: folders.len() as u32,
        images: images.len() as u32,
        other_files,
    };
    Ok(Found { preview, notes, images })
}

#[cfg(test)]
mod tests {
    use super::join;

    #[test]
    fn paths_never_lead_out_of_the_folder() {
        assert_eq!(join("a/b", "../c/./x.png").as_deref(), Some("a/c/x.png"));
        assert_eq!(join("a", "/x.png").as_deref(), Some("a/x.png"));
        assert_eq!(join("a", "../../x.png"), None);
    }
}
