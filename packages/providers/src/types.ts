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

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled';

export type FailureClassification =
  | 'auth_failure'
  | 'invalid_key'
  | 'rate_limit'
  | 'provider_outage'
  | 'network_failure'
  | 'timeout'
  | 'unknown';

export interface ProviderHealthCheckOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  lookupFn?: (
    hostname: string,
    options: { all: boolean },
  ) => Promise<Array<{ address: string; family: number }>>;
}

export interface ProviderHealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  latencyMs: number;
  httpStatus?: number;
  failureClassification?: FailureClassification | null;
  errorMessage?: string | null;
  checkedAt: string;
}

export interface ProviderValidationOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  lookupFn?: (
    hostname: string,
    options: { all: boolean },
  ) => Promise<Array<{ address: string; family: number }>>;
}

export interface ProviderDriver {
  readonly slug: string;
  readonly displayName: string;
  readonly supportsValidation: boolean;
  validateCredential(
    apiKey: string,
    options?: ProviderValidationOptions,
  ): Promise<ProviderValidationResult>;
  checkHealth(
    apiKey: string,
    options?: ProviderHealthCheckOptions,
  ): Promise<ProviderHealthCheckResult>;
}

// ---------------------------------------------------------------------------
// Phase 3: AI Gateway Provider Adapter Architecture
// ---------------------------------------------------------------------------

export class ProviderError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ProviderError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StandardChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  stream?: boolean;
  stop?: string | string[];
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface StandardChatResponse {
  id: string;
  model: string;
  created: number;
  content: string;
  role: 'assistant';
  finishReason: string;
  usage: ChatUsage | null;
  rawResponse?: unknown;
}

export interface StandardStreamChunk {
  id: string;
  model: string;
  created: number;
  contentDelta?: string;
  finishReason?: string | null;
  usage?: ChatUsage | null;
}

export interface ProviderAdapterOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ProviderExecuteInput {
  apiKey: string;
  request: StandardChatRequest;
  options?: ProviderAdapterOptions;
}

export interface ProviderAdapter {
  readonly slug: string;
  readonly displayName: string;
  supportsModel(model: string): boolean;
  execute(input: ProviderExecuteInput): Promise<StandardChatResponse>;
  executeStream(input: ProviderExecuteInput): AsyncIterable<StandardStreamChunk>;
}
