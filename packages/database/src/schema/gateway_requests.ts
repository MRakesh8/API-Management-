import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { apiGroups } from './api_groups.js';
import { projectApiKeys } from './project_api_keys.js';
import { projects } from './projects.js';
import { providerCredentials } from './provider_credentials.js';

export const gatewayRequests = pgTable(
  'gateway_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestId: text('request_id').notNull().unique(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    keyId: uuid('key_id').references(() => projectApiKeys.id, { onDelete: 'set null' }),
    providerSlug: text('provider_slug').notNull(),
    requestedModel: text('requested_model').notNull(),
    resolvedModel: text('resolved_model').notNull(),
    groupId: uuid('group_id').references(() => apiGroups.id, { onDelete: 'set null' }),
    credentialId: uuid('credential_id').references(() => providerCredentials.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull(), // 'success' | 'error'
    httpStatus: integer('http_status').notNull(),
    isStreaming: boolean('is_streaming').notNull().default(false),
    durationMs: integer('duration_ms').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    totalTokens: integer('total_tokens'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    clientIpPrefix: text('client_ip_prefix'),
    retryCount: integer('retry_count').notNull().default(0),
    failoverReason: text('failover_reason'),
    circuitBreakerStatus: text('circuit_breaker_status'),
    attemptedCredentials: text('attempted_credentials').array(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('gateway_requests_project_created_idx').on(table.projectId, table.createdAt),
    index('gateway_requests_provider_idx').on(table.providerSlug),
    index('gateway_requests_status_idx').on(table.status),
  ],
);

export type GatewayRequestRow = typeof gatewayRequests.$inferSelect;
export type InsertGatewayRequestRow = typeof gatewayRequests.$inferInsert;
