import { paneFileIcon, paneIcons } from '../../pane-icons';
import { parameterLanguage } from '../../i18n';
import { callLocalDisk, type DiskEntry } from '../preview/local-disk';

export class LocalDiskTree {
  readonly root: HTMLDetailsElement;
  readonly rows: HTMLElement;
  readonly #label: HTMLElement;
  #generation = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly openFile: (entry: DiskEntry) => void,
    private readonly showError: (message: string) => void,
  ) {
    const document = host.ownerDocument;
    this.root = document.createElement('details');
    const label = document.createElement('summary');
    this.#label = label;
    label.className = 'disk-tree-row disk-root-label';
    label.append(this.icon(paneIcons.computer), document.createTextNode(parameterLanguage() === 'zh' ? '此电脑' : 'This PC'));
    this.rows = document.createElement('div');
    this.root.append(label, this.rows);
    host.append(this.root);
    this.root.addEventListener('toggle', () => {
      if (this.root.open && !this.rows.childNodes.length) void this.refresh();
    });
    host.addEventListener('contextmenu', event => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const row = event.target.closest<HTMLElement>('[data-disk-entry]');
      const folder = event.target.closest<HTMLElement>('.disk-tree-children');
      const path = row?.dataset.diskEntry ?? folder?.dataset.diskFolder;
      if (!path) return;
      event.preventDefault();
      event.stopPropagation();
      void this.openContextMenu(path, row, folder, event.shiftKey);
    });
  }

  focus(): void {
    this.#label.focus();
  }

  async refresh(): Promise<void> {
    if (!this.root.open) return;
    const generation = ++this.#generation;
    this.rows.replaceChildren(this.message('正在读取盘符…', 'Loading drives…'));
    try {
      const drives = await callLocalDisk('roots', {});
      if (generation !== this.#generation) return;
      this.rows.replaceChildren(...drives.map(path => this.row({ name: path, path, directory: true })));
      if (!drives.length) this.rows.append(this.message('没有可用的盘符', 'No drives are available'));
    } catch {
      if (generation !== this.#generation) return;
      const retry = this.host.ownerDocument.createElement('button');
      retry.type = 'button';
      retry.className = 'disk-tree-row';
      retry.textContent = parameterLanguage() === 'zh' ? '本机文件服务未连接，点击重试' : 'Local disk helper disconnected. Retry';
      retry.addEventListener('click', () => void this.refresh());
      this.rows.replaceChildren(retry);
    }
  }

  private row(entry: DiskEntry): HTMLElement {
    const document = this.host.ownerDocument;
    const name = document.createElement('span');
    name.className = 'disk-entry-name';
    name.textContent = entry.name;
    if (!entry.directory) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'disk-tree-row disk-file';
      button.dataset.diskPath = entry.path;
      button.dataset.diskEntry = entry.path;
      button.title = entry.path;
      button.append(this.icon(paneFileIcon(entry.name)), name);
      button.addEventListener('click', () => this.openFile(entry));
      return button;
    }
    const folder = document.createElement('details');
    const label = document.createElement('summary');
    label.className = 'disk-tree-row';
    label.dataset.diskEntry = entry.path;
    label.title = entry.path;
    label.append(this.icon(/^[a-z]:\\$/i.test(entry.path) ? paneIcons.drive : paneIcons.folder), name);
    const children = document.createElement('div');
    children.className = 'disk-tree-children';
    children.dataset.diskFolder = entry.path;
    folder.append(label, children);
    folder.addEventListener('toggle', () => {
      if (folder.open && !children.childNodes.length) void this.loadFolder(entry.path, children, 0);
    });
    return folder;
  }

  private async openContextMenu(path: string, row: HTMLElement | null, folder: HTMLElement | null, extended: boolean): Promise<void> {
    const language = parameterLanguage();
    try {
      if (!await callLocalDisk('contextMenu', { path, background: !row, extended, language })) return;
      const ownFolder = row?.nextElementSibling;
      if (folder) await this.refreshFolder(folder);
      if (ownFolder instanceof HTMLElement && ownFolder.parentElement instanceof HTMLDetailsElement && ownFolder.parentElement.open) {
        await this.refreshFolder(ownFolder);
      }
    } catch (error) {
      const label = language === 'zh' ? '无法打开 Windows 右键菜单' : 'Could not open the Windows context menu';
      this.showError(error instanceof Error ? `${label} · ${error.message}` : label);
    }
  }

  private async refreshFolder(folder: HTMLElement): Promise<void> {
    const path = folder.dataset.diskFolder;
    if (!path || !folder.isConnected) return;
    const existing = new Map([...folder.children].map(child => [
      (child.matches('details') ? child.firstElementChild : child)?.getAttribute('data-disk-entry'),
      child,
    ]));
    const pages = Math.max(1, Math.ceil([...existing.keys()].filter(Boolean).length / 250));
    const entries: DiskEntry[] = [];
    let more = true;
    for (let page = 0; page < pages && more; page++) {
      const result = await callLocalDisk('list', { path, offset: entries.length });
      entries.push(...result.rows);
      more = result.more;
    }
    if (!folder.isConnected) return;
    folder.replaceChildren(...entries.map(entry => existing.get(entry.path) ?? this.row(entry)));
    if (!entries.length) folder.append(this.message('空文件夹', 'Empty folder'));
    if (more) folder.append(this.loadMore(path, folder, entries.length));
  }

  private async loadFolder(path: string, list: HTMLElement, offset: number): Promise<void> {
    const loading = this.message('正在读取…', 'Loading…');
    list.append(loading);
    try {
      const { rows, more } = await callLocalDisk('list', { path, offset });
      loading.replaceWith(...rows.map(entry => this.row(entry)));
      if (!rows.length && !offset) list.append(this.message('空文件夹', 'Empty folder'));
      if (more) list.append(this.loadMore(path, list, offset + rows.length));
    } catch (error) {
      loading.replaceWith(this.message('无法读取此文件夹', 'Could not read this folder', error));
    }
  }

  private loadMore(path: string, list: HTMLElement, offset: number): HTMLButtonElement {
    const next = this.host.ownerDocument.createElement('button');
    next.type = 'button';
    next.className = 'disk-tree-row';
    next.textContent = parameterLanguage() === 'zh' ? '加载更多' : 'Load more';
    next.addEventListener('click', () => {
      next.remove();
      void this.loadFolder(path, list, offset);
    });
    return next;
  }

  private icon(markup: string): HTMLSpanElement {
    const element = this.host.ownerDocument.createElement('span');
    element.className = 'disk-tree-icon';
    element.innerHTML = markup;
    return element;
  }

  private message(chinese: string, english: string, error?: unknown): HTMLElement {
    const element = this.host.ownerDocument.createElement('div');
    element.className = 'disk-tree-message';
    element.textContent = parameterLanguage() === 'zh' ? chinese : english;
    if (error instanceof Error) element.title = error.message;
    return element;
  }
}
