import type { ProviderDriver, ProviderValidationResult } from '../types.js';

export class OpenAiProviderDriver implements ProviderDriver {
  public readonly slug = 'openai';
  public readonly displayName = 'OpenAI';
  public readonly supportsValidation = false;

  async validateCredential(): Promise<ProviderValidationResult> {
    return {
      status: 'error',
      code: 'VALIDATION_UNSUPPORTED',
      message: 'Live validation for OpenAI credentials is planned for Phase 3.',
      validatedAt: new Date().toISOString(),
    };
  }
}
