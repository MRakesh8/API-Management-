import { describe, expect, it } from 'vitest';
import {
  buildAutoCredentialLabel,
  detectProviderSlugFromApiKey,
} from '../../apps/dashboard/src/lib/credentialAutoDetect.js';

describe('Credential Auto-Detection & Auto-Labeling', () => {
  it('detects Gemini (AIza & AQ.), Groq, and OpenAI from standard key prefixes', () => {
    expect(detectProviderSlugFromApiKey('AIzaSyD-example-gemini-key')).toBe('gemini');
    expect(detectProviderSlugFromApiKey('AQ.Ab8RN6-example-gemini-key')).toBe('gemini');
    expect(detectProviderSlugFromApiKey('  gsk_exampleGroqKey123  ')).toBe('groq');
    expect(detectProviderSlugFromApiKey('sk-proj-exampleOpenAiKey')).toBe('openai');
    expect(detectProviderSlugFromApiKey('sk-legacyOpenAiKey')).toBe('openai');
    expect(detectProviderSlugFromApiKey('unknown-prefix-key')).toBeNull();
    expect(detectProviderSlugFromApiKey('   ')).toBeNull();
  });

  it('builds readable auto credential labels with index and last-4 suffix', () => {
    expect(buildAutoCredentialLabel('Google Gemini', 'AIzaSyD1234567890WXYZ', 0)).toBe(
      'Google Gemini Key #1 (WXYZ)',
    );
    expect(buildAutoCredentialLabel('Groq', 'gsk_abcdef1234', 2)).toBe('Groq Key #3 (1234)');
    expect(buildAutoCredentialLabel(undefined, 'short', 0)).toBe('Provider Key #1');
  });

  it('avoids label collisions when existing credential labels are passed', () => {
    expect(
      buildAutoCredentialLabel('Google Gemini', 'AIzaSyD1234567890WXYZ', [
        'Google Gemini Key #1 (WXYZ)',
        'Google Gemini Key #2 (WXYZ)',
      ]),
    ).toBe('Google Gemini Key #3 (WXYZ)');
  });
});
