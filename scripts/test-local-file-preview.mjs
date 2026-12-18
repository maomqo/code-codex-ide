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
window.diskFiles = { 'autosave.py': 'print(0)', 'manual.md': '# Old' };
window.__codeCodexLocalDiskV1 = request => {
  const {id, method, args} = JSON.parse(request);
  const name = args.path?.split(String.fromCharCode(92)).at(-1);
  const current = window.diskFiles[name];
  const data = method === 'roots' ? [diskRoot] : method === 'list'
    ? { rows: Object.keys(window.diskFiles).map(name => ({ name, path: diskRoot + name, directory: false })), more: false }
    : method === 'stat' ? {size: current.length, stamp: current}
    : method === 'read' ? encode(current.slice(args.offset, args.offset + args.length))
    : (window.diskFiles[name] = atob(args.content), args.content);
  window.dispatchEvent(new CustomEvent('code-codex:local-disk-reply', {detail: JSON.stringify({id, data})}));
};
`;

const browser = await openBrowser(homeFixture().replace('const errors=[];', `${setup}\nconst errors=[];`));
try {
  await browser.wait('Boolean(explorer())', 'connected explorer');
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
  await browser.ev("explorer().querySelector('.disk-tree > details > div > details').open = true");
  await browser.wait("explorer().querySelector('.disk-file')", 'disk files');
  await browser.ev("[...explorer().querySelectorAll('.disk-file')].find(el => el.textContent.includes('autosave.py')).click()");
  await browser.wait("preview()?.querySelector('.code-editor')?.value === 'print(0)'", 'direct Python editing');
  assert.equal(await browser.ev("Boolean(explorer().querySelector('.navigation-divider'))"), false);
  assert.equal(await browser.ev("getComputedStyle(preview().querySelector('.surface')).borderRadius"), '10px');
  await browser.ev("enterDraft('x'.repeat(300))");
  await browser.wait("!preview()?.querySelector('.code-horizontal-scrollbar')?.hidden", 'horizontal scrollbar for long lines');
  await browser.ev(`const rail = preview().querySelector('.code-horizontal-scrollbar');
    rail.value = rail.max; rail.dispatchEvent(new Event('input', {bubbles:true}));`);
  assert.ok(await browser.ev("preview().querySelector('.code-editor').scrollLeft > 0"));
  await browser.ev("enterDraft('print(42)')");
  await browser.wait("diskFiles['autosave.py'] === 'print(42)'", 'Python autosave');
  await browser.wait("!preview()?.querySelector('.preview-save-button')?.disabled", 'autosave completion');
  await browser.ev("[...explorer().querySelectorAll('.disk-file')].find(el => el.textContent.includes('manual.md')).click()");
  await browser.wait("preview()?.querySelector('.code-editor')?.value === '# Old'", 'direct Markdown editing');
  await browser.ev(`enterDraft('# New');
    document.querySelector('[data-app-action-sidebar-thread-id]').dataset.appActionSidebarThreadId = 'local:thread_home_002';
    document.querySelector('[data-above-composer-conversation-id]').dataset.aboveComposerConversationId = 'thread_home_002';
    document.querySelector('[data-response-annotation-conversation]').dataset.responseAnnotationConversation = 'thread_home_002';`);
  await browser.wait("calls.some(call => call.method === 'explorer.context' && call.params.threadId === 'thread_home_002')", 'independent chat change');
  await sleep(950);
  assert.equal(await browser.ev("preview().querySelector('.code-editor').value"), '# New');
  assert.equal(await browser.ev("diskFiles['manual.md']"), '# Old');
  assert.equal(await browser.ev("preview().querySelectorAll('.tab-close').length"), 2);
  assert.equal(await browser.ev("document.querySelector('[data-app-shell-workspace-layout]').closest('[inert]') === null"), true);
  await browser.ev("preview().querySelector('[aria-keyshortcuts=\"Control+S\"]').click()");
  await browser.wait("diskFiles['manual.md'] === '# New'", 'manual Markdown save');
  await browser.wait("!preview()?.querySelector('.preview-save-button')?.disabled", 'Markdown save completion');
  await browser.ev("preview().querySelector('.tab-close').click(); preview().querySelector('.tab-close').click()");
  assert.equal(await browser.ev("!document.querySelector('[data-editor-column]')"), true);
  console.log('Disk tree, independent chat, editor visibility, Python autosave, Markdown save, Save As and conflicts passed.');
} finally {
  await browser.close();
}
