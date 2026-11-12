const SENSITIVE_KEY_PATTERNS = [
  /AIza[0-9A-Za-z_-]{35}/g,
  /sk-(?:proj-)?[0-9a-zA-Z_-]{20,}/g,
  /gsk_[0-9a-zA-Z_-]{20,}/g,
  /nova_pk_(?:live|test)_[0-9a-zA-Z_-]{32,}/g,
  /Bearer\s+[0-9a-zA-Z._-]+/gi,
];

/**
 * Sanitizes an error message from an external AI provider driver or upstream network response,
 * removing any plaintext API keys, tokens, or credential signatures.
 */
export function sanitizeProviderErrorMessage(rawMessage: string): string {
  if (!rawMessage || typeof rawMessage !== 'string') {
    return 'Unknown provider error';
  }

  let sanitized = rawMessage;
  for (const pattern of SENSITIVE_KEY_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED_SECRET]');
  }

  // Remove potential URL queries with key parameters
  sanitized = sanitized.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
  sanitized = sanitized.replace(/([?&]api_key=)[^&\s]+/gi, '$1[REDACTED]');

  // Cap message length to prevent oversized error payload reflection
  if (sanitized.length > 500) {
    sanitized = `${sanitized.slice(0, 497)}...`;
  }

  return sanitized.trim();
}
