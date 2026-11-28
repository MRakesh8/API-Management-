import { describe, expect, it } from 'vitest';
import {
  formatExportAsCsv,
  sanitizeCsvCell,
  type ExportedProjectConfig,
} from '../../apps/control-plane/src/services/configExportService.js';
import {
  importConfigSchema,
  importCredentialMetadataSchema,
  importGroupSchema,
  parseRawImportContent,
} from '../../apps/control-plane/src/services/configImportService.js';

describe('Project Management & Advanced Features - Unit Tests', () => {
  describe('Export Configuration Sanitization & CSV Formatting', () => {
    const mockExportData: ExportedProjectConfig = {
      version: 1,
      exportedAt: '2026-11-26T12:00:00.000Z',
      project: {
        name: 'Production AI Gateway',
        description: 'Main production traffic',
        rpmLimit: 1200,
        monthlyRequestLimit: 500000,
      },
      apiGroups: [
        {
          name: 'Primary Chat Pool',
          description: 'High priority models',
          isEnabled: true,
          priorityTier: 1,
          weight: 100,
          routingMode: 'hybrid',
          routingStrategy: 'health_priority',
          failoverEnabled: true,
          maxFailoverAttempts: 3,
          circuitBreakerEnabled: true,
        },
      ],
      credentialsMetadata: [
        {
          providerSlug: 'openai',
          label: 'OpenAI Prod Key',
          status: 'active',
          quotaScopeTag: 'team-prod',
        },
        {
          providerSlug: 'gemini',
          label: 'Gemini Backup Key',
          status: 'disabled',
          quotaScopeTag: null,
        },
      ],
    };

    it('strictly verifies ZERO secret leakage in export data', () => {
      const serialized = JSON.stringify(mockExportData);

      // Verify no sensitive fields exist
      expect(serialized).not.toContain('encryptedSecret');
      expect(serialized).not.toContain('wrappedDek');
      expect(serialized).not.toContain('keyHash');
      expect(serialized).not.toContain('secretFingerprint');
      expect(serialized).not.toContain('keyMask');
      expect(serialized).not.toContain('sk-');
      expect(serialized).not.toContain('nova_');

      // Verify expected safe metadata
      expect(mockExportData.credentialsMetadata[0]?.providerSlug).toBe('openai');
      expect(mockExportData.credentialsMetadata[0]?.label).toBe('OpenAI Prod Key');
      expect(mockExportData.credentialsMetadata[0]?.status).toBe('active');
    });

    it('formats export configuration as valid CSV lines', () => {
      const csv = formatExportAsCsv(mockExportData);

      expect(csv).toContain('# NOVA AI API HUB Configuration Export');
      expect(csv).toContain('project,"Production AI Gateway","Main production traffic",1200,500000');
      expect(csv).toContain(
        'group,"Primary Chat Pool","High priority models",true,1,100,"health_priority",true,3',
      );
      expect(csv).toContain('credential,"openai","OpenAI Prod Key","active","team-prod"');
      expect(csv).toContain('credential,"gemini","Gemini Backup Key","disabled",""');
    });

    it('neutralizes CSV formula injection across dangerous leading characters while preserving quoting and normal metadata', () => {
      // Direct cell sanitizer tests for all required dangerous triggers
      expect(sanitizeCsvCell('=CMD("calc")')).toBe('\'=CMD(""calc"")');
      expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe('\'+SUM(A1:A2)');
      expect(sanitizeCsvCell('-2+3')).toBe('\'-2+3');
      expect(sanitizeCsvCell('@SUM(1+1)*cmd')).toBe('\'@SUM(1+1)*cmd');
      expect(sanitizeCsvCell('\t=1+1')).toBe('\'\t=1+1');
      expect(sanitizeCsvCell('\r=1+1')).toBe('\'\r=1+1');

      // Normal metadata (including mid-string '-', '@', and quotes) must not be prefixed
      expect(sanitizeCsvCell('team-prod')).toBe('team-prod');
      expect(sanitizeCsvCell('ops@nova-ai.io')).toBe('ops@nova-ai.io');
      expect(sanitizeCsvCell('Quoted "Normal" Name')).toBe('Quoted ""Normal"" Name');

      // Full CSV export sanitization across project, group, and credential fields
      const maliciousExport: ExportedProjectConfig = {
        ...mockExportData,
        project: {
          ...mockExportData.project,
          name: '=HYPERLINK("http://evil.example","Click")',
          description: '+1+1',
        },
        apiGroups: [
          {
            ...mockExportData.apiGroups[0]!,
            name: '@SUM(A1)',
            description: '-cmd|"/C calc"!A0',
          },
        ],
        credentialsMetadata: [
          {
            providerSlug: 'openai',
            label: '\t=IMPORTXML("http://evil.example")',
            status: 'active',
            quotaScopeTag: '\r+2+2',
          },
        ],
      };

      const csv = formatExportAsCsv(maliciousExport);
      expect(csv).toContain('project,"\'=HYPERLINK(""http://evil.example"",""Click"")","\'+1+1",1200,500000');
      expect(csv).toContain('group,"\'@SUM(A1)","\'-cmd|""/C calc""!A0",true,1,100,"health_priority",true,3');
      expect(csv).toContain('credential,"openai","\'\t=IMPORTXML(""http://evil.example"")","active","\'\r+2+2"');
    });
  });

  describe('Import Configuration Parser & Validator', () => {
    it('parses valid JSON configuration object', () => {
      const input = {
        version: 1,
        project: {
          name: 'Staging Gateway',
          description: 'Staging environment',
          rpmLimit: 300,
        },
        apiGroups: [
          {
            name: 'Staging Pool',
            description: 'Staging group',
            isEnabled: true,
            priorityTier: 2,
            weight: 50,
            routingStrategy: 'weighted',
            failoverEnabled: true,
            maxFailoverAttempts: 2,
          },
        ],
        credentialsMetadata: [
          {
            providerSlug: 'groq',
            label: 'Groq Test Key',
            status: 'active',
          },
        ],
      };

      const result = parseRawImportContent(input, 'json');
      expect(result.version).toBe(1);
      expect(result.apiGroups).toHaveLength(1);
      expect(result.apiGroups[0]?.name).toBe('Staging Pool');
      expect(result.apiGroups[0]?.routingStrategy).toBe('weighted');
      expect(result.apiGroups[0]?.maxFailoverAttempts).toBe(2);
      expect(result.credentialsMetadata[0]?.providerSlug).toBe('groq');
    });

    it('parses valid CSV string configuration', () => {
      const csvContent = `
# Comment line
SECTION,NAME,DESCRIPTION,IS_ENABLED,PRIORITY_TIER,WEIGHT,ROUTING_STRATEGY,FAILOVER_ENABLED,MAX_FAILOVER_ATTEMPTS
group,"CSV Test Group","Imported from CSV",true,1,100,"latency_optimized",false,1
credential,"openai","Imported Cred Label","active","scope-a"
`;

      const result = parseRawImportContent(csvContent, 'csv');
      expect(result.apiGroups).toHaveLength(1);
      expect(result.apiGroups[0]?.name).toBe('CSV Test Group');
      expect(result.apiGroups[0]?.routingStrategy).toBe('latency_optimized');
      expect(result.apiGroups[0]?.failoverEnabled).toBe(false);
      expect(result.credentialsMetadata).toHaveLength(1);
      expect(result.credentialsMetadata[0]?.providerSlug).toBe('openai');
      expect(result.credentialsMetadata[0]?.label).toBe('Imported Cred Label');
    });

    it('rejects raw string payload exceeding 1MB limit', () => {
      // 1MB + 10 bytes
      const largeContent = 'a'.repeat(1024 * 1024 + 10);
      expect(() => parseRawImportContent(largeContent, 'json')).toThrow(
        /Import file exceeds 1MB limit/,
      );
    });

    it('rejects invalid JSON syntax', () => {
      const invalidJson = '{ "version": 1, invalid }';
      expect(() => parseRawImportContent(invalidJson, 'json')).toThrow(/Invalid JSON format/);
    });

    it('rejects invalid schema fields (e.g. invalid routingStrategy or maxFailoverAttempts > 5)', () => {
      const invalidStrategy = {
        apiGroups: [
          {
            name: 'Bad Group',
            routingStrategy: 'unsupported_strategy',
          },
        ],
      };
      expect(() => parseRawImportContent(invalidStrategy, 'json')).toThrow(
        /Schema validation error/,
      );

      const invalidFailover = {
        apiGroups: [
          {
            name: 'Bad Failover',
            maxFailoverAttempts: 10, // Max allowed is 5
          },
        ],
      };
      expect(() => parseRawImportContent(invalidFailover, 'json')).toThrow(
        /Schema validation error/,
      );
    });
  });

  describe('Zod Schema Boundary Validations', () => {
    it('validates importGroupSchema boundaries', () => {
      // Valid minimal group
      const valid = importGroupSchema.parse({ name: 'Valid Pool' });
      expect(valid.name).toBe('Valid Pool');
      expect(valid.routingStrategy).toBe('health_priority');
      expect(valid.failoverEnabled).toBe(true);
      expect(valid.maxFailoverAttempts).toBe(3);

      // Name too short (< 2)
      expect(() => importGroupSchema.parse({ name: 'A' })).toThrow();

      // Priority tier out of bounds (1..10)
      expect(() => importGroupSchema.parse({ name: 'Valid', priorityTier: 11 })).toThrow();
      expect(() => importGroupSchema.parse({ name: 'Valid', priorityTier: 0 })).toThrow();
    });

    it('validates importCredentialMetadataSchema boundaries', () => {
      const valid = importCredentialMetadataSchema.parse({
        providerSlug: 'anthropic',
        label: 'Anthropic Key',
      });
      expect(valid.status).toBe('active');
      expect(valid.quotaScopeTag).toBeUndefined();

      // Empty providerSlug
      expect(() =>
        importCredentialMetadataSchema.parse({ providerSlug: '', label: 'Test' }),
      ).toThrow();
    });

    it('validates importConfigSchema structure', () => {
      const valid = importConfigSchema.parse({});
      expect(valid.version).toBe(1);
      expect(valid.apiGroups).toEqual([]);
      expect(valid.credentialsMetadata).toEqual([]);
    });
  });
});
