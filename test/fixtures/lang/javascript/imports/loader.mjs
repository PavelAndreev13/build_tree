// Entry point of the plugin host.
import fs from 'node:fs';
import * as path from 'node:path';
import express, { Router as createRouter, json } from 'express';
import {
  readConfig,
  writeConfig as saveConfig,
} from './config.mjs';
import './polyfills.mjs';
import { default as logger } from './logger.mjs';

export { parse, stringify as serialize } from './codec.mjs';
export * from './errors.mjs';
export * as validators from './validators.mjs';
export { default } from './app.mjs';
export { default as Router } from './router.mjs';

import('./metrics.mjs').then((metrics) => metrics.start());

export async function loadLocale(code) {
  const messages = await import('./locales/en.mjs');
  const extra = await import(`./locales/${code}.mjs`);
  return { ...messages, ...extra };
}

export const loadChart = () => import('./chart.mjs');
