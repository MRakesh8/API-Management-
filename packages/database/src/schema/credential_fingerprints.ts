import { foreignKey, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { providerCredentials } from './provider_credentials.js';

export const credentialFingerprints = pgTable(
  'credential_fingerprints',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    providerId: uuid('provider_id').notNull(),
    credentialId: uuid('credential_id').notNull(),
    fingerprintVersion: integer('fingerprint_version').notNull(),
    fingerprint: text('fingerprint').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'credential_fingerprints_target_fk',
      columns: [table.credentialId, table.projectId, table.ownerUserId, table.providerId],
      foreignColumns: [
        providerCredentials.id,
        providerCredentials.projectId,
        providerCredentials.ownerUserId,
        providerCredentials.providerId,
      ],
    }).onDelete('cascade'),
    uniqueIndex('credential_fingerprints_proj_prov_ver_fp_uidx').on(
      table.projectId,
      table.providerId,
      table.fingerprintVersion,
      table.fingerprint,
    ),
    uniqueIndex('credential_fingerprints_cred_ver_uidx').on(table.credentialId, table.fingerprintVersion),
    index('credential_fingerprints_credential_id_idx').on(table.credentialId),
    index('credential_fingerprints_version_idx').on(table.fingerprintVersion),
  ],
);

export type CredentialFingerprintRow = typeof credentialFingerprints.$inferSelect;
