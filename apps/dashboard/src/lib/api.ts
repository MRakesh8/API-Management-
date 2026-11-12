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
  createProject: (input: { name: string; description?: string; rpmLimit?: number }) =>
    requestJson<{ project: ProjectItem }>('/api/cp/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProject: (
    projectId: string,
    input: { name?: string; description?: string; status?: 'active' | 'archived'; rpmLimit?: number },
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
};
