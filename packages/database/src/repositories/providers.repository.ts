import { asc, eq } from 'drizzle-orm';
import type { NovaDrizzleDb } from '../client.js';
import { assertValidUuid, withRoleTx } from '../rls.js';
import { modelRegistry, providers, type ModelRegistryRow, type ProviderRow } from '../schema/index.js';

export interface ProviderCatalogDto {
  id: string;
  slug: string;
  displayName: string;
  baseUrl: string;
  authScheme: string;
  isActive: boolean;
  supportsValidation: boolean;
  capabilitiesJson: Record<string, unknown>;
  createdAt: Date;
}

export interface ModelRegistryDto {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  capabilitiesJson: Record<string, unknown>;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  isActive: boolean;
  availabilitySource: string;
  createdAt: Date;
}

function toProviderDto(row: ProviderRow): ProviderCatalogDto {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    baseUrl: row.baseUrl,
    authScheme: row.authScheme,
    isActive: row.isActive,
    supportsValidation: row.supportsValidation,
    capabilitiesJson: (row.capabilitiesJson ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt,
  };
}

function toModelDto(row: ModelRegistryRow): ModelRegistryDto {
  return {
    id: row.id,
    providerId: row.providerId,
    modelId: row.modelId,
    displayName: row.displayName,
    capabilitiesJson: (row.capabilitiesJson ?? {}) as Record<string, unknown>,
    contextWindow: row.contextWindow,
    maxOutputTokens: row.maxOutputTokens,
    isActive: row.isActive,
    availabilitySource: row.availabilitySource,
    createdAt: row.createdAt,
  };
}

export async function listActiveProviders(db: NovaDrizzleDb): Promise<ProviderCatalogDto[]> {
  return withRoleTx(db, 'nova_app', async (tx) => {
    const rows = await tx
      .select()
      .from(providers)
      .where(eq(providers.isActive, true))
      .orderBy(asc(providers.displayName));
    return rows.map(toProviderDto);
  });
}

export async function getProviderBySlug(
  db: NovaDrizzleDb,
  slug: string,
): Promise<ProviderCatalogDto | null> {
  return withRoleTx(db, 'nova_app', async (tx) => {
    const rows = await tx
      .select()
      .from(providers)
      .where(eq(providers.slug, slug.trim().toLowerCase()))
      .limit(1);
    const row = rows[0];
    return row ? toProviderDto(row) : null;
  });
}

export async function getProviderById(
  db: NovaDrizzleDb,
  id: string,
): Promise<ProviderCatalogDto | null> {
  assertValidUuid(id, 'providerId');
  return withRoleTx(db, 'nova_app', async (tx) => {
    const rows = await tx.select().from(providers).where(eq(providers.id, id)).limit(1);
    const row = rows[0];
    return row ? toProviderDto(row) : null;
  });
}

export async function listModelsForProvider(
  db: NovaDrizzleDb,
  providerId: string,
): Promise<ModelRegistryDto[]> {
  assertValidUuid(providerId, 'providerId');
  return withRoleTx(db, 'nova_app', async (tx) => {
    const rows = await tx
      .select()
      .from(modelRegistry)
      .where(eq(modelRegistry.providerId, providerId))
      .orderBy(asc(modelRegistry.displayName));
    return rows.map(toModelDto);
  });
}

export async function listAllCatalogModels(db: NovaDrizzleDb): Promise<ModelRegistryDto[]> {
  return withRoleTx(db, 'nova_app', async (tx) => {
    const rows = await tx
      .select()
      .from(modelRegistry)
      .orderBy(asc(modelRegistry.displayName));
    return rows.map(toModelDto);
  });
}
