import def, { alpha as first, type Beta, gamma } from './lib';
import * as path from 'node:path';
import type { Options } from './options';
import type Config from './config';
import './polyfill';
import legacy = require('legacy-pkg');
import {
  one,
  two as second,
} from "./numbers";

export { helper as assist, other } from './helpers';
export * from './shared';
export * as icons from './icons';
export type { Theme, Palette as Colors } from './theme';
export { default as Button } from './button';

const fs = require('fs');

export async function load(name: string) {
  const plugin = await import('./plugins/core');
  const yaml = require('yaml');
  const custom = await import(name);
  return [plugin, yaml, custom];
}

class Toolbox {
  open() {
    return import('./tools');
  }
}

const version = '1.0';
function reset(): void {}

export { version, reset as clear };
export type { Options };

export default { load, version };
