import { FileView, Notice, Platform, Plugin, getLanguage, normalizePath, setIcon, type DataAdapter } from "obsidian";
import { DeletionCapture, type CaptureEvent } from "./capture";
import { Translator } from "./i18n";
import { displayName } from "./paths";
import { restoreEntries } from "./restore";
import { defaultSettings, mergeSettings, TrashCanUndoSettingTab, type Settings } from "./settings";
import { TrashStore, type BlobIO, type StashEntry } from "./store";
import { TextDeletionCapture } from "./text-capture";
import { TrashModal } from "./ui/trash-modal";
import { MenuUndo } from "./menu-undo";
import { classifyFocus, isUndoKey, undoDecision, type DeclineReason, type FocusKind } from "./undo-key";

const MB = 1024 * 1024;
/** 連続した削除の通知をまとめるまでの待ち時間。 */
const NOTICE_DELAY_MS = 300;

export default class TrashCanUndoPlugin extends Plugin {
  settings: Settings = defaultSettings();
  i18n = new Translator("en");
  store!: TrashStore;

  private statusEl: HTMLElement | null = null;
  private ribbonEl: HTMLElement | null = null;
  /** ファイルごとの最後の編集時刻（エディタの変更・保存）。削除のあとに編集していれば Ctrl/Cmd+Z は編集の取り消しに使う。 */
  private readonly editedAt = new Map<string, number>();
  private pendingNotice: StashEntry[] = [];
  private noticeTimer = 0;
  private restoring = false;
  /** ページ側の Ctrl/Cmd+Z で削除を戻した時刻。 */
  private keyUndoAt = 0;

