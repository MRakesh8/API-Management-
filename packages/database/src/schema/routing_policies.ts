import { boolean, foreignKey, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { projects } from './projects.js';

export const routingPolicies = pgTable(
  'routing_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    groupId: uuid('group_id'),
    strategy: text('strategy').notNull().default('hybrid'),
    modelAliasesJson: jsonb('model_aliases_json').$type<Record<string, string>>().notNull().default({}),
    failoverEnabled: boolean('failover_enabled').notNull().default(true),
    timeoutMs: integer('timeout_ms').notNull().default(30000),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'routing_policies_project_owner_fk',
      columns: [table.projectId, table.ownerUserId],
      foreignColumns: [projects.id, projects.ownerUserId],
    }).onDelete('cascade'),
  ],
);

export type RoutingPolicyRow = typeof routingPolicies.$inferSelect;
