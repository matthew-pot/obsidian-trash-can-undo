// 英語の辞書。これを基準の型にする。英語の文言は文頭だけ大文字にする（Obsidianの指針）。
// 件数を含む文言は { one, other } の2形を持つ。

export const en = {
  "name": "Trash Can Undo",
  "command.undo": "Restore the last deleted files",
  "command.open": "Open trash can",

  "status.tooltip": { one: "Trash can: {count} item", other: "Trash can: {count} items" },
  "status.empty": "Trash can is empty",

  "notice.deleted": "Deleted {name}",
  "notice.deletedMany": { one: "Deleted {count} item", other: "Deleted {count} items" },
  "notice.undo": "Undo",
  "notice.restored": "Restored {name}",
  "notice.restoredMany": { one: "Restored {count} item", other: "Restored {count} items" },
  "notice.restoreFailed": "Could not restore {name}: {error}",
  "notice.nothing": "Nothing to restore",
  "notice.tooLarge": "{name} is too large to keep a copy, so deleting it cannot be undone",
  "notice.captureFailed": "Could not keep a copy of {name}, so deleting it cannot be undone: {error}",

  "modal.title": "Trash can",
  "modal.summary": { one: "{count} item, {size}", other: "{count} items, {size}" },
  "modal.empty": "Nothing has been deleted.",
  "modal.filter": "Filter",
  "modal.restore": "Restore",
  "modal.restoreAll": "Restore all",
  "modal.delete": "Delete forever",
  "modal.emptyTrash": "Empty trash can",
  "modal.confirm": "Click again to confirm",
  "modal.folderFiles": { one: "Folder, {count} file", other: "Folder, {count} files" },
  "modal.inRoot": "Vault root",

  "settings.undo": "Undo",
  "settings.undoKey.name": "Undo deleting with Ctrl/Cmd+Z",
  "settings.undoKey.desc": "Pressing Ctrl+Z (Cmd+Z on Mac) restores the last deleted files when nothing else would be undone, such as in the file explorer.",
  "settings.undoInEditor.name": "Also in the editor",
  "settings.undoInEditor.desc": "When the cursor is in a note and you have not edited it since deleting, Ctrl/Cmd+Z restores the deleted files too.",
  "settings.undoWindow.name": "Time limit for Ctrl/Cmd+Z (minutes)",
  "settings.undoWindow.desc": "Files deleted longer ago than this are restored only from the trash can. 0 means no limit.",
  "settings.noticeOnDelete.name": "Show a notice after deleting",
  "settings.noticeOnDelete.desc": "The notice has an undo button.",
  "settings.reopen.name": "Reopen restored files",
  "settings.reopen.desc": "Files that were open in a tab when they were deleted are opened again after restoring.",
  "settings.display": "Display",
  "settings.statusBar.name": "Trash can in the status bar",
  "settings.ribbon.name": "Trash can in the ribbon",
  "settings.ribbon.desc": "The status bar is not shown on phones and tablets, so use this there.",
  "settings.storage": "Storage",
  "settings.storage.desc": "Copies are kept in this plugin's folder inside the config folder, on this device only.",
  "settings.keepDays.name": "Keep for (days)",
  "settings.keepDays.desc": "Older copies are removed. 0 means keep until removed by hand.",
  "settings.maxEntry.name": "Largest deletion to keep (MB)",
  "settings.maxEntry.desc": "Files or folders larger than this are deleted without a copy. 0 means no limit.",
  "settings.maxTotal.name": "Total size (MB)",
  "settings.maxTotal.desc": "When the copies grow past this, the oldest are removed. 0 means no limit.",
  "settings.usage": { one: "{count} item, {size} in use", other: "{count} items, {size} in use" },
};

export type Dictionary = { [K in keyof typeof en]: (typeof en)[K] extends string ? string : PluralForms };
export type MessageKey = keyof typeof en;
/** Intl.PluralRules の分類ごとの形。other は必須。 */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
