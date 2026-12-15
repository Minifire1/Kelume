use std::io;
use std::path::{Path, PathBuf};

/// Environment variable that overrides the data folder location.
///
/// Used by tests and the end-to-end suite so they never touch the real
/// `%LOCALAPPDATA%\Kelume` folder.
pub const DATA_DIR_ENV: &str = "KELUME_DATA_DIR";

const APP_FOLDER: &str = "Kelume";
const DATABASE_FILE: &str = "kelume.db";
const LOGS_FOLDER: &str = "logs";

/// The app was called OMNIA up to v1.2.0. Its data folder and database file
/// are moved to the new names the first time Kelume starts.
const LEGACY_APP_FOLDER: &str = "OMNIA";
const LEGACY_DATABASE_FILE: &str = "omnia.db";
/// SQLite keeps recent writes next to the database; they move with it.
const DATABASE_SIDE_FILES: [&str; 2] = ["-wal", "-shm"];

#[derive(Debug, thiserror::Error)]
pub enum DataDirError {
    #[error("could not determine the local application data folder for this user")]
    NoLocalDataDir,
    #[error("could not create the data folder at {path}: {source}")]
    Create { path: PathBuf, source: io::Error },
    #[error(
        "could not move your data from the OMNIA folder at {from} to {to}: {source}. Nothing was changed. Close any other copy of OMNIA or Kelume and any program using that folder, then start Kelume again."
    )]
    MoveLegacy { from: PathBuf, to: PathBuf, source: io::Error },
}

/// The folder that holds everything Kelume stores for this user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataDir {
    root: PathBuf,
    /// Set when this launch moved the data over from the old OMNIA folder.
    moved_from: Option<PathBuf>,
}

impl DataDir {
    /// Resolves the data folder: `KELUME_DATA_DIR` if set and non-empty,
    /// otherwise `<local app data>/Kelume` (`%LOCALAPPDATA%\Kelume` on Windows).
    ///
    /// If only the old `OMNIA` folder exists, it is renamed to `Kelume` and
    /// `omnia.db` to `kelume.db` first, so an update keeps all data.
    pub fn resolve() -> Result<Self, DataDirError> {
        if let Some(custom) = std::env::var_os(DATA_DIR_ENV).filter(|v| !v.is_empty()) {
            return Ok(Self::at(custom));
        }
        let base = dirs::data_local_dir().ok_or(DataDirError::NoLocalDataDir)?;
        Self::in_local_data(&base)
    }

    /// The data folder inside `base`, moving an old OMNIA folder over first.
    fn in_local_data(base: &Path) -> Result<Self, DataDirError> {
        let root = base.join(APP_FOLDER);
        let legacy = base.join(LEGACY_APP_FOLDER);
        if root.exists() || !legacy.is_dir() {
            return Ok(Self::at(root));
        }
        move_path(&legacy, &root)?;
        if let Err(err) = rename_legacy_database(&root) {
            // Put the folder back so the next launch tries again from the start.
            let _ = std::fs::rename(&root, &legacy);
            return Err(err);
        }
        Ok(Self { root, moved_from: Some(legacy) })
    }

    /// Uses an explicit folder. Nothing is created until [`DataDir::ensure`].
    pub fn at(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into(), moved_from: None }
    }

    /// The old OMNIA folder, if this launch moved the data over from it.
    pub fn moved_from(&self) -> Option<&Path> {
        self.moved_from.as_deref()
    }

    /// Creates the folder and its subfolders if they do not exist yet.
    /// Existing content is never modified.
    pub fn ensure(&self) -> Result<(), DataDirError> {
        for dir in [self.root.clone(), self.logs_dir()] {
            std::fs::create_dir_all(&dir).map_err(|source| DataDirError::Create { path: dir, source })?;
        }
        Ok(())
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn database_path(&self) -> PathBuf {
        self.root.join(DATABASE_FILE)
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.root.join(LOGS_FOLDER)
    }

    /// Where exports are written. Created on first use, not by [`Self::ensure`].
    pub fn exports_dir(&self) -> PathBuf {
        self.root.join("exports")
    }
}

fn move_path(from: &Path, to: &Path) -> Result<(), DataDirError> {
    std::fs::rename(from, to).map_err(|source| DataDirError::MoveLegacy {
        from: from.to_path_buf(),
        to: to.to_path_buf(),
        source,
    })
}

