import { z } from 'zod';

export function stringMap<K extends z.ZodType<string, string>, V extends z.ZodType>(
  key: K,
  value: V,
) {
  const record = z.record(key, value);
  return z.preprocess((input: z.input<typeof record>, ctx) => {
    // Native records omit this slot before validation. Check it without copying it.
    const name = '__proto__';
    if (
      input !== null &&
      typeof input === 'object' &&
      Object.prototype.propertyIsEnumerable.call(input, name)
    ) {
      for (const result of [key.safeParse(name), value.safeParse(Reflect.get(input, name))]) {
        if (!result.success) {
          for (const issue of result.error.issues) {
            ctx.addIssue({ ...issue, path: [name, ...issue.path] });
          }
        }
      }
    }
    return input;
  }, record);
}
