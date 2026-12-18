export interface DiskLineChange {
  readonly line: number;
  readonly count: number;
  readonly kind: 'added' | 'modified' | 'deleted';
}

/** Compare source snapshots with bounded work, returning ranges in the new source. */
export function diskLineChanges(before: string, after: string): readonly DiskLineChange[] {
  const split = (text: string) => text.match(/[^\r\n]*(?:\r\n|[\r\n])|[^\r\n]+$/g)?.map(line => line.replace(/\r\n?$/, '\n')) ?? [];
  const previous = split(before);
  const current = split(after);
  let start = 0;
  while (start < previous.length && start < current.length && previous[start] === current[start]) start++;
  let oldEnd = previous.length;
  let newEnd = current.length;
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === current[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const height = oldEnd - start;
  const width = newEnd - start;
  if (!height && !width) return [];
  if (!height || !width) return [{ line: start + 1, count: width, kind: width ? 'added' : 'deleted' }];

  // Myers' shortest edit path. Keep the trace bounded on unrelated inputs.
  let frontier = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  let work = 0;
  for (let steps = 0; steps <= height + width; steps++) {
    trace.push(frontier);
    const next = new Map<number, number>();
    for (let diagonal = -steps; diagonal <= steps; diagonal += 2) {
      if (++work > 180_000) return [];
      let old = nextOldPosition(frontier, diagonal, steps);
      let line = old - diagonal;
      while (old < height && line < width && previous[start + old] === current[start + line]) {
        if (++work > 180_000) return [];
        old++;
        line++;
      }
      if (old >= height && line >= width) {
        const edits: { line: number; added: boolean }[] = [];
        for (let depth = steps; depth > 0; depth--) {
          const prior = trace[depth]!;
          const delta = old - line;
          const add = cameFromAddition(prior, delta, depth);
          const previousOld = prior.get(delta + (add ? 1 : -1))!;
          const previousLine = previousOld - delta - (add ? 1 : -1);
          edits.push({ line: start + previousLine + 1, added: add });
          old = previousOld;
          line = previousLine;
        }
        const changes: DiskLineChange[] = [];
        let first = 0;
        let count = 0;
        let removed = false;
        const append = () => {
          if (first) changes.push({ line: first, count, kind: count ? removed ? 'modified' : 'added' : 'deleted' });
        };
        for (const edit of edits.reverse()) {
          if (!first || edit.line > first + count) {
            append();
            first = edit.line;
            count = 0;
            removed = false;
          }
          if (edit.added) count++;
          else removed = true;
        }
        append();
        return changes;
      }
      next.set(diagonal, old);
    }
    frontier = next;
  }
  return [];
}

function cameFromAddition(frontier: ReadonlyMap<number, number>, diagonal: number, steps: number): boolean {
  return diagonal === -steps || (diagonal !== steps && (frontier.get(diagonal - 1) ?? -1) < (frontier.get(diagonal + 1) ?? -1));
}

function nextOldPosition(frontier: ReadonlyMap<number, number>, diagonal: number, steps: number): number {
  return cameFromAddition(frontier, diagonal, steps) ? frontier.get(diagonal + 1)! : frontier.get(diagonal - 1)! + 1;
}
