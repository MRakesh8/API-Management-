import { boolean, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const providers = pgTable('providers', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  displayName: text('display_name').notNull(),
  baseUrl: text('base_url').notNull(),
  authScheme: text('auth_scheme').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  supportsValidation: boolean('supports_validation').notNull().default(false),
  capabilitiesJson: jsonb('capabilities_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ProviderRow = typeof providers.$inferSelect;
