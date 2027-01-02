# Kelume user guide

Kelume 1.1 is a workspace for talking with AI models and keeping notes, on your own Windows PC.
It works offline with local models. A cloud model (Anthropic Claude) is optional, and nothing is
ever sent to it without you seeing and allowing that exact request.

## Install

1. Install [Ollama](https://ollama.com/download) and one model, for example run
   `ollama pull qwen3:8b` in a terminal. The README lists [which model suits your PC](../README.md#try-it).
2. Download the `.msi` from the newest release on the
   [Releases page](https://github.com/Minifire1/kelume/releases) and run it. The installer is not
   code-signed, so SmartScreen warns you: choose **More info**, then **Run anyway**.
3. Open **Kelume** from the Start menu. The first start shows a welcome page that checks Ollama
   and lets you pick light, dark or system colours. **Start using Kelume** opens the app.

Installing a newer version over an older one keeps your data.

## Getting around

| Keys | Does |
| --- | --- |
| `Ctrl+1`, `Ctrl+2`, `Ctrl+3` | Chat, Notes, Settings |
| `Ctrl+K` | Search notes from anywhere |
| `Ctrl+N` | New conversation (in Chat) or new note (in Notes) |
| `Ctrl+F` | Find text in the open conversation; `Enter` / `Shift+Enter` next / previous, `Esc` closes |
| `Ctrl+S` | Save the note now (it also saves on its own) |
| `Enter`, `Shift+Enter` | Send the message, new line |
| `Esc` in the message box | Stop the reply (same as **Stop generating**) |
| `Enter`, `Esc` while editing a message | Send it again, cancel the edit |
| `Ctrl +`, `Ctrl −`, `Ctrl 0` | Make everything larger, smaller, normal size |

## Chat

Pick a model from the list above the message box and type. Replies stream in; **Stop generating**
(or `Esc`) stops one and keeps what was written so far. Conversations are kept on the left; they
can be searched, renamed (**Rename** above the conversation) and moved to the trash (**Move to
trash**, see Trash below).

A new conversation is first named after your message. When the first reply from a local model is
done, that model writes a short title for it. Every fourth exchange after that (4, 8, 12, ...) the
model is asked whether the title still fits, and writes a new one if the conversation has moved
to another topic. A name you typed with **Rename** is never replaced. Conversations with Claude
keep the name from your message: a title is never worth a cloud request. Conversations from
before 1.1.3 keep the name they had.

Each reply shows the model that wrote it and where it ran: **Local** (on this PC, through
Ollama) or **Cloud** (at Anthropic). Replies can contain tables, checklists and code; code with a
language is highlighted and has its own **Copy** button.

`Ctrl+F` finds text in the open conversation, in your messages and the replies. Matches are
marked, the bar says "2 of 5", and `Enter` / `Shift+Enter` move between them.

The first reply after a model starts can take a while: Ollama loads the model into memory
first. While nothing has arrived yet, the reply shows **Waiting for the model** with a timer, and
says so after 10 seconds. The next replies come quickly, as long as the model stays loaded
(Ollama unloads it after 5 idle minutes by default).

Under each message:

- **Copy** puts the text on the clipboard: your message as typed, a reply as Markdown.
- **Edit** on one of your messages lets you change it and send it again. The new text gets a new
  reply, and every message after the one you edited is removed. Notes attached to it go again.
- **Regenerate** on the last reply writes it again with the conversation's model. The old reply
  is replaced; what a Claude reply cost still counts against your cap.
- **Continue** appears when a reply stopped at the length limit ("Cut off at the reply length
  limit"). The model picks up where it stopped and the text is added to the same reply.

**Reply length** (Settings → Chat) sets how long replies should be, for every model:

| Setting | What models are asked | Longest reply |
| --- | --- | --- |
| Short | to answer in a few sentences | about 4,000 tokens on this PC, 8,000 with Claude |
| Normal (default) | nothing: the model decides | Ollama's own limit on this PC, 16,000 with Claude |
| Long | for full, detailed answers | Ollama's own limit on this PC, 32,000 with Claude |

The limit counts a model's reasoning too. A longer limit raises the most a Claude reply can cost,
which the consent screen shows before you allow it.

**Claude (optional).** In Settings → Cloud models, paste an Anthropic API key and set a monthly
cap. The key is kept in Windows Credential Manager. Claude models then appear in the model list.
Before each message to Claude, Kelume shows the full request, what it may cost and what is left of
your cap; you can leave earlier messages out. Nothing is sent until you choose **Allow once**.
Regenerate, Edit and Continue ask the same way when the conversation uses Claude.

## Finding a chat

Above the chat list, **Sort and filter** sorts by newest, oldest, title or model, and narrows the
list to a date range (today, 7 or 30 days) or to one model. A line under it says how many chats are
shown and has **Clear filters**. It works together with the title search.

## Notes

Notes are Markdown. Type `#` for a heading, `-` for a list, `**bold**`, and so on, or switch to
the Markdown view in the toolbar. Notes save on their own a second after you stop typing. Folders
can be nested (up to 8 levels): click a folder's name to fold it shut or open it, drag a note or a
folder onto another folder to move it there (drop on empty space in the list to take it out of its
folder), or use **move** beside a folder's name to pick where it goes. **History** shows earlier versions (see below). **Move to trash** can be undone; deleting from the trash asks first. A note, a folder
or all notes can be exported as `.md` files.

Edits made within ten minutes of each other are one version. Pick a version in **History** to see
**What changed** in it, or **Compared with now** for how it differs from the note as it is; the
changed words are marked, and unchanged lines are folded away. **Full text** shows the version as it
was. **Restore this version** keeps the current text as a version too.

**Images**: paste one into a note, drop a file on it, or press **Image** in the toolbar. PNG, JPEG,
GIF and WebP up to 10 MB. The image is kept inside Kelume with the note, so the original file can go.
Kelume takes out what a photo says about you (where and when it was taken, the camera) and leaves
your original file as it is.
Select it and press Backspace to take it out; the history still shows it. It is deleted once no note
and no kept version shows it. Exports put images in an `images` folder next to the notes. An image a
note shows from a website is not loaded: Kelume shows its description instead. Models are told that
a note has an image and its description, but do not see it.

Each note shows its **word count** and reading time (at 230 words a minute) under the title.

## Links between notes

Type `[[` in a note (or press **[[** in the toolbar) and pick another note from the list. The link
shows as highlighted words without the brackets, and Backspace right after it removes it. Write
`[[Title|other words]]` to say it your own way.
**Ctrl+click** a link to open the note. A dashed link names a note that does not exist yet;
Ctrl+click creates it. The Markdown view shows links with their brackets and takes them too, without the list or the clicks.

**Links** in a note's header opens a panel with the notes that link to it, each with the text around
the link, and the notes it links to. The number on the button is how many notes link here.

When you change a note's title, links to it get the new title once you leave the title box, and so
do links to notes renamed with **Rename** after **Select**. If another note already has the new
title, the links stay as they were and Kelume says so. Of several notes with the same title, a link
means the oldest. Links to a note in the trash work again once it is restored.

## Many at once and the trash

**Select** above the chat list or the notes list (or Ctrl+click a row) turns each row into a tick box.
Shift+click ticks every row between the last one and this one, **All** ticks the whole list (with a
filter on, everything it shows). The bar at the top then offers **Tag** (add a tag to every picked
item, or take off one they carry), **Export** (Markdown files in one new folder in `exports`; asks
once for the whole selection) and **Move to trash**. **Done** or `Esc` stops picking.

Chats and notes each have a **Trash** at the foot of their list. Moving something there never asks
and keeps everything: messages, history, pins and tags. A notice in the corner offers **Undo** for
ten seconds (`Ctrl+Z` works too, outside text boxes). In the trash, **Restore** puts an item back;
**Delete for good** and **Empty trash** ask first. Whatever has been in a trash for 30 days is deleted
for good on its own, and each item says how long it has left. Ctrl+K opens either trash (type
"trash").

**Rename** after **Select** adds text before or after the picked titles, finds and replaces, or
numbers them. The new titles are shown first, and **Undo** puts the old ones back. **Replace all**
beside **Tag** makes one tag the only tag on everything picked.

**Recently deleted.** **Ctrl+K** and **Ctrl+O** list the last things you deleted; pick one to
restore and open it.

## Duplicate notes

**Duplicates** at the foot of the notes list (or "Find duplicate notes" in **Ctrl+K**) shows notes
whose text is nearly the same, whatever their titles. Choose which one to keep and press **What
would be added** to see it first. **Merge** adds what only the others say to the kept note and
moves them to the trash. **Undo** puts everything back. It runs on your PC with no model.

## Chats in note folders

A chat's **⋯** menu (or **Folder** after **Select**) puts it in one of your note folders. It then
shows under that folder in Notes, and stays in the chat list too. Drag it to another folder, or
press **×** to take it out. Deleting a folder never deletes its chats.

## Pins, colors and tags

Every chat and note has a **⋯** menu at the end of its row (it shows when you point at the row or tab
to it). There you can **pin** it to the top of its list, give it one of six **color marks**, and add
**tags**. Chats and notes share the same tags, up to 12 per item. A tag is letters, digits, `-` and
`_`; spaces become `-` and a leading `#` is dropped. Once anything is tagged or colored, a line under
the search box shows only one tag or one color. **Ctrl+O** lists pinned items first and also finds items
by tag (type `#work`). **Settings › Tags** lists every tag, renames it (onto another tag's name it
joins the two) or deletes it. Deleting a tag, or a color mark, never deletes a chat or note.
Renaming a chat is in the conversation header, a note's title is in the note.

## Notes and chat together

- **Attach note** under the message box picks notes to send with the next message (up to 10).
  On a note, **Ask in chat** starts a new conversation with it attached.
- The model receives each note's full text before your message. The message keeps the version
  that was sent, listed under it as "Sent with this message"; editing the note later does
  not change the conversation.
- With Claude, the attached notes are shown in full on the consent screen before anything is sent.
- **Save as note** under a finished reply turns it into a new note, titled after the conversation.

## A note beside the chat

Press **Note beside** at the top of a chat (or **Beside chat** on a note, or Ctrl+K → **Open a
note beside the chat**) to see both at once. Pick a note by its title or make a new one. It is the
same editor as in Notes and saves the same way. Drag the line between them, or select it and use
the arrow keys, to change the width. In a narrow window the list of chats hides while the note is
open; Ctrl+O still switches chats. **Close** puts the note away.

## Summarizing a chat into a note

**Summarize to note** at the top of a chat writes what was discussed, the decisions and the next
steps into a new note, and opens it beside the chat. The note goes into the chat's note folder if
it has one, and the chat is not changed. It is always written by a local model (the chat's own, or
your usual one for a cloud chat), so nothing leaves this PC. A very long chat is read in parts,
which takes longer; **Stop summary** cancels and makes no note. Check the result: a model can miss
or misread things.

## Saving a chat or note as a file

At the top of a chat, or on a note, **Export .md** writes it as a Markdown file in the `exports`
folder of Kelume's data folder. **PDF** opens Windows' print window: pick **Save as PDF** and where
to put it, or a printer. Both ask first, like every export. Paper is always black on white, and
links between notes print as their words.

## Importing from Obsidian or a folder

**Import** at the foot of the notes list (or Ctrl+K → **Import notes from Obsidian or a folder**)
brings in an Obsidian vault or any folder of `.md` files. Pick the folder, check the counts, then
import. The folder is only read. Everything goes into one new notes folder that keeps your
subfolders, so nothing you already have changes; importing twice makes a second folder.

- The file name becomes the title, and the file's dates are kept.
- `tags` in the front matter become tags; the other properties stay at the top of the note.
- `[[links]]` keep working. Pictures (PNG, JPEG, GIF, WebP up to 10 MB) come with their notes.
- A note shown inside another (`![[Note]]`) becomes a link.
- Hidden folders such as `.obsidian` and `.trash` are skipped. PDFs, sound and other files stay
  where they are.

Anything that did not come over is listed at the end.

## Searching your other chats

Turn on **Search my chats** under the message box when your message is about something from
another conversation ("what did we decide about the Louvre tickets?"). When you send, Kelume
searches your other chats on this PC for the message's words, and sends excerpts of the best
matches (up to 3 chats, each the best matching question and reply) with it. The model is told
where they come from. Under your message they are listed as **Chat** links ("Sent with this
message"); click one to open that chat.

- It is asked for one message at a time: the switch turns off after sending.
- If no other chat matches, nothing is sent and your message stays in the box, so you can reword
  it or turn the search off.
- With Claude, the consent screen lists the chats ("With excerpts of your chat ...") and shows
  their text in full before anything leaves the PC. Nothing is sent until you allow it.
- Each chat used is recorded in the audit log as `chat.share`.

## Permissions and the audit log

Actions that cannot be undone or that move data (deleting, exporting, sending to a cloud model)
ask first: **Allow once**, **Always allow** where offered, or **Deny**. Settings → Permissions
lists standing grants and lets you revoke them. Settings → Audit log shows every decision, can
verify that nothing in it was changed, and can export it as CSV. It records which item was
affected (by id), never the text of messages or notes.

## Your data

Everything is in `%LOCALAPPDATA%\Kelume`: `kelume.db` (the database), `index.db` (the search index,
rebuilt when missing), `logs\` and `exports\`.

**Export everything** (Settings → Your data) writes one ZIP to `exports\` with a copy of the
database, every note as Markdown with its images, every conversation as a Markdown transcript, the audit log as
CSV, and a `manifest.json` listing each file with its hash. Your API key is never included.

To restore from an export: close Kelume, copy `kelume.db` from the ZIP into
`%LOCALAPPDATA%\Kelume` (replacing the one there) and start Kelume again.

Uninstalling leaves the data folder; delete it by hand for a clean slate.

## Updates

When a newer Kelume is published, the status bar says **Kelume x.y.z is available**. Select it to
open Settings → Updates, then **Get Kelume x.y.z** opens the release page in your browser: download
the `.msi` and install it over the version you have. Your data stays as it is. Kelume never
downloads or installs anything by itself.

To know, Kelume asks GitHub for the latest release when it starts and about twice a day while it
stays open. The request carries nothing about you, this PC or your data. Choose **Only when I ask**
in Settings → Updates to stop it; **Check now** still works.

After an update, **What's new** opens once with what changed. Open it again any time from
Settings → Updates.

## When something goes wrong

Settings → Diagnostics → **Run checks** checks the database, the search index, the audit log and
Ollama, and lists how much is stored. **Save report with logs** writes a ZIP you can attach to a
bug report on GitHub. It holds versions, counts and states, never message or note text, titles or
keys, and your Windows user folder is shown as `%USERPROFILE%`.

Common fixes:

- *Ollama is not running:* start Ollama, then **Check again** in Settings → Local models.
- *A model is missing:* `ollama pull <name>` in a terminal.
- *Replies take minutes to start:* Kelume asks Ollama for a context that fits the conversation
  (8,000 to 32,000 tokens), so Ollama's own **Context length** setting does not slow it down. If
  every first reply is still slow, the model may be too large for your graphics card: try a
  smaller one, or check `ollama ps` while it answers (the PROCESSOR column should say 100% GPU).
- *Search misses a note:* Settings → Notes → **Rebuild search index**.
