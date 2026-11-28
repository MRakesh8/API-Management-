import { z } from 'zod';
import type { AnalyticsFilter, ExportAnalyticsRow } from '@nova/database';

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const analyticsQuerySchema = z.object({
  projectId: z
    .string()
    .optional()
    .refine((val) => !val || val === 'all' || uuidRegex.test(val), {
      message: "projectId must be a valid UUID or 'all'",
    }),
  timeRange: z.enum(['24h', '7d', '30d', 'custom']).optional().default('24h'),
  from: z
    .string()
    .optional()
    .refine((val) => !val || !isNaN(Date.parse(val)), {
      message: 'from must be a valid ISO 8601 date string',
    }),
  to: z
    .string()
    .optional()
    .refine((val) => !val || !isNaN(Date.parse(val)), {
      message: 'to must be a valid ISO 8601 date string',
    }),
  provider: z.string().max(64).optional(),
  model: z.string().max(128).optional(),
  groupId: z
    .string()
    .optional()
    .refine((val) => !val || val === 'all' || uuidRegex.test(val), {
      message: "groupId must be a valid UUID or 'all'",
    }),
  status: z.enum(['all', 'success', 'error']).optional().default('all'),
});

export function parseAnalyticsFilter(query: Record<string, unknown>): AnalyticsFilter {
  const parsed = analyticsQuerySchema.parse(query);

  const filter: AnalyticsFilter = {
    projectId: parsed.projectId && parsed.projectId !== 'all' ? parsed.projectId : undefined,
    timeRange: parsed.timeRange,
    providerSlug: parsed.provider && parsed.provider !== 'all' ? parsed.provider.trim() : undefined,
    model: parsed.model && parsed.model.trim() ? parsed.model.trim() : undefined,
    groupId: parsed.groupId && parsed.groupId !== 'all' ? parsed.groupId : undefined,
    status: parsed.status,
  };

  if (parsed.from) {
    filter.from = new Date(parsed.from);
  }
  if (parsed.to) {
    filter.to = new Date(parsed.to);
  }

  return filter;
}

/**
 * Sanitizes a CSV cell to protect against spreadsheet formula injection (CSV Injection / CWE-1236).
 * Prepends a single quote (') if the field starts with '=', '+', '-', '@', '\t', '\r', or '%'.
 * Properly escapes double quotes and wraps in quotes if containing special characters.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str = String(value);

  // If the cell begins with dangerous formula trigger characters, neutralize it
  const firstChar = str.charAt(0);
  if (['=', '+', '-', '@', '\t', '\r', '%'].includes(firstChar)) {
    str = `'${str}`;
  }

  // Escape existing double quotes
  const escaped = str.replace(/"/g, '""');

  // Wrap in quotes if it contains commas, newlines, quotes, or our leading single quote
  if (
    escaped.includes(',') ||
    escaped.includes('\n') ||
    escaped.includes('\r') ||
    escaped.includes('"') ||
    str.startsWith("'")
  ) {
    return `"${escaped}"`;
  }

  return escaped;
}

/**
 * Generates RFC 4180-compliant, formula injection-hardened CSV text.
 */
export function generateAnalyticsCsv(rows: ExportAnalyticsRow[]): string {
  const headers = [
    'Request ID',
    'Timestamp (UTC)',
    'Project',
    'Provider',
    'Requested Model',
    'Resolved Model',
    'API Group',
    'Status',
    'HTTP Status',
    'Streaming',
    'Duration (ms)',
    'Input Tokens',
    'Output Tokens',
    'Total Tokens',
    'Failover Retries',
    'Failover Reason',
    'Error Code',
  ];

  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const lines: string[] = [headerLine];

  for (const r of rows) {
    const formattedDate = r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt);

    const values = [
      r.requestId,
      formattedDate,
      r.projectName,
      r.providerSlug,
      r.requestedModel,
      r.resolvedModel,
      r.groupName,
      r.status,
      r.httpStatus,
      r.isStreaming ? 'true' : 'false',
      r.durationMs,
      r.inputTokens != null ? r.inputTokens : '',
      r.outputTokens != null ? r.outputTokens : '',
      r.totalTokens != null ? r.totalTokens : '',
      r.retryCount,
      r.failoverReason ?? '',
      r.errorCode ?? '',
    ];

    lines.push(values.map(sanitizeCsvCell).join(','));
  }

  return lines.join('\r\n') + '\r\n';
}
