import type { ImportResolver } from '../../types.ts';
import { cfamilyResolver } from './cfamily.ts';
import { ecmascriptResolver } from './ecmascript.ts';
import { goResolver } from './go.ts';
import { jvmResolver } from './jvm.ts';
import { pythonResolver } from './python.ts';
import { rubyResolver } from './ruby.ts';
import { rustResolver } from './rust.ts';

/** Import resolvers by the id that queries/<lang>/language.json names in "resolver". */
export const RESOLVERS: Readonly<Record<string, ImportResolver>> = {
  ecmascript: ecmascriptResolver,
  python: pythonResolver,
  go: goResolver,
  rust: rustResolver,
  jvm: jvmResolver,
  cfamily: cfamilyResolver,
  ruby: rubyResolver,
};
