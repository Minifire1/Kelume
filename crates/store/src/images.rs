//! Pictures in notes (v1.4.1). An image is kept once, named by a hash of its
//! bytes, and a note shows it by naming it in its Markdown
//! (`![alt](kelume-image:<id>)`). Which notes use an image is never stored:
//! it is read from the kept versions of every note, so a copied, merged or
//! restored text can never leave it out of step.

use std::collections::HashSet;

use rusqlite::{OptionalExtension, Transaction, params};

use crate::{Result, Store};

/// What an image's address in a note's Markdown starts with.
pub const IMAGE_SCHEME: &str = "kelume-image:";
/// Length of an image id: 128 bits of hash, in lower-case hex.
pub const IMAGE_ID_CHARS: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageRow {
    pub id: String,
    /// Such as `image/png`.
    pub mime: String,
    pub bytes: Vec<u8>,
}

/// Every image id a text names, in order, possibly more than once.
pub fn image_ids(text: &str) -> impl Iterator<Item = &str> {
    text.match_indices(IMAGE_SCHEME).filter_map(|(at, _)| {
        let from = at + IMAGE_SCHEME.len();
        let id = text.get(from..from + IMAGE_ID_CHARS)?;
        id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')).then_some(id)
    })
}

/// The images named in the kept versions of one note.
pub(crate) fn images_of_note(tx: &Transaction<'_>, note_id: &str) -> rusqlite::Result<HashSet<String>> {
    let mut stmt = tx.prepare("SELECT body FROM note_versions WHERE note_id = ?1 AND instr(body, ?2) > 0")?;
    let mut rows = stmt.query(params![note_id, IMAGE_SCHEME])?;
    let mut ids = HashSet::new();
    while let Some(row) = rows.next()? {
        ids.extend(image_ids(row.get_ref(0)?.as_str()?).map(str::to_owned));
    }
    Ok(ids)
}

/// Deletes those of `ids` that no kept version of any note names.
pub(crate) fn drop_if_unused(tx: &Transaction<'_>, ids: &HashSet<String>) -> rusqlite::Result<()> {
    for id in ids {
        tx.execute(
            "DELETE FROM note_images WHERE id = ?1
             AND NOT EXISTS (SELECT 1 FROM note_versions WHERE instr(body, ?2) > 0)",
            params![id, format!("{IMAGE_SCHEME}{id}")],
        )?;
    }
    Ok(())
}

impl Store {
    /// Keeps an image. One that is already kept only has its time renewed,
    /// so [`Store::drop_unused_images`] leaves it alone for now.
    pub fn add_image(&self, image: &ImageRow, now_ms: i64) -> Result<()> {
        self.conn().execute(
            "INSERT INTO note_images (id, mime, bytes, added_at_ms) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (id) DO UPDATE SET added_at_ms = excluded.added_at_ms",
            params![image.id, image.mime, image.bytes, now_ms],
        )?;
        Ok(())
    }

    pub fn image(&self, id: &str) -> Result<Option<ImageRow>> {
        Ok(self
            .conn()
            .query_row("SELECT id, mime, bytes FROM note_images WHERE id = ?1", [id], |r| {
                Ok(ImageRow { id: r.get(0)?, mime: r.get(1)?, bytes: r.get(2)? })
            })
            .optional()?)
    }

    /// Deletes images that no kept version of a note names (pasted, then
    /// taken out again before a version kept them), except those added at or
    /// after `before_ms`, which may be in a note not saved yet. Returns how
    /// many went.
    pub fn drop_unused_images(&self, before_ms: i64) -> Result<u32> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let mut unused: HashSet<String> = tx
            .prepare("SELECT id FROM note_images WHERE added_at_ms < ?1")?
            .query_map([before_ms], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        if !unused.is_empty() {
            let mut stmt = tx.prepare("SELECT body FROM note_versions WHERE instr(body, ?1) > 0")?;
            let mut rows = stmt.query([IMAGE_SCHEME])?;
            while let Some(row) = rows.next()? {
                for id in image_ids(row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?) {
                    unused.remove(id);
                }
            }
        }
        for id in &unused {
            tx.execute("DELETE FROM note_images WHERE id = ?1", [id])?;
        }
        tx.commit()?;
        Ok(unused.len() as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_read_from_a_text() {
        let id = "0123456789abcdef0123456789abcdef";
        let text = format!("a ![x](kelume-image:{id}) b kelume-image:short kelume-image:{}", id.to_uppercase());
        assert_eq!(image_ids(&text).collect::<Vec<_>>(), [id]);
        assert_eq!(image_ids("kelume-image:ééééééééééééééééé").count(), 0, "never cuts a character");
    }
}
