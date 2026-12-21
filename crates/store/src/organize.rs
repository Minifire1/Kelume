//! Pins, color marks and tags (v1.3.0), shared by chats and notes. The API
//! layer owns the rules (which colors, what a tag name may hold); this module
//! reads and writes rows.

use std::collections::BTreeMap;

use rusqlite::{OptionalExtension, Transaction, params};

use crate::{Result, Store};

/// What a label is attached to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum ItemKind {
    Chat,
    Note,
}

impl ItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::Note => "note",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "chat" => Some(Self::Chat),
            "note" => Some(Self::Note),
            _ => None,
        }
    }
}

/// An item's pin, color and tags. Items with none of them have no row.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LabelRow {
    pub pinned_at_ms: Option<i64>,
    pub color: Option<String>,
    /// Tag names, sorted without regard to case.
    pub tags: Vec<String>,
}

impl LabelRow {
    pub fn is_empty(&self) -> bool {
        self.pinned_at_ms.is_none() && self.color.is_none() && self.tags.is_empty()
    }
}

/// A tag and how many items carry it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagRow {
    pub id: String,
    pub name: String,
    pub created_at_ms: i64,
    pub chats: u32,
    /// Notes not in the trash.
    pub notes: u32,
}

/// Leaves out conversations and notes that no longer exist, and trashed
/// notes, so counts match what the lists show.
const LIVE_ITEM: &str =
    "((it.kind = 'chat' AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = it.item_id AND c.trashed_at_ms IS NULL))
     OR (it.kind = 'note' AND EXISTS (SELECT 1 FROM notes n WHERE n.id = it.item_id AND n.trashed_at_ms IS NULL)))";

impl Store {
    /// Whether the item exists (a note in the trash counts as not there).
    pub fn item_exists(&self, kind: ItemKind, id: &str) -> Result<bool> {
        let sql = match kind {
            ItemKind::Chat => "SELECT 1 FROM conversations WHERE id = ?1 AND trashed_at_ms IS NULL",
            ItemKind::Note => "SELECT 1 FROM notes WHERE id = ?1 AND trashed_at_ms IS NULL",
        };
        Ok(self.conn().query_row(sql, [id], |_| Ok(())).optional()?.is_some())
    }