  async onload(): Promise<void> {
    this.i18n = new Translator(getLanguage());
    this.settings = mergeSettings(await this.loadData());
    this.store = new TrashStore(this.blobIO());

    this.addSettingTab(new TrashCanUndoSettingTab(this.app, this));
    this.addCommand({ id: "restore-last", name: this.i18n.t("command.undo"), callback: () => void this.undoLast() });
    this.addCommand({ id: "open", name: this.i18n.t("command.open"), callback: () => this.openTrash() });

    this.register(this.store.onChange(() => this.updateIndicators()));
    this.applyDisplay();

    // 控えの読み込みと捕捉の開始。保管庫の索引ができてから行う。
    this.app.workspace.onLayoutReady(async () => {
      try {
        await this.store.load();
        await this.purge();
      } catch (e) {
        // 控えの一覧が読めなくても、これからの削除は捕捉する
        console.error("Trash Can Undo: could not load the trash can", e);
      }
      const capture = new DeletionCapture(this.app, this.store, () => ({ maxEntryBytes: this.settings.maxEntryMB * MB }), (e) =>
        this.onCapture(e),
      );
      this.register(capture.install());
      const textCapture = new TextDeletionCapture(
        this.app,
        this.store,
        () => ({ enabled: this.settings.keepText, minChars: this.settings.minTextChars, maxBytes: this.settings.maxEntryMB * MB }),
        () => void this.purge(),
      );
      this.register(textCapture.install());
      this.registerInterval(window.setInterval(() => void this.purge(), 60 * 60 * 1000));
    });

    this.registerEvent(
      this.app.workspace.on("editor-change", (_editor, info) => {
        if (info.file) this.editedAt.set(info.file.path, Date.now());
      }),
    );
    // 文章の控えは、ノートの名前が変わっても同じノートに戻す
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => void this.store?.renamed(oldPath, file.path)));
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        // 自分で戻したファイルの書き込みは編集に数えない
        if (!this.restoring) this.editedAt.set(file.path, Date.now());
      }),
    );

    this.registerUndoKey(window);
    if (Platform.isMacOS && Platform.isDesktopApp) {
      const menu = new MenuUndo(this);
      if (menu.start()) {
        this.register(() => menu.stop());
        // 削除を取り消せる間だけメニューを差し替え、外れていたら直す。取り消せるものが無くなれば元に戻す
        this.registerInterval(window.setInterval(() => menu.sync(this.menuUndoNeeded(), activeDocument.hasFocus()), 250));
      }
    }
    this.registerEvent(this.app.workspace.on("window-open", (win) => this.registerUndoKey(win.win)));
  }

  onunload(): void {
    window.clearTimeout(this.noticeTimer);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.applyDisplay();
    await this.purge();
  }

  openTrash(): void {
    new TrashModal(this.app, this).open();
  }

  /** 一番新しい削除（同時に削除したものはまとめて）を元に戻す。 */
  async undoLast(): Promise<void> {
    const batch = this.store.latestBatch();
    if (batch.length === 0) {
      new Notice(this.i18n.t("notice.nothing"));
      return;
    }
    await this.restore(batch);
  }

  async restore(entries: StashEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const { t } = this.i18n;
    this.restoring = true;
    let result;
    try {
      result = await restoreEntries(this.app, this.store, entries);
    } finally {
      this.restoring = false;
    }
    for (const f of result.failed) {
      new Notice(t("notice.restoreFailed", { name: displayName(f.entry.root), error: f.error }));
    }
    const ok = result.restored;
    const first = ok[0];
    if (ok.length === 1 && first?.text) {
      new Notice(t(`notice.text.${first.text}`, { name: displayName(first.path) }));
    } else if (first) {
      new Notice(ok.length === 1 ? t("notice.restored", { name: displayName(first.path) }) : t("notice.restoredMany", { count: ok.length }));
    }
    if (this.settings.reopen) {
      for (const file of result.reopen.slice(0, 5)) {
        // 削除で空になったタブが前面にあれば、そこに開き直す
        const empty = this.app.workspace.getMostRecentLeaf()?.view.getViewType() === "empty";
        await this.app.workspace.getLeaf(empty ? false : "tab").openFile(file);
      }
    }
  }

  /** 今 Ctrl/Cmd+Z（またはメニューの「取り消す」）で削除を戻してよいか。戻さないなら理由。 */
  private decide(doc: Document): { declined: DeclineReason | null; focus: FocusKind } {
    // ノートの中の文章は対象にしない（エディタ自身の取り消しに任せ、戻すのはゴミ箱から）
    const deletions = this.store.deletions;
    const latest = deletions[deletions.length - 1];
    const focus = classifyFocus(doc.activeElement, doc.body.querySelector(".modal-container") !== null);
    // Obsidian 側で Ctrl/Cmd+Z の対象になるファイル：フォーカスのあるエディタか、前面のビュー（キャンバスなど）のもの。
    // ファイル一覧などにいるときは対象が無いので、ほかのノートを編集していても削除を戻す
    const active = focus === "editor" ? this.app.workspace.getActiveFile() : (this.app.workspace.getActiveViewOfType(FileView)?.file ?? null);
    const declined = undoDecision({
      focus,
      latestDeletedAt: latest ? latest.deletedAt : null,
      activeEditedAt: active ? (this.editedAt.get(active.path) ?? null) : null,
      now: Date.now(),
      windowMinutes: this.settings.undoWindowMinutes,
      inEditor: this.settings.undoInEditor,
    });
    // 控えがあるのに戻さなかったときだけ、理由を開発者コンソールに残す（不具合の切り分け用）
    if (declined && declined !== "noEntries") console.debug(`Trash Can Undo: undo left to Obsidian (${declined}, focus: ${focus})`);
    return { declined, focus };
  }

  private registerUndoKey(win: Window): void {
    this.registerDomEvent(
      win,
      "keydown",
      (evt) => {
        if (!this.settings.undoKey || !isUndoKey(evt, Platform.isMacOS)) return;
        if (this.decide(win.document).declined) return;
        evt.preventDefault();
        evt.stopPropagation();
        this.keyUndoAt = Date.now();
        void this.undoLast();
      },
      { capture: true },
    );
  }

  /** メニューの「取り消す」で戻せる削除があるか（控えがあり、有効時間内）。 */
  private menuUndoNeeded(): boolean {
    if (!this.settings.undoKey) return false;
    const deletions = this.store.deletions;
    const latest = deletions[deletions.length - 1];
    if (!latest) return false;
    const minutes = this.settings.undoWindowMinutes;
    return minutes <= 0 || Date.now() - latest.deletedAt <= minutes * 60_000;
  }

  /** メニューバーの「編集 › 取り消す」。削除を戻したら true（戻さなければ OS の取り消しに任せる）。 */
  onMenuUndo(byShortcut: boolean): boolean {
    // ショートカットはページ側（registerUndoKey）が先に受け取って判断済み。戻した直後なら二重にしない
    if (byShortcut) return Date.now() - this.keyUndoAt < 1000;
    if (!this.settings.undoKey || this.decide(activeDocument).declined) return false;
    void this.undoLast();
    return true;
  }

  private onCapture(e: CaptureEvent): void {
    const { t } = this.i18n;
    if (e.kind === "skipped") {
      const name = displayName(e.path);
      new Notice(e.reason === "tooLarge" ? t("notice.tooLarge", { name }) : t("notice.captureFailed", { name, error: e.detail ?? "" }), 8000);
      return;
    }
    void this.purge();
    if (!this.settings.noticeOnDelete) return;
    // 複数選択の削除などは1つの通知にまとめる
    this.pendingNotice.push(e.entry);
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.showDeletedNotice(), NOTICE_DELAY_MS);
  }

  private showDeletedNotice(): void {
    const { t } = this.i18n;
    const entries = this.pendingNotice;
    this.pendingNotice = [];
    const first = entries[0];
    if (!first) return;
    const frag = createFragment((f) => {
      f.createSpan({
        text: entries.length === 1 ? t("notice.deleted", { name: displayName(first.root) }) : t("notice.deletedMany", { count: entries.length }),
      });
      const btn = f.createEl("button", { cls: "tcu-notice-undo", text: t("notice.undo") });
      btn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        notice.hide();
        // 通知を出したあとに消えたものがあっても、この通知の分だけを戻す
        const ids = new Set(entries.map((x) => x.id));
        void this.restore(this.store.entries.filter((x) => ids.has(x.id)));
      });
    });
    const notice = new Notice(frag, 6000);
  }

  private applyDisplay(): void {
    if (this.settings.statusBar && !this.statusEl) {
      this.statusEl = this.addStatusBarItem();
      this.statusEl.addClass("tcu-status", "mod-clickable");
      setIcon(this.statusEl.createSpan({ cls: "tcu-status-icon" }), "trash-2");
      this.statusEl.createSpan({ cls: "tcu-status-count" });
      this.statusEl.addEventListener("click", () => this.openTrash());
    } else if (!this.settings.statusBar && this.statusEl) {
      this.statusEl.remove();
      this.statusEl = null;
    }
    if (this.settings.ribbon && !this.ribbonEl) {
      this.ribbonEl = this.addRibbonIcon("trash-2", this.i18n.t("command.open"), () => this.openTrash());
    } else if (!this.settings.ribbon && this.ribbonEl) {
      this.ribbonEl.remove();
      this.ribbonEl = null;
    }
    this.updateIndicators();
  }

  private updateIndicators(): void {
    if (!this.statusEl || !this.store) return;
    const { t } = this.i18n;
    const count = this.store.entries.length;
    const countEl = this.statusEl.querySelector(".tcu-status-count");
    countEl?.setText(count > 0 ? String(count) : "");
    this.statusEl.toggleClass("tcu-has-items", count > 0);
    this.statusEl.setAttr("aria-label", count > 0 ? t("status.tooltip", { count }) : t("status.empty"));
    this.statusEl.setAttr("data-tooltip-position", "top");
  }

  private async purge(): Promise<void> {
    await this.store.purge(Date.now(), { keepDays: this.settings.keepDays, maxTotalBytes: this.settings.maxTotalMB * MB });
  }

  /** 控えの置き場：<設定フォルダ>/plugins/<id>/stash。保管庫の索引には載らない。 */
  private blobIO(): BlobIO {
    const fs: DataAdapter = this.app.vault.adapter; // rules-allow: adapter（設定フォルダの中は Vault API では扱えない）
    const base = normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/stash`);
    const blobs = `${base}/blobs`;
    const ensure = async (dir: string) => {
      if (!(await fs.exists(dir))) await fs.mkdir(dir);
    };
    return {
      readIndex: async () => ((await fs.exists(`${base}/index.json`)) ? fs.read(`${base}/index.json`) : null),
      writeIndex: async (text) => {
        await ensure(base);
        await fs.write(`${base}/index.json`, text);
      },
      readBlob: (name) => fs.readBinary(`${blobs}/${name}`),
      writeBlob: async (name, data) => {
        await ensure(base);
        await ensure(blobs);
        await fs.writeBinary(`${blobs}/${name}`, data);
      },
      // 控えの削除は OS のゴミ箱を通さない（捕捉の対象にもならない：保管庫の索引に無いので素通しされる）
      removeBlob: async (name) => {
        if (await fs.exists(`${blobs}/${name}`)) await fs.remove(`${blobs}/${name}`);
      },
      listBlobs: async () => ((await fs.exists(blobs)) ? (await fs.list(blobs)).files.map((p) => p.slice(blobs.length + 1)) : []),
    };
  }
}

