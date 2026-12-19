import { paneFileIcon, paneIcons } from '../../pane-icons';
import { getFileIcon } from '../../icons';
import { parameterLanguage } from '../../i18n';
import { callLocalDisk, type DiskEntry } from '../preview/local-disk';

export class LocalDiskTree {
  readonly root: HTMLDetailsElement;
  readonly rows: HTMLElement;
  readonly #label: HTMLElement;
  readonly #input: HTMLInputElement;
  readonly #edit: HTMLButtonElement;
  readonly #initializedFolders = new WeakSet<HTMLElement>();
  #drivesLoaded = false;
  #current: HTMLDetailsElement;
  #generation = 0;
  #navigation = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly address: HTMLElement,
    private readonly openFile: (entry: DiskEntry) => void,
    private readonly showError: (message: string) => void,
  ) {
    const document = host.ownerDocument;
    this.root = document.createElement('details');
    this.#current = this.root;
    const label = document.createElement('summary');
    this.#label = label;
    label.className = 'disk-tree-row disk-root-label';
    this.rows = document.createElement('div');
    this.root.append(label, this.rows);
    host.append(this.root);
    this.#input = document.createElement('input');
    this.#input.className = 'disk-address-input';
    this.#input.autocomplete = 'off';
    this.#input.spellcheck = false;
    this.#input.setAttribute('data-i18n-skip', '');
    this.#edit = document.createElement('button');
    this.#edit.type = 'button';
    this.#edit.className = 'disk-address-edit';
    this.#edit.setAttribute('aria-keyshortcuts', 'Control+L Alt+D');
    this.#edit.addEventListener('click', () => this.editAddress());
    address.addEventListener('click', event => {
      if (event.target instanceof Element && !event.target.closest('button, input')) this.editAddress();
    });
    this.#input.addEventListener('blur', () => {
      if (this.#input.isConnected) this.renderAddress();
    });
    this.#input.addEventListener('input', () => {
      this.#navigation++;
      this.#input.removeAttribute('aria-invalid');
    });
    this.#input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.renderAddress();
        this.focusAddress();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        void this.navigateAddress();
      }
    });
    this.localize();
    label.addEventListener('click', () => this.select(this.root));
    this.root.addEventListener('toggle', () => {
      if (this.root.open && !this.#drivesLoaded) void this.refresh();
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

  localize(): void {
    const chinese = parameterLanguage() === 'zh';
    this.#label.replaceChildren(this.icon(paneIcons.computer), chinese ? '此电脑' : 'This PC');
    this.address.setAttribute('aria-label', chinese ? '当前目录' : 'Current folder');
    this.#input.setAttribute('aria-label', chinese ? '编辑文件路径' : 'Edit file path');
    this.#input.placeholder = chinese ? '输入或粘贴路径' : 'Enter or paste a path';
    this.#edit.title = chinese ? '编辑路径 (Ctrl+L)' : 'Edit path (Ctrl+L)';
    this.#edit.setAttribute('aria-label', this.#input.getAttribute('aria-label')!);
    if (!this.#input.isConnected) this.renderAddress();
  }

  editAddress(): void {
    if (!this.#input.isConnected) {
      this.#input.value = this.address.title;
      this.#input.removeAttribute('aria-invalid');
      this.address.replaceChildren(this.#input);
    }
    this.#input.focus();
    this.#input.select();
  }

  private focusAddress(): void {
    this.address.querySelector<HTMLButtonElement>('[aria-current]')?.focus({ preventScroll: true });
  }

  private async navigateAddress(): Promise<void> {
    const path = this.#input.value.trim().replace(/^"(.*)"$/, '$1');
    if (!path) return;
    const request = ++this.#navigation;
    const base = this.address.title;
    const current = () => this.#input.isConnected && request === this.#navigation;
    try {
      if (path === '此电脑' || path.toLowerCase() === 'this pc') {
        this.root.open = true;
        this.select(this.root);
      } else {
        const entry = await callLocalDisk('resolve', { path, ...(base ? { base } : {}) });
        if (!current()) return;
        const parts = entry.path.slice(3).split('\\').filter(Boolean);
        if (!entry.directory) parts.pop();
        let directory = entry.path.slice(0, 3);
        let folder = this.revealChild(this.root, directory, directory);
        for (const part of parts) {
          directory += (directory.endsWith('\\') ? '' : '\\') + part;
          folder = this.revealChild(folder, directory, part);
        }
        folder.open = true;
        this.select(folder);
        folder.firstElementChild?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (!entry.directory) this.openFile(entry);
      }
      this.focusAddress();
    } catch (error) {
      if (!current()) return;
      this.#input.setAttribute('aria-invalid', 'true');
      const label = parameterLanguage() === 'zh' ? '无法打开此路径' : 'Could not open this path';
      this.showError(error instanceof Error ? label + ' · ' + error.message : label);
    }
  }

  private revealChild(parent: HTMLDetailsElement, path: string, name: string): HTMLDetailsElement {
    const list = parent.lastElementChild!;
    const existing = [...list.querySelectorAll<HTMLDetailsElement>(':scope > details')].find(folder =>
      folder.firstElementChild?.getAttribute('data-disk-entry')?.toLowerCase() === path.toLowerCase());
    const folder = existing ?? this.row({ name, path, directory: true });
    if (!existing) {
      if (parent !== this.root) folder.dataset.diskRevealed = '';
      list.append(folder);
    }
    parent.open = true;
    return folder as HTMLDetailsElement;
  }

  private select(folder: HTMLDetailsElement): void {
    if (folder === this.#current && !this.#input.isConnected) return;
    this.#current = folder;
    this.renderAddress();
  }

  private renderAddress(): void {
    this.#navigation++;
    const trail: HTMLDetailsElement[] = [];
    for (let folder: HTMLDetailsElement | null = this.#current; folder; folder = folder.parentElement?.closest('details') ?? null) {
      trail.unshift(folder);
      if (folder === this.root) break;
    }
    const document = this.host.ownerDocument;
    const crumbs = document.createDocumentFragment();
    for (const folder of trail) {
      const label = folder.firstElementChild as HTMLElement;
      if (folder !== this.root) {
        const separator = document.createElement('span');
        separator.className = 'disk-address-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.innerHTML = paneIcons.expand;
        crumbs.append(separator);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'disk-address-crumb';
      button.title = label.title || label.textContent || '';
      const text = document.createElement('span');
      text.className = 'disk-entry-name';
      text.textContent = label.textContent;
      if (folder === this.root) button.append(this.icon(paneIcons.computer));
      if (folder === this.#current) button.setAttribute('aria-current', 'location');
      button.append(text);
      button.addEventListener('click', event => {
        for (const ancestor of trail) {
          ancestor.open = true;
          if (ancestor === folder) break;
        }
        this.select(folder);
        label.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (event.detail === 0) this.address.querySelector<HTMLButtonElement>('[aria-current]')?.focus();
      });
      crumbs.append(button);
    }
    this.address.title = trail.at(-1)?.firstElementChild?.getAttribute('title') ?? '';
    this.address.replaceChildren(crumbs, this.#edit);
    this.address.scrollLeft = this.address.scrollWidth;
  }

  async refresh(): Promise<void> {
    if (!this.root.open) return;
    const generation = ++this.#generation;
    const alreadyLoaded = this.#drivesLoaded;
    if (!this.rows.querySelector(':scope > details')) this.rows.replaceChildren(this.message('正在读取盘符…', 'Loading drives…'));
    try {
      const drives = await callLocalDisk('roots', {});
      if (generation !== this.#generation) return;
      const existing = this.entryRows(this.rows);
      this.rows.replaceChildren(...drives.map(path => existing.get(path.toLowerCase()) ?? this.row({ name: path, path, directory: true })));
      this.#drivesLoaded = true;
      if (!this.root.contains(this.#current)) this.select(this.root);
      if (!drives.length) this.rows.append(this.message('没有可用的盘符', 'No drives are available'));
      if (alreadyLoaded) {
        for (const folder of this.rows.querySelectorAll<HTMLElement>('.disk-tree-children')) {
          if (generation !== this.#generation) return;
          if (!folder.closest('details:not([open])')) await this.refreshFolder(folder);
        }
      }
    } catch {
      if (generation !== this.#generation) return;
      if (this.rows.querySelector(':scope > details')) {
        this.showError(parameterLanguage() === 'zh' ? '无法刷新目录' : 'Could not refresh directories');
        return;
      }
      const retry = this.host.ownerDocument.createElement('button');
      retry.type = 'button';
      retry.className = 'disk-tree-row';
      retry.textContent = parameterLanguage() === 'zh' ? '本机文件服务未连接，点击重试' : 'Local disk helper disconnected. Retry';
      retry.addEventListener('click', () => void this.refresh());
      this.rows.replaceChildren(retry);
    }
  }

  private entryRows(list: HTMLElement): Map<string, HTMLElement> {
    const rows = new Map<string, HTMLElement>();
    for (const child of list.children) {
      const label = child instanceof HTMLDetailsElement ? child.firstElementChild : child;
      const path = label?.getAttribute('data-disk-entry')?.toLowerCase();
      if (path) rows.set(path, child as HTMLElement);
    }
    return rows;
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
      const file = getFileIcon(entry.name);
      const icon = this.icon(paneFileIcon(file));
      icon.dataset.fileKind = file.kind;
      icon.dataset.fileCategory = file.category;
      button.append(icon, name);
      button.addEventListener('click', () => {
        const folder = button.closest('details');
        if (folder) this.select(folder);
        this.openFile(entry);
      });
      return button;
    }
    const folder = document.createElement('details');
    const label = document.createElement('summary');
    label.className = 'disk-tree-row';
    label.dataset.diskEntry = entry.path;
    label.title = entry.path;
    const drive = /^[a-z]:\\$/i.test(entry.path);
    const icon = this.icon(drive ? paneIcons.drive : paneIcons.folder);
    if (!drive) icon.classList.add('disk-folder-icon');
    label.append(icon, name);
    const children = document.createElement('div');
    children.className = 'disk-tree-children';
    children.dataset.diskFolder = entry.path;
    folder.append(label, children);
    label.addEventListener('click', () => this.select(folder));
    folder.addEventListener('toggle', () => {
      if (folder.open && !this.#initializedFolders.has(children)) void this.loadFolder(entry.path, children, 0);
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
    const count = folder.querySelectorAll(':scope > :is(details, .disk-file):not([data-disk-revealed])').length;
    const pages = Math.max(1, Math.ceil(count / 250));
    const entries: DiskEntry[] = [];
    let more = true;
    for (let page = 0; page < pages && more; page++) {
      const result = await callLocalDisk('list', { path, offset: entries.length });
      entries.push(...result.rows);
      more = result.more;
    }
    if (!folder.isConnected) return;
    const existing = this.entryRows(folder);
    const listed = entries.map(entry => {
      const row = existing.get(entry.path.toLowerCase()) ?? this.row(entry);
      delete row.dataset.diskRevealed;
      return row;
    });
    if (more) {
      const selected = [...existing.values()].find(row => row.hasAttribute('data-disk-revealed') && row.contains(this.#current));
      if (selected) listed.push(selected);
    }
    folder.replaceChildren(...listed);
    this.#initializedFolders.add(folder);
    if (!this.root.contains(this.#current)) {
      const parent = folder.closest('details');
      if (parent) this.select(parent);
    }
    if (!entries.length) folder.append(this.message('空文件夹', 'Empty folder'));
    if (more) folder.append(this.loadMore(path, folder, entries.length));
  }

  private async loadFolder(path: string, list: HTMLElement, offset: number): Promise<void> {
    this.#initializedFolders.add(list);
    list.querySelector(':scope > .disk-tree-message')?.remove();
    const loading = this.message('正在读取…', 'Loading…');
    list.append(loading);
    try {
      const { rows, more } = await callLocalDisk('list', { path, offset });
      if (!loading.parentElement) return;
      const revealed = new Map([...list.querySelectorAll<HTMLDetailsElement>(':scope > [data-disk-revealed]')].map(folder => [
        folder.firstElementChild?.getAttribute('data-disk-entry')?.toLowerCase(), folder,
      ]));
      loading.replaceWith(...rows.map(entry => {
        const folder = revealed.get(entry.path.toLowerCase());
        if (!folder) return this.row(entry);
        delete folder.dataset.diskRevealed;
        return folder;
      }));
      if (!rows.length && !offset && !revealed.size) list.append(this.message('空文件夹', 'Empty folder'));
      if (more) list.append(this.loadMore(path, list, offset + rows.length));
    } catch (error) {
      if (offset === 0 && loading.parentElement) this.#initializedFolders.delete(list);
      loading.replaceWith(this.message('无法读取此文件夹', 'Could not read this folder', error));
      if (offset > 0 && list.isConnected) list.append(this.loadMore(path, list, offset));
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
