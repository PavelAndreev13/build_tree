/**
 * Directory patterns of workspace lists: literal segments, "*" and "?" inside a segment, "**" for any number of
 * segments, none included. As in npm and pnpm, a wildcard reaches a name that starts with "." only when the pattern
 * segment starts with "." too. "{a,b}" stands for either alternative, which may hold "/" or further braces.
 */

/** Alternatives multiply ("{a,b}{c,d}..."), so a pattern that asks for more than this is read literally. */
const MAX_ALTERNATIVES = 256;

/** A test for repo-relative directories ('' is the root) against one pattern written relative to the root. */
export function dirMatcher(pattern: string): (dir: string) => boolean {
  const alternatives = expandBraces(pattern).map(segments);
  return (dir) => {
    const actual = segments(dir);
    return alternatives.some((wanted) => wildcard(wanted, actual, (part) => part === '**', matchesName, isVisible));
  };
}

/** "a/{b,c}" as "a/b" and "a/c"; braces without a comma of their own, or without a pair, are ordinary characters. */
function expandBraces(pattern: string): string[] {
  const done: string[] = [];
  const pending = [pattern];
  while (pending.length > 0) {
    const next = pending.pop()!;
    const cuts = braceGroup(next);
    if (!cuts) {
      done.push(next);
      continue;
    }
    if (done.length + pending.length + cuts.length - 1 > MAX_ALTERNATIVES) return [pattern];
    const [before, after] = [next.slice(0, cuts[0]), next.slice(cuts.at(-1)! + 1)];
    for (let i = 1; i < cuts.length; i++) pending.push(before + next.slice(cuts[i - 1]! + 1, cuts[i]) + after);
  }
  return done;
}

/** Positions of the "{", the commas and the "}" of the first group to close that has a comma. */
function braceGroup(pattern: string): number[] | undefined {
  const open: number[][] = [];
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === '{') open.push([i]);
    else if (pattern[i] === ',') open.at(-1)?.push(i);
    else if (pattern[i] === '}') {
      const cuts = open.pop();
      if (cuts && cuts.length > 1) return [...cuts, i];
    }
  }
  return undefined;
}

const segments = (path: string): string[] => path.split('/').filter((part) => part !== '' && part !== '.');

const isVisible = (name: string): boolean => !name.startsWith('.');

function matchesName(pattern: string, name: string): boolean {
  if (!isVisible(name) && isVisible(pattern)) return false;
  return wildcard(pattern, name, (ch) => ch === '*', (ch, actual) => ch === '?' || ch === actual, () => true);
}

/**
 * Match `text` against `pattern`, where a star item stands for any run of text items. Only the latest star is ever
 * retried, so the time stays polynomial whatever a manifest writes.
 */
function wildcard(
  pattern: ArrayLike<string>,
  text: ArrayLike<string>,
  isStar: (item: string) => boolean,
  matches: (item: string, actual: string) => boolean,
  starTakes: (actual: string) => boolean,
): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let taken = 0;
  while (t < text.length) {
    const item = pattern[p];
    if (item !== undefined && isStar(item)) {
      star = p++;
      taken = t;
    } else if (item !== undefined && matches(item, text[t]!)) {
      p++;
      t++;
    } else if (star >= 0 && starTakes(text[taken]!)) {
      p = star + 1;
      t = ++taken;
    } else {
      return false;
    }
  }
  while (p < pattern.length && isStar(pattern[p]!)) p++;
  return p === pattern.length;
}
