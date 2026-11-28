import { describe, expect, it } from 'vitest';
import {
  generateAnalyticsCsv,
  parseAnalyticsFilter,
  sanitizeCsvCell,
} from '../../apps/control-plane/src/services/analyticsService.js';
import { resolveTimeBounds } from '../../packages/database/src/repositories/analytics.repository.js';

describe('Phase 6: Analytics & Usage Unit Tests', () => {
  describe('Analytics Query Parser & Filter Validation', () => {
    it('applies standard defaults for empty query', () => {
      const filter = parseAnalyticsFilter({});
      expect(filter.timeRange).toBe('24h');
      expect(filter.status).toBe('all');
      expect(filter.projectId).toBeUndefined();
      expect(filter.providerSlug).toBeUndefined();
      expect(filter.model).toBeUndefined();
      expect(filter.groupId).toBeUndefined();
    });

    it('treats projectId="all" as tenant-wide query (undefined in filter)', () => {
      const filter = parseAnalyticsFilter({ projectId: 'all' });
      expect(filter.projectId).toBeUndefined();
    });

    it('accepts valid projectId UUID', () => {
      const id = '123e4567-e89b-12d3-a456-426614174000';
      const filter = parseAnalyticsFilter({ projectId: id });
      expect(filter.projectId).toBe(id);
    });

    it('throws validation error on invalid projectId UUID format', () => {
      expect(() => parseAnalyticsFilter({ projectId: 'not-a-uuid' })).toThrow();
    });

    it('parses valid timeRange options', () => {
      expect(parseAnalyticsFilter({ timeRange: '7d' }).timeRange).toBe('7d');
      expect(parseAnalyticsFilter({ timeRange: '30d' }).timeRange).toBe('30d');
      expect(parseAnalyticsFilter({ timeRange: 'custom' }).timeRange).toBe('custom');
      expect(() => parseAnalyticsFilter({ timeRange: 'invalid' })).toThrow();
    });

    it('parses ISO date strings for custom date range', () => {
      const from = '2026-11-20T00:00:00.000Z';
      const to = '2026-11-25T12:00:00.000Z';
      const filter = parseAnalyticsFilter({ timeRange: 'custom', from, to });
      expect(filter.from?.toISOString()).toBe(from);
      expect(filter.to?.toISOString()).toBe(to);
    });

    it('throws validation error on malformed from/to date strings', () => {
      expect(() => parseAnalyticsFilter({ from: 'invalid-date' })).toThrow();
      expect(() => parseAnalyticsFilter({ to: '2026-99-99' })).toThrow();
    });

    it('normalizes provider and status filters', () => {
      const filter = parseAnalyticsFilter({
        provider: '  openai  ',
        status: 'success',
        model: '  gpt-4o  ',
      });
      expect(filter.providerSlug).toBe('openai');
      expect(filter.model).toBe('gpt-4o');
      expect(filter.status).toBe('success');
    });
  });

  describe('Time Bounds & Bucket Interval Resolver', () => {
    it('resolves 24h time bounds with 1-hour interval', () => {
      const { fromDate, toDate, bucketInterval } = resolveTimeBounds({ timeRange: '24h' });
      const diffHours = (toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60);
      expect(Math.round(diffHours)).toBe(24);
      expect(bucketInterval).toBe('hour');
    });

    it('resolves 7d time bounds with 1-day interval', () => {
      const { fromDate, toDate, bucketInterval } = resolveTimeBounds({ timeRange: '7d' });
      const diffDays = (toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24);
      expect(Math.round(diffDays)).toBe(7);
      expect(bucketInterval).toBe('day');
    });

    it('resolves 30d time bounds with 1-day interval', () => {
      const { fromDate, toDate, bucketInterval } = resolveTimeBounds({ timeRange: '30d' });
      const diffDays = (toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24);
      expect(Math.round(diffDays)).toBe(30);
      expect(bucketInterval).toBe('day');
    });

    it('resolves short custom range (<= 48h) to hour interval', () => {
      const from = new Date('2026-11-20T00:00:00Z');
      const to = new Date('2026-11-21T00:00:00Z'); // 24h
      const { bucketInterval } = resolveTimeBounds({ timeRange: 'custom', from, to });
      expect(bucketInterval).toBe('hour');
    });

    it('resolves long custom range (> 48h) to day interval', () => {
      const from = new Date('2026-11-01T00:00:00Z');
      const to = new Date('2026-11-15T00:00:00Z'); // 14 days
      const { bucketInterval } = resolveTimeBounds({ timeRange: 'custom', from, to });
      expect(bucketInterval).toBe('day');
    });
  });

  describe('CSV Sanitizer & Formula Injection Protection (CWE-1236)', () => {
    it('returns empty string for null and undefined', () => {
      expect(sanitizeCsvCell(null)).toBe('');
      expect(sanitizeCsvCell(undefined)).toBe('');
    });

    it('leaves standard alphanumeric strings, numbers and booleans untouched', () => {
      expect(sanitizeCsvCell('standard text')).toBe('standard text');
      expect(sanitizeCsvCell(123)).toBe('123');
      expect(sanitizeCsvCell(true)).toBe('true');
      expect(sanitizeCsvCell('gpt-4o-mini')).toBe('gpt-4o-mini');
    });

    it('neutralizes leading "=" formula trigger by prepending single quote', () => {
      const sanitized = sanitizeCsvCell('=1+1');
      expect(sanitized).toBe("\"'=1+1\"");
    });

    it('neutralizes leading "+" formula trigger', () => {
      const sanitized = sanitizeCsvCell('+cmd|/c calc');
      expect(sanitized).toBe("\"'+cmd|/c calc\"");
    });

    it('neutralizes leading "-" formula trigger', () => {
      const sanitized = sanitizeCsvCell('-100+200');
      expect(sanitized).toBe("\"'-100+200\"");
    });

    it('neutralizes leading "@" formula trigger', () => {
      const sanitized = sanitizeCsvCell('@SUM(A1:A10)');
      expect(sanitized).toBe("\"'@SUM(A1:A10)\"");
    });

    it('neutralizes leading tab and carriage return characters', () => {
      const tabSanitized = sanitizeCsvCell('\t=calc');
      expect(tabSanitized).toBe("\"'\t=calc\"");

      const crSanitized = sanitizeCsvCell('\r=calc');
      expect(crSanitized).toBe("\"'\r=calc\"");
    });

    it('neutralizes leading "%" command character', () => {
      const sanitized = sanitizeCsvCell('%LOCALAPPDATA%');
      expect(sanitized).toBe("\"'%LOCALAPPDATA%\"");
    });

    it('escapes embedded double quotes properly (RFC 4180)', () => {
      const sanitized = sanitizeCsvCell('He said "Hello, world"');
      expect(sanitized).toBe('"He said ""Hello, world"""');
    });

    it('wraps fields containing commas in quotes', () => {
      const sanitized = sanitizeCsvCell('OpenAI, Inc.');
      expect(sanitized).toBe('"OpenAI, Inc."');
    });

    it('wraps fields containing newlines in quotes', () => {
      const sanitized = sanitizeCsvCell("Line 1\nLine 2");
      expect(sanitized).toBe('"Line 1\nLine 2"');
    });
  });

  describe('CSV Document Generation', () => {
    it('generates properly formatted CSV with headers and records', () => {
      const rows = [
        {
          requestId: 'req_12345',
          createdAt: new Date('2026-11-26T12:00:00.000Z'),
          projectName: 'Production AI App',
          providerSlug: 'openai',
          requestedModel: 'gpt-4o',
          resolvedModel: 'gpt-4o',
          groupName: 'Primary Pool',
          status: 'success',
          httpStatus: 200,
          isStreaming: false,
          durationMs: 345,
          inputTokens: 120,
          outputTokens: 45,
          totalTokens: 165,
          retryCount: 0,
          failoverReason: null,
          errorCode: null,
        },
        {
          requestId: 'req_67890',
          createdAt: new Date('2026-11-26T12:05:00.000Z'),
          projectName: 'Customer Support Bot',
          providerSlug: 'groq',
          requestedModel: 'llama-3.3-70b-versatile',
          resolvedModel: 'llama-3.3-70b-versatile',
          groupName: 'Fast Failover Pool',
          status: 'error',
          httpStatus: 504,
          isStreaming: true,
          durationMs: 1200,
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
          retryCount: 2,
          failoverReason: 'Upstream timeout',
          errorCode: 'UPSTREAM_TIMEOUT',
        },
      ];

      const csv = generateAnalyticsCsv(rows);

      // Verify CRLF lines
      const lines = csv.split('\r\n').filter(Boolean);
      expect(lines.length).toBe(3); // Header + 2 data rows

      // Verify header contents
      expect(lines[0]).toContain('Request ID');
      expect(lines[0]).toContain('Timestamp (UTC)');
      expect(lines[0]).toContain('Project');
      expect(lines[0]).toContain('Provider');
      expect(lines[0]).toContain('Total Tokens');

      // Verify data rows
      expect(lines[1]).toContain('req_12345');
      expect(lines[1]).toContain('Production AI App');
      expect(lines[1]).toContain('openai');
      expect(lines[1]).toContain('165');

      expect(lines[2]).toContain('req_67890');
      expect(lines[2]).toContain('groq');
      expect(lines[2]).toContain('error');
      expect(lines[2]).toContain('UPSTREAM_TIMEOUT');
    });

    it('neutralizes malicious payload injection attempts inside data rows', () => {
      const rows = [
        {
          requestId: '=cmd|"/C calc"!A0',
          createdAt: new Date('2026-11-26T12:00:00.000Z'),
          projectName: '+2+5',
          providerSlug: '-openai',
          requestedModel: '@SUM(1,2)',
          resolvedModel: 'gpt-4o',
          groupName: 'Test Pool',
          status: 'success',
          httpStatus: 200,
          isStreaming: false,
          durationMs: 100,
          inputTokens: 10,
          outputTokens: 10,
          totalTokens: 20,
          retryCount: 0,
          failoverReason: null,
          errorCode: null,
        },
      ];

      const csv = generateAnalyticsCsv(rows);
      expect(csv).toContain("\"'=cmd|\"\"/C calc\"\"!A0\"");
      expect(csv).toContain("\"'+2+5\"");
      expect(csv).toContain("\"'-openai\"");
      expect(csv).toContain("\"'@SUM(1,2)\"");
    });
  });
});
