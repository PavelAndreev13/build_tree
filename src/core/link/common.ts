/** Small helpers that several files of the linker need. */

/** Directory of a path; '' is the root of the repository. */
export const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Number of leading directories two paths share. */
export function sharedDirs(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < a.length && a[i] === b[i]; i++) if (a[i] === '/') n++;
  return n;
}

/** Order by UTF-16 code units: unlike localeCompare it does not depend on the machine. */
export const compare = <T extends string | number>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);

export function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
