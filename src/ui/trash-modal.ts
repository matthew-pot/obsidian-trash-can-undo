// ゴミ箱の一覧。新しい順に並べ、1件ずつ「元に戻す」「完全に削除」ができる。
// ノートの編集も同じ一覧に並べ、1件ずつ取り消せる。

import { Modal, Notice, setIcon, setTooltip, type App } from "obsidian";
import { displayName, parentOf, formatSize } from "../paths";
import { absoluteTime, relativeTime } from "../time";
import type { StashEntry } from "../store";
import { nearbyText, previewText, type EditHunk } from "../text-diff";
import type TrashCanUndoPlugin from "../main";

/** 一度に並べる件数（編集の控えは数千件になりうる）。 */
const PAGE = 200;
/** 1件の編集のうち、一覧に見せる変更の数。 */
const PREVIEW_HUNKS = 3;

const KINDS = ["all", "files", "edits"] as const;
type Kind = (typeof KINDS)[number];

export class TrashModal extends Modal {
  private filter = "";
  private kind: Kind = "all";
  private limit = PAGE;
  private allEl!: HTMLButtonElement;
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
      this.limit = PAGE;
      this.render();
    });
    const kind = bar.createEl("select", { cls: "dropdown", attr: { "aria-label": t("modal.kind") } });
    for (const k of KINDS) kind.createEl("option", { value: k, text: t(`modal.kind.${k}`) });
    kind.addEventListener("change", () => {
      this.kind = KINDS.find((k) => k === kind.value) ?? "all";
      this.limit = PAGE;
      this.render();
    });
    this.summaryEl = bar.createDiv({ cls: "tcu-summary" });

    this.listEl = this.contentEl.createDiv({ cls: "tcu-list" });

    const footer = this.contentEl.createDiv({ cls: "tcu-footer" });
    const empty = footer.createEl("button", { cls: "mod-warning", text: t("modal.emptyTrash") });
    confirmTwice(empty, t("modal.confirm"), async () => {
      await this.plugin.store.remove(this.plugin.store.entries.map((e) => e.id));
    });
    // 編集をまとめて取り消すとノートが昔の状態に戻ってしまうので、対象はファイルとフォルダだけ
    this.allEl = footer.createEl("button", { cls: "mod-cta", text: t("modal.restoreAll") });
    this.allEl.addEventListener("click", () => {
      void this.plugin.restore(this.visible().filter((e) => !e.edit));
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
    const list = this.plugin.store.entries.filter((e) => this.kind === "all" || (this.kind === "edits") === Boolean(e.edit)).reverse();
    const has = (text: string) => text.toLowerCase().includes(this.filter);
    if (!this.filter) return list;
    return list.filter((e) => has(e.root) || (e.edit?.some((h) => has(h.removed) || has(h.inserted)) ?? false));
  }

  private render(): void {
    const { t } = this.plugin.i18n;
    const store = this.plugin.store;
    this.summaryEl.setText(t("modal.summary", { count: store.entries.length, size: formatSize(store.totalSize) }));
    // 1件ずつ操作しても、見ていた場所から動かないようにする
    const top = this.listEl.scrollTop;
    this.listEl.empty();

    const entries = this.visible();
    this.allEl.disabled = !entries.some((e) => !e.edit);
    if (entries.length === 0) {
      this.listEl.createDiv({ cls: "tcu-empty", text: t("notice.nothing") });
      return;
    }
    for (const e of entries.slice(0, this.limit)) {
      const row = this.listEl.createDiv({ cls: "tcu-row" });
      setIcon(row.createDiv({ cls: "tcu-icon" }), e.edit ? "pencil" : e.folder ? "folder" : "file");

      const info = row.createDiv({ cls: "tcu-info" });
      info.createDiv({ cls: "tcu-name", text: displayName(e.root) });
      if (e.edit) renderEdit(info.createDiv({ cls: "tcu-preview" }), e.edit);
      const files = e.items.filter((i) => !i.folder).length;
      const meta = [
        ...(e.edit ? [t("modal.edit")] : []),
        parentOf(e.root) || t("modal.inRoot"),
        ...(e.folder ? [t("modal.folderFiles", { count: files })] : []),
        formatSize(e.size),
        relativeTime(e.deletedAt, Date.now(), this.plugin.i18n.locale),
      ];
      const metaEl = info.createDiv({ cls: "tcu-meta", text: meta.join(" · ") });
      setTooltip(metaEl, absoluteTime(e.deletedAt, this.plugin.i18n.locale));

      if (e.edit) {
        const text = copyText(e.edit);
        const copy = row.createEl("button", { cls: "clickable-icon tcu-copy", attr: { "aria-label": t("modal.copy") } });
        setIcon(copy, "copy");
        copy.addEventListener("click", () => {
          navigator.clipboard.writeText(text).then(
            () => new Notice(t("notice.copied")),
            (err: unknown) => console.error("Trash Can Undo: could not copy", err),
          );
        });
      }
      const restore = row.createEl("button", { cls: "tcu-restore", text: t(e.edit ? "notice.undo" : "modal.restore") });
      restore.addEventListener("click", () => {
        void this.plugin.restore([e]);
      });
      const del = row.createEl("button", { cls: "clickable-icon tcu-delete", attr: { "aria-label": t("modal.delete") } });
      setIcon(del, "x");
      confirmTwice(del, t("modal.confirm"), () => store.remove([e.id]));
    }
    if (entries.length > this.limit) {
      const more = this.listEl.createEl("button", { cls: "tcu-more", text: t("modal.showMore") });
      more.addEventListener("click", () => {
        this.limit += PAGE;
        this.render();
      });
    }
    this.listEl.scrollTop = top;
  }
}

/** 消えた文章は取り消し線、加わった文章は下線で見せる。短い編集でも場所が分かるよう、同じ行の前後の文章を添える。 */
function renderEdit(el: HTMLElement, edit: EditHunk[]): void {
  for (const [i, h] of edit.slice(0, PREVIEW_HUNKS).entries()) {
    if (i > 0) el.appendText(" … ");
    const near = nearbyText(h);
    if (near.before) el.createSpan({ cls: "tcu-near", text: near.before });
    if (h.removed) el.createEl("del", { cls: "tcu-removed", text: previewText(h.removed) });
    if (h.inserted) el.createEl("ins", { cls: "tcu-inserted", text: previewText(h.inserted) });
    if (near.after) el.createSpan({ cls: "tcu-near", text: near.after });
  }
  if (edit.length > PREVIEW_HUNKS) el.appendText(` … +${edit.length - PREVIEW_HUNKS}`);
  const lines = edit.flatMap((h) => [...(h.removed ? [`− ${h.removed.trim() || previewText(h.removed)}`] : []), ...(h.inserted ? [`+ ${h.inserted.trim() || previewText(h.inserted)}`] : [])]);
  setTooltip(el, lines.join("\n").slice(0, 1000));
}

/** コピーするのは消えた文章。追加だけの編集なら、加わった文章。 */
function copyText(edit: EditHunk[]): string {
  const removed = edit.filter((h) => h.removed).map((h) => h.removed);
  return (removed.length > 0 ? removed : edit.map((h) => h.inserted)).join("\n");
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
