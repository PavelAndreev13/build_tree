import type { FileNames } from './name-index.ts';
import { isSurer, keyOf, targetOf, weakest, type ResolvedName } from './targets.ts';

/** What is reached through the same number of star imports. */
export interface Level {
  files: ReadonlyMap<string, ResolvedName>;
  /** Declarations, directories and modules. They pass no star imports on. */
  others: readonly ResolvedName[];
}

/**
 * The targets themselves, then what the star imports of these files pass on, then what the star imports of those do, and so on.
 * Every target belongs to the first level that reaches it, so files that import each other come to an end.
 */
export function* levelsFrom(targets: readonly ResolvedName[], files: ReadonlyMap<string, FileNames>): Generator<Level> {
  const seen = new Set<string>();
  for (let level = distinct(targets); level.length > 0; ) {
    const reached = new Map<string, ResolvedName>();
    const others: ResolvedName[] = [];
    for (const target of level) {
      seen.add(keyOf(target.to));
      if (target.to.t === 'file') reached.set(target.to.path, target);
      else others.push(target);
    }
    yield { files: reached, others };
    const passedOn = [...reached].flatMap(([path, { prov }]) =>
      files.get(path)!.passedStars.map((star) => ({ to: star.to, prov: weakest(targetOf(star).prov, prov) })));
    level = distinct(passedOn).filter(({ to }) => !seen.has(keyOf(to)));
  }
}

/** What two imports lead to is as certain as the more certain of them says. */
function distinct(targets: readonly ResolvedName[]): ResolvedName[] {
  const byTarget = new Map<string, ResolvedName>();
  for (const target of targets) {
    const key = keyOf(target.to);
    const known = byTarget.get(key);
    if (!known || isSurer(target.prov, known.prov)) byTarget.set(key, target);
  }
  return [...byTarget.values()];
}

/**
 * The levels of the star imports of a file. The last answer is kept: a file asks for many names in a row, and its neighbours
 * often import the same, as all tests of a library import one helper that imports the whole library.
 */
export function rememberLevels(files: ReadonlyMap<string, FileNames>): (file: FileNames) => Iterable<Level> {
  let last: { key: string; levels: Iterable<Level> } | undefined;
  return ({ stars }) => {
    if (stars.length === 0) return [];
    const targets = stars.map(targetOf);
    const key = targets.map(({ to, prov }) => `${prov}\0${keyOf(to)}`).join('\0');
    if (last?.key !== key) last = { key, levels: replayable(levelsFrom(targets, files)) };
    return last.levels;
  };
}

/** Can be walked again and again, while every item is computed only once and only when it is asked for. */
function replayable<T>(source: Iterator<T>): Iterable<T> {
  const items: T[] = [];
  return {
    *[Symbol.iterator]() {
      for (let i = 0; ; i++) {
        if (i === items.length) {
          const { done, value } = source.next();
          if (done) return;
          items.push(value);
        }
        yield items[i]!;
      }
    },
  };
}
