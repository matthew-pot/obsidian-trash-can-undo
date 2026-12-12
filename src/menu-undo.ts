// macOS のメニューバー「編集 › 取り消す」から削除を元に戻せるようにする。
//
// Obsidian の「取り消す」は Electron の標準の項目（role: "undo"）で、OS の取り消しを直接呼ぶ。
// 入力欄の外ではページに何も届かないので、プラグインからは気づけない。
// そこで、同じ名前とショートカットのまま中身だけ差し替えた編集メニューを、このウィンドウが前面にある間だけ使う。
// 差し替えた項目は、削除を戻せる場面では復元を、それ以外では元と同じ OS の取り消し（webContents.undo）を行う。
//
// Obsidian はウィンドウが前面に来たとき、開いているファイルが変わったとき（少し遅れて）、ショートカットを変えたときなどに
// 自分のメニューを設定し直す。そこで sync() を短い間隔で呼んでもらい、削除を取り消せる間は差し替えを保ち、
// 取り消せるものが無くなったら Obsidian のメニューに戻す。

interface ElectronMenuItem {
  label: string;
  role?: string | null;
  submenu?: ElectronMenu | null;
}
interface ElectronMenu {
  items: ElectronMenuItem[];
  append(item: ElectronMenuItem): void;
}
interface ElectronWebContents {
  undo(): void;
}
interface ElectronWindow {
  webContents: ElectronWebContents;
}
interface ClickEvent {
  triggeredByAccelerator?: boolean;
}
interface Remote {
  webContents: { getFocusedWebContents(): ElectronWebContents | null };
  Menu: { new (): ElectronMenu; getApplicationMenu(): ElectronMenu | null; setApplicationMenu(menu: ElectronMenu | null): void };
  MenuItem: new (options: Record<string, unknown>) => ElectronMenuItem;
  getCurrentWindow(): ElectronWindow;
}

export interface MenuUndoHandler {
  /** メニューの「取り消す」が選ばれた（またはショートカットで呼ばれた）。削除を戻したら true。 */
  onMenuUndo(byShortcut: boolean): boolean;
}

export class MenuUndo {
  private remote: Remote | null = null;
  /** 差し替える前のメニュー（後片付けで戻す）と、差し替えたメニュー。 */
  private original: ElectronMenu | null = null;
  private patched: ElectronMenu | null = null;

  constructor(private readonly handler: MenuUndoHandler) {}

  /** 使えない環境（モバイル・Windows・Linux・API の変化）では false を返し、何もしない。 */
  start(): boolean {
    // Electron は Obsidian が実行時に渡す（デスクトップのみ）。import では読めないので window.require を使う
    const req = (window as unknown as { require?: (id: string) => unknown }).require;
    try {
      const electron = req?.("electron") as { remote?: Remote } | undefined;
      this.remote = electron?.remote ?? null;
    } catch {
      this.remote = null;
    }
    return this.remote !== null;
  }

  /**
   * 短い間隔で呼ぶ。needed（メニューから戻せる削除がある）なら差し替えを保ち、そうでなければ元に戻す。
   * メニューバーは全ウィンドウ共通なので、このウィンドウが前面のときだけ触る。
   */
  sync(needed: boolean, hasFocus: boolean): void {
    const remote = this.remote;
    if (!remote || !hasFocus) return;
    try {
      const current = remote.Menu.getApplicationMenu();
      if (!current) return;
      if (current === this.patched) {
        if (!needed) this.unpatch(remote);
        return;
      }
      // Obsidian がメニューを設定し直した（差し替えは外れている）
      this.original = this.patched = null;
      if (!needed) return;
      const patched = this.patch(remote, current);
      if (!patched) return;
      this.original = current;
      this.patched = patched;
      remote.Menu.setApplicationMenu(patched);
    } catch (e) {
      console.error("Trash Can Undo: could not update the menu", e);
    }
  }

  stop(): void {
    const remote = this.remote;
    try {
      if (remote && this.patched && remote.Menu.getApplicationMenu() === this.patched) this.unpatch(remote);
    } catch (e) {
      console.error("Trash Can Undo: could not restore the menu", e);
    }
    this.original = this.patched = null;
  }

  private unpatch(remote: Remote): void {
    if (this.original) remote.Menu.setApplicationMenu(this.original);
    this.original = this.patched = null;
  }

  /** 編集メニューの role: "undo" を差し替えたメニューを作る。見つからなければ null。 */
  private patch(remote: Remote, menu: ElectronMenu): ElectronMenu | null {
    const editIndex = menu.items.findIndex((i) => i.submenu?.items.some((s) => s.role === "undo"));
    const edit = menu.items[editIndex];
    if (!edit?.submenu) return null;
    const editItems = edit.submenu.items;
    const undoIndex = editItems.findIndex((s) => s.role === "undo");
    const undo = editItems[undoIndex];
    if (!undo) return null;

    const replacement = new remote.MenuItem({
      label: undo.label,
      accelerator: "CmdOrCtrl+Z",
      click: (_item: unknown, win: ElectronWindow | undefined, event: ClickEvent | undefined) => {
        const byShortcut = event?.triggeredByAccelerator === true;
        if (this.handler.onMenuUndo(byShortcut)) return;
        // 元の「取り消す」と同じ動き（入力欄やエディタの取り消し）。フォーカスのある中身に送る：
        // ウィンドウ自身とは限らない（Web ビューアで開いたページの入力欄など）
        const target = remote.webContents.getFocusedWebContents() ?? (win ?? remote.getCurrentWindow()).webContents;
        target.undo();
      },
    });
    const submenu = new remote.Menu();
    editItems.forEach((item, i) => submenu.append(i === undoIndex ? replacement : item));
    const top = new remote.Menu();
    menu.items.forEach((item, i) => top.append(i === editIndex ? new remote.MenuItem({ label: edit.label, submenu }) : item));
    return top;
  }
}
