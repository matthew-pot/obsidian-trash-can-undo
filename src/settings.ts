import { Platform, PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import type { MessageKey } from "./i18n";
import { formatSize } from "./paths";
import type TrashCanUndoPlugin from "./main";

export interface Settings {
  undoKey: boolean;
  undoInEditor: boolean;
  undoWindowMinutes: number;
  noticeOnDelete: boolean;
  reopen: boolean;
  keepText: boolean;
  minTextChars: number;
  statusBar: boolean;
  ribbon: boolean;
  keepDays: number;
  maxEntryMB: number;
  maxTotalMB: number;
}

export function defaultSettings(): Settings {
  return {
    undoKey: true,
    undoInEditor: true,
    undoWindowMinutes: 10,
    noticeOnDelete: true,
    reopen: true,
    keepText: true,
    minTextChars: 30,
    statusBar: true,
    ribbon: Platform.isMobile,
    keepDays: 30,
    maxEntryMB: 100,
    maxTotalMB: 1000,
  };
}

/** 保存された値のうち、型の合うものだけを既定値に重ねる。 */
export function mergeSettings(saved: unknown): Settings {
  const out = defaultSettings();
  if (typeof saved !== "object" || saved === null) return out;
  const src = saved as Record<string, unknown>;
  const dst = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(out)) {
    const v = src[key];
    if (typeof v === typeof dst[key] && (typeof v !== "number" || (Number.isFinite(v) && v >= 0))) dst[key] = v;
  }
  return out;
}

interface Row {
  name: string;
  desc?: string;
  build: (setting: Setting) => void;
}
interface Group {
  heading: string;
  desc?: string;
  rows: Row[];
}

export class TrashCanUndoSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: TrashCanUndoPlugin,
  ) {
    super(app, plugin);
  }

  /** Obsidian 1.13.0 以降：宣言型で描画され、設定の検索の対象になる。 */
  override getSettingDefinitions(): SettingDefinitionItem[] {
    return this.groups().map((g) => ({
      type: "group" as const,
      heading: g.heading,
      items: [
        ...(g.desc ? [{ name: "", desc: g.desc, searchable: false }] : []),
        ...g.rows.map((row) => ({ name: row.name, desc: row.desc, render: (setting: Setting) => apply(setting, row) })),
      ],
    }));
  }

  /** Obsidian 1.13.0 より前の描画。行の定義は共通。 */
  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const g of this.groups()) {
      const heading = new Setting(containerEl).setName(g.heading).setHeading();
      if (g.desc) heading.setDesc(g.desc);
      for (const row of g.rows) apply(new Setting(containerEl), row);
    }
  }

  private groups(): Group[] {
    const { t } = this.plugin.i18n;
    const s = this.plugin.settings;
    const save = (): void => {
      this.plugin.saveSettings().catch((e: unknown) => console.error("Trash Can Undo: could not save settings", e));
    };
    type BoolKey = "undoKey" | "undoInEditor" | "noticeOnDelete" | "reopen" | "keepText" | "statusBar" | "ribbon";
    type NumKey = "undoWindowMinutes" | "minTextChars" | "keepDays" | "maxEntryMB" | "maxTotalMB";
    const toggle = (key: BoolKey, name: MessageKey, desc?: MessageKey): Row => ({
      name: t(name),
      desc: desc ? t(desc) : undefined,
      build: (setting) => {
        setting.addToggle((c) =>
          c.setValue(s[key]).onChange((v) => {
            s[key] = v;
            save();
          }),
        );
      },
    });
    const number = (key: NumKey, name: MessageKey, desc: MessageKey): Row => ({
      name: t(name),
      desc: t(desc),
      build: (setting) => {
        setting.addText((c) => {
          c.inputEl.type = "number";
          c.inputEl.min = "0";
          c.setValue(String(s[key])).onChange((v) => {
            const n = Number(v);
            if (v.trim() === "" || !Number.isFinite(n) || n < 0) return;
            s[key] = n;
            save();
          });
        });
      },
    });
    const store = this.plugin.store;

    return [
      {
        heading: t("settings.undo"),
        rows: [
          toggle("undoKey", "settings.undoKey.name", "settings.undoKey.desc"),
          toggle("undoInEditor", "settings.undoInEditor.name", "settings.undoInEditor.desc"),
          number("undoWindowMinutes", "settings.undoWindow.name", "settings.undoWindow.desc"),
          toggle("noticeOnDelete", "settings.noticeOnDelete.name", "settings.noticeOnDelete.desc"),
          toggle("reopen", "settings.reopen.name", "settings.reopen.desc"),
        ],
      },
      {
        heading: t("settings.text"),
        rows: [
          toggle("keepText", "settings.keepText.name", "settings.keepText.desc"),
          number("minTextChars", "settings.minText.name", "settings.minText.desc"),
        ],
      },
      {
        heading: t("settings.display"),
        rows: [toggle("statusBar", "settings.statusBar.name"), toggle("ribbon", "settings.ribbon.name", "settings.ribbon.desc")],
      },
      {
        heading: t("settings.storage"),
        desc: t("settings.storage.desc"),
        rows: [
          number("keepDays", "settings.keepDays.name", "settings.keepDays.desc"),
          number("maxEntryMB", "settings.maxEntry.name", "settings.maxEntry.desc"),
          number("maxTotalMB", "settings.maxTotal.name", "settings.maxTotal.desc"),
          {
            name: t("command.open"),
            desc: t("settings.usage", { count: store.entries.length, size: formatSize(store.totalSize) }),
            build: (setting) => {
              setting.addButton((b) => b.setButtonText(t("command.open")).onClick(() => this.plugin.openTrash()));
            },
          },
        ],
      },
    ];
  }
}

function apply(setting: Setting, row: Row): void {
  setting.setName(row.name);
  if (row.desc) setting.setDesc(row.desc);
  row.build(setting);
}
