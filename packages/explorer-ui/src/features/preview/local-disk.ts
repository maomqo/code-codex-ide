import { ExplorerBridgeError } from '../../bridge';

declare global {
  interface Window {
    __codeCodexLocalDiskV1?: (request: string) => void;
  }
}

export interface DiskEntry {
  readonly name: string;
  readonly path: string;
  readonly directory: boolean;
}

interface DiskMethods {
  roots: { args: Record<string, never>; result: string[] };
  resolve: { args: { path: string; base?: string }; result: DiskEntry };
  list: { args: { path: string; offset: number }; result: { rows: DiskEntry[]; more: boolean } };
  contextMenu: { args: { path: string; background: boolean; extended: boolean; language: 'zh' | 'en' }; result: boolean };
  stat: { args: { path: string }; result: { size: number; stamp: string } };
  read: { args: { path: string; offset: number; length: number; expectedStamp: string }; result: string };
  save: { args: { path: string; version: string; content: string }; result: string };
}

let nextRequest = 0;
export function callLocalDisk<M extends keyof DiskMethods>(method: M, args: DiskMethods[M]['args']): Promise<DiskMethods[M]['result']> {
  const send = window.__codeCodexLocalDiskV1;
  if (!send) return Promise.reject(new Error('The local disk helper is not connected.'));
  const id = ++nextRequest;
  return new Promise((resolve, reject) => {
    function receive(event: Event): void {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      if (typeof detail !== 'string') return;
      let reply;
      try { reply = JSON.parse(detail); } catch { return; }
      if (reply?.id !== id) return;
      cleanup();
      if (reply.error) reject(new ExplorerBridgeError(reply.error));
      else resolve(reply.data);
    }
    function cleanup(): void {
      clearTimeout(timeout);
      window.removeEventListener('code-codex:local-disk-reply', receive);
    }
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('The local disk helper did not respond.'));
    }, method === 'contextMenu' ? 300_000 : 12000);
    window.addEventListener('code-codex:local-disk-reply', receive);
    try { send(JSON.stringify({ id, method, args })); }
    catch (error) { cleanup(); reject(error); }
  });
}

export async function readDiskBytes(path: string, size: number, expectedStamp: string): Promise<Uint8Array<ArrayBuffer>> {
  const result = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += 256 * 1024) {
    const length = Math.min(256 * 1024, size - offset);
    const chunk = diskBase64Bytes(await callLocalDisk('read', { path, offset, length, expectedStamp }));
    if (chunk.length !== length) throw new Error('The local file changed while it was loading.');
    result.set(chunk, offset);
  }
  return result;
}

export function diskBase64Bytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}
