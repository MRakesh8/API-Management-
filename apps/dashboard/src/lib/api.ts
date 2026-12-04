export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user: AuthUser | null;
  csrfToken: string | null;
}

export interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: 'active' | 'archived';
  projectType?: string;
  websiteUrl?: string | null;
  rpmLimit: number;
  monthlyRequestLimit: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectApiKeyItem {
  id: string;
  projectId: string;
  name: string;
  keyPrefix: string;
  keyLast4: string;
  maskedKey: string;
  status: 'active' | 'revoked';
  rpmOverride: number | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface UserSessionItem {
  id: string;
  ipPrefix: string | null;
  userAgentHash: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  isCurrent: boolean;
}

export interface ProviderCatalogItem {
  id: string;
  slug: string;
  displayName: string;
  baseUrl: string;
  authScheme: string;
  isActive: boolean;
  supportsValidation: boolean;
  capabilitiesJson: Record<string, unknown>;
}

export interface ProviderCredentialItem {
  id: string;
  projectId: string;
  providerId: string;
  providerSlug: string;
  providerDisplayName: string;
  label: string;
  keyMask: string;
  keyVersion: number;
  secretVersion: number;
  quotaScopeTag: string | null;
  status: 'active' | 'disabled';
  validationStatus: 'untested' | 'valid' | 'invalid' | 'error';
  lastValidatedAt: string | null;
  lastValidationStartedAt: string | null;
  lastValidationError: string | null;
  discoveredModels: Array<{
    modelId: string;
    displayName: string;
    supportsGenerateContent?: boolean;
    inputTokenLimit?: number;
    outputTokenLimit?: number;
  }>;
  healthStatus?: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled';
  lastHealthCheckedAt?: string | null;
  lastHealthyAt?: string | null;
  consecutiveFailureCount?: number;
  lastFailureReason?: string | null;
  lastFailureClassification?: string | null;
  healthLatencyMs?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssignedCredentialItem {
  assignmentId: string;
  credentialId: string;
  label: string;
  keyMask: string;
  providerId: string;
  providerSlug: string;
  providerDisplayName: string;
  isEnabled: boolean;
  weight: number;
  status: 'active' | 'disabled';
  validationStatus: 'untested' | 'valid' | 'invalid' | 'error';
}

export interface ApiGroupItem {
  id: string;
  projectId: string;
  name: string;
  description: string;
  isEnabled: boolean;
  priorityTier: number;
  weight: number;
  routingMode: string;
  routingStrategy?: 'health_priority' | 'weighted' | 'latency_optimized';
  failoverEnabled?: boolean;
  maxFailoverAttempts?: number;
  circuitBreakerEnabled?: boolean;
  composition: 'empty' | 'same_provider' | 'mixed_provider';
  credentialCount: number;
  assignedCredentials: AssignedCredentialItem[];
  createdAt: string;
  updatedAt: string;
}

export interface PublicOverviewResponse {
  isDemoData: boolean;
  banner: string;
  gatewayStatus: {
    routingPolicy: string;
    supportedInterfaces: Array<{ protocol: string; endpoints: string[] }>;
    providers: Array<{ slug: string; name: string; phaseStatus: string }>;
  };
  sampleHealthWeights: Array<{ metric: string; weightPercent: number }>;
  demoGroupSnapshot: {
    groupName: string;
    status: string;
    groupScore: number;
    eligibleCount: number;
    totalCount: number;
    availabilityPercent: number;
    credentials: Array<{
      alias: string;
      rank: number | null;
      score: number;
      circuit: string;
      eligible: boolean;
      p95LatencyMs: number;
    }>;
  };
}

export interface AuditLogItem {
  id: number;
  actorUserId: string | null;
  projectId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadataJson: Record<string, unknown>;
  createdAt: string;
}

export interface ImportPreviewResponse {
  preview: {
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
  };
}

export interface ImportApplyResponse {
  ok: true;
  summary: {
    groupsCreated: number;
    groupsUpdated: number;
    groupsSkipped: number;
    credentialsNoted: number;
  };
}

export interface BulkOperationResponse {
  ok: true;
  result: {
    updatedCount: number;
    updatedIds: string[];
    failedIds: string[];
  };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let inMemoryCsrfToken: string | null = null;

export function setApiCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && inMemoryCsrfToken) {
    headers.set('X-CSRF-Token', inMemoryCsrfToken);
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errObj = (data as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(
      res.status,
      errObj?.code ?? 'REQUEST_FAILED',
      errObj?.message ?? `Request failed with status ${res.status}`,
    );
  }

  return data as T;
}

export const cpApi = {
  getMe: () => requestJson<AuthMeResponse>('/api/cp/auth/me'),
  getPublicOverview: () => requestJson<PublicOverviewResponse>('/api/cp/public/overview'),
  getControlPlaneHealth: () =>
    requestJson<{ status: string; db: string; redis: string; timestamp: string }>(
      '/api/cp/health',
    ),
  getGatewayHealth: () =>
    requestJson<{ status: string; db: string; redis: string; timestamp: string }>('/v1/health'),
  devLogin: (input?: { email?: string; displayName?: string }) =>
    requestJson<{ ok: boolean; user: AuthUser; csrfToken: string }>('/api/cp/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    }),
  logout: () => requestJson<{ ok: boolean }>('/api/cp/auth/logout', { method: 'POST' }),
  getSessions: () => requestJson<{ sessions: UserSessionItem[] }>('/api/cp/auth/sessions'),
  revokeSession: (sessionId: string) =>
    requestJson<{ ok: boolean }>(`/api/cp/auth/sessions/${sessionId}`, { method: 'DELETE' }),
  listProjects: () => requestJson<{ projects: ProjectItem[] }>('/api/cp/projects'),
  getProject: (projectId: string) =>
    requestJson<{ project: ProjectItem }>(`/api/cp/projects/${projectId}`),
  createProject: (input: {
    name: string;
    description?: string;
    projectType?: string;
    websiteUrl?: string | null;
    rpmLimit?: number;
    monthlyRequestLimit?: number | null;
  }) =>
    requestJson<{ project: ProjectItem }>('/api/cp/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProject: (
    projectId: string,
    input: {
      name?: string;
      description?: string;
      projectType?: string;
      websiteUrl?: string | null;
      status?: 'active' | 'archived';
      rpmLimit?: number;
      monthlyRequestLimit?: number | null;
    },
  ) =>
    requestJson<{ project: ProjectItem }>(`/api/cp/projects/${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  listProjectKeys: (projectId: string) =>
    requestJson<{ keys: ProjectApiKeyItem[] }>(`/api/cp/projects/${projectId}/keys`),
  createProjectKey: (
    projectId: string,
    input: { name: string; environment: 'live' | 'test' },
  ) =>
    requestJson<{ key: ProjectApiKeyItem; plaintextKey: string }>(
      `/api/cp/projects/${projectId}/keys`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    ),
  rotateProjectKey: (projectId: string, keyId: string) =>
    requestJson<{ key: ProjectApiKeyItem; plaintextKey: string }>(
      `/api/cp/projects/${projectId}/keys/${keyId}/rotate`,
      { method: 'POST' },
    ),
  revokeProjectKey: (projectId: string, keyId: string) =>
    requestJson<{ ok: boolean }>(`/api/cp/projects/${projectId}/keys/${keyId}`, {
      method: 'DELETE',
    }),
  getPlaygroundToken: (projectId: string, keyId?: string) =>
    requestJson<{ token: string; projectId: string; keyId: string | null }>(
      `/api/cp/projects/${projectId}/playground-token`,
      {
        method: 'POST',
        body: JSON.stringify({ keyId }),
      },
    ),
  listPublicProviders: () =>
    requestJson<{ providers: ProviderCatalogItem[] }>('/api/cp/public/providers'),
  listCredentials: (projectId: string) =>
    requestJson<{ credentials: ProviderCredentialItem[] }>(
      `/api/cp/projects/${projectId}/credentials`,
    ),
  createCredential: (
    projectId: string,
    input: {
      providerId: string;
      label: string;
      apiKey: string;
      quotaScopeTag?: string;
      validateOnSave?: boolean;
    },
  ) =>
    requestJson<{
      credential: ProviderCredentialItem;
      validation: {
        validationStatus: string;
        discoveredModelCount: number;
        errorMessage: string | null;
      } | null;
    }>(`/api/cp/projects/${projectId}/credentials`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateCredential: (
    projectId: string,
    credentialId: string,
    input: {
      label?: string;
      status?: 'active' | 'disabled';
      quotaScopeTag?: string | null;
    },
  ) =>
    requestJson<{ credential: ProviderCredentialItem }>(
      `/api/cp/projects/${projectId}/credentials/${credentialId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    ),
  rotateCredential: (
    projectId: string,
    credentialId: string,
    input: {
      apiKey: string;
      validateOnRotate?: boolean;
      expectedSecretVersion?: number;
    },
  ) =>
    requestJson<{
      credential: ProviderCredentialItem;
      validation: {
        validationStatus: string;
        discoveredModelCount: number;
        errorMessage: string | null;
      } | null;
    }>(`/api/cp/projects/${projectId}/credentials/${credentialId}/rotate`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  validateCredential: (projectId: string, credentialId: string) =>
    requestJson<{
      credential: ProviderCredentialItem;
      validation: {
        validationStatus: string;
        discoveredModelCount: number;
        errorMessage: string | null;
      };
    }>(`/api/cp/projects/${projectId}/credentials/${credentialId}/validate`, {
      method: 'POST',
    }),
  deleteCredential: (projectId: string, credentialId: string) =>
    requestJson<{ success: boolean; credentialId: string }>(
      `/api/cp/projects/${projectId}/credentials/${credentialId}`,
      {
        method: 'DELETE',
      },
    ),
  listGroups: (projectId: string) =>
    requestJson<{ groups: ApiGroupItem[] }>(`/api/cp/projects/${projectId}/groups`),
  getGroup: (projectId: string, groupId: string) =>
    requestJson<{ group: ApiGroupItem }>(`/api/cp/projects/${projectId}/groups/${groupId}`),
  createGroup: (
    projectId: string,
    input: {
      name: string;
      description?: string;
      isEnabled?: boolean;
      priorityTier?: number;
      weight?: number;
      routingMode?: string;
      routingStrategy?: 'health_priority' | 'weighted' | 'latency_optimized';
      failoverEnabled?: boolean;
      maxFailoverAttempts?: number;
      circuitBreakerEnabled?: boolean;
    },
  ) =>
    requestJson<{ group: ApiGroupItem }>(`/api/cp/projects/${projectId}/groups`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateGroup: (
    projectId: string,
    groupId: string,
    input: {
      name?: string;
      description?: string;
      isEnabled?: boolean;
      priorityTier?: number;
      weight?: number;
      routingStrategy?: 'health_priority' | 'weighted' | 'latency_optimized';
      failoverEnabled?: boolean;
      maxFailoverAttempts?: number;
      circuitBreakerEnabled?: boolean;
    },
  ) =>
    requestJson<{ group: ApiGroupItem }>(`/api/cp/projects/${projectId}/groups/${groupId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteGroup: (projectId: string, groupId: string) =>
    requestJson<{ success: boolean; groupId: string }>(
      `/api/cp/projects/${projectId}/groups/${groupId}`,
      {
        method: 'DELETE',
      },
    ),
  assignCredentialToGroup: (
    projectId: string,
    groupId: string,
    input: {
      credentialId: string;
      isEnabled?: boolean;
      weight?: number;
    },
  ) =>
    requestJson<{ assignment: AssignedCredentialItem }>(
      `/api/cp/projects/${projectId}/groups/${groupId}/credentials`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    ),
  updateGroupCredentialAssignment: (
    projectId: string,
    groupId: string,
    credentialId: string,
    input: {
      isEnabled?: boolean;
      weight?: number;
    },
  ) =>
    requestJson<{ assignment: AssignedCredentialItem }>(
      `/api/cp/projects/${projectId}/groups/${groupId}/credentials/${credentialId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    ),
  unassignCredentialFromGroup: (projectId: string, groupId: string, credentialId: string) =>
    requestJson<{ success: boolean; credentialId: string }>(
      `/api/cp/projects/${projectId}/groups/${groupId}/credentials/${credentialId}`,
      {
        method: 'DELETE',
      },
    ),
  listGatewayRequests: (
    projectId: string,
    params?: {
      limit?: number;
      offset?: number;
      status?: string;
      provider?: string;
      model?: string;
    },
  ) => {
    const q = new URLSearchParams();
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.offset) q.set('offset', String(params.offset));
    if (params?.status) q.set('status', params.status);
    if (params?.provider) q.set('provider', params.provider);
    if (params?.model) q.set('model', params.model);
    const qs = q.toString();
    return requestJson<{ requests: GatewayRequestItem[]; total: number }>(
      `/api/cp/projects/${projectId}/gateway-requests${qs ? `?${qs}` : ''}`,
    );
  },
  getGatewayRequest: (projectId: string, requestId: string) =>
    requestJson<{ request: GatewayRequestItem }>(
      `/api/cp/projects/${projectId}/gateway-requests/${requestId}`,
    ),
  getUsageSummary: (projectId: string) =>
    requestJson<{ summary: UsageSummaryItem }>(`/api/cp/projects/${projectId}/usage-summary`),
  getAnalyticsOverview: (filters?: AnalyticsFilterParams) => {
    const params = buildAnalyticsQueryParams(filters);
    return requestJson<{ overview: AnalyticsOverviewItem }>(`/api/cp/analytics/overview?${params}`);
  },
  getAnalyticsTrends: (filters?: AnalyticsFilterParams) => {
    const params = buildAnalyticsQueryParams(filters);
    return requestJson<{ trends: AnalyticsTrendItem[] }>(`/api/cp/analytics/trends?${params}`);
  },
  getProviderAnalytics: (filters?: AnalyticsFilterParams) => {
    const params = buildAnalyticsQueryParams(filters);
    return requestJson<{ providers: ProviderAnalyticsItem[] }>(`/api/cp/analytics/providers?${params}`);
  },
  getModelAnalytics: (filters?: AnalyticsFilterParams) => {
    const params = buildAnalyticsQueryParams(filters);
    return requestJson<{ models: ModelAnalyticsItem[] }>(`/api/cp/analytics/models?${params}`);
  },
  getApiGroupAnalytics: (filters?: AnalyticsFilterParams) => {
    const params = buildAnalyticsQueryParams(filters);
    return requestJson<{ groups: ApiGroupAnalyticsItem[] }>(`/api/cp/analytics/groups?${params}`);
  },
  getExportAnalyticsUrl: (filters?: AnalyticsFilterParams) => {
    const params = buildAnalyticsQueryParams(filters);
    return `/api/cp/analytics/export?${params}`;
  },
  getPlaygroundModels: (projectId: string) =>
    requestJson<{ models: PlaygroundModelItem[] }>(
      `/api/cp/projects/${projectId}/playground/models`,
    ),
  getProjectHealthSummary: (projectId: string) =>
    requestJson<{ summary: ProjectHealthSummary }>(`/api/cp/projects/${projectId}/health/summary`),
  getCredentialHealth: (projectId: string, credentialId: string) =>
    requestJson<{ health: CredentialHealthItem }>(
      `/api/cp/projects/${projectId}/credentials/${credentialId}/health`,
    ),
  getCredentialHealthHistory: (projectId: string, credentialId: string, limit = 20) =>
    requestJson<{ history: CredentialHealthHistoryItem[] }>(
      `/api/cp/projects/${projectId}/credentials/${credentialId}/health/history?limit=${limit}`,
    ),
  deleteProject: (projectId: string) =>
    requestJson<{ ok: boolean; project: ProjectItem }>(`/api/cp/projects/${projectId}`, {
      method: 'DELETE',
    }),
  cloneProject: (projectId: string, input: { name: string }) =>
    requestJson<{ project: ProjectItem }>(`/api/cp/projects/${projectId}/clone`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  exportProjectConfig: async (projectId: string, format: 'json' | 'csv' = 'json') => {
    const res = await fetch(`/api/cp/projects/${projectId}/export?format=${format}`, {
      headers: inMemoryCsrfToken ? { 'X-CSRF-Token': inMemoryCsrfToken } : {},
      credentials: 'include',
    });
    if (!res.ok) {
      throw new ApiError(res.status, 'EXPORT_FAILED', 'Failed to export configuration');
    }
    return res;
  },
  previewImportConfig: (
    projectId: string,
    input: { format?: 'json' | 'csv'; content: unknown; conflictStrategy?: 'skip' | 'overwrite' | 'error' },
  ) =>
    requestJson<ImportPreviewResponse>(`/api/cp/projects/${projectId}/import/preview`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  applyImportConfig: (
    projectId: string,
    input: { format?: 'json' | 'csv'; content: unknown; conflictStrategy?: 'skip' | 'overwrite' | 'error' },
  ) =>
    requestJson<ImportApplyResponse>(`/api/cp/projects/${projectId}/import/apply`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  getProjectAuditLogs: (projectId: string, limit = 50, offset = 0) =>
    requestJson<{ logs: AuditLogItem[] }>(
      `/api/cp/projects/${projectId}/audit-logs?limit=${limit}&offset=${offset}`,
    ),
  bulkUpdateCredentials: (
    projectId: string,
    input: { credentialIds: string[]; action: 'enable' | 'disable' },
  ) =>
    requestJson<BulkOperationResponse>(`/api/cp/projects/${projectId}/credentials/bulk`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  bulkUpdateGroups: (
    projectId: string,
    input: { groupIds: string[]; action: 'enable' | 'disable' },
  ) =>
    requestJson<BulkOperationResponse>(`/api/cp/projects/${projectId}/groups/bulk`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  triggerCredentialHealthCheck: (projectId: string, credentialId: string) =>
    requestJson<HealthCheckTriggerResult>(
      `/api/cp/projects/${projectId}/credentials/${credentialId}/health/check`,
      { method: 'POST' },
    ),
};

export interface GatewayRequestItem {
  id: string;
  requestId: string;
  projectId: string;
  keyId: string | null;
  providerSlug: string;
  requestedModel: string;
  resolvedModel: string;
  groupId: string | null;
  credentialId: string | null;
  status: 'success' | 'error';
  httpStatus: number;
  isStreaming: boolean;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  retryCount?: number;
  failoverReason?: string | null;
  circuitBreakerStatus?: string | null;
  attemptedCredentials?: string[];
  totalTokens: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  clientIpPrefix: string | null;
  createdAt: string;
}

export interface UsageSummaryItem {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  averageDurationMs: number;
  requestsByProvider: Record<string, number>;
  requestsByModel: Record<string, number>;
}

export interface LatencyAnalyticsItem {
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
}

export interface AnalyticsOverviewItem {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  errorRate: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  requestsWithTokenData: number;
  requestsMissingTokenData: number;
  hasTokenData: boolean;
  latency: LatencyAnalyticsItem;
}

export interface AnalyticsTrendItem {
  timestamp: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
}

export interface ProviderAnalyticsItem {
  providerSlug: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
  p95LatencyMs: number;
}

export interface ModelAnalyticsItem {
  model: string;
  providerSlug: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  averageLatencyMs: number;
  p95LatencyMs: number;
}

export interface ApiGroupAnalyticsItem {
  groupId: string | null;
  groupName: string;
  gatewayRequests: number;
  totalAttempts: number;
  failoverAttempts: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  totalTokens: number;
  averageLatencyMs: number;
  p95LatencyMs: number;
}

export interface AnalyticsFilterParams {
  projectId?: string;
  timeRange?: '24h' | '7d' | '30d' | 'custom';
  from?: string;
  to?: string;
  provider?: string;
  model?: string;
  groupId?: string;
  status?: 'all' | 'success' | 'error';
}

export function buildAnalyticsQueryParams(filters?: AnalyticsFilterParams): string {
  if (!filters) return '';
  const searchParams = new URLSearchParams();
  if (filters.projectId) searchParams.set('projectId', filters.projectId);
  if (filters.timeRange) searchParams.set('timeRange', filters.timeRange);
  if (filters.from) searchParams.set('from', filters.from);
  if (filters.to) searchParams.set('to', filters.to);
  if (filters.provider && filters.provider !== 'all') searchParams.set('provider', filters.provider);
  if (filters.model && filters.model.trim()) searchParams.set('model', filters.model.trim());
  if (filters.groupId && filters.groupId !== 'all') searchParams.set('groupId', filters.groupId);
  if (filters.status && filters.status !== 'all') searchParams.set('status', filters.status);
  return searchParams.toString();
}

export interface PlaygroundModelItem {
  id: string;
  name: string;
  providerSlug: string;
  hasCredential: boolean;
  recommended: boolean;
}

export const gwApi = {
  executeChatCompletion: async (
    apiKey: string,
    payload: {
      model: string;
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      temperature?: number;
      max_tokens?: number;
      stream?: boolean;
    },
    signal?: AbortSignal,
  ) => {
    return fetch('/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal,
    });
  },
};

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'disabled';

export interface CredentialHealthHistoryItem {
  id: string;
  projectId: string;
  credentialId: string;
  providerId: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  checkType: 'scheduled' | 'manual' | 'passive';
  latencyMs: number;
  httpStatus: number | null;
  failureClassification: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface CredentialHealthItem {
  credentialId: string;
  providerSlug: string;
  status: HealthStatus;
  lastHealthCheckedAt: string | null;
  lastHealthyAt: string | null;
  consecutiveFailureCount: number;
  lastFailureReason: string | null;
  lastFailureClassification: string | null;
  latencyMs: number | null;
}

export interface ProviderHealthSummaryItem {
  providerSlug: string;
  displayName: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  totalCount: number;
  healthyCount: number;
}

export interface ProjectHealthSummary {
  projectId: string;
  overallStatus: 'healthy' | 'degraded' | 'unhealthy' | 'no_credentials';
  counts: {
    healthy: number;
    degraded: number;
    unhealthy: number;
    unknown: number;
    disabled: number;
    total: number;
  };
  providers: ProviderHealthSummaryItem[];
  lastCheckedAt: string | null;
}

export interface HealthCheckTriggerResult {
  result: {
    status: 'healthy' | 'degraded' | 'unhealthy';
    latencyMs: number;
    httpStatus?: number;
    failureClassification?: string | null;
    errorMessage?: string | null;
    checkedAt: string;
  };
  credential: ProviderCredentialItem;
}


