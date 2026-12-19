import { z } from 'zod';
import { utf16String } from './scalar-values.js';

export const projectNoticeBodySchema = utf16String(
  { minLength: 1, maxLength: 1024 },
  z
    .string()
    .refine(
      (body) => body.trim().length > 0 && !/[\uD800-\uDFFF]/u.test(body),
      'Invalid project notice body.',
    ),
);
