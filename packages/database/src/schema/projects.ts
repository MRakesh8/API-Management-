import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('active'),
    rpmLimit: integer('rpm_limit').notNull().default(60),
    monthlyRequestLimit: integer('monthly_request_limit'),
    settingsJson: jsonb('settings_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('projects_owner_slug_uidx').on(table.ownerUserId, table.slug),
    unique('projects_id_owner_uniq').on(table.id, table.ownerUserId),
    index('projects_owner_status_idx').on(table.ownerUserId, table.status),
  ],
);

export type ProjectRow = typeof projects.$inferSelect;
