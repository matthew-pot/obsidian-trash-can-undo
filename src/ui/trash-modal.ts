// ゴミ箱の一覧。新しい順に並べ、1件ずつ「元に戻す」「完全に削除」ができる。

import { Modal, Notice, setIcon, setTooltip, type App } from "obsidian";
import { displayName, parentOf, formatSize } from "../paths";
import { absoluteTime, relativeTime } from "../time";
import type { StashEntry } from "../store";
import type TrashCanUndoPlugin from "../main";

export class TrashModal extends Modal {
  private filter = "";
  private listEl!: HTMLElement;
  private summaryEl!: HTMLElement;
  private unsubscribe: (() => void) | null = null;

  constructor(
    app: App,
    private readonly plugin: TrashCanUndoPlugin,
  ) {
    super(app);
  }

  onOpen(): void {
    const { t } = this.plugin.i18n;
    this.modalEl.addClass("tcu-modal");
    this.setTitle(t("modal.title"));

    const bar = this.contentEl.createDiv({ cls: "tcu-toolbar" });
    const search = bar.createEl("input", { type: "search", cls: "tcu-filter", attr: { placeholder: t("modal.filter") } });
    search.addEventListener("input", () => {
      this.filter = search.value.trim().toLowerCase();
      this.render();
    });
    this.summaryEl = bar.createDiv({ cls: "tcu-summary" });

    this.listEl = this.contentEl.createDiv({ cls: "tcu-list" });

    const footer = this.contentEl.createDiv({ cls: "tcu-footer" });
    const empty = footer.createEl("button", { cls: "mod-warning", text: t("modal.emptyTrash") });
    confirmTwice(empty, t("modal.confirm"), async () => {
      await this.plugin.store.remove(this.plugin.store.entries.map((e) => e.id));
    });
    const all = footer.createEl("button", { cls: "mod-cta", text: t("modal.restoreAll") });
    all.addEventListener("click", () => {
      void this.plugin.restore([...this.visible()]);
    });

    this.unsubscribe = this.plugin.store.onChange(() => this.render());
    this.render();
    search.focus();
  }

  onClose(): void {
    this.unsubscribe?.();
    this.contentEl.empty();
  }

  private visible(): StashEntry[] {
    const list = [...this.plugin.store.entries].reverse();
    if (!this.filter) return list;
    return list.filter((e) => e.root.toLowerCase().includes(this.filter) || (e.text?.content.toLowerCase().includes(this.filter) ?? false));
  }

  private render(): void {
    const { t } = this.plugin.i18n;
    const store = this.plugin.store;
    this.summaryEl.setText(t("modal.summary", { count: store.entries.length, size: formatSize(store.totalSize) }));
    this.listEl.empty();

    const entries = this.visible();
    if (entries.length === 0) {
      this.listEl.createDiv({ cls: "tcu-empty", text: t("modal.empty") });
      return;
    }
    for (const e of entries) {
      const row = this.listEl.createDiv({ cls: "tcu-row" });
      setIcon(row.createDiv({ cls: "tcu-icon" }), e.text ? "text-quote" : e.folder ? "folder" : "file");

      const info = row.createDiv({ cls: "tcu-info" });
      info.createDiv({ cls: "tcu-name", text: displayName(e.root) });
      if (e.text) {
        const preview = info.createDiv({ cls: "tcu-preview", text: e.text.content.trim().replace(/\s+/g, " ").slice(0, 300) });
        setTooltip(preview, e.text.content.trim().slice(0, 1000));
      }
      const files = e.items.filter((i) => !i.folder).length;
      const meta = [
        ...(e.text ? [t("modal.text")] : []),
        parentOf(e.root) || t("modal.inRoot"),
        ...(e.folder ? [t("modal.folderFiles", { count: files })] : []),
        formatSize(e.size),
        relativeTime(e.deletedAt, Date.now(), this.plugin.i18n.locale),
      ];
      const metaEl = info.createDiv({ cls: "tcu-meta", text: meta.join(" · ") });
      setTooltip(metaEl, absoluteTime(e.deletedAt, this.plugin.i18n.locale));

      const text = e.text;
      if (text) {
        const copy = row.createEl("button", { cls: "clickable-icon tcu-copy", attr: { "aria-label": t("modal.copy") } });
        setIcon(copy, "copy");
        copy.addEventListener("click", () => {
          navigator.clipboard.writeText(text.content).then(
            () => new Notice(t("notice.copied")),
            (err: unknown) => console.error("Trash Can Undo: could not copy", err),
          );
        });
      }
      const restore = row.createEl("button", { cls: "tcu-restore", text: t("modal.restore") });
      restore.addEventListener("click", () => {
        void this.plugin.restore([e]);
      });
      const del = row.createEl("button", { cls: "clickable-icon tcu-delete", attr: { "aria-label": t("modal.delete") } });
      setIcon(del, "x");
      confirmTwice(del, t("modal.confirm"), () => store.remove([e.id]));
    }
  }
}

/** 取り返しのつかない操作は、2回目のクリックで実行する（確認ダイアログを出さない）。 */
function confirmTwice(btn: HTMLElement, confirmLabel: string, run: () => Promise<void>): void {
  let armed = false;
  let timer = 0;
  const label = btn.getAttr("aria-label");
  const text = btn.childElementCount === 0 ? btn.getText() : null;
  const disarm = () => {
    window.clearTimeout(timer);
    armed = false;
    btn.removeClass("tcu-armed");
    if (text !== null) btn.setText(text);
    else if (label) btn.setAttr("aria-label", label);
  };
  btn.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      btn.addClass("tcu-armed");
      if (text !== null) btn.setText(confirmLabel);
      else btn.setAttr("aria-label", confirmLabel);
      timer = window.setTimeout(disarm, 3000);
      return;
    }
    // 実行したら元の表示に戻す（戻さないと、次の1回目のクリックで実行されてしまう）
    disarm();
    void run();
  });
}
