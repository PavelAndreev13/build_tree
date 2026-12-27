import { execFile } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach } from 'vitest';
import type { Outcome } from './command.ts';

const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The tool in a directory of its own, without what it does not ship itself: the parser library and the grammars. */
export class ToolCopy {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'tool-')));

  constructor() {
    created.push(this.root);
    for (const part of ['src', 'queries']) cpSync(join(SOURCE, part), join(this.root, part), { recursive: true });
    for (const file of ['package.json', 'grammars/grammars.lock.json']) this.copy(file);
  }

  path(path: string): string {
    return join(this.root, path);
  }

  write(path: string, content: string | Uint8Array): void {
    mkdirSync(dirname(this.path(path)), { recursive: true });
    writeFileSync(this.path(path), content);
  }

  /** Take a file over from the project. */
  copy(from: string, to = from): void {
    mkdirSync(dirname(this.path(to)), { recursive: true });
    copyFileSync(join(SOURCE, from), this.path(to));
  }

  /** Make the packages of the project available. They are only linked: nothing may be written into them. */
  linkPackages(): void {
    symlinkSync(join(SOURCE, 'node_modules'), this.path('node_modules'));
  }

  /** Not with rmSync(): some versions of Node 24 follow the link and refuse because it leads to a directory. */
  unlinkPackages(): void {
    unlinkSync(this.path('node_modules'));
  }

  /**
   * Run a script of the copy in a process of its own, the command line unless another one is named. The variables that decide
   * which warnings Node prints, and where, are not handed on: a test gives the same result whoever runs it.
   */
  start(argv: string[], script = 'src/cli/main.ts'): Promise<Outcome> {
    const env = { ...process.env, NODE_OPTIONS: undefined, NODE_NO_WARNINGS: undefined, NODE_REDIRECT_WARNINGS: undefined };
    return new Promise((done) => {
      const child = execFile(process.execPath, [this.path(script), ...argv], { env }, (_error, out, err) =>
        done({ code: child.exitCode, out, err }),
      );
    });
  }
}
