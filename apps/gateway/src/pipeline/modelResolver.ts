import { findAdapterForModel } from '@nova/providers';
import { GatewayError } from './errors.js';

export interface ModelResolution {
  providerSlug: string;
  resolvedModel: string;
}

export function resolveModel(requestedModel: string): ModelResolution {
  if (!requestedModel || typeof requestedModel !== 'string' || requestedModel.trim().length === 0) {
    throw new GatewayError(400, 'INVALID_REQUEST', "The 'model' parameter is required.");
  }

  const model = requestedModel.trim();
  const lower = model.toLowerCase();

  // Support explicit provider prefix: openai/..., groq/..., gemini/...
  if (lower.startsWith('openai/') || lower.startsWith('groq/') || lower.startsWith('gemini/')) {
    const slashIdx = model.indexOf('/');
    const prefix = lower.slice(0, slashIdx);
    const rest = model.slice(slashIdx + 1);
    return {
      providerSlug: prefix,
      resolvedModel: rest,
    };
  }

  // 1. Gemini native / models prefix
  if (lower.startsWith('models/gemini') || lower.startsWith('gemini')) {
    return {
      providerSlug: 'gemini',
      resolvedModel: model.startsWith('models/') ? model.slice(7) : model,
    };
  }

  // 2. OpenAI models
  if (
    lower.startsWith('gpt-') ||
    lower.startsWith('o1') ||
    lower.startsWith('o3') ||
    lower.startsWith('text-embedding-')
  ) {
    return {
      providerSlug: 'openai',
      resolvedModel: model,
    };
  }

  // 3. Groq models
  if (
    lower.startsWith('llama-') ||
    lower.startsWith('mixtral-') ||
    lower.startsWith('gemma') ||
    lower.startsWith('deepseek-')
  ) {
    return {
      providerSlug: 'groq',
      resolvedModel: model,
    };
  }

  // 4. Check registry adapters
  const adapter = findAdapterForModel(model);
  if (adapter) {
    return {
      providerSlug: adapter.slug,
      resolvedModel: model,
    };
  }

  throw new GatewayError(
    400,
    'UNSUPPORTED_MODEL',
    `The requested model '${model}' is not supported by any active provider adapter.`,
  );
}
