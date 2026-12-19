export function conversationFileLink(target: Element, root: HTMLElement, workspace?: string): { path: string; line?: number } | undefined {
  const reference = target.closest('[data-file-reference][data-markdown-copy-text]');
  if (!reference || !root.contains(reference) || reference.closest('[aria-disabled="true"],[data-disabled]')) return;
  let path = reference.getAttribute('data-markdown-copy-text')?.trim() ?? '';
  if (path.length > 32000) return;
  const location = path.match(/(?::(\d+)(?::\d+)?(?:-\d+(?::\d+)?)?|#L(\d+)(?:-L?\d+)?)$/i);
  const line = Number(location?.[1] ?? location?.[2]);
  if (location) path = path.slice(0, location.index);
  const normalized = localConversationPath(path, workspace);
  if (!normalized) return;
  return { path: normalized, ...(Number.isSafeInteger(line) && line > 0 ? { line } : {}) };
}

export function localConversationPath(path: string, workspace?: string): string | undefined {
  if (!path || path.length > 32000) return;
  if (/^file:\/\/\/[a-z]:\//i.test(path)) {
    try { path = decodeURIComponent(new URL(path).pathname).slice(1); }
    catch { return; }
  }
  path = path.replace(/^\/(?=[a-z]:\/)/i, '').replaceAll('/', '\\');
  const absolute = /^[a-z]:\\/i.test(path);
  if (!absolute) {
    if (!workspace || !/^[a-z]:[\\/]/i.test(workspace) || /^[\\~]/.test(path)) return;
    if (path.split('\\').includes('..')) return;
    path = workspace.replaceAll('/', '\\').replace(/\\+$/, '') + '\\' + path;
  }
  if (/[<>:"|?*\u0000-\u001f]/u.test(path.slice(2)) || path.endsWith('\\')) return;
  const parts: string[] = [];
  for (const segment of path.slice(3).split('\\')) {
    if (segment === '..') parts.pop();
    else if (segment && segment !== '.') parts.push(segment);
  }
  if (!parts.length) return;
  return path.slice(0, 2).toUpperCase() + '\\' + parts.join('\\');
}
