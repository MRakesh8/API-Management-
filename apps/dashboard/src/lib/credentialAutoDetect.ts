export type DetectedProviderSlug = 'gemini' | 'groq' | 'openai';

/**
 * Infers the upstream AI provider from standard API key prefixes so users
 * only need to paste their key without guessing provider or label fields.
 */
export function detectProviderSlugFromApiKey(rawKey: string): DetectedProviderSlug | null {
  const trimmed = rawKey.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('AIza') || trimmed.startsWith('AQ.')) {
    return 'gemini';
  }
  if (trimmed.startsWith('gsk_')) {
    return 'groq';
  }
  if (trimmed.startsWith('sk-')) {
    return 'openai';
  }
  return null;
}

/**
 * Generates a clean, descriptive, collision-free credential label automatically
 * based on the resolved provider, existing credential count/labels, and last-4 key characters.
 */
export function buildAutoCredentialLabel(
  providerDisplayName: string | undefined,
  rawKey: string,
  existingCountOrLabels: number | string[] = 0,
): string {
  const base = providerDisplayName ? `${providerDisplayName} Key` : 'Provider Key';
  const trimmed = rawKey.trim();
  const suffix = trimmed.length >= 8 ? ` (${trimmed.slice(-4)})` : '';

  if (Array.isArray(existingCountOrLabels)) {
    const existingSet = new Set(existingCountOrLabels.map((l) => l.trim().toLowerCase()));
    let index = existingCountOrLabels.length + 1;
    let candidate = `${base} #${index}${suffix}`.slice(0, 80);
    while (existingSet.has(candidate.trim().toLowerCase())) {
      index += 1;
      candidate = `${base} #${index}${suffix}`.slice(0, 80);
    }
    return candidate;
  }

  const index = Math.max(0, existingCountOrLabels) + 1;
  return `${base} #${index}${suffix}`.slice(0, 80);
}
