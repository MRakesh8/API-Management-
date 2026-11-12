export interface DiscoveredModel {
  [key: string]: unknown;
  modelId: string;
  displayName: string;
  supportedGenerationMethods: string[];
  supportsGenerateContent: boolean;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

export type ValidationStatus = 'untested' | 'valid' | 'invalid' | 'error';

export interface ProviderValidationResult {
  status: 'valid' | 'invalid' | 'error';
  code: string;
  message: string;
  discoveredModels?: DiscoveredModel[];
  validatedAt: string;
}

export interface ProviderValidationOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  lookupFn?: (hostname: string, options: { all: boolean }) => Promise<Array<{ address: string; family: number }>>;
}

export interface ProviderDriver {
  readonly slug: string;
  readonly displayName: string;
  readonly supportsValidation: boolean;
  validateCredential(
    apiKey: string,
    options?: ProviderValidationOptions,
  ): Promise<ProviderValidationResult>;
}
