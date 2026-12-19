import { NATIVE_TURN_CHANGE_HEADER, NATIVE_TURN_CHANGE_ROW_SELECTOR } from '../../native-workspace-background';
import { localConversationPath } from './conversation-file-link';
import type { DiskLineChange } from './disk-line-changes';

const ROW = '[class~="group/turn-diff-file-row"]';
const MAX_PATCH_SIZE = 4 * 1024 * 1024;

export const TURN_CHANGE_ACTION_HIDDEN = 'data-code-codex-hide-turn-change-action';

export function isTurnChangeAction(button: HTMLButtonElement): boolean {
  return /^(查看变更|檢視變更|查看更改|view changes|review changes)$/i.test(button.textContent?.trim() ?? '');
}

export interface TurnChangeRange {
  readonly line: number;
  readonly kind: 'added' | 'modified';
  readonly text: readonly string[];
}

export interface TurnChangeFile {
  readonly path: string;
  readonly ranges: readonly TurnChangeRange[];
}

type TurnDiffFiber = {
  return?: TurnDiffFiber;
  memoizedProps?: {
    hostId?: unknown;
    cwd?: unknown;
    item?: { type?: unknown; unifiedDiff?: unknown; cwd?: unknown };
  };
};

export function conversationChangeFile(target: Element, surface: HTMLElement, workspace?: string): TurnChangeFile | null | undefined {
  const button = target.closest('button');
  if (!button?.matches(NATIVE_TURN_CHANGE_ROW_SELECTOR) || !surface.contains(button) ||
      button.disabled || button.getAttribute('aria-disabled') === 'true') return;
  const row = button.closest(ROW);
  const header = row?.closest(`div:has(> ${NATIVE_TURN_CHANGE_HEADER})`)?.querySelector(NATIVE_TURN_CHANGE_HEADER);
  if (!header) return;

  // The native summary holds the full turn patch even when its file rows are collapsed.
  const key = Object.keys(header).find(name => name.startsWith('__reactFiber$'));
  let fiber = key ? (header as unknown as Record<string, TurnDiffFiber>)[key] : undefined;
  for (let depth = 0; fiber && depth < 24; depth++, fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (props?.item?.type !== 'turn-diff') continue;
    if (props.hostId !== undefined && props.hostId !== 'local') return;
    const cwd = props.item.cwd ?? props.cwd;
    const base = typeof cwd === 'string' ? cwd : workspace;
    const patch = props.item.unifiedDiff;
    const files = typeof patch === 'string' && patch.length <= MAX_PATCH_SIZE ? parseTurnChanges(patch, base) : [];
    const path = localConversationPath(button.querySelector('.sr-only')?.textContent?.trim() ?? '', base);
    return (path && files.find(file => file.path.toLowerCase() === path.toLowerCase())) || null;
  }
  return null;
}

export function parseTurnChanges(patch: string, workspace?: string): TurnChangeFile[] {
  const files = new Map<string, { path: string; ranges: TurnChangeRange[] }>();
  let file: { path: string; ranges: TurnChangeRange[] } | undefined;
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  let removed = 0;
  let added: string[] = [];
  const flush = () => {
    const first = line - added.length;
    const replaced = Math.min(removed, added.length);
    if (replaced) file?.ranges.push({ line: first, kind: 'modified', text: added.slice(0, replaced) });
    if (replaced < added.length) file?.ranges.push({ line: first + replaced, kind: 'added', text: added.slice(replaced) });
    added = [];
    removed = 0;
  };

  for (const entry of patch.split(/\r?\n/)) {
    if (oldLeft || newLeft) {
      if (entry.startsWith('-') && oldLeft) {
        oldLeft--;
        removed++;
        continue;
      }
      if (entry.startsWith('+') && newLeft) {
        newLeft--;
        added.push(entry.slice(1));
        line++;
        continue;
      }
      if (entry.startsWith(' ') && oldLeft && newLeft) {
        flush();
        oldLeft--;
        newLeft--;
        line++;
        continue;
      }
      if (entry.startsWith('\\ ')) continue;
      oldLeft = newLeft = 0;
    }
    flush();
    if (entry.startsWith('diff --git ')) file = undefined;
    if (entry.startsWith('+++ ')) {
      const path = patchFilePath(entry.slice(4), workspace);
      file = path ? files.get(path.toLowerCase()) ?? { path, ranges: [] } : undefined;
      if (file) files.set(file.path.toLowerCase(), file);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(entry);
    if (file && hunk) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    }
  }
  flush();
  return [...files.values()];
}

function patchFilePath(raw: string, workspace?: string): string | undefined {
  let path = raw.split('\t', 1)[0]!;
  if (path.startsWith('"') && path.endsWith('"')) {
    // Git C-quotes non-ASCII paths as octets. Decode adjacent octets together.
    path = path.slice(1, -1).replace(/(?:\\[0-3][0-7]{2})+|\\["\\]/g, match => {
      if (match.length === 2) return match[1]!;
      return new TextDecoder().decode(Uint8Array.from(match.slice(1).split('\\'), octet => parseInt(octet, 8)));
    });
  }
  if (path === '/dev/null') return;
  return localConversationPath(path.startsWith('b/') ? path.slice(2) : path, workspace);
}

export function verifiedTurnChanges(ranges: readonly TurnChangeRange[], source: string): DiskLineChange[] {
  const lines = source.split(/\r\n?|\n/);
  return ranges.filter(range => range.line > 0 && range.text.every((text, index) => lines[range.line - 1 + index] === text))
    .map(range => ({ line: range.line, count: range.text.length, kind: range.kind }));
}
