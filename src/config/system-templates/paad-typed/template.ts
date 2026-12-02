import { fileURLToPath } from 'node:url';
import { CLASSIC_TYPED_BASE_CONFIG } from '../classic-typed/template.js';

export const PAAD_TYPED_TEMPLATE = Object.freeze({
  name: 'paad-typed',
  config: CLASSIC_TYPED_BASE_CONFIG,
  promptRoot: fileURLToPath(new URL('./prompts/', import.meta.url)),
});