/// Renames `omnia.db` and its side files to `kelume.db` inside `root`.
/// All or nothing: on failure, what was renamed is put back.
fn rename_legacy_database(root: &Path) -> Result<(), DataDirError> {
    if root.join(DATABASE_FILE).exists() || !root.join(LEGACY_DATABASE_FILE).exists() {
        return Ok(());
    }
    let mut pairs = vec![(root.join(LEGACY_DATABASE_FILE), root.join(DATABASE_FILE))];
    for suffix in DATABASE_SIDE_FILES {
        let from = root.join(format!("{LEGACY_DATABASE_FILE}{suffix}"));
        if from.exists() {
            pairs.push((from, root.join(format!("{DATABASE_FILE}{suffix}"))));
        }
    }
    for (done, (from, to)) in pairs.iter().enumerate() {
        if let Err(err) = move_path(from, to) {
            for (back_from, back_to) in pairs[..done].iter().rev() {
                let _ = std::fs::rename(back_to, back_from);
            }
            return Err(err);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_is_inside_the_root() {
        let dir = DataDir::at("/tmp/kelume-test");
        assert_eq!(dir.database_path(), Path::new("/tmp/kelume-test/kelume.db"));
        assert_eq!(dir.logs_dir(), Path::new("/tmp/kelume-test/logs"));
    }

    #[test]
    fn ensure_creates_folders_and_keeps_existing_files() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::at(tmp.path().join("data"));
        dir.ensure().unwrap();
        assert!(dir.logs_dir().is_dir());

        let marker = dir.root().join("keep.txt");
        std::fs::write(&marker, "x").unwrap();
        dir.ensure().unwrap();
        assert_eq!(std::fs::read_to_string(marker).unwrap(), "x");
    }

    #[test]
    fn moves_the_old_omnia_folder_and_database() {
        let base = tempfile::tempdir().unwrap();
        let old = base.path().join("OMNIA");
        std::fs::create_dir_all(old.join("logs")).unwrap();
        std::fs::write(old.join("omnia.db"), "db").unwrap();
        std::fs::write(old.join("omnia.db-wal"), "wal").unwrap();
        std::fs::write(old.join("logs/omnia.2026-12-15.log"), "log").unwrap();

        let dir = DataDir::in_local_data(base.path()).unwrap();

        assert_eq!(dir.root(), base.path().join("Kelume"));
        assert_eq!(dir.moved_from(), Some(old.as_path()));
        assert!(!old.exists());
        assert_eq!(std::fs::read_to_string(dir.database_path()).unwrap(), "db");
        assert_eq!(std::fs::read_to_string(dir.root().join("kelume.db-wal")).unwrap(), "wal");
        assert!(!dir.root().join("kelume.db-shm").exists());
        assert!(dir.logs_dir().join("omnia.2026-12-15.log").exists());
    }

    #[test]
    fn a_new_folder_wins_over_an_old_one() {
        let base = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(base.path().join("OMNIA")).unwrap();
        std::fs::write(base.path().join("OMNIA/omnia.db"), "old").unwrap();
        std::fs::create_dir_all(base.path().join("Kelume")).unwrap();

        let dir = DataDir::in_local_data(base.path()).unwrap();

        assert_eq!(dir.root(), base.path().join("Kelume"));
        assert_eq!(dir.moved_from(), None);
        assert!(base.path().join("OMNIA/omnia.db").exists());
    }

    #[test]
    fn a_fresh_install_moves_nothing() {
        let base = tempfile::tempdir().unwrap();
        let dir = DataDir::in_local_data(base.path()).unwrap();
        assert_eq!(dir.root(), base.path().join("Kelume"));
        assert_eq!(dir.moved_from(), None);
    }

    #[test]
    fn a_failed_database_rename_puts_everything_back() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("omnia.db"), "db").unwrap();
        std::fs::write(root.path().join("omnia.db-wal"), "wal").unwrap();
        // A folder named like the target side file makes that rename fail.
        std::fs::create_dir_all(root.path().join("kelume.db-wal/blocker")).unwrap();

        let err = rename_legacy_database(root.path()).unwrap_err();

        assert!(matches!(err, DataDirError::MoveLegacy { .. }));
        assert_eq!(std::fs::read_to_string(root.path().join("omnia.db")).unwrap(), "db");
        assert!(!root.path().join("kelume.db").exists());
    }
}
