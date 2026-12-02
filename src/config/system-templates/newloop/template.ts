import { fileURLToPath } from 'node:url';
import { CLASSIC_TYPED_BASE_CONFIG } from '../classic-typed/template.js';

export const NEWLOOP_TEMPLATE = Object.freeze({
  name: 'newloop',
  config: CLASSIC_TYPED_BASE_CONFIG,
  promptRoot: fileURLToPath(new URL('./prompts/', import.meta.url)),
});
