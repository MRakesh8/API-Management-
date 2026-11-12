import { boolean, foreignKey, integer, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { apiGroups } from './api_groups.js';
import { providerCredentials } from './provider_credentials.js';

export const groupCredentials = pgTable(
  'group_credentials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    groupId: uuid('group_id').notNull(),
    credentialId: uuid('credential_id').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    weight: integer('weight').notNull().default(100),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'group_credentials_group_fk',
      columns: [table.groupId, table.projectId, table.ownerUserId],
      foreignColumns: [apiGroups.id, apiGroups.projectId, apiGroups.ownerUserId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'group_credentials_credential_fk',
      columns: [table.credentialId, table.projectId, table.ownerUserId],
      foreignColumns: [providerCredentials.id, providerCredentials.projectId, providerCredentials.ownerUserId],
    }).onDelete('cascade'),
    uniqueIndex('group_credentials_group_credential_uidx').on(table.groupId, table.credentialId),
  ],
);

export type GroupCredentialRow = typeof groupCredentials.$inferSelect;
