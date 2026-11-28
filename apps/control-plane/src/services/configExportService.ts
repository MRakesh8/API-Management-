import type { DatabaseConnection } from '@nova/database';
import {
  getProjectForOwner,
  listCredentialsForProject,
  listGroupsForProject,
} from '@nova/database';

export interface ExportedProjectConfig {
  version: 1;
  exportedAt: string;
  project: {
    name: string;
    description: string;
    rpmLimit: number;
    monthlyRequestLimit: number | null;
  };
  apiGroups: Array<{
    name: string;
    description: string;
    isEnabled: boolean;
    priorityTier: number;
    weight: number;
    routingMode: string;
    routingStrategy: string;
    failoverEnabled: boolean;
    maxFailoverAttempts: number;
    circuitBreakerEnabled: boolean;
  }>;
  credentialsMetadata: Array<{
    providerSlug: string;
    label: string;
    status: 'active' | 'disabled';
    quotaScopeTag: string | null;
  }>;
}

export async function buildProjectConfigExport(
  dbConn: DatabaseConnection,
  actorUserId: string,
  projectId: string,
): Promise<ExportedProjectConfig | null> {
  const project = await getProjectForOwner(dbConn.db, actorUserId, projectId);
  if (!project) return null;

  const [groups, credentials] = await Promise.all([
    listGroupsForProject(dbConn.db, actorUserId, projectId),
    listCredentialsForProject(dbConn.db, actorUserId, projectId),
  ]);

  // Strictly sanitized: NO secrets, NO encrypted blobs, NO DEKs, NO fingerprints
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    project: {
      name: project.name,
      description: project.description,
      rpmLimit: project.rpmLimit,
      monthlyRequestLimit: project.monthlyRequestLimit,
    },
    apiGroups: groups.map((g) => ({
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
    })),
    credentialsMetadata: credentials.map((c) => ({
      providerSlug: c.providerSlug,
      label: c.label,
      status: c.status,
      quotaScopeTag: c.quotaScopeTag,
    })),
  };
}

export function formatExportAsCsv(exportData: ExportedProjectConfig): string {
  const lines: string[] = [];

  // Metadata
  lines.push('# NOVA AI API HUB Configuration Export');
  lines.push(`# Version: ${exportData.version}`);
  lines.push(`# ExportedAt: ${exportData.exportedAt}`);
  lines.push('');

  // Project section
  lines.push('SECTION,NAME,DESCRIPTION,RPM_LIMIT,MONTHLY_LIMIT');
  lines.push(
    `project,"${escapeCsv(exportData.project.name)}","${escapeCsv(exportData.project.description)}",${exportData.project.rpmLimit},${exportData.project.monthlyRequestLimit ?? ''}`,
  );
  lines.push('');

  // Groups section
  lines.push(
    'SECTION,NAME,DESCRIPTION,IS_ENABLED,PRIORITY_TIER,WEIGHT,ROUTING_STRATEGY,FAILOVER_ENABLED,MAX_FAILOVER_ATTEMPTS',
  );
  for (const g of exportData.apiGroups) {
    lines.push(
      `group,"${escapeCsv(g.name)}","${escapeCsv(g.description)}",${g.isEnabled},${g.priorityTier},${g.weight},"${escapeCsv(g.routingStrategy)}",${g.failoverEnabled},${g.maxFailoverAttempts}`,
    );
  }
  lines.push('');

  // Credentials section (Non-secret metadata ONLY)
  lines.push('SECTION,PROVIDER_SLUG,LABEL,STATUS,QUOTA_SCOPE_TAG');
  for (const c of exportData.credentialsMetadata) {
    lines.push(
      `credential,"${escapeCsv(c.providerSlug)}","${escapeCsv(c.label)}","${escapeCsv(c.status)}","${escapeCsv(c.quotaScopeTag ?? '')}"`,
    );
  }

  return lines.join('\n');
}

const DANGEROUS_CSV_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) by prefixing a single quote
 * when a cell value begins with a dangerous spreadsheet trigger character, then
 * escapes embedded double quotes for RFC 4180 CSV quoting.
 */
export function sanitizeCsvCell(val: string): string {
  const neutralized = DANGEROUS_CSV_PREFIX_RE.test(val) ? `'${val}` : val;
  return neutralized.replace(/"/g, '""');
}

function escapeCsv(val: string): string {
  return sanitizeCsvCell(val);
}
