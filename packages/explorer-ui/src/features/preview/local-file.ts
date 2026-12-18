import { ExplorerBridgeError } from '../../bridge';
import { mediaPreviewRoute } from '../../components/plugin-templates';
import type { LocalFileHandle, LocalFileSource, NormalizedPreview, NormalizedTextPreview } from '../../contracts/explorer-model';
import { MAX_PREVIEW_TEXT_UNITS } from '../../core/configuration/explorer';
import { GLTF_BINARY_PREVIEW_MIME, GLTF_JSON_PREVIEW_MIME } from '../../core/preview/configuration';
import type { MainPreviewLineEnding } from '../../file-preview/contracts';
import { inspectModelPreviewSource } from './model-source';
import { callLocalDisk, diskBase64Bytes, readDiskBytes } from './local-disk';
import { encodeBase64 } from './responses';

type FilePickerWindow = Window & {
  showOpenFilePicker?(): Promise<LocalFileHandle[]>;
  showSaveFilePicker?(options: { suggestedName: string }): Promise<LocalFileHandle>;
};

const UTF8_BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

export async function pickLocalFile(input: HTMLInputElement): Promise<LocalFileSource | undefined> {
  const view = input.ownerDocument.defaultView as FilePickerWindow | null;
  if (view?.showOpenFilePicker) {
    try {
      const [handle] = await view.showOpenFilePicker();
      return handle ? { name: handle.name, handle } : undefined;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return undefined;
      if (!(error instanceof DOMException) || error.name !== 'SecurityError') throw error;
    }
  }

  return new Promise((resolve, reject) => {
    input.value = '';
    const finish = () => {
      cleanup();
      const file = input.files?.[0];
      input.value = '';
      resolve(file ? { name: file.name, file } : undefined);
    };
    const cleanup = () => {
      input.removeEventListener('change', finish);
      input.removeEventListener('cancel', finish);
    };
    input.addEventListener('change', finish);
    input.addEventListener('cancel', finish);
    try {
      input.click();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function saveLocalCopy(document: Document, name: string, content: Uint8Array<ArrayBuffer>, source?: LocalFileSource): Promise<string | undefined> {
  const view = document.defaultView as FilePickerWindow | null;
  const suffix = name.lastIndexOf('.');
  const copyName = suffix > 0 ? `${name.slice(0, suffix)} - Copy${name.slice(suffix)}` : `${name} - Copy`;
  if (!view?.showSaveFilePicker) {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.download = copyName;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return copyName;
  }
  let handle: LocalFileHandle;
  try {
    handle = await view.showSaveFilePicker({ suggestedName: copyName });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return undefined;
    throw error;
  }
  if (source && 'handle' in source && await handle.isSameEntry(source.handle)) {
    throw new ExplorerBridgeError({ code: 'SAME_FILE', message: 'Choose a different location or filename to save a copy.' });
  }
  const writer = await handle.createWritable();
  try {
    await writer.write(content);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => undefined);
    throw error;
  }
  return handle.name;
}

export async function readLocalFile(
  source: LocalFileSource,
  enabled: ReadonlySet<string>,
  diskInfo?: { size: number; stamp: string },
): Promise<NormalizedPreview> {
  if ('diskPath' in source) {
    const path = source.diskPath;
    const info = diskInfo ?? await callLocalDisk('stat', { path });
    return readLocalContents(source.name, '', info.size, true, enabled, length => readDiskBytes(path, length, info.stamp));
  }
  const file = 'handle' in source ? await source.handle.getFile() : source.file;
  return readLocalContents(file.name, file.type, file.size, 'handle' in source, enabled,
    async length => new Uint8Array(await file.slice(0, length).arrayBuffer()));
}

async function readLocalContents(name: string, type: string, sizeBytes: number, writable: boolean, enabled: ReadonlySet<string>, read: (length: number) => Promise<Uint8Array<ArrayBuffer>>): Promise<NormalizedPreview> {
  const route = mediaPreviewRoute(name);
  if (route) {
    if (!enabled.has(route.previewerId)) return { kind: 'unsupported', reason: 'previewer-disabled', sizeBytes, truncated: false };
    if (sizeBytes > route.maxBytes) throw new ExplorerBridgeError({ code: 'TOO_LARGE', message: 'This file exceeds the preview size limit.' });
    const bytes = await read(sizeBytes);
    const mimeType = route.mimeTypes.find(candidate => candidate === type) ?? route.mimeTypes[0]!;
    if (route.kind === 'model') {
      const inspection = inspectModelPreviewSource(bytes, mimeType);
      if (inspection.externalResourceUris.length) {
        throw new ExplorerBridgeError({ code: 'UNSUPPORTED_TYPE', message: 'This model needs companion files. Open it from the project file tree.' });
      }
      return {
        kind: 'model', bytes, sizeBytes, mimeType: mimeType === GLTF_BINARY_PREVIEW_MIME ? mimeType : GLTF_JSON_PREVIEW_MIME,
        modelVersion: await digest(bytes), modelResources: [],
      };
    }
    return { kind: route.kind, bytes, sizeBytes, mimeType };
  }
  const truncated = sizeBytes > MAX_PREVIEW_TEXT_UNITS;
  const bytes = await read(Math.min(sizeBytes, MAX_PREVIEW_TEXT_UNITS));
  return decodeText(bytes, sizeBytes, truncated, writable);
}

async function decodeText(bytes: Uint8Array<ArrayBuffer>, sizeBytes: number, truncated: boolean, writable: boolean): Promise<NormalizedPreview> {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated });
  } catch {
    return { kind: 'unsupported', reason: 'invalid-utf8', sizeBytes, truncated };
  }
  if (/[\u0000-\u0008\u000e-\u001f\u007f]/u.test(text)) {
    return { kind: 'unsupported', reason: 'binary', sizeBytes, truncated };
  }
  const endings = new Set(text.match(/\r\n|\r|\n/g));
  const lineEnding: MainPreviewLineEnding = endings.size > 1 || endings.has('\r') ? 'mixed' :
    endings.has('\r\n') ? 'crlf' : endings.has('\n') ? 'lf' : 'none';
  const editable = writable && !truncated && lineEnding !== 'mixed';
  return { kind: 'text', text, sizeBytes, truncated, lineEnding, editable, ...(editable ? { version: await digest(bytes) } : {}) };
}

