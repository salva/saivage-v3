import { isUtf8 } from 'node:buffer';

export function decodeTextBuffer(buffer: Buffer): string | null {
  if (!isUtf8(buffer)) return null;
  const content = buffer.toString('utf8');
  let scalarCount = 0;
  let suspicious = 0;
  for (const scalar of content) {
    const codePoint = scalar.codePointAt(0)!;
    if (codePoint === 0) return null;
    scalarCount += 1;
    if (
      (codePoint >= 1 &&
        codePoint <= 0x1f &&
        codePoint !== 9 &&
        codePoint !== 10 &&
        codePoint !== 13) ||
      (codePoint >= 0x7f && codePoint <= 0x9f)
    )
      suspicious += 1;
  }
  if (scalarCount > 0 && suspicious / scalarCount > 0.3) return null;
  return content;
}

export function utf8SafeSlice(
  text: string,
  offsetBytes: number,
  maxBytes: number,
): { content: string; bytes: number } {
  const buffer = Buffer.from(text, 'utf8');
  if (offsetBytes < 0 || offsetBytes > buffer.length)
    throw new Error('UTF-8 slice offset is outside the observed byte range.');
  let end = Math.min(buffer.length, offsetBytes + maxBytes);
  while (end > offsetBytes && (buffer[end]! & 0xc0) === 0x80) end -= 1;
  return { content: buffer.subarray(offsetBytes, end).toString('utf8'), bytes: end - offsetBytes };
}
