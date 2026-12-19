import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

// Install before replace-file captures its default syscall table.
const [, , mode, marker] = process.argv;
if (!marker) throw new Error('marker required');
const target = mode === 'notice-producer' ? '/project-notices.jsonl' : '/notice-cursor.json';
const fd = fs.openSync(marker, 'a');
const write = fs.writeSync;
const rename = fs.renameSync;
let uncertain = false;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (String(to).endsWith(target)) {
    write(fd, 'rename');
    uncertain = true;
    throw new Error('synthetic private cause');
  }
};
for (const name of ['openSync', 'readFileSync', 'closeSync', 'fsyncSync', 'unlinkSync', 'renameSync'] as const) {
  const original = fs[name];
  Object.assign(fs, { [name]: new Proxy(original, {
    apply(fn, receiver, args) {
      const stdioFlush = name === 'fsyncSync' && (args[0] === 1 || args[0] === 2);
      if (uncertain && !stdioFlush) write(fd, `forbidden:${name}`);
      return Reflect.apply(fn, receiver, args);
    },
  }) });
}
syncBuiltinESMExports();
await import('./publication-fatal-boundaries.js');
