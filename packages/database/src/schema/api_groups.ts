import {
  boolean,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { projects } from './projects.js';

export const apiGroups = pgTable(
  'api_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    isEnabled: boolean('is_enabled').notNull().default(true),
    priorityTier: integer('priority_tier').notNull().default(1),
    weight: integer('weight').notNull().default(100),
    routingMode: text('routing_mode').notNull().default('hybrid'),
    routingStrategy: text('routing_strategy').notNull().default('health_priority'),
    failoverEnabled: boolean('failover_enabled').notNull().default(true),
    maxFailoverAttempts: integer('max_failover_attempts').notNull().default(3),
    circuitBreakerEnabled: boolean('circuit_breaker_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'api_groups_project_owner_fk',
      columns: [table.projectId, table.ownerUserId],
      foreignColumns: [projects.id, projects.ownerUserId],
    }).onDelete('cascade'),
    uniqueIndex('api_groups_project_name_uidx').on(table.projectId, table.name),
    unique('api_groups_id_project_owner_uniq').on(table.id, table.projectId, table.ownerUserId),
    index('api_groups_project_enabled_priority_idx').on(table.projectId, table.isEnabled, table.priorityTier),
  ],
);

export type ApiGroupRow = typeof apiGroups.$inferSelect;
