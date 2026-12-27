import { fileURLToPath } from 'node:url';

/** Root of the installed package: this file lives in src/core/ during development and in dist/core/ after the build. */
export const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
