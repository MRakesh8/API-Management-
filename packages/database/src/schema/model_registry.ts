import { boolean, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { providers } from './providers.js';

export const modelRegistry = pgTable(
  'model_registry',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    displayName: text('display_name').notNull(),
    capabilitiesJson: jsonb('capabilities_json').$type<Record<string, unknown>>().notNull().default({}),
    contextWindow: integer('context_window'),
    maxOutputTokens: integer('max_output_tokens'),
    isActive: boolean('is_active').notNull().default(false),
    availabilitySource: text('availability_source').notNull().default('catalog'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('model_registry_provider_model_uidx').on(table.providerId, table.modelId),
  ],
);

export type ModelRegistryRow = typeof modelRegistry.$inferSelect;
