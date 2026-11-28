import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { projects } from './projects.js';
import { providers } from './providers.js';

export const providerCredentials = pgTable(
  'provider_credentials',
  {
    id: uuid('id').primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'restrict' }),
    label: text('label').notNull(),
    keyMask: text('key_mask').notNull(),
    encryptedSecret: text('encrypted_secret').notNull(),
    wrappedDek: text('wrapped_dek').notNull(),
    keyVersion: integer('key_version').notNull().default(1),
    secretVersion: integer('secret_version').notNull().default(1),
    secretFingerprint: text('secret_fingerprint').notNull(),
    fingerprintVersion: integer('fingerprint_version').notNull().default(1),
    quotaScopeTag: text('quota_scope_tag'),
    status: text('status').notNull().default('active'),
    validationStatus: text('validation_status').notNull().default('untested'),
    lastValidatedAt: timestamp('last_validated_at', { withTimezone: true }),
    lastValidationStartedAt: timestamp('last_validation_started_at', { withTimezone: true }),
    lastValidationError: text('last_validation_error'),
    discoveredModelsJson: jsonb('discovered_models_json').$type<Record<string, unknown>[]>().notNull().default([]),
    healthStatus: text('health_status').notNull().default('unknown'),
    lastHealthCheckedAt: timestamp('last_health_checked_at', { withTimezone: true }),
    lastHealthyAt: timestamp('last_healthy_at', { withTimezone: true }),
    consecutiveFailureCount: integer('consecutive_failure_count').notNull().default(0),
    lastFailureReason: text('last_failure_reason'),
    lastFailureClassification: text('last_failure_classification'),
    healthLatencyMs: integer('health_latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'provider_credentials_project_owner_fk',
      columns: [table.projectId, table.ownerUserId],
      foreignColumns: [projects.id, projects.ownerUserId],
    }).onDelete('cascade'),
    unique('provider_credentials_id_project_owner_uniq').on(table.id, table.projectId, table.ownerUserId),
    unique('provider_credentials_composite_target_uniq').on(
      table.id,
      table.projectId,
      table.ownerUserId,
      table.providerId,
    ),
    index('provider_credentials_project_provider_status_idx').on(table.projectId, table.providerId, table.status),
    index('provider_credentials_project_health_idx').on(table.projectId, table.healthStatus),
  ],
);

export type ProviderCredentialRow = typeof providerCredentials.$inferSelect;
