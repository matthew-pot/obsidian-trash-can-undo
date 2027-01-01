# Changelog

All notable changes to Trash Can Undo. Versions follow the release tags on GitHub.

## 0.3.1 — 2027-01-01

### Changed
- The trash can in the status bar no longer shows a number next to it. The number of deleted files and folders is still in its tooltip.

## 0.3.0 — 2026-12-31

### Added
- Every edit to a note can be undone from the trash can, not only deletions of 30 characters or more: anything you add, delete or rewrite, however short. Continuous typing is kept as one edit, and undoing an edit can itself be undone.
- Text that other plugins append to a note is kept too.
- The trash can shows what was deleted and added, and can show only files and folders or only edits.

### Changed
- If the edited part has changed since, the note is left alone and the copy stays in the trash can.
- The number in the status bar counts deleted files and folders only.
- "Restore all" is now "Restore all files" and leaves edits alone.

### Removed
- The setting for the shortest text to keep.

### Fixed
- When a note was written twice at almost the same moment, for example by two plugins, one of the changes could be lost. This happened in 0.2.0 with "Keep text deleted from notes" on.
- Restoring something far down the trash can no longer jumps back to the top of the list.
- The trash can closes when the plugin is turned off, and no longer opens twice.

## 0.2.0 — 2026-12-14

### Added
- Text deleted from a note (30 characters or more by default) is kept in the trash can. Restoring it puts it back where it was in the note, even after the note's own undo history is gone. Ctrl/Cmd+Z is not affected, and text that comes back by undoing or pasting leaves the trash can by itself.
- Settings to turn this off and to change the shortest text to keep.
- A copy button for kept text in the trash can, and filtering by its content.

## 0.1.3 — 2026-12-13

### Changed
- The trash can in the status bar is larger and drawn in the theme's accent color, so it is easy to find in both light and dark mode.

## 0.1.2 — 2026-12-13

### Fixed
- Text typed just before deleting a note was lost on restore, because it had not been saved yet. Open notes are now saved before the copy is taken.
- After editing a note, Ctrl/Cmd+Z in the file explorer did not restore a deletion. Only edits to the editor or view you are in now take priority.
- In the trash can, the "delete forever" and "empty trash" buttons acted on a single click after their first use.
- A restored file could collide with a file whose name differs only in letter case, or one Obsidian had not indexed yet.
- Ctrl/Cmd+Z on Dvorak and similar layouts: the key that types Z is used, not the QWERTY position.
- With "Undo deleting with Ctrl/Cmd+Z" turned off, **Edit › Undo** still restored deletions.
- **Edit › Undo** now reaches the focused web page (for example in the web viewer) when there is nothing to restore.
- Large files deleted together could be split into separate undo steps.
- If the trash can list cannot be read at startup, new deletions are still kept.

### Changed
- The menu bar is only changed while a deletion can be undone, and is put back afterwards.

## 0.1.1 — 2026-12-13

### Changed
- The plugin description mentions **Edit › Undo**.
- Times in the trash can use the browser's own formatting instead of Obsidian's moment.
- Release files now come with GitHub artifact attestations.

### Fixed
- **Edit › Undo** in the menu bar could fail to restore a file deleted from the file explorer, because Obsidian set its own menu again a moment after the deletion.

## 0.1.0 — 2026-12-12

### Added
- A copy of every file or folder is kept just before it is deleted, whatever the *Deleted files* setting is.
- Ctrl/Cmd+Z restores the last deletion when there is nothing else to undo (and in a note that has not been edited since). Files deleted together come back together.
- On Mac, **Edit › Undo** in the menu bar restores the last deletion in the same cases.
- A notice with an **Undo** button after deleting.
- A trash can in the status bar (or ribbon) that lists kept items to restore or delete forever.
- Restored files keep their created and modified times, get a number if the name is taken, and reopen if they were open.
- Settings for the shortcut, time limit, notice, display, how long and how much to keep.
- The interface and settings in 15 languages: English, Japanese, Simplified and Traditional Chinese, Korean, French, German, Spanish, Brazilian Portuguese, Italian, Indonesian, Turkish, Ukrainian, Vietnamese and Russian (translations other than English and Japanese are AI drafts; corrections are welcome).
