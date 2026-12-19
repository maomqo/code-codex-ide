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
const separator = String.fromCharCode(92);
const diskRoot = 'D:' + separator;
window.diskFolder = diskRoot + 'notes';
window.diskProject = window.diskFolder + String.fromCharCode(92) + 'example';
window.diskFiles = { 'autosave.py': 'print(0)', 'manual.md': '# Old', 'linked.py': '# linked\\nprint(123)' };
window.__codeCodexLocalDiskV1 = request => {
  const {id, method, args} = JSON.parse(request);
  const name = args.path?.split(separator).at(-1);
  const current = window.diskFiles[name];
  if (method === 'resolve') {
    const directory = [diskRoot, diskFolder, diskProject].includes(args.path);
    const file = args.path === diskProject + separator + name && current !== undefined;
    const reply = directory || file
      ? { id, data: { name, path: args.path, directory } }
      : { id, error: { code: 'NOT_FOUND', message: 'File not found.' } };
    window.dispatchEvent(new CustomEvent('code-codex:local-disk-reply', {detail: JSON.stringify(reply)}));
    return;
  }
  const data = method === 'roots' ? [diskRoot, 'C:' + separator] : method === 'list'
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

  await browser.ev("preview().querySelector('.preview-actions-button').click()");
  assert.equal(await browser.ev("preview().querySelector('.preview-actions-menu').matches(':popover-open')"), true);
  assert.equal(await browser.ev("preview().activeElement.matches('.preview-edit-toggle')"), true);
  await browser.ev("preview().querySelector('.preview-edit-toggle').click()");
  await browser.wait("preview()?.querySelectorAll('.preview-save-button').length === 2", 'editor save buttons');
  await browser.ev("enterDraft('print(1)\\n'); preview().querySelector('.preview-actions-button').click(); preview().querySelector('[aria-keyshortcuts=\"Control+S\"]').click()");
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

  await browser.ev("preview().querySelector('.tab-close').click(); key(document.body, 'l')");
  assert.equal(await browser.ev("explorer().activeElement.matches('.disk-address-input')"), true);
  await browser.cmd('Input.insertText', { text: await browser.ev('diskProject') });
  await browser.ev("explorer().activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))");
  await browser.wait("explorer().querySelector('.disk-address').title === diskProject", 'pasted address opens the folder');
  await browser.wait("explorer().querySelectorAll('.disk-tree > details > div > details').length === 2", 'direct navigation also loads the other drive');
  assert.equal(await browser.ev("[...explorer().querySelectorAll('summary')].filter(row => row.dataset.diskEntry === diskProject).length"), 1);
  await browser.ev("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', altKey: true, bubbles: true, cancelable: true }))");
  assert.equal(await browser.ev("explorer().activeElement.value === diskProject && explorer().activeElement.selectionStart === 0 && explorer().activeElement.selectionEnd === diskProject.length"), true);
  await browser.ev("explorer().activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  assert.equal(await browser.ev("explorer().querySelector('.disk-address-input') === null"), true);
  await browser.ev("explorer().querySelector('.disk-address-edit').click()");
  await browser.cmd('Input.insertText', { text: 'D:/missing-folder' });
  await browser.ev("explorer().activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))");
  await browser.wait("explorer().activeElement?.getAttribute('aria-invalid') === 'true'", 'invalid path keeps the entry open');
  await browser.ev("key(document.body, 'l')");
  await browser.cmd('Input.insertText', { text: await browser.ev("diskProject + String.fromCharCode(92) + 'autosave.py'") });
  await browser.ev("explorer().activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))");
  await browser.wait("preview()?.querySelector('.code-editor')?.value === 'print(0)'", 'a pasted file path opens the middle editor');
  await browser.ev("preview().querySelector('.tab-close').click()");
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
  const codeFont = await browser.ev("parseFloat(getComputedStyle(preview().querySelector('.code-editor')).fontSize)");
  const zoomPoint = await browser.ev(`(() => {
    const box = preview().querySelector('.code-editor').getBoundingClientRect();
    return { x: box.left + 30, y: box.top + 30 };
  })()`);
  await browser.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', ...zoomPoint, modifiers: 2, deltaX: 0, deltaY: -120 });
  await browser.wait(`parseFloat(getComputedStyle(preview().querySelector('.code-editor')).fontSize) > ${codeFont}`, 'Ctrl+wheel enlarges source text');
  assert.equal(await browser.ev(`(() => {
    const styles = ['.code-editor', '.code-editor-highlight', '.code-editor-line-numbers'].map(selector =>
      getComputedStyle(preview().querySelector(selector)).lineHeight);
    return new Set(styles).size === 1;
  })()`), true);
  assert.equal(await browser.ev("preview().querySelector('.code-editor').value"), 'print(0)');
  await browser.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', ...zoomPoint, modifiers: 2, deltaX: 0, deltaY: 120 });
  await browser.wait(`Math.abs(parseFloat(getComputedStyle(preview().querySelector('.code-editor')).fontSize) - ${codeFont}) < .1`, 'Ctrl+wheel reduces source text');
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
  await browser.ev("preview().querySelector('.preview-actions-button').click(); preview().querySelector('[aria-keyshortcuts=\"Control+S\"]').click()");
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
  const tabsFit = () => browser.ev("(() => { const strip = preview().querySelector('.tab-strip'); const slots = [...strip.querySelectorAll('.tab-slot')]; const widths = slots.map(slot => slot.getBoundingClientRect().width); return widths.every(width => Math.abs(width - widths[0]) < 1) && slots.every(slot => getComputedStyle(slot).borderRadius === '8px' && getComputedStyle(slot).borderRightWidth === '0px') && strip.scrollWidth === strip.clientWidth; })()");
  assert.equal(await tabsFit(), true);
  await browser.ev("preview().host.style.setProperty('--code-codex-editor-width', '25%')");
  assert.equal(await tabsFit(), true);
  await browser.ev("preview().host.style.removeProperty('--code-codex-editor-width')");
  await browser.ev("preview().querySelector('.preview-actions-button').click(); preview().activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}));");
  assert.equal(await browser.ev("preview().querySelector('.preview-actions-menu').matches(':popover-open')"), false);
  await browser.ev("preview().querySelector('.preview-actions-button').click()");
  const outside = await browser.ev("(() => { const r = preview().querySelector('.preview-meta-bar').getBoundingClientRect(); return {x:r.left + 12,y:r.top + r.height / 2}; })()");
  await browser.cmd('Input.dispatchMouseEvent', { ...outside, type: 'mousePressed', button: 'left', clickCount: 1 });
  await browser.cmd('Input.dispatchMouseEvent', { ...outside, type: 'mouseReleased', button: 'left', clickCount: 1 });
  assert.equal(await browser.ev("preview().querySelector('.preview-actions-menu').matches(':popover-open')"), false);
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
  await browser.ev(`(() => {
    diskFiles['review.py'] = 'unchanged\\nnew_value = 2\\nadded = True\\nend\\n';
    diskFiles['new.md'] = '# New file\\n';
    const patch = [
      'diff --git a/review.py b/review.py', '--- a/review.py', '+++ b/review.py',
      '@@ -1,4 +1,4 @@', ' unchanged', '-old_value = 1', '+new_value = 2', '+added = True', ' end', '-removed',
      '@@ -9,0 +9 @@', '+not present',
      'diff --git a/deleted.py b/deleted.py', '--- a/deleted.py', '+++ /dev/null', '@@ -1 +0,0 @@', '-old',
      'diff --git a/new.md b/new.md', '--- /dev/null', '+++ b/new.md', '@@ -0,0 +1 @@', '+# New file', ''
    ].join('\\n');
    const header = document.createElement('div');
    header.className = 'group/turn-diff-header';
    header.__reactFiber$fixture = {return:{memoizedProps:{hostId:'local',item:{type:'turn-diff',cwd:diskProject,unifiedDiff:patch}}}};
    const button = document.createElement('button');
    button.id = 'view-turn-changes';
    button.textContent = 'View changes';
    const undo = document.createElement('button');
    undo.id = 'undo-turn';
    undo.textContent = 'Undo';
    window.nativeReviewOpens = 0;
    header.append(undo, button);
    const card = document.createElement('div');
    card.style.cssText = 'position:fixed;right:20px;top:190px;z-index:100';
    card.append(header);
    for (const name of ['review.py', 'new.md']) {
      const row = document.createElement('div');
      row.className = 'group/turn-diff-file-row';
      const wrapper = document.createElement('div');
      wrapper.className = 'contents';
      const file = document.createElement('button');
      file.dataset.reviewFile = name;
      file.textContent = name;
      file.addEventListener('click', () => nativeReviewOpens++);
      const path = document.createElement('span');
      path.className = 'sr-only';
      path.hidden = true;
      path.textContent = name;
      file.append(path);
      wrapper.append(file);
      row.append(wrapper);
      card.append(row);
    }
    document.querySelector('main').append(card);
  })()`);
  await browser.wait(`getComputedStyle(document.querySelector('#view-turn-changes')).display === 'none'`, 'bulk review button hidden');
  assert.equal(await browser.ev(`document.querySelector('#undo-turn').getClientRects().length`), 1);
  async function clickChangedFile(name) {
    const point = await browser.ev(`(() => {
      const button = [...document.querySelectorAll('[data-review-file]')].find(b => b.dataset.reviewFile === ${JSON.stringify(name)});
      const r = button.getBoundingClientRect();
      return { x:r.x + r.width/2, y:r.y + r.height/2 };
    })()`);
    await browser.cmd('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 });
    await browser.cmd('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 });
  }
  await clickChangedFile('review.py');
  await browser.wait(`preview()?.querySelector('.code-editor')?.value.includes('new_value')`, 'selected change opens the file in the middle editor');
  assert.equal(await browser.ev('nativeReviewOpens'), 0);
  const fileTabs = `[...preview().querySelectorAll('.tab-slot.file .tab-label')].map(tab => tab.textContent)`;
  assert.deepEqual(await browser.ev(fileTabs), ['review.py']);
  const reviewMarks = `[...preview().querySelectorAll('.disk-change-mark')].map(mark => [mark.dataset.line, mark.dataset.change])`;
  assert.deepEqual(await browser.ev(reviewMarks), [['2', 'modified'], ['3', 'added']]);
  await clickChangedFile('new.md');
  await browser.wait(`preview()?.querySelector('.code-editor')?.value.startsWith('# New file')`, 'new Markdown file opens only after selecting its row');
  assert.deepEqual(await browser.ev(fileTabs), ['review.py', 'new.md']);
  assert.deepEqual(await browser.ev(reviewMarks), [['1', 'added']]);
  console.log('Disk navigation, file tabs, turn changes, line highlights, drafts and saves passed.');
} finally {
  await browser.close();
}
