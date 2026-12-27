import type { LanguageRegistry } from '../core/lang/registry.ts';
import type { Extractor } from '../core/types.ts';

/**
 * The one place where the command line gets its extraction engine.
 * The engine is imported on first use: a command that only reads the index never loads the parser.
 * The result may be null so that a build without an engine still reports that and exits.
 */
export function extractorFactory(): ((registry: LanguageRegistry) => Promise<Extractor>) | null {
  return async (registry) => {
    const { createExtractor } = await import('../core/extract/index.ts');
    return createExtractor(registry);
  };
}
