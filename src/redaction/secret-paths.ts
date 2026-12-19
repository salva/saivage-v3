const SECRET_BASENAMES: readonly RegExp[] = [
  /^auth-profiles(?:\.[^/]+)?$/i,
  /^id_rsa(?:\.pub)?$/i,
  /^id_ed25519(?:\.pub)?$/i,
  /^[^/]+\.(?:pem|key|pfx)$/i,
  /^\.env(?:\.[^/]+)?$/i,
  /^credentials$/i,
  /^cookies\.txt$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
];

const SECRET_PATH_FRAGMENTS: readonly string[] = [
  '/.saivage/auth-profiles',
  '/.ssh',
  '/.aws',
  '/.config/gcloud',
  '/.git/objects',
  '/.git/token',
  '/.git/auth',
  '/.npmrc',
  '/.pypirc',
];

function hasSecretFragment(normalizedLowerPath: string): boolean {
  return SECRET_PATH_FRAGMENTS.some((fragment) => {
    const lowerFragment = fragment.toLowerCase();
    const bareFragment = lowerFragment.slice(1);
    return (
      normalizedLowerPath === lowerFragment ||
      normalizedLowerPath === bareFragment ||
      normalizedLowerPath.endsWith(lowerFragment) ||
      normalizedLowerPath.endsWith(`/${bareFragment}`) ||
      normalizedLowerPath.startsWith(`${lowerFragment}/`) ||
      normalizedLowerPath.startsWith(`${bareFragment}/`) ||
      normalizedLowerPath.includes(`${lowerFragment}/`)
    );
  });
}

function looksLikeSecretBasename(name: string): boolean {
  return SECRET_BASENAMES.some((pattern) => pattern.test(name));
}

export function looksLikeNormalizedSecretPath(normalized: string): boolean {
  const lower = normalized.toLowerCase();
  let end = lower.length;
  while (end && lower[end - 1] === '/') end--;
  const base = lower.slice(lower.lastIndexOf('/', end - 1) + 1, end);

  if (hasSecretFragment(lower)) return true;
  if (looksLikeSecretBasename(base)) return true;
  if (/(?:^|\/)\.git\/(?:.*(?:token|auth)(?:[^/]*|\/.*)|objects(?:\/.*)?)$/i.test(lower))
    return true;

  return false;
}
