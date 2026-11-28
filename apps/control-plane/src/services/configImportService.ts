import { z } from 'zod';
import type { DatabaseConnection } from '@nova/database';
import {
  auditLogs,
  createGroupInTx,
  listActiveProviders,
  listGroupsForProject,
  listGroupsForProjectInTx,
  updateGroupInTx,
  withTenantTx,
} from '@nova/database';

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1MB limit

export const importGroupSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(''),
  isEnabled: z.boolean().default(true),
  priorityTier: z.number().int().min(1).max(10).default(1),
  weight: z.number().int().min(1).max(1000).default(100),
  routingMode: z.string().default('hybrid'),
  routingStrategy: z
    .enum(['health_priority', 'weighted', 'latency_optimized'])
    .default('health_priority'),
  failoverEnabled: z.boolean().default(true),
  maxFailoverAttempts: z.number().int().min(1).max(5).default(3),
  circuitBreakerEnabled: z.boolean().default(true),
});

export const importCredentialMetadataSchema = z.object({
  providerSlug: z.string().trim().min(1).max(50),
  label: z.string().trim().min(1).max(100),
  status: z.enum(['active', 'disabled']).default('active'),
  quotaScopeTag: z.string().trim().max(100).nullable().optional(),
});

export const importConfigSchema = z.object({
  version: z.literal(1).optional().default(1),
  project: z
    .object({
      name: z.string().trim().min(2).max(80).optional(),
      description: z.string().trim().max(500).optional(),
      rpmLimit: z.number().int().min(1).max(100_000).optional(),
      monthlyRequestLimit: z.number().int().min(1).max(100_000_000).nullable().optional(),
    })
    .optional(),
  apiGroups: z.array(importGroupSchema).default([]),
  credentialsMetadata: z.array(importCredentialMetadataSchema).default([]),
});

export type ValidatedImportConfig = z.infer<typeof importConfigSchema>;

export interface ImportPreviewResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  summary: {
    groupsToCreate: number;
    groupsToUpdate: number;
    groupsToSkip: number;
    credentialsMetadataCount: number;
  };
  groups: Array<{
    name: string;
    action: 'create' | 'update' | 'skip';
    reason?: string;
  }>;
  credentials: Array<{
    providerSlug: string;
    label: string;
    isRecognizedProvider: boolean;
  }>;
}

export function parseRawImportContent(
  rawContent: unknown,
  format: 'json' | 'csv' = 'json',
): ValidatedImportConfig {
  if (typeof rawContent === 'string') {
    if (Buffer.byteLength(rawContent, 'utf-8') > MAX_PAYLOAD_BYTES) {
      throw new Error('Import file exceeds 1MB limit.');
    }

    if (format === 'csv') {
      return parseCsvConfig(rawContent);
    }

    try {
      const parsedJson = JSON.parse(rawContent);
      return importConfigSchema.parse(parsedJson);
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        throw new Error(`Schema validation error: ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')}`);
      }
      throw new Error('Invalid JSON format.');
    }
  }

  if (typeof rawContent === 'object' && rawContent !== null) {
    try {
      return importConfigSchema.parse(rawContent);
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        throw new Error(
          `Schema validation error: ${err.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join(', ')}`,
        );
      }
      throw err;
    }
  }

  throw new Error('Invalid import content provided.');
}

function parseCsvConfig(csvText: string): ValidatedImportConfig {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith('#'));
  const groups: z.infer<typeof importGroupSchema>[] = [];
  const credentialsMetadata: z.infer<typeof importCredentialMetadataSchema>[] = [];

  for (const line of lines) {
    const parts = parseCsvLine(line);
    const section = parts[0]?.toLowerCase();

    if (section === 'group' && parts[1]) {
      groups.push({
        name: parts[1],
        description: parts[2] ?? '',
        isEnabled: parts[3] ? parts[3].toLowerCase() === 'true' : true,
        priorityTier: parts[4] ? parseInt(parts[4], 10) || 1 : 1,
        weight: parts[5] ? parseInt(parts[5], 10) || 100 : 100,
        routingMode: 'hybrid',
        routingStrategy: (['health_priority', 'weighted', 'latency_optimized'].includes(parts[6] ?? '')
          ? parts[6]
          : 'health_priority') as 'health_priority' | 'weighted' | 'latency_optimized',
        failoverEnabled: parts[7] ? parts[7].toLowerCase() === 'true' : true,
        maxFailoverAttempts: parts[8] ? parseInt(parts[8], 10) || 3 : 3,
        circuitBreakerEnabled: true,
      });
    } else if (section === 'credential' && parts[1] && parts[2]) {
      credentialsMetadata.push({
        providerSlug: parts[1],
        label: parts[2],
        status: parts[3] === 'disabled' ? 'disabled' : 'active',
        quotaScopeTag: parts[4] || null,
      });
    }
  }

  return {
    version: 1,
    apiGroups: groups,
    credentialsMetadata,
  };
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

