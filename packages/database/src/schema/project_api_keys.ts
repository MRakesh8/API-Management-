import {
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { projects } from './projects.js';

export const projectApiKeys = pgTable(
  'project_api_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    keyLast4: text('key_last4').notNull(),
    keyHash: text('key_hash').notNull(),
    status: text('status').notNull().default('active'),
    rpmOverride: integer('rpm_override'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('project_api_keys_hash_uidx').on(table.keyHash),
    index('project_api_keys_project_status_idx').on(table.projectId, table.status, table.revokedAt),
    foreignKey({
      name: 'project_api_keys_project_owner_fk',
      columns: [table.projectId, table.ownerUserId],
      foreignColumns: [projects.id, projects.ownerUserId],
    }).onDelete('cascade'),
  ],
);

export type ProjectApiKeyRow = typeof projectApiKeys.$inferSelect;
