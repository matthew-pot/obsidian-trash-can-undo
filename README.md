**English** | [日本語](README.ja.md) | [简体中文](README.zh.md) | [한국어](README.ko.md) | [Español](README.es.md) | [Português (Brasil)](README.pt-BR.md)

# Trash Can Undo

> Status: 0.3.0. See [CHANGELOG.md](CHANGELOG.md).

## What it does

- Keeps a copy of every file or folder just before it is deleted — from the file explorer, a command, the CLI or another plugin.
- **Ctrl/Cmd+Z** restores the last deletion when there is nothing else to undo, such as right after deleting in the file explorer. Files deleted together (several selected at once) come back together. Press again to restore the one before.
- On Mac, **Edit › Undo** in the menu bar does the same.
- In a note, Ctrl/Cmd+Z restores the deletion only if you have not edited that note since; otherwise it undoes your edit as usual. Text fields (such as renaming) and dialogs are never affected.
- A notice with an **Undo** button appears after deleting.
- **Every edit to a note** is kept too, however short: what you add, delete or rewrite. Undo any of them from the trash can, in any order, even after the note's own undo history is gone (after closing the note or restarting). The place is found by the text around it; if that part has changed since, the note is left alone and you can copy the text instead. Continuous typing counts as one edit, and undoing an edit can itself be undone. Ctrl/Cmd+Z in the note still undoes your edits as usual.
- The **trash can** at the bottom right shows how many items are kept. Click it to see them, filter them, restore them one by one or all at once, or delete them forever.
- Files go back to where they were, with their created and modified times. If something with the same name is there now, the restored one is named like `Note 1.md`. Folders come back with everything in them. Files that were open in a tab are opened again.
- Works whatever *Deleted files* is set to in *Settings › Files and links* — even *Permanently delete*.
- Commands: *Restore the last deleted files* and *Open trash can*.
- The interface and settings are available in 15 languages, following Obsidian's language setting.

## Settings

| Setting | Default |
|---|---|
| Undo deleting with Ctrl/Cmd+Z | On |
| Also in the editor | On |
| Time limit for Ctrl/Cmd+Z | 10 minutes (older deletions are restored from the trash can) |
| Show a notice after deleting | On |
| Reopen restored files | On |
| Keep edits in notes | On |
| Trash can in the status bar / ribbon | Status bar on desktop, ribbon on mobile |
| Keep for | 30 days |
| Largest deletion to keep | 100 MB |
| Total size | 1000 MB |

## How it works and limits

- Copies are kept in `<config folder>/plugins/trash-can-undo/stash/` on this device only. They are not part of your notes and are not synced.
- Obsidian's own deletion still happens as before, so a restored file may also still be in the system trash or the vault's `.trash` folder.
- Files changed or removed outside Obsidian (Finder, sync from another device) are not caught.
- Deletions larger than *Largest deletion to keep* are not kept; a notice says so.
- Edits are caught when the note is saved, so they include changes by other plugins and Obsidian Sync. Only Markdown notes are watched.

## Installation (manual)

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/trash-can-undo/`, then turn on **Trash Can Undo** in *Settings › Community plugins*.

## Development

```sh
npm install
npm run dev     # watch build
npm test        # unit tests
npm run lint && npm run lint:rules && npm run typecheck
```
