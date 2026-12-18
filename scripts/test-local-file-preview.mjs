import assert from 'node:assert/strict';
import { homeFixture, openBrowser, sleep } from './fixtures/browser-fixture.mjs';

const setup = `
window.localText = '\\uFEFFprint("original")\\r\\n';
window.copyText = '';
window.picks = 0;
const localHandle = {
  name: 'other-drive.py',
  getFile: async () => new File([window.localText], 'other-drive.py'),
  requestPermission: async () => 'granted',
  createWritable: async () => {
    let text;
    return {
      write: async bytes => { text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes); },
      close: async () => { window.localText = text; },
      abort: async () => {},
    };
  },
};
window.showOpenFilePicker = async () => { window.picks++; return [localHandle]; };
window.showSaveFilePicker = async ({suggestedName}) => ({
  name: suggestedName,
  isSameEntry: async () => false,
  createWritable: async () => ({
    write: async bytes => { window.copyText = new TextDecoder().decode(bytes); },
    close: async () => {},
    abort: async () => {},
  }),
});
window.explorer = () => Array.from(document.querySelectorAll('*')).find(el => el.shadowRoot?.querySelector('.open-local-file'))?.shadowRoot;
window.preview = () => Array.from(document.querySelectorAll('*')).find(el => el.shadowRoot?.querySelector('.preview-meta-bar'))?.shadowRoot;
window.enterDraft = text => {
  const input = window.preview().querySelector('.code-editor');
  input.value = text;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
};
window.key = (target, key, shiftKey = false) => target.dispatchEvent(new KeyboardEvent('keydown', {
  key, shiftKey, ctrlKey: true, bubbles: true, cancelable: true, composed: true,
}));
window.confirm = () => true;
const encode = value => btoa(value);
const diskRoot = 'D:' + String.fromCharCode(92);
window.diskFolder = diskRoot + 'notes';
window.diskProject = window.diskFolder + String.fromCharCode(92) + 'example';
window.diskFiles = { 'autosave.py': 'print(0)', 'manual.md': '# Old', 'linked.py': '# linked\\nprint(123)' };
window.__codeCodexLocalDiskV1 = request => {
  const {id, method, args} = JSON.parse(request);
  const name = args.path?.split(String.fromCharCode(92)).at(-1);
  const current = window.diskFiles[name];
  const data = method === 'roots' ? [diskRoot] : method === 'list'
    ? { rows: args.path === diskRoot ? [{name: 'notes', path: diskFolder, directory: true}]
      : args.path === diskFolder ? [{name: 'example', path: diskProject, directory: true}]
      : Object.keys(window.diskFiles).map(name => ({ name, path: diskProject + String.fromCharCode(92) + name, directory: false })), more: false }
    : method === 'stat' ? {size: current.length, stamp: current}
    : method === 'read' ? encode(current.slice(args.offset, args.offset + args.length))
    : (window.diskFiles[name] = atob(args.content), args.content);
  window.dispatchEvent(new CustomEvent('code-codex:local-disk-reply', {detail: JSON.stringify({id, data})}));
};
`;