export async function previewProjectConfigImport(
  dbConn: DatabaseConnection,
  actorUserId: string,
  projectId: string,
  config: ValidatedImportConfig,
  conflictStrategy: 'skip' | 'overwrite' | 'error' = 'skip',
): Promise<ImportPreviewResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const [existingGroups, activeProviders] = await Promise.all([
    listGroupsForProject(dbConn.db, actorUserId, projectId),
    listActiveProviders(dbConn.db),
  ]);

  const existingGroupNames = new Map(existingGroups.map((g) => [g.name.toLowerCase(), g]));
  const knownProviderSlugs = new Set(activeProviders.map((p) => p.slug.toLowerCase()));

  // Groups analysis
  let groupsToCreate = 0;
  let groupsToUpdate = 0;
  let groupsToSkip = 0;

  const groupPreviews: ImportPreviewResult['groups'] = [];

  for (const g of config.apiGroups) {
    const existing = existingGroupNames.get(g.name.toLowerCase());
    if (existing) {
      if (conflictStrategy === 'error') {
        errors.push(`API Group '${g.name}' already exists in this project.`);
        groupPreviews.push({ name: g.name, action: 'skip', reason: 'Conflict error' });
      } else if (conflictStrategy === 'overwrite') {
        groupsToUpdate++;
        groupPreviews.push({ name: g.name, action: 'update', reason: 'Overwrite existing' });
      } else {
        groupsToSkip++;
        groupPreviews.push({ name: g.name, action: 'skip', reason: 'Skipped duplicate' });
      }
    } else {
      groupsToCreate++;
      groupPreviews.push({ name: g.name, action: 'create' });
    }
  }

  // Credentials metadata analysis
  const credentialPreviews: ImportPreviewResult['credentials'] = [];
  for (const c of config.credentialsMetadata) {
    const isRecognized = knownProviderSlugs.has(c.providerSlug.toLowerCase());
    if (!isRecognized) {
      warnings.push(`Provider '${c.providerSlug}' is not in the active provider catalog.`);
    }
    credentialPreviews.push({
      providerSlug: c.providerSlug,
      label: c.label,
      isRecognizedProvider: isRecognized,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      groupsToCreate,
      groupsToUpdate,
      groupsToSkip,
      credentialsMetadataCount: config.credentialsMetadata.length,
    },
    groups: groupPreviews,
    credentials: credentialPreviews,
  };
}

export async function applyProjectConfigImport(
  dbConn: DatabaseConnection,
  actorUserId: string,
  projectId: string,
  config: ValidatedImportConfig,
  conflictStrategy: 'skip' | 'overwrite' | 'error' = 'skip',
): Promise<{
  ok: true;
  summary: {
    groupsCreated: number;
    groupsUpdated: number;
    groupsSkipped: number;
    credentialsNoted: number;
  };
}> {
  return withTenantTx(dbConn.db, actorUserId, async (tx) => {
    const existingGroups = await listGroupsForProjectInTx(tx, actorUserId, projectId);
    const existingGroupMap = new Map(existingGroups.map((g) => [g.name.toLowerCase(), g]));

    if (conflictStrategy === 'error') {
      const errors: string[] = [];
      for (const g of config.apiGroups) {
        if (existingGroupMap.has(g.name.toLowerCase())) {
          errors.push(`API Group '${g.name}' already exists in this project.`);
        }
      }
      if (errors.length > 0) {
        throw new Error(`Import validation failed: ${errors.join('; ')}`);
      }
    }

    let groupsCreated = 0;
    let groupsUpdated = 0;
    let groupsSkipped = 0;

    for (const g of config.apiGroups) {
      const existing = existingGroupMap.get(g.name.toLowerCase());
      if (existing) {
        if (conflictStrategy === 'overwrite') {
          await updateGroupInTx(tx, actorUserId, projectId, existing.id, {
            description: g.description,
            isEnabled: g.isEnabled,
            priorityTier: g.priorityTier,
            weight: g.weight,
            routingStrategy: g.routingStrategy,
            failoverEnabled: g.failoverEnabled,
            maxFailoverAttempts: g.maxFailoverAttempts,
            circuitBreakerEnabled: g.circuitBreakerEnabled,
          });
          groupsUpdated++;
        } else {
          groupsSkipped++;
        }
      } else {
        await createGroupInTx(tx, actorUserId, projectId, {
          name: g.name,
          description: g.description,
          isEnabled: g.isEnabled,
          priorityTier: g.priorityTier,
          weight: g.weight,
          routingMode: g.routingMode,
          routingStrategy: g.routingStrategy,
          failoverEnabled: g.failoverEnabled,
          maxFailoverAttempts: g.maxFailoverAttempts,
          circuitBreakerEnabled: g.circuitBreakerEnabled,
        });
        groupsCreated++;
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      projectId,
      action: 'config.imported',
      resourceType: 'project',
      resourceId: projectId,
      metadataJson: {
        groupsCreated,
        groupsUpdated,
        groupsSkipped,
        conflictStrategy,
      },
    });

    return {
      ok: true,
      summary: {
        groupsCreated,
        groupsUpdated,
        groupsSkipped,
        credentialsNoted: config.credentialsMetadata.length,
      },
    };
  });
}
