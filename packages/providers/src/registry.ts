import { GeminiProviderDriver } from './drivers/gemini.js';
import { GroqProviderDriver } from './drivers/groq.js';
import { OpenAiProviderDriver } from './drivers/openai.js';
import type { ProviderDriver } from './types.js';

export class ProviderDriverRegistry {
  private readonly drivers = new Map<string, ProviderDriver>();

  constructor() {
    this.register(new GeminiProviderDriver());
    this.register(new OpenAiProviderDriver());
    this.register(new GroqProviderDriver());
  }

  register(driver: ProviderDriver): void {
    this.drivers.set(driver.slug.toLowerCase(), driver);
  }

  get(slug: string): ProviderDriver | undefined {
    return this.drivers.get(slug.toLowerCase());
  }

  getAll(): ProviderDriver[] {
    return Array.from(this.drivers.values());
  }
}

export const defaultProviderRegistry = new ProviderDriverRegistry();

export function getProviderDriver(slug: string): ProviderDriver | undefined {
  return defaultProviderRegistry.get(slug);
}
