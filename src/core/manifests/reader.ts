import { clipDoc } from '../doc.ts';
import type { Description, FileFacts, ModuleFact } from '../types.ts';

/**
 * Reads the manifests of one ecosystem. `files` lists every discovered file; `readText` returns the text of one of them.
 * A reader parses text and never executes anything. A manifest it cannot understand yields no module; it must not throw.
 */
export type ManifestReader = (files: ReadonlyMap<string, FileFacts>, readText: (path: string) => string | null) => ModuleFact[];

/** The `doc` of a module from the value that a manifest gives; nothing when there are no words in it. */
export function description(text: unknown, file: string, line: number): { doc?: Description } {
  const words = typeof text === 'string' ? clipDoc(text) : '';
  return words === '' ? {} : { doc: { text: words, file, line } };
}

/** Every directory that holds one of the files, directly or below; '' is the root. */
export function directoriesOf(files: ReadonlyMap<string, FileFacts>): Set<string> {
  const dirs = new Set<string>();
  for (const path of files.keys()) {
    dirs.add('');
    for (let slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1)) dirs.add(path.slice(0, slash));
  }
  return dirs;
}
