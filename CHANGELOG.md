# Changelog

All notable changes to Trash Can Undo. Versions follow the release tags on GitHub.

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
