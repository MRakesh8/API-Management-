import { GeminiAdapter } from './adapters/gemini.adapter.js';
import { GroqAdapter } from './adapters/groq.adapter.js';
import { OpenAiAdapter } from './adapters/openai.adapter.js';
import type { ProviderAdapter } from './types.js';

export class ProviderAdapterRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();

  constructor() {
    this.register(new OpenAiAdapter());
    this.register(new GeminiAdapter());
    this.register(new GroqAdapter());
  }

  register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.slug, adapter);
  }

  getAdapter(slug: string): ProviderAdapter | null {
    return this.adapters.get(slug) ?? null;
  }

  findAdapterForModel(model: string): ProviderAdapter | null {
    for (const adapter of this.adapters.values()) {
      if (adapter.supportsModel(model)) {
        return adapter;
      }
    }
    return null;
  }

  listAdapters(): ProviderAdapter[] {
    return Array.from(this.adapters.values());
  }
}

export const defaultAdapterRegistry = new ProviderAdapterRegistry();

export function getProviderAdapter(slug: string): ProviderAdapter | null {
  return defaultAdapterRegistry.getAdapter(slug);
}

export function findAdapterForModel(model: string): ProviderAdapter | null {
  return defaultAdapterRegistry.findAdapterForModel(model);
}
