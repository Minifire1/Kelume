/**
 * What each version brought, as shown in the "What's new" panel. Kept in
 * the app, so the panel works offline and needs no request. Newest first;
 * add an entry with every release (the test checks the running version has
 * one).
 */
export interface ReleaseNotes {
  version: string;
  /** One line under the version number. */
  summary: string;
  /** Markdown list of what changed, in the user's words. */
  notes: string;
}

export const RELEASES: ReleaseNotes[] = [
  {
    version: "1.4.3",
    summary: "Import notes from Obsidian or a folder, and save one chat or note as Markdown or PDF.",
    notes: `- **Import.** **Import** at the foot of the notes list (or **Ctrl+K**) brings in an Obsidian vault or any folder of Markdown files, with its folders, tags, links and pictures. Your folder is only read, and everything lands in one new notes folder.
- **Export one chat or note.** **Export .md** writes a Markdown file. **PDF** opens the Windows print window, where **Save as PDF** puts it wherever you like.`,
  },
  {
    version: "1.4.2",
    summary: "Keep a note next to your chat, and turn a long chat into a note.",
    notes: `- **Note beside.** Press **Note beside** at the top of a chat, or **Beside chat** on a note, to see and edit both at once. Drag the line between them to change the width.
- **Summarize to note.** One press at the top of a chat writes what it was about, the decisions and the next steps into a new note. A model on this PC writes it, so nothing is sent anywhere. Check names and numbers: a model can get them wrong.`,
  },
  {
    version: "1.4.1",
    summary: "See what changed between versions of a note, and put pictures in your notes.",
    notes: `- **What changed.** Pick a version in a note's **History** to see the words that were added and removed. **Compared with now** shows how it differs from the note today, and **Full text** shows it whole.
- **Pictures.** Paste a picture into a note, drop a file on it, or press **Image** in the toolbar. PNG, JPEG, GIF and WebP up to 10 MB. Exports include them.
- **Fixed.** A note with **&** is saved the way you typed it.`,
  },
  {
    version: "1.4.0",
    summary: "Link your notes to each other, see what links where, and a word count.",
    notes: `- **Links.** Type **[[** in a note and pick another one. **Ctrl+click** a link to open it; a dashed link names a note you have not written yet, and Ctrl+click creates it. **[[Title|other words]]** shows your own words.
- **Linked from.** The **Links** button on a note shows which notes link to it, with the line around each link, and what it links to.
- **Links follow renames.** Change a note's title and the links to it change too, one by one or with **Rename** after **Select**.
- **Word count.** Each note shows its words and reading time under the title.`,
  },
  {
    version: "1.3.5",
    summary: "Find and merge duplicate notes, keep chats in note folders, rename many at once, and restore from Ctrl+K.",
    notes: `- **Duplicates.** **Duplicates** at the foot of the notes list (or "Find duplicate notes" in **Ctrl+K**) shows notes whose text is nearly the same. Pick which to keep and see what would be added first. **Merge** adds what only the others say to it and moves them to the trash. **Undo** puts it all back. It runs on this PC, with no model.
- **Chats in note folders.** A chat's **⋯** menu (or **Folder** after **Select**) puts it in one of your note folders. It shows under the folder in Notes and stays in the chat list. Drag it between folders there.
- **Recently deleted.** **Ctrl+K** and **Ctrl+O** list what you deleted last. Pick one to restore and open it.
- **Rename many.** **Rename** after **Select** adds text before or after the titles, finds and replaces, or numbers them, showing the new titles first. **Replace all** beside **Tag** swaps the selection's tags for one.`,
  },
  {
    version: "1.3.4",
    summary: "Archive, smart lists, your pinned items on Home, and tag ideas from your local model.",
    notes: `- **Archive.** **Archive** in a chat's or note's **⋯** menu (or after **Select**) hides it from the list, Home and Ctrl+O without deleting anything. **Archived** at the foot of each list shows them; **Take out of the archive** brings one back. In Ctrl+O an archived item still turns up when you type its name.
- **Smart lists.** When the chat or notes list is filtered or sorted, **Save as smart list** keeps that filter under a name in a row above the list. One click shows it again. Ctrl+K lists every smart list, and opens either archive.
- **Pinned on Home.** Every pinned chat and note sits in a strip on Home, most recently pinned first.
- **Tag ideas.** **Suggest tags** in the **⋯** menu asks your local model for up to three tags (it never goes to a cloud model). Click one to add it, or **ignore**.`,
  },
  {
    version: "1.3.3",
    summary: "Colored tags, chat groups, lists that remember how you left them, and #tags as you type.",
    notes: `- **Tag colors.** In **Settings › Tags**, give any tag one of six colors. A small mark of that color shows next to the tag in the chat list, the notes list and **Ctrl+O**, which now shows tags too.
- **Lists remember.** The chat list keeps its sort, date and model filter, tag and color filter, and folded groups between starts. The notes list keeps its filter and folded folders.
- **Chat groups.** Open a chat's **⋯** menu and pick a group, or **New group…** to make one. Grouped chats sit under the group's name in the chat list. Click the name to fold it. Drag a chat onto a group to move it there, or use **Group** after **Select** to move several at once. **rename** and **delete** are beside each group's name. Deleting a group keeps its chats.
- **Quick tag.** End a message with tags, like "Plan the route #trip", and the chat gets tagged #trip. The tags are not sent. The same works at the end of a note's title (press Enter). A number on its own, like #42, stays as text, and so does anything inside a code block.`,
  },
  {
    version: "1.3.2",
    summary: "Work on many chats or notes at once, and a trash for chats with 30 days to change your mind.",
    notes: `- **Select.** Press **Select** above the chat list or the notes list (or Ctrl+click a row), then tick chats or notes. Shift+click ticks everything in between, **All** ticks the whole list. Then **Tag** adds or takes off a tag on all of them, **Export** saves them as Markdown files in one new folder, and **Move to trash** puts them in the trash. **Done** or Esc leaves.
- **Chat trash.** **Move to trash** in a chat's header (it used to be Delete) no longer deletes anything: the chat goes to **Trash** at the foot of the chat list, with its messages, pins and tags, and can be restored from there.
- **Undo.** After anything goes to the trash, a notice in the corner offers **Undo** for a few seconds (Ctrl+Z works too).
- **30 days.** Both trashes now delete what has been in them for 30 days, and each item says how long it has left. Notes that were already in the trash get their full 30 days from today. **Delete for good** and **Empty trash** still ask first.
- **Ctrl+K** opens either trash: type "trash".`,
  },
  {
    version: "1.3.1",
    summary: "Folders you can fold and drag, and a sorted, filterable chat list.",
    notes: `- **Folder tree.** Click a folder's name in Notes to fold it shut or open it. Drag a note or a whole folder onto another folder to move it there, or drop it on empty space to take it out of its folder. **move** beside a folder's name does the same from a list.
- **Sort and filter chats.** Above the chat list, **Sort and filter** sorts by newest, oldest, title or model, and narrows the list to a date range or one model.`,
  },
  {
    version: "1.3.0",
    summary: "Pin, color-mark and tag your chats and notes, and filter by them.",
    notes: `- **Pin.** Open the **⋯** menu at the end of a chat or note and choose **Pin to top**. Pinned items sit in a **Pinned** group at the top of their list, most recently pinned first, even when a note is inside a folder.
- **Color marks.** Pick one of six colors in the same menu. A small colored square shows in the list and in **Ctrl+O**.
- **Tags.** Type a tag in the menu and press Enter. A chat or note can carry up to 12 tags, and chats and notes share the same tags. Tags show under the title.
- **Filter.** Once something is tagged or colored, a line under the search box lets you show only one tag or one color. In Notes, a filter shows the matches as one flat list.
- **Ctrl+O** lists pinned items first and also finds items by tag (type #work).
- **Settings › Tags** lists every tag with how many chats and notes use it. Rename one (onto another tag's name it joins the two) or delete it; your chats and notes always stay.
- Renaming stays where it was: the chat's header and the note's title.`,
  },
  {
    version: "1.2.5",
    summary: "A clearer Today on Home, the right model name, Unload, and an option to close to the tray.",
    notes: `- **Close to tray.** Turn on **Settings › Window › Close to tray** and the close button hides Kelume next to the Windows clock instead of quitting. Click the icon to bring it back; **Quit Kelume** in its menu still quits. Off unless you turn it on.
- **Unload.** A model in memory on Home's **Models on this PC** now has an **Unload** button that frees its memory straight away.
- **Always up to date.** Kelume now looks at Ollama again the moment it unloads a model by itself, so "in memory", the dial and the top bar no longer go stale.
- **Fixed:** Home's **Today** said "1 active hour" after a single reply, which read like time spent. It now gives the number of replies and when they came, for example "3 replies" with "09:05 to 18:00" under it.
- **Fixed:** the model name under the light on Home showed the first model in Ollama's list (for example gemma) while another was in use. It now shows the same model as the top bar: the one writing, else the one you used last.`,
  },
  {
    version: "1.2.4",
    summary: "A Kelume icon in the notification area, and lighter lights when nothing is happening.",
    notes: `- **Notification-area icon.** Kelume now has an icon next to the Windows clock. Click it to bring Kelume back; right-click for **New chat**, **New note**, **Hide or Show Kelume** and **Quit Kelume**.
- **Lighter at rest.** The slow idle movement of a loaded model now draws 20 times a second instead of 30, so it uses less power. With no model loaded, nothing is drawn at all.
- **Fixed:** at the Larger text size the "Settings" label sat tight against the edge of the side rail; the rail now grows with the text.`,
  },
  {
    version: "1.2.3",
    summary: "A command palette, a quick switcher, a shortcut list, and a fuller Home.",
    notes: `- **Command palette.** **Ctrl+K** now lists every command (go to a section, new chat, new note, zoom, updates) above the note search. Type a few letters and press Enter.
- **Quick switcher.** **Ctrl+O** jumps to any chat or note by its name.
- **Shortcut list.** **F1** (or **Ctrl+/**) shows every keyboard shortcut, grouped by where it works.
- **Home: This week.** Replies, chats started and notes written over the last seven days, with today lined up with the dial.
- **Home: models on this PC.** Your installed models with their size, which ones are in memory, and a **Load** button to wake one before you need it.
- **Chat scrollbars.** The chat and the chat list have a thin Kelume scrollbar instead of the Windows one.
- **Fixed:** the Local or Cloud tag under a reply's model name was clipped on its left edge.
- **Fixed:** a sideways scrollbar flashed along the bottom of Home (and other sections) while they slid in.`,
  },
  {
    version: "1.2.2",
    summary: "Smoother lights, sounds that vary a little, a notice when a reply is ready, and the right model name.",
    notes: `- **A smoother spine.** The light that runs down a reply while it is written now travels the whole message and fades in and out, instead of jumping back to the top.
- **Lights that keep going.** While a model is loaded, its light keeps a slow idle movement instead of coming to rest. It still stops under Reduced motion and while Kelume is hidden.
- **Sounds that vary.** Each sound changes a little every time (pitch, brightness, timing), so they never sound identical.
- **Reply notice.** When a reply finishes while you are on Home, Notes or Settings, a small notice appears in the corner; select it to open the chat.
- **The right model name.** The top bar now shows the model that is writing the reply, or the one that is loaded, instead of the first installed one.
- **Advanced.** The idle movement, sound variation and reply notice can each be switched off in **Settings › Appearance › Advanced** (folded away by default).`,
  },
  {
    version: "1.2.1",
    summary: "OMNIA is now Kelume, with your own colours, interface sounds, text size, zoom and a window that remembers.",
    notes: `- **A new name: Kelume.** Everything you saved comes with you. The first start moves your data folder and saved API key over to the new name. Installing this version replaces OMNIA, so you won't get two apps.
- **Your own colours.** **Settings › Appearance › Colors** changes each colour on its own, with five ready-made sets (Ember, Signal, Moss, Glacier, Mono), a warning when text would be hard to read, and a reset. Light and dark keep separate sets.
- **Interface sounds.** Ten soft sounds made by Kelume as they play. **Settings › Appearance › Sound** turns them on or off, sets the volume and lets you hear each one.
- **Text size and zoom.** **Settings › Appearance** has four text sizes, and zoom works anywhere with **Ctrl + mouse wheel**, **Ctrl +**, **Ctrl −** and **Ctrl+0**. Kelume keeps both.
- **Kelume remembers its window.** It opens where you left it, at the same size, maximized if it was, and reopens the chat you had open.
- **Smoother lights.** The living graphics now move at your screen's pace and wind down to rest instead of freezing.
- **Fixed:** text boxes were hidden in light mode.`,
  },
  {
    version: "1.2.0",
    summary: "A new look: Kelume now opens on a Home screen and shows what the model is doing.",
    notes: `- **Home.** Kelume opens on a Home screen: a dial that shows your loaded models, today's activity and cloud spend, with shortcuts to your last chat and notes. Press **Ctrl+H** to return to it.
- **A new look.** A dark, warm HUD style with a left rail, a top bar with search and the active model, and a status strip. Orange means local, ice blue means cloud.
- **A living model light.** A small light shows the real state of the model: asleep, waking, ready, thinking or speaking. It moves only while there is something to show.
- **Chat as a timeline.** Every message sits on a spine with its time, and a quiet contour pattern follows the newest reply.
- **Motion setting.** **Settings › Appearance › Motion** is Auto (follows Windows), Full or Reduced. With Reduced, nothing animates.
- **Search** lives in the top bar (**Ctrl+K**) instead of inside the notes list.`,
  },
  {
    version: "1.1.4",
    summary: "Kelume now tells you when a new version is out.",
    notes: `- **New version notices.** When a newer Kelume is published, the status bar says so. Select it to see the release page, then install the \`.msi\` as before. Kelume never downloads or installs anything by itself.
- **Private by design.** The check is one request to GitHub with nothing about you or this PC in it, made when Kelume starts and twice a day while it stays open. Turn it off in **Settings › Updates**; **Check now** still works when you want it.
- **What's new.** This panel opens once after each update. Find it again any time in **Settings › Updates**.
- **Fixed:** going to Settings or Notes while a reply was on its way reset the "Waiting for the model" clock, and back in the chat the reply could no longer be stopped. The chat now stays as you left it, and the reply keeps coming in while you are elsewhere.`,
  },
  {
    version: "1.1.3",
    summary: "Titles that follow the topic, richer replies, and search across your chats.",
    notes: `- **Titles follow the topic.** Every fourth exchange the local model checks the chat's name still fits. A name you typed is never replaced.
- **Tables, checklists and highlighted code** in replies, with a Copy button on each code block.
- **Local or Cloud on every reply**, so you always know where it was written.
- **Search my chats.** A switch under the message box sends excerpts of your best-matching other chats with your message.`,
  },
  {
    version: "1.1.2",
    summary: "Chats name themselves, and Ctrl+F finds text in the open chat.",
    notes: `- **Automatic chat titles** from the first exchange, written by the local model.
- **Find in chat** with Ctrl+F.
- **Fixed:** replies that stayed on "waiting for model" with a large Ollama context setting.`,
  },
  {
    version: "1.1.1",
    summary: "Copy, regenerate, edit and continue.",
    notes: `- **Message actions:** copy, regenerate, and edit and resend.
- **Stop generating**, and a **reply length** setting (Short, Normal, Long).
- **Continue** a reply that was cut off.`,
  },
];

/** Compares two "1.2.3" versions; a version that does not parse sorts first. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const parts = v.replace(/^v/, "").split(".").map(Number);
    return parts.length === 3 && parts.every((n) => Number.isInteger(n) && n >= 0) ? parts : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * The notes to show after updating to `current` from `lastSeen`: every
 * version in between, newest first. Without `lastSeen` (an update from
 * before 1.1.4) only the current version's.
 */
export function notesSince(current: string, lastSeen: string | null): ReleaseNotes[] {
  return RELEASES.filter(
    (r) =>
      compareVersions(r.version, current) <= 0 &&
      (lastSeen === null ? r.version === current : compareVersions(r.version, lastSeen) > 0),
  );
}
