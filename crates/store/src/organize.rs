//! Pins, color marks and tags (v1.3.0), shared by chats and notes, and chat
//! groups (v1.3.3). The API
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
    /// The chat group it is in (chats only, v1.3.3).
    pub group_id: Option<String>,
    /// When it was archived (v1.3.4).
    pub archived_at_ms: Option<i64>,
    /// The note folder it sits in (chats only, v1.3.5).
    pub folder_id: Option<String>,
}

impl LabelRow {
    pub fn is_empty(&self) -> bool {
        self.pinned_at_ms.is_none()
            && self.color.is_none()
            && self.tags.is_empty()
            && self.group_id.is_none()
            && self.archived_at_ms.is_none()
            && self.folder_id.is_none()
    }
}

/// Removes label rows that no longer hold anything.
pub(crate) const DROP_EMPTY_LABELS: &str = "DELETE FROM item_labels
     WHERE pinned_at_ms IS NULL AND color IS NULL AND group_id IS NULL AND archived_at_ms IS NULL
         AND folder_id IS NULL";

/// A named group of chats (v1.3.3).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupRow {
    pub id: String,
    pub name: String,
    pub created_at_ms: i64,
    /// Chats in it that are not in the trash.
    pub chats: u32,
}

/// A saved filter for the chat or notes list (v1.3.4).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SmartListRow {
    pub id: String,
    pub kind: ItemKind,
    pub name: String,
    /// The filter as the UI wrote it (a JSON object).
    pub filter: String,
    pub created_at_ms: i64,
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
    /// One of the six colors, or none (v1.3.3).
    pub color: Option<String>,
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
        let mut stmt = conn.prepare(
            "SELECT kind, item_id, pinned_at_ms, color, group_id, archived_at_ms, folder_id FROM item_labels",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<i64>>(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get::<_, Option<i64>>(5)?,
                r.get(6)?,
            ))
        })?;
        for row in rows {
            let (kind, id, pinned_at_ms, color, group_id, archived_at_ms, folder_id) = row?;
            let Some(kind) = ItemKind::parse(&kind) else { continue };
            let label = out.entry((kind, id)).or_default();
            label.pinned_at_ms = pinned_at_ms;
            label.color = color;
            label.group_id = group_id;
            label.archived_at_ms = archived_at_ms;
            label.folder_id = folder_id;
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
        let mut label = conn
            .query_row(
                "SELECT pinned_at_ms, color, group_id, archived_at_ms, folder_id FROM item_labels
                 WHERE kind = ?1 AND item_id = ?2",
                params![kind.as_str(), id],
                |r| {
                    Ok(LabelRow {
                        pinned_at_ms: r.get(0)?,
                        color: r.get(1)?,
                        tags: Vec::new(),
                        group_id: r.get(2)?,
                        archived_at_ms: r.get(3)?,
                        folder_id: r.get(4)?,
                    })
                },
            )
            .optional()?
            .unwrap_or_default();
        let mut stmt = conn.prepare(
            "SELECT t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id
             WHERE it.kind = ?1 AND it.item_id = ?2 ORDER BY t.name COLLATE NOCASE",
        )?;
        label.tags = stmt.query_map(params![kind.as_str(), id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(label)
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
        tx.execute(DROP_EMPTY_LABELS, [])?;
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
                (SELECT count(*) FROM item_tags it WHERE it.tag_id = t.id AND it.kind = 'note' AND {LIVE_ITEM}),
                t.color
             FROM tags t ORDER BY t.name COLLATE NOCASE"
        ))?;
        let rows = stmt.query_map([], |r| {
            Ok(TagRow {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at_ms: r.get(2)?,
                chats: r.get(3)?,
                notes: r.get(4)?,
                color: r.get(5)?,
            })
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

    /// Sets a tag's color, or clears it with `None`. Returns false if the
    /// tag does not exist. The database refuses names other than the six.
    pub fn set_tag_color(&self, id: &str, color: Option<&str>) -> Result<bool> {
        Ok(self.conn().execute("UPDATE tags SET color = ?2 WHERE id = ?1", params![id, color])? > 0)
    }

    /// Every chat group, by name.
    pub fn chat_groups(&self) -> Result<Vec<GroupRow>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT g.id, g.name, g.created_at_ms,
                (SELECT count(*) FROM item_labels l JOIN conversations c ON c.id = l.item_id
                 WHERE l.kind = 'chat' AND l.group_id = g.id AND c.trashed_at_ms IS NULL)
             FROM chat_groups g ORDER BY g.name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(GroupRow { id: r.get(0)?, name: r.get(1)?, created_at_ms: r.get(2)?, chats: r.get(3)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The id of the group with this name (whatever its case), if any.
    pub fn chat_group_named(&self, name: &str) -> Result<Option<String>> {
        Ok(self.conn().query_row("SELECT id FROM chat_groups WHERE name = ?1", [name], |r| r.get(0)).optional()?)
    }

    pub fn chat_group_exists(&self, id: &str) -> Result<bool> {
        Ok(self.conn().query_row("SELECT 1 FROM chat_groups WHERE id = ?1", [id], |_| Ok(())).optional()?.is_some())
    }

    pub fn create_chat_group(&self, id: &str, name: &str, now_ms: i64) -> Result<()> {
        self.conn().execute(
            "INSERT INTO chat_groups (id, name, created_at_ms) VALUES (?1, ?2, ?3)",
            params![id, name, now_ms],
        )?;
        Ok(())
    }

    /// Returns false if the group does not exist.
    pub fn rename_chat_group(&self, id: &str, name: &str) -> Result<bool> {
        Ok(self.conn().execute("UPDATE chat_groups SET name = ?2 WHERE id = ?1", params![id, name])? > 0)
    }

    /// Deletes the group. Its chats stay, out of any group. Returns false
    /// if it does not exist.
    pub fn delete_chat_group(&self, id: &str) -> Result<bool> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute("UPDATE item_labels SET group_id = NULL WHERE group_id = ?1", [id])?;
        let gone = tx.execute("DELETE FROM chat_groups WHERE id = ?1", [id])? > 0;
        tx.execute(DROP_EMPTY_LABELS, [])?;
        tx.commit()?;
        Ok(gone)
    }

    /// Archives the items at `at_ms`, or takes them out of the archive with
    /// `None`, in one transaction. An item already archived keeps its time.
    pub fn set_archived(&self, kind: ItemKind, ids: &[String], at_ms: Option<i64>) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        for id in ids {
            tx.execute(
                "INSERT INTO item_labels (kind, item_id, archived_at_ms) VALUES (?1, ?2, ?3)
                 ON CONFLICT (kind, item_id) DO UPDATE SET archived_at_ms =
                     CASE WHEN excluded.archived_at_ms IS NULL THEN NULL
                          ELSE coalesce(item_labels.archived_at_ms, excluded.archived_at_ms) END",
                params![kind.as_str(), id, at_ms],
            )?;
        }
        tx.execute(DROP_EMPTY_LABELS, [])?;
        tx.commit()?;
        Ok(())
    }

    /// Every smart list, by list and then name.
    pub fn smart_lists(&self) -> Result<Vec<SmartListRow>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, kind, name, filter, created_at_ms FROM smart_lists ORDER BY kind, name COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, kind, name, filter, created_at_ms) = row?;
            if let Some(kind) = ItemKind::parse(&kind) {
                out.push(SmartListRow { id, kind, name, filter, created_at_ms });
            }
        }
        Ok(out)
    }

    /// Whether the list already has a smart list with this name (any case).
    pub fn smart_list_named(&self, kind: ItemKind, name: &str) -> Result<bool> {
        Ok(self
            .conn()
            .query_row("SELECT 1 FROM smart_lists WHERE kind = ?1 AND name = ?2", params![kind.as_str(), name], |_| {
                Ok(())
            })
            .optional()?
            .is_some())
    }

    pub fn create_smart_list(&self, row: &SmartListRow) -> Result<()> {
        self.conn().execute(
            "INSERT INTO smart_lists (id, kind, name, filter, created_at_ms) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![row.id, row.kind.as_str(), row.name, row.filter, row.created_at_ms],
        )?;
        Ok(())
    }

    /// Returns false if it does not exist.
    pub fn delete_smart_list(&self, id: &str) -> Result<bool> {
        Ok(self.conn().execute("DELETE FROM smart_lists WHERE id = ?1", [id])? > 0)
    }

    /// Puts the chats in a group, or takes them out of any with `None`,
    /// in one transaction.
    pub fn set_chat_group(&self, ids: &[String], group_id: Option<&str>) -> Result<()> {
        self.set_chats_place(ids, "group_id", group_id)
    }

    /// Puts the chats in a note folder (v1.3.5), or takes them out of any
    /// with `None`, in one transaction.
    pub fn set_chat_folder(&self, ids: &[String], folder_id: Option<&str>) -> Result<()> {
        self.set_chats_place(ids, "folder_id", folder_id)
    }

    fn set_chats_place(&self, ids: &[String], column: &'static str, place: Option<&str>) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        for id in ids {
            tx.execute(
                &format!(
                    "INSERT INTO item_labels (kind, item_id, {column}) VALUES ('chat', ?1, ?2)
                     ON CONFLICT (kind, item_id) DO UPDATE SET {column} = excluded.{column}"
                ),
                params![id, place],
            )?;
        }
        tx.execute(DROP_EMPTY_LABELS, [])?;
        tx.commit()?;
        Ok(())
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
            LabelRow { pinned_at_ms: Some(10), color: Some("green".into()), tags: vec![], ..LabelRow::default() }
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
    fn tag_colors_are_kept_until_the_tag_goes() {
        let store = store_with_items();
        store.set_tags(ItemKind::Chat, "c1", &tags(&["Work"]), 1).unwrap();
        let id = store.tags().unwrap()[0].id.clone();
        assert!(store.set_tag_color(&id, Some("orange")).unwrap());
        assert_eq!(store.tags().unwrap()[0].color.as_deref(), Some("orange"));
        assert!(store.set_tag_color(&id, Some("pink")).is_err());
        assert!(!store.set_tag_color("missing", None).unwrap());
        store.set_tags(ItemKind::Chat, "c1", &[], 2).unwrap();
        store.set_tags(ItemKind::Chat, "c1", &tags(&["Work"]), 3).unwrap();
        assert_eq!(store.tags().unwrap()[0].color, None, "a tag that went and came back starts plain");
    }

    #[test]
    fn chats_go_in_and_out_of_groups() {
        let store = store_with_items();
        store.create_chat_group("g1", "Trip", 1).unwrap();
        assert!(store.create_chat_group("g2", "trip", 1).is_err(), "names are unique whatever the case");
        assert_eq!(store.chat_group_named("TRIP").unwrap().as_deref(), Some("g1"));
        store.set_chat_group(&["c1".into(), "c2".into()], Some("g1")).unwrap();
        store.set_pinned(ItemKind::Chat, "c2", Some(4)).unwrap();
        assert_eq!(store.chat_groups().unwrap()[0].chats, 2);
        assert_eq!(store.label(ItemKind::Chat, "c1").unwrap().group_id.as_deref(), Some("g1"));

        store.conn().execute("UPDATE conversations SET trashed_at_ms = 9 WHERE id = 'c1'", []).unwrap();
        assert_eq!(store.chat_groups().unwrap()[0].chats, 1, "a chat in the trash is not counted");

        assert!(store.rename_chat_group("g1", "Holiday").unwrap());
        assert!(store.delete_chat_group("g1").unwrap());
        assert!(store.chat_groups().unwrap().is_empty());
        assert!(store.label(ItemKind::Chat, "c1").unwrap().is_empty(), "nothing is left on c1");
        assert_eq!(store.label(ItemKind::Chat, "c2").unwrap().pinned_at_ms, Some(4), "c2 keeps its pin");
        assert_eq!(store.labels().unwrap().len(), 1);
        assert!(!store.delete_chat_group("g1").unwrap());
    }

    #[test]
    fn chats_go_in_and_out_of_note_folders() {
        let store = store_with_items();
        store.create_folder("f1", None, "Trip", 1).unwrap();
        store.set_chat_folder(&["c1".into(), "c2".into()], Some("f1")).unwrap();
        store.set_color(ItemKind::Chat, "c2", Some("red")).unwrap();
        assert!(store.set_chat_folder(&["c1".into()], Some("missing")).is_err());
        assert_eq!(store.label(ItemKind::Chat, "c1").unwrap().folder_id.as_deref(), Some("f1"));
        assert_eq!(store.labels().unwrap()[&(ItemKind::Chat, "c2".to_owned())].folder_id.as_deref(), Some("f1"));

        assert!(store.delete_folder("f1").unwrap(), "chats do not hold a folder back");
        let labels = store.labels().unwrap();
        assert_eq!(labels.len(), 1, "nothing is left on c1");
        let c2 = &labels[&(ItemKind::Chat, "c2".to_owned())];
        assert_eq!((c2.folder_id.as_deref(), c2.color.as_deref()), (None, Some("red")));
    }

    #[test]
    fn archiving_keeps_the_first_time_and_unarchiving_clears_it() {
        let store = store_with_items();
        store.set_archived(ItemKind::Chat, &["c1".into()], Some(5)).unwrap();
        store.set_archived(ItemKind::Chat, &["c1".into(), "c2".into()], Some(9)).unwrap();
        assert_eq!(store.label(ItemKind::Chat, "c1").unwrap().archived_at_ms, Some(5));
        assert_eq!(store.label(ItemKind::Chat, "c2").unwrap().archived_at_ms, Some(9));
        store.set_archived(ItemKind::Chat, &["c1".into(), "c2".into()], None).unwrap();
        assert!(store.labels().unwrap().is_empty(), "nothing is left once both are back");
    }

    #[test]
    fn smart_lists_are_kept_per_list() {
        let store = store_with_items();
        let row = |id: &str, kind, name: &str| SmartListRow {
            id: id.into(),
            kind,
            name: name.into(),
            filter: "{}".into(),
            created_at_ms: 1,
        };
        store.create_smart_list(&row("s1", ItemKind::Chat, "Work")).unwrap();
        store.create_smart_list(&row("s2", ItemKind::Note, "work")).unwrap();
        assert!(store.create_smart_list(&row("s3", ItemKind::Chat, "WORK")).is_err());
        assert!(store.smart_list_named(ItemKind::Chat, "wOrK").unwrap());
        assert_eq!(store.smart_lists().unwrap().len(), 2);
        assert!(store.delete_smart_list("s1").unwrap());
        assert!(!store.delete_smart_list("s1").unwrap());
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