const browser = await openBrowser(homeFixture().replace('const errors=[];', `${setup}\nconst errors=[];`));
try {
  await browser.wait('Boolean(explorer())', 'connected explorer');
  assert.equal(await browser.ev("explorer().querySelectorAll('.disk-address-crumb').length"), 1);
  assert.equal(await browser.ev("explorer().querySelector('.file-search-toolbar').getClientRects().length"), 0);
  assert.equal(await browser.ev("explorer().querySelector('.tree-shell').getClientRects().length"), 0);
  const contexts = await browser.ev("calls.filter(call => call.method === 'explorer.context').length");
  await browser.ev("key(document.body, 'o')");
  await browser.wait("preview()?.querySelector('.literal-text')?.textContent.includes('original')", 'Python preview');
  assert.equal(await browser.ev('window.picks'), 1);
  assert.equal(await browser.ev("preview().querySelector('.preview-location').textContent"), 'other-drive.py');

  await browser.ev("explorer().querySelector('.edit-mode-toggle').click()");
  await browser.wait("preview()?.querySelectorAll('.preview-save-button').length === 2", 'editor save buttons');
  await browser.ev("enterDraft('print(1)\\n'); preview().querySelector('[aria-keyshortcuts=\"Control+S\"]').click()");
  await browser.wait("window.localText === '\\uFEFFprint(1)\\r\\n'", 'write to the selected file and preserve BOM and CRLF');
  await browser.wait("!preview()?.querySelector('[aria-keyshortcuts=\"Control+S\"]')?.disabled", 'save completion');

  await browser.ev("enterDraft('print(2)\\n'); key(preview().querySelector('.code-editor'), 's', true)");
  await browser.wait("window.copyText === 'print(2)\\r\\n'", 'save a copy with Ctrl+Shift+S');
  assert.equal(await browser.ev('window.localText'), '\uFEFFprint(1)\r\n');
  await browser.wait("!preview()?.querySelector('[aria-keyshortcuts=\"Control+Shift+S\"]')?.disabled", 'save-copy completion');

  await browser.ev("window.localText = 'outside edit'; key(preview().querySelector('.code-editor'), 's')");
  await browser.wait("preview()?.querySelector('.editor-error-copy')?.textContent.includes('changed on disk')", 'external edit detected');
  assert.equal(await browser.ev("preview().querySelector('.code-editor').value"), 'print(2)\n');
  assert.equal(await browser.ev('window.localText'), 'outside edit');
  assert.equal(await browser.ev("calls.filter(call => call.method === 'explorer.context').length"), contexts);
  assert.equal(await browser.ev("calls.some(call => call.method === 'explorer.preview.save')"), false);

  await browser.ev("preview().querySelector('.tab-close').click(); explorer().querySelector('.disk-tree > details').open = true");
  await browser.wait("explorer().querySelector('.disk-tree > details > div > details')", 'drive listing');
  await browser.ev("explorer().querySelector('.disk-tree > details > div > details > summary').click()");
  await browser.wait("[...explorer().querySelectorAll('summary')].some(row => row.dataset.diskEntry === diskFolder)", 'notes folder');
  await browser.ev("[...explorer().querySelectorAll('summary')].find(row => row.dataset.diskEntry === diskFolder).click()");
  await browser.wait("[...explorer().querySelectorAll('summary')].some(row => row.dataset.diskEntry === diskProject)", 'example folder');
  await browser.ev("[...explorer().querySelectorAll('summary')].find(row => row.dataset.diskEntry === diskProject).click()");
  assert.equal(await browser.ev("explorer().querySelector('.disk-address').title === diskProject"), true);
  await browser.wait("explorer().querySelector('.disk-file')", 'disk files');
  const iconColors = await browser.ev("(() => { const root = explorer(); const color = selector => getComputedStyle(root.querySelector(selector)).color; return [color('.disk-root-label .disk-tree-icon'), color('.disk-tree > details > div > details > summary .disk-tree-icon'), color('.disk-folder-icon'), color('[data-file-kind=python]'), color('[data-file-kind=markdown]')]; })()");
  assert.equal(iconColors[0], iconColors[1]);
  assert.equal(new Set(iconColors).size, 4);
  await browser.ev("[...explorer().querySelectorAll('.disk-address-crumb')].find(crumb => crumb.title === diskFolder).click()");
  assert.equal(await browser.ev("explorer().querySelector('.disk-address').title === diskFolder"), true);
  await browser.ev("[...explorer().querySelectorAll('.disk-file')].find(el => el.textContent.includes('autosave.py')).click()");
  assert.equal(await browser.ev("explorer().querySelector('.disk-address [aria-current]').textContent"), 'example');
  await browser.ev("explorer().querySelector('.refresh').click()");
  await browser.wait("explorer().querySelector('.disk-address').title === diskProject && explorer().querySelector('.disk-file')", 'refresh keeps the current directory');
  await browser.wait("preview()?.querySelector('.code-editor')?.value === 'print(0)'", 'direct Python editing');
  assert.equal(await browser.ev("Boolean(explorer().querySelector('.navigation-divider'))"), false);
  assert.equal(await browser.ev("getComputedStyle(preview().querySelector('.surface')).borderRadius"), '10px');
  await browser.ev("enterDraft('x'.repeat(300))");
  await browser.wait("!preview()?.querySelector('.code-horizontal-scrollbar')?.hidden", 'horizontal scrollbar for long lines');
  await browser.ev(`const rail = preview().querySelector('.code-horizontal-scrollbar');
    rail.value = rail.max; rail.dispatchEvent(new Event('input', {bubbles:true}));`);
  assert.ok(await browser.ev("preview().querySelector('.code-editor').scrollLeft > 0"));
  await browser.ev("enterDraft('header\\nprint(42)\\nfooter\\n')");
  await browser.wait("diskFiles['autosave.py'] === 'header\\nprint(42)\\nfooter\\n'", 'Python autosave');
  await browser.wait("!preview()?.querySelector('.preview-save-button')?.disabled", 'autosave completion');
  await browser.ev("diskFiles['autosave.py'] = 'header\\nprint(43)\\nfooter\\nextra\\n'");
  await browser.wait("preview()?.querySelector('.code-editor')?.value.includes('print(43)')", 'external disk change');
  assert.deepEqual(await browser.ev("[...preview().querySelectorAll('.disk-change-mark')].map(mark => [mark.dataset.line, mark.dataset.change])"), [['2','modified'], ['4','added']]);
  assert.equal(await browser.ev("parseFloat(getComputedStyle(preview().querySelector('.disk-change-mark')).height) === parseFloat(getComputedStyle(preview().querySelector('.code-editor')).lineHeight)"), true);
  await browser.ev("[...explorer().querySelectorAll('.disk-file')].find(el => el.textContent.includes('manual.md')).click()");
  await browser.wait("preview()?.querySelector('.code-editor')?.value === '# Old'", 'direct Markdown editing');
  await browser.ev(`enterDraft('# New');
    document.querySelector('[data-app-action-sidebar-thread-id]').dataset.appActionSidebarThreadId = 'local:thread_home_002';
    document.querySelector('[data-above-composer-conversation-id]').dataset.aboveComposerConversationId = 'thread_home_002';
    document.querySelector('[data-response-annotation-conversation]').dataset.responseAnnotationConversation = 'thread_home_002';`);
  await browser.wait("calls.some(call => call.method === 'explorer.context' && call.params.threadId === 'thread_home_002')", 'independent chat change');
  await sleep(950);
  assert.equal(await browser.ev("preview().querySelector('.code-editor').value"), '# New');
  assert.equal(await browser.ev("explorer().querySelector('.disk-address').title === diskProject"), true);
  assert.equal(await browser.ev("diskFiles['manual.md']"), '# Old');
  assert.equal(await browser.ev("preview().querySelectorAll('.tab-close').length"), 2);
  assert.equal(await browser.ev("document.querySelector('[data-app-shell-workspace-layout]').closest('[inert]') === null"), true);
  await browser.ev("preview().querySelector('[aria-keyshortcuts=\"Control+S\"]').click()");
  await browser.wait("diskFiles['manual.md'] === '# New'", 'manual Markdown save');
  await browser.wait("!preview()?.querySelector('.preview-save-button')?.disabled", 'Markdown save completion');
  await browser.ev("enterDraft('# Unsaved'); window.nativeLinkOpens = 0; const link = document.createElement('span'); link.id = 'local-file-reference'; link.dataset.fileReference = 'true'; link.dataset.markdownCopyText = diskProject + String.fromCharCode(92) + 'linked.py:2'; link.setAttribute('role','button'); link.tabIndex = 0; link.textContent = 'Open linked Python file'; link.style.cssText = 'position:fixed;right:24px;top:90px;z-index:100;color:blue'; link.addEventListener('click', () => nativeLinkOpens++); document.querySelector('main').append(link);");
  const point = await browser.ev("(() => { const r = document.querySelector('#local-file-reference').getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()");
  async function clickLink() {
    await browser.cmd('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 });
    await browser.cmd('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 });
  }
  await clickLink();
  await browser.wait("preview()?.querySelector('.code-editor')?.value.startsWith('# linked')", 'native conversation link opens in the editor');
  assert.equal(await browser.ev("preview().querySelector('.code-editor').selectionStart"), 9);
  assert.equal(await browser.ev('nativeLinkOpens'), 0);
  assert.equal(await browser.ev("preview().querySelectorAll('.tab-close').length"), 3);
  await clickLink();
  assert.equal(await browser.ev("preview().querySelectorAll('.tab-close').length"), 3);
  await browser.ev("[...preview().querySelectorAll('.preview-tab')].find(t => t.textContent.includes('manual.md')).click()");
  assert.equal(await browser.ev("preview().querySelector('.code-editor').value"), '# Unsaved');
  assert.equal(await browser.ev("diskFiles['manual.md']"), '# New');
  await browser.ev("diskFiles['manual.md'] = '# Outside'");
  await browser.wait("preview()?.querySelector('.editor-error-copy')?.textContent.includes('changed on disk')", 'disk change keeps the active draft');
  assert.equal(await browser.ev("preview().querySelector('.code-editor').value"), '# Unsaved');
  await browser.ev("for (const tab of Array.from({length:3})) preview().querySelector('.tab-close').click()");
  assert.equal(await browser.ev("!document.querySelector('[data-editor-column]')"), true);
  console.log('Disk tree, conversation links, editor tabs, external line highlights, independent drafts, Python autosave and Markdown save passed.');
} finally {
  await browser.close();
}
