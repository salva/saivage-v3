export const SECRET_REDACTION_PLACEHOLDER = '[REDACTED]';

export function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = url.username ? SECRET_REDACTION_PLACEHOLDER : '';
    url.password = url.password ? SECRET_REDACTION_PLACEHOLDER : '';
    url.search = url.search ? `?${SECRET_REDACTION_PLACEHOLDER}` : '';
    url.hash = '';
    return url.toString();
  } catch {
    return '[INVALID_URL]';
  }
}