export async function saveLocalFile(source: LocalFileSource, expectedVersion: string, content: Uint8Array<ArrayBuffer>): Promise<NormalizedTextPreview> {
  if ('diskPath' in source) {
    const bytes = diskBase64Bytes(await callLocalDisk('save', { path: source.diskPath, version: expectedVersion, content: encodeBase64(content) }));
    const preview = await decodeText(bytes, bytes.length, false, true);
    if (preview.kind !== 'text') throw new ExplorerBridgeError({ code: 'INVALID_REQUEST', message: 'The saved file is not valid text.' });
    return preview;
  }
  if (!('handle' in source)) throw new ExplorerBridgeError({ code: 'ACCESS_DENIED', message: 'This file is read-only.' });
  const { handle } = source;
  if (handle.requestPermission && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
    throw new ExplorerBridgeError({ code: 'ACCESS_DENIED', message: 'Permission to write to the original file was denied.' });
  }
  const previous = await unchangedBytes(handle, expectedVersion);
  const hasBom = UTF8_BOM.every((byte, index) => previous[index] === byte);
  const desired = new Uint8Array(content.length + (hasBom ? UTF8_BOM.length : 0));
  if (hasBom) desired.set(UTF8_BOM);
  desired.set(content, hasBom ? UTF8_BOM.length : 0);
  if (desired.length > MAX_PREVIEW_TEXT_UNITS) {
    throw new ExplorerBridgeError({ code: 'TOO_LARGE', message: 'This draft is larger than the 64 KB editing limit.' });
  }
  const preview = await decodeText(desired, desired.length, false, true);
  if (preview.kind !== 'text') throw new ExplorerBridgeError({ code: 'INVALID_REQUEST', message: 'The draft is not valid text.' });
  const options = { keepExistingData: false, mode: 'exclusive' } as FileSystemCreateWritableOptions;
  const writer = await handle.createWritable(options);
  try {
    await writer.write(desired);
    await unchangedBytes(handle, expectedVersion);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => undefined);
    throw error;
  }
  return preview;
}

async function unchangedBytes(handle: LocalFileHandle, expectedVersion: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = await handle.getFile();
  if (file.size <= MAX_PREVIEW_TEXT_UNITS) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (await digest(bytes) === expectedVersion) return bytes;
  }
  throw new ExplorerBridgeError({ code: 'CONFLICT', message: 'This file changed on disk. Your draft has been kept.' });
}

async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}
