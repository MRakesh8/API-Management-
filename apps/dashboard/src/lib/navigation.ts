/**
 * Validates that a returnTo navigation path is a safe same-origin relative path,
 * matching backend open-redirect protection.
 */
export function sanitizeReturnTo(raw: unknown, fallback = '/projects'): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 512 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    trimmed.includes('\\') ||
    // eslint-disable-next-line no-control-regex
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}
