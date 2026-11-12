import type { ProviderDriver, ProviderValidationResult } from '../types.js';

export class GroqProviderDriver implements ProviderDriver {
  public readonly slug = 'groq';
  public readonly displayName = 'Groq';
  public readonly supportsValidation = false;

  async validateCredential(): Promise<ProviderValidationResult> {
    return {
      status: 'error',
      code: 'VALIDATION_UNSUPPORTED',
      message: 'Live validation for Groq credentials is planned for Phase 3.',
      validatedAt: new Date().toISOString(),
    };
  }
}
