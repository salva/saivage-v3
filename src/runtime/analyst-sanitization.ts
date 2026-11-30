import { looksLikeSecretPath } from '../workspace/index.js';

const MAX_ACTIVITY_TEXT = 200;
const SECRET_PATH_TOKEN = '[SECRET_PATH]';
const ASSIGNMENT_PATH_RE = /(?<==)(\s*)(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`;,|()<>[\]]+))/g;
const SECRET_PATH_SEGMENT_RE =
  /(?<![A-Za-z0-9_./-]|\[SECRET_PATH\])(?:[A-Za-z]:)?(?:[^\s"'`;,|()<>\]=]*\/)?(?:\.saivage\/auth-profiles\.json|auth-profiles\.json|\.env(?:\.[A-Za-z0-9_-]+)?)(?![A-Za-z0-9_.-])/gi;
const ABSOLUTE_PATH_RE = /(?<![A-Za-z0-9_.-])(?:[A-Za-z]:)?(?:\/[^\s"'`;,|()<>\]]+)+/g;

function clamp(value: string, max = MAX_ACTIVITY_TEXT): string {
  if (value.length <= max) return value;
  const secretIndex = value.indexOf(SECRET_PATH_TOKEN);
  if (secretIndex >= 0) {
    const tokenEnd = secretIndex + SECRET_PATH_TOKEN.length;
    if (tokenEnd <= max) return `${value.slice(0, max - 1)}…`;
    const end = Math.min(value.length, Math.max(max, tokenEnd));
    const start = Math.max(0, end - max);
    return value.slice(start, end);
  }
  return `${value.slice(0, max - 1)}…`;
}

export function sanitizeAnalystText(value: string, max = MAX_ACTIVITY_TEXT): string {
  const sanitized = value
    .replace(ASSIGNMENT_PATH_RE, (match, space, doubleQuoted, singleQuoted, bare) => {
      if (!looksLikeSecretPath(doubleQuoted ?? singleQuoted ?? bare)) return match;
      const quote = doubleQuoted !== undefined ? '"' : singleQuoted !== undefined ? "'" : '';
      return `${space}${quote}${SECRET_PATH_TOKEN}${quote}`;
    })
    .replace(ABSOLUTE_PATH_RE, (path) => (looksLikeSecretPath(path) ? SECRET_PATH_TOKEN : path))
    .replace(SECRET_PATH_SEGMENT_RE, SECRET_PATH_TOKEN)
    .replace(/\s+/g, ' ')
    .trim();
  return clamp(sanitized, max);
}
