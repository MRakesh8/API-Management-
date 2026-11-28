import {
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { providerCredentials } from './provider_credentials.js';
import { providers } from './providers.js';

export const credentialHealthChecks = pgTable(
  'credential_health_checks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    credentialId: uuid('credential_id')
      .notNull()
      .references(() => providerCredentials.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id, { onDelete: 'restrict' }),
    status: text('status').notNull(),
    checkType: text('check_type').notNull(),
    latencyMs: integer('latency_ms').notNull().default(0),
    httpStatus: integer('http_status'),
    failureClassification: text('failure_classification'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'credential_health_checks_credential_fk',
      columns: [table.credentialId, table.projectId, table.ownerUserId],
      foreignColumns: [
        providerCredentials.id,
        providerCredentials.projectId,
        providerCredentials.ownerUserId,
      ],
    }).onDelete('cascade'),
    index('credential_health_checks_cred_created_idx').on(table.credentialId, table.createdAt),
    index('credential_health_checks_proj_created_idx').on(table.projectId, table.createdAt),
  ],
);

export type CredentialHealthCheckRow = typeof credentialHealthChecks.$inferSelect;
