/**
 * Read the operator-set bearer from the current origin's local storage on each use.
 * Nonempty values are returned verbatim. URL query tokens are ignored and never persisted.
 */

const TOKEN_KEY = 'saivage_api_token';

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY) || null;
}
