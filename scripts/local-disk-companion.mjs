import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, win32 } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Expected the active Codex loopback port.');
const owner = process.argv[3] === undefined ? undefined : Number(process.argv[3]);
if (owner !== undefined && (!Number.isSafeInteger(owner) || owner <= 0)) throw new Error('Expected the Codex process ID.');
const codexVersion = process.argv[4];
const earlyExplorer = owner && /^\d+(?:\.\d+){2,3}$/.test(codexVersion ?? '')
  ? await readFile(join(import.meta.dirname, 'explorer.js'), 'utf8').catch(() => undefined)
  : undefined;
const run = promisify(execFile);
const binding = '__codeCodexLocalDiskV1';
const replyEvent = 'code-codex:local-disk-reply';
const textLimit = 64 * 1024;
const connections = new Map();
let menuWorker;
let pendingMenu;

function startMenuWorker() {
  const child = spawn(join(import.meta.dirname, 'Code-Codex-ShellMenu.exe'), ['--worker'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  menuWorker = child;
  const finish = error => {
    if (menuWorker === child) menuWorker = undefined;
    if (pendingMenu?.child === child) pendingMenu.finish(error);
  };
  child.once('error', finish);
  child.once('close', () => finish(new Error('Windows closed the file menu service.')));
  child.stdin.on('error', finish);
  const output = createInterface({ input: child.stdout });
  output.on('line', line => {
    if (pendingMenu?.child !== child) return;
    if (line === '0' || line === '1') pendingMenu.finish(undefined, line === '1');
    else if (line.startsWith('error:')) {
      const error = Buffer.from(line.slice(6), 'base64').toString('utf8');
      pendingMenu.finish(new Error(error || 'Windows could not show the file menu.'));
    }
  });
  return child;
}

function showContextMenu(path, args) {
  if (pendingMenu) return false;
  const child = menuWorker ?? startMenuWorker();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingMenu.finish(new Error('Windows did not respond to the file menu request.'));
      if (menuWorker === child) menuWorker = undefined;
      child.kill();
    }, 295_000);
    pendingMenu = { child, finish: (error, selected) => {
      clearTimeout(timer);
      pendingMenu = undefined;
      if (error) reject(error);
      else resolve(selected);
    } };
    const request = [Buffer.from(path, 'utf8').toString('base64'), args.background === true ? 1 : 0,
      args.extended === true ? 1 : 0, args.language === 'zh' ? 'zh' : 'en', owner ?? 0];
    child.stdin.write(request.join('\t') + '\n');
  });
}

function diskPath(value) {
  if (typeof value !== 'string' || !/^[a-z]:[\\/]/i.test(value) || value.length > 32000 || /[:\u0000]/u.test(value.slice(2))) {
    throw new Error('Expected an absolute Windows drive path.');
  }
  return win32.normalize(value);
}

function stamp(info) {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
}

