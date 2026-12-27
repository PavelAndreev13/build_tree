import { run } from '../../src/cli/main.ts';
import { PRODUCT } from '../../src/product.ts';
import { createFakeExtractor, type ExtractorFactory } from './fake-extractor.ts';

export interface Outcome {
  code: number | null;
  out: string;
  err: string;
}

/** Run a command in this process, with the fake engine unless another one, or none, is given. */
export async function cli(argv: string[], createExtractor: ExtractorFactory | null = createFakeExtractor): Promise<Outcome> {
  let out = '';
  let err = '';
  const io = { out: (text: string) => void (out += text), err: (text: string) => void (err += text) };
  const code = await run(argv, io, createExtractor ? { createExtractor } : undefined);
  return { code, out, err };
}

/** What a command that fails with `message` gives: one line in stderr and nothing else. */
export const failure = (message: string): Outcome => ({ code: 1, out: '', err: `${PRODUCT.name}: ${message}\n` });