    /// Every item that has a pin, a color or a tag.
    pub fn labels(&self) -> Result<BTreeMap<(ItemKind, String), LabelRow>> {
        let conn = self.conn();
        let mut out: BTreeMap<(ItemKind, String), LabelRow> = BTreeMap::new();
        let mut stmt = conn.prepare("SELECT kind, item_id, pinned_at_ms, color FROM item_labels")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?, r.get(3)?))
        })?;
        for row in rows {
            let (kind, id, pinned_at_ms, color) = row?;
            let Some(kind) = ItemKind::parse(&kind) else { continue };
            let label = out.entry((kind, id)).or_default();
            label.pinned_at_ms = pinned_at_ms;
            label.color = color;
        }
        let mut stmt = conn.prepare(
            "SELECT it.kind, it.item_id, t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id
             ORDER BY t.name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?)))?;
        for row in rows {
            let (kind, id, name) = row?;
            let Some(kind) = ItemKind::parse(&kind) else { continue };
            out.entry((kind, id)).or_default().tags.push(name);
        }
        Ok(out)
    }

    /// One item's labels (empty if it has none).
    pub fn label(&self, kind: ItemKind, id: &str) -> Result<LabelRow> {
        let conn = self.conn();
        let (pinned_at_ms, color) = conn
            .query_row(
                "SELECT pinned_at_ms, color FROM item_labels WHERE kind = ?1 AND item_id = ?2",
                params![kind.as_str(), id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .unwrap_or((None, None));
        let mut stmt = conn.prepare(
            "SELECT t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id
             WHERE it.kind = ?1 AND it.item_id = ?2 ORDER BY t.name COLLATE NOCASE",
        )?;
        let tags = stmt.query_map(params![kind.as_str(), id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(LabelRow { pinned_at_ms, color, tags })
    }

    /// Pins the item at `pinned_at_ms`, or unpins it with `None`.
    pub fn set_pinned(&self, kind: ItemKind, id: &str, pinned_at_ms: Option<i64>) -> Result<()> {
        self.set_label_column(kind, id, "pinned_at_ms", pinned_at_ms.map(rusqlite::types::Value::Integer))
    }

    /// Sets the item's color mark, or clears it with `None`. The database
    /// refuses names other than the six colors.
    pub fn set_color(&self, kind: ItemKind, id: &str, color: Option<&str>) -> Result<()> {
        self.set_label_column(kind, id, "color", color.map(|c| rusqlite::types::Value::Text(c.to_owned())))
    }

    fn set_label_column(
        &self,
        kind: ItemKind,
        id: &str,
        column: &'static str,
        value: Option<rusqlite::types::Value>,
    ) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute(
            &format!(
                "INSERT INTO item_labels (kind, item_id, {column}) VALUES (?1, ?2, ?3)
                 ON CONFLICT (kind, item_id) DO UPDATE SET {column} = excluded.{column}"
            ),
            params![kind.as_str(), id, value],
        )?;
        tx.execute(
            "DELETE FROM item_labels WHERE kind = ?1 AND item_id = ?2 AND pinned_at_ms IS NULL AND color IS NULL",
            params![kind.as_str(), id],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Replaces the item's tags with `tags`, given as `(id, name)`. The id
    /// is only used for a name no tag has yet; an existing tag (whatever its
    /// case) is reused. Tags left on no item are deleted.
    pub fn set_tags(&self, kind: ItemKind, id: &str, tags: &[(String, String)], now_ms: i64) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM item_tags WHERE kind = ?1 AND item_id = ?2", params![kind.as_str(), id])?;
        for (tag_id, name) in tags {
            tx.execute(
                "INSERT INTO tags (id, name, created_at_ms) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO NOTHING",
                params![tag_id, name, now_ms],
            )?;
            tx.execute(
                "INSERT OR IGNORE INTO item_tags (kind, item_id, tag_id)
                 SELECT ?1, ?2, id FROM tags WHERE name = ?3",
                params![kind.as_str(), id, name],
            )?;
        }
        drop_unused_tags(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Every tag, by name.
    pub fn tags(&self) -> Result<Vec<TagRow>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT t.id, t.name, t.created_at_ms,
                (SELECT count(*) FROM item_tags it WHERE it.tag_id = t.id AND it.kind = 'chat' AND {LIVE_ITEM}),
                (SELECT count(*) FROM item_tags it WHERE it.tag_id = t.id AND it.kind = 'note' AND {LIVE_ITEM})
             FROM tags t ORDER BY t.name COLLATE NOCASE"
        ))?;
        let rows = stmt.query_map([], |r| {
            Ok(TagRow { id: r.get(0)?, name: r.get(1)?, created_at_ms: r.get(2)?, chats: r.get(3)?, notes: r.get(4)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Renames a tag on every item that carries it. If another tag already
    /// has the name (whatever its case), the two become one, under that
    /// tag. Returns the id of the tag that now has the name, or `None` if
    /// `id` does not exist.
    pub fn rename_tag(&self, id: &str, name: &str) -> Result<Option<String>> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        if tx.query_row("SELECT 1 FROM tags WHERE id = ?1", [id], |_| Ok(())).optional()?.is_none() {
            return Ok(None);
        }
        let other: Option<String> = tx
            .query_row("SELECT id FROM tags WHERE name = ?1 AND id <> ?2", params![name, id], |r| r.get(0))
            .optional()?;
        let kept = match other {
            Some(other) => {
                tx.execute(
                    "INSERT OR IGNORE INTO item_tags (kind, item_id, tag_id)
                     SELECT kind, item_id, ?2 FROM item_tags WHERE tag_id = ?1",
                    params![id, other],
                )?;
                tx.execute("DELETE FROM tags WHERE id = ?1", [id])?;
                other
            }
            None => {
                tx.execute("UPDATE tags SET name = ?2 WHERE id = ?1", params![id, name])?;
                id.to_owned()
            }
        };
        tx.commit()?;
        Ok(Some(kept))
    }

    /// Takes the tag off every item and deletes it. Returns false if it
    /// does not exist.
    pub fn delete_tag(&self, id: &str) -> Result<bool> {
        Ok(self.conn().execute("DELETE FROM tags WHERE id = ?1", [id])? > 0)
    }
}

fn drop_unused_tags(tx: &Transaction<'_>) -> Result<()> {
    tx.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM item_tags)", [])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store_with_items() -> Store {
        let store = Store::open_in_memory().unwrap();
        store
            .conn()
            .execute_batch(
                "INSERT INTO conversations (id, title) VALUES ('c1', 'One'), ('c2', 'Two');
                 INSERT INTO notes (id, title, body, revision, created_at_ms, updated_at_ms)
                     VALUES ('n1', 'Note', '', 1, 1, 1);",
            )
            .unwrap();
        store
    }

    fn tags(names: &[&str]) -> Vec<(String, String)> {
        names.iter().map(|n| (format!("id-{}", n.to_lowercase()), (*n).to_owned())).collect()
    }

    #[test]
    fn pins_and_colors_come_and_go() {
        let store = store_with_items();
        store.set_pinned(ItemKind::Chat, "c1", Some(10)).unwrap();
        store.set_color(ItemKind::Chat, "c1", Some("green")).unwrap();
        assert_eq!(
            store.label(ItemKind::Chat, "c1").unwrap(),
            LabelRow { pinned_at_ms: Some(10), color: Some("green".into()), tags: vec![] }
        );
        assert!(store.set_color(ItemKind::Chat, "c1", Some("pink")).is_err());
        store.set_pinned(ItemKind::Chat, "c1", None).unwrap();
        store.set_color(ItemKind::Chat, "c1", None).unwrap();
        assert!(store.label(ItemKind::Chat, "c1").unwrap().is_empty());
        assert!(store.labels().unwrap().is_empty(), "an item with nothing left has no row");
    }

    #[test]
    fn tags_are_shared_case_insensitively_and_cleaned_up() {
        let store = store_with_items();
        store.set_tags(ItemKind::Chat, "c1", &tags(&["Work", "ideas"]), 1).unwrap();
        store.set_tags(ItemKind::Note, "n1", &tags(&["work"]), 2).unwrap();
        assert_eq!(store.label(ItemKind::Note, "n1").unwrap().tags, ["Work"], "the first spelling is kept");
        let all = store.tags().unwrap();
        assert_eq!(
            all.iter().map(|t| (t.name.as_str(), t.chats, t.notes)).collect::<Vec<_>>(),
            [("ideas", 1, 0), ("Work", 1, 1)]
        );

        store.set_tags(ItemKind::Chat, "c1", &[], 3).unwrap();
        let names: Vec<_> = store.tags().unwrap().into_iter().map(|t| t.name).collect();
        assert_eq!(names, ["Work"], "ideas is on no item any more");

        let labels = store.labels().unwrap();
        assert_eq!(labels.len(), 1);
        assert_eq!(labels[&(ItemKind::Note, "n1".to_owned())].tags, ["Work"]);
    }

    #[test]
    fn renaming_onto_an_existing_tag_merges_them() {
        let store = store_with_items();
        store.set_tags(ItemKind::Chat, "c1", &tags(&["draft"]), 1).unwrap();
        store.set_tags(ItemKind::Chat, "c2", &tags(&["Drafts", "draft"]), 1).unwrap();
        let drafts = store.tags().unwrap().into_iter().find(|t| t.name == "Drafts").unwrap();
        let draft = store.tags().unwrap().into_iter().find(|t| t.name == "draft").unwrap();

        assert_eq!(store.rename_tag(&draft.id, "DRAFTS").unwrap(), Some(drafts.id.clone()));
        assert_eq!(store.label(ItemKind::Chat, "c1").unwrap().tags, ["Drafts"]);
        assert_eq!(store.label(ItemKind::Chat, "c2").unwrap().tags, ["Drafts"]);

        assert_eq!(store.rename_tag(&drafts.id, "drafts").unwrap(), Some(drafts.id.clone()), "a change of case");
        assert_eq!(store.label(ItemKind::Chat, "c1").unwrap().tags, ["drafts"]);
        assert_eq!(store.rename_tag("missing", "x").unwrap(), None);

        assert!(store.delete_tag(&drafts.id).unwrap());
        assert!(store.labels().unwrap().is_empty());
    }

    #[test]
    fn counts_leave_out_trashed_notes_and_trash_keeps_the_tags() {
        let store = store_with_items();
        store.set_tags(ItemKind::Note, "n1", &tags(&["kept"]), 1).unwrap();
        store.set_note_trashed("n1", Some(5)).unwrap();
        assert!(!store.item_exists(ItemKind::Note, "n1").unwrap());
        assert_eq!(store.tags().unwrap()[0].notes, 0);
        store.set_note_trashed("n1", None).unwrap();
        assert_eq!(store.label(ItemKind::Note, "n1").unwrap().tags, ["kept"]);

        store.delete_note("n1").unwrap();
        assert!(store.tags().unwrap().is_empty(), "deleting the note for good drops its tag");
    }
}