async function readRange(path, offset, length, expectedStamp) {
  const handle = await open(path, 'r');
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || stamp(before) !== expectedStamp) throw conflict();
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, offset);
    if (stamp(await handle.stat({ bigint: true })) !== expectedStamp) throw conflict();
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function conflict() {
  return Object.assign(new Error('This file changed on disk. Your draft has been kept.'), { code: 'CONFLICT' });
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function readEditable(path, expectedVersion) {
  const info = await stat(path, { bigint: true });
  if (!info.isFile() || info.size > textLimit) throw conflict();
  const bytes = await readRange(path, 0, Number(info.size), stamp(info));
  if (digest(bytes) !== expectedVersion) throw conflict();
  return { bytes, mode: Number(info.mode), stamp: stamp(info) };
}

async function dispatch(method, args) {
  if (method === 'roots') {
    const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', '[IO.DriveInfo]::GetDrives().Name'], { timeout: 7000, windowsHide: true });
    return [...new Set(stdout.split(/\r?\n/).filter(path => /^[a-z]:\\$/i.test(path)))].sort();
  }
  if (method === 'resolve') {
    let value = args.path;
    if (typeof value !== 'string' || value.length > 32000) throw new Error('Expected a local disk path.');
    if (/^[a-z]:$/i.test(value)) value += '\\';
    if (args.base && !/^(?:[a-z]:|[\\/])/i.test(value)) value = win32.join(diskPath(args.base), value);
    const path = diskPath(value).replace(/\\+$/, '');
    const target = path.length === 2 ? path + '\\' : path;
    const info = await stat(target);
    if (!info.isDirectory() && !info.isFile()) throw new Error('Expected a file or folder.');
    return { path: target, name: win32.basename(target) || target, directory: info.isDirectory() };
  }
  const path = diskPath(args.path);
  if (method === 'contextMenu') return showContextMenu(path, args);
  if (method === 'list') {
    const offset = args.offset;
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid folder offset.');
    const entries = await readdir(path, { withFileTypes: true });
    const listed = await Promise.all(entries.map(async entry => {
      let directory = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try { directory = (await stat(join(path, entry.name))).isDirectory(); }
        catch { return undefined; }
      } else if (!directory && !entry.isFile()) return undefined;
      return { name: entry.name, path: join(path, entry.name), directory };
    }));
    const rows = listed.filter(Boolean).sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    return { rows: rows.slice(offset, offset + 250), more: offset + 250 < rows.length };
  }
  if (method === 'stat') {
    const info = await stat(path, { bigint: true });
    if (!info.isFile()) throw new Error('Expected a local file.');
    return { size: Number(info.size), stamp: stamp(info) };
  }
  if (method === 'read') {
    const { offset, length, expectedStamp } = args;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || length > 256 * 1024 || typeof expectedStamp !== 'string') {
      throw new Error('Invalid file read.');
    }
    return (await readRange(path, offset, length, expectedStamp)).toString('base64');
  }
  if (method === 'save') {
    if (typeof args.content !== 'string' || args.content.length > Math.ceil(textLimit / 3) * 4 || !/^[0-9a-f]{64}$/.test(args.version ?? '')) {
      throw new Error('Invalid file save.');
    }
    const target = await realpath(path);
    const old = await readEditable(target, args.version);
    let bytes = Buffer.from(args.content, 'base64');
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    if (old.bytes.subarray(0, 3).equals(bom)) bytes = Buffer.concat([bom, bytes]);
    if (bytes.length > textLimit) throw Object.assign(new Error('This draft is larger than 64 KB.'), { code: 'TOO_LARGE' });
    const temp = join(dirname(target), `.code-codex-${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: 'wx', mode: old.mode, flush: true });
      if (await realpath(path) !== target || stamp(await stat(target, { bigint: true })) !== old.stamp) throw conflict();
      await rename(temp, target);
      return bytes.toString('base64');
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }
  throw new Error('Unknown local disk operation.');
}

function connect(page) {
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  connections.set(page.id, socket);
  let commandId = 0;
  let mainFrame;
  let pending = 0;
  const contexts = new Set();
  const awaitingFrame = new Map();
  let bindingReady = false;
  let bindingQuery;
  const native = (method, params = {}) => {
    const id = ++commandId;
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id, method, params }));
    return id;
  };
  let frameQuery;
  const mountEarly = contextId => {
    if (!earlyExplorer || !bindingReady) return;
    // The launcher will replace this tokenless startup with the verified bridge.
    const bootstrap = JSON.stringify({ codexVersion, earlyLocalIde: true });
    native('Runtime.evaluate', { contextId, expression: `(() => {
      if (window.__codeCodexRuntimeOwner || window.__CODE_CODEX_BOOTSTRAP__ ||
          window[Symbol.for('code-codex:application-startup:v1')]) return;
      window.__CODE_CODEX_BOOTSTRAP__ = ${bootstrap};
      ${earlyExplorer}
    })()` });
  };
  const registerContext = (id, frameId) => {
    if (frameId !== mainFrame) return;
    contexts.add(id);
    mountEarly(id);
  };
  socket.addEventListener('open', () => {
    native('Page.enable');
    frameQuery = native('Page.getFrameTree');
    native('Runtime.enable');
    bindingQuery = native('Runtime.addBinding', { name: binding });
  });
  socket.addEventListener('close', () => connections.delete(page.id));
  socket.addEventListener('error', () => socket.close());
  socket.addEventListener('message', async event => {
    const message = JSON.parse(event.data);
    if (message.id === frameQuery) {
      mainFrame = message.result?.frameTree?.frame?.id;
      for (const [id, frameId] of awaitingFrame) registerContext(id, frameId);
      awaitingFrame.clear();
    }
    if (message.id === bindingQuery && !message.error) {
      bindingReady = true;
      for (const contextId of contexts) mountEarly(contextId);
    }
    const params = message.params;
    if (message.method === 'Runtime.executionContextCreated') {
      const context = params.context;
      if (context.auxData?.isDefault && context.auxData.frameId && context.origin === 'app://-') {
        if (mainFrame) registerContext(context.id, context.auxData.frameId);
        else awaitingFrame.set(context.id, context.auxData.frameId);
      }
    }
    if (message.method === 'Runtime.executionContextsCleared') {
      contexts.clear();
      awaitingFrame.clear();
    }
    if (message.method === 'Runtime.executionContextDestroyed') {
      contexts.delete(params.executionContextId);
      awaitingFrame.delete(params.executionContextId);
    }
    if (message.method !== 'Runtime.bindingCalled' || params.name !== binding || !contexts.has(params.executionContextId)) return;
    if (params.payload.length > 100000) return;
    let request;
    try { request = JSON.parse(params.payload); } catch { return; }
    if (!Number.isSafeInteger(request?.id)) return;
    let result;
    pending++;
    try {
      if (pending > 12) throw new Error('Local disk is busy. Try again.');
      result = { id: request.id, data: await dispatch(request.method, request.args ?? {}) };
    } catch (error) {
      const code = error.code === 'EACCES' || error.code === 'EPERM' ? 'ACCESS_DENIED' : error.code === 'ENOENT' ? 'NOT_FOUND' : error.code;
      result = { id: request.id, error: { code: code ?? 'LOCAL_DISK_ERROR', message: error.message } };
    } finally {
      pending--;
    }
    if (contexts.has(params.executionContextId)) native('Runtime.evaluate', {
      contextId: params.executionContextId,
      expression: `window.dispatchEvent(new CustomEvent(${JSON.stringify(replyEvent)}, {detail:${JSON.stringify(JSON.stringify(result))}}))`,
    });
  });
}

startMenuWorker();
const rendererStartupDeadline = Date.now() + 10_000;
let misses = 0;
while (misses < 5) {
  if (owner !== undefined) {
    try { process.kill(owner, 0); }
    catch { break; }
  }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500), redirect: 'error' });
    const pages = await response.json();
    for (const page of pages) {
      if (page.type === 'page' && /^app:\/\/-\//.test(page.url) && !connections.has(page.id) &&
          page.webSocketDebuggerUrl?.startsWith(`ws://127.0.0.1:${port}/devtools/page/`)) connect(page);
    }
    misses = 0;
  } catch { misses++; }
  const waitingForRenderer = !connections.size && Date.now() < rendererStartupDeadline;
  await new Promise(resolve => setTimeout(resolve, waitingForRenderer ? 250 : 1500));
}
for (const socket of connections.values()) socket.close();
menuWorker?.kill();
