import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { extractRows, type NovaDrizzleDb } from '../client.js';
import { withTenantTx } from '../rls.js';
import { auditLogs, sessions } from '../schema/index.js';

export interface UpsertGoogleLoginInput {
  provider?: string;
  providerSubject: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  sessionTokenHash: string;
  csrfSecretHash: string;
  userAgentHash: string | null;
  ipPrefix: string | null;
  expiresAt: Date;
}

export interface UpsertedGoogleLoginResult {
  userId: string;
  sessionId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  userStatus: string;
}

export interface LookedUpSession {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  csrfSecretHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  userStatus: string;
}

export interface SessionSummaryDto {
  id: string;
  ipPrefix: string | null;
  userAgentHash: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export class AccountEmailConflictError extends Error {
  constructor() {
    super('An account with this email already exists under a different login identity.');
    this.name = 'AccountEmailConflictError';
  }
}

export class UserSuspendedError extends Error {
  constructor() {
    super('This NOVA user account is suspended.');
    this.name = 'UserSuspendedError';
  }
}

function inspectPgError(err: unknown): { code?: string; message: string } {
  if (!err || typeof err !== 'object') {
    return { message: String(err) };
  }
  const obj = err as { code?: unknown; message?: unknown; cause?: unknown };
  const cause = obj.cause && typeof obj.cause === 'object' ? (obj.cause as { code?: unknown; message?: unknown }) : undefined;
  const code = typeof obj.code === 'string' ? obj.code : typeof cause?.code === 'string' ? cause.code : undefined;
  const message = `${typeof obj.message === 'string' ? obj.message : ''} ${typeof cause?.message === 'string' ? cause.message : ''}`;
  return { code, message };
}

export async function upsertGoogleUserAndCreateSession(
  db: NovaDrizzleDb,
  input: UpsertGoogleLoginInput,
): Promise<UpsertedGoogleLoginResult> {
  const provider = input.provider ?? 'google';
  let res: unknown;
  try {
    res = await db.execute(sql`
      SELECT * FROM nova_auth_upsert_google_user(
        ${provider}::text,
        ${input.providerSubject}::text,
        ${input.email}::text,
        ${input.displayName}::text,
        ${input.avatarUrl}::text,
        ${input.sessionTokenHash}::text,
        ${input.csrfSecretHash}::text,
        ${input.userAgentHash}::text,
        ${input.ipPrefix}::text,
        ${input.expiresAt.toISOString()}::timestamptz
      )
    `);
  } catch (err) {
    const info = inspectPgError(err);
    if (info.code === '23505') {
      throw new AccountEmailConflictError();
    }
    if (info.message.includes('USER_SUSPENDED')) {
      throw new UserSuspendedError();
    }
    throw err;
  }

  const rows = extractRows<{
    user_id: string;
    session_id: string;
    email: string;
    display_name: string;
    avatar_url: string | null;
    user_status: string;
  }>(res);

  const row = rows[0];
  if (!row) {
    throw new Error('Failed to create or identify user session.');
  }

  return {
    userId: row.user_id,
    sessionId: row.session_id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    userStatus: row.user_status,
  };
}

export async function lookupSessionByTokenHash(
  db: NovaDrizzleDb,
  sessionTokenHash: string,
): Promise<LookedUpSession | null> {
  const res = await db.execute(
    sql`SELECT * FROM nova_auth_lookup_session(${sessionTokenHash}::text)`,
  );
  const rows = extractRows<{
    session_id: string;
    user_id: string;
    email: string;
    display_name: string;
    avatar_url: string | null;
    csrf_secret_hash: string;
    expires_at: string | Date;
    revoked_at: string | Date | null;
    user_status: string;
  }>(res);

  const row = rows[0];
  if (!row) {
    return null;
  }

  const expiresAt = row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at);
  const revokedAt =
    row.revoked_at === null
      ? null
      : row.revoked_at instanceof Date
        ? row.revoked_at
        : new Date(row.revoked_at);

  return {
    sessionId: row.session_id,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    csrfSecretHash: row.csrf_secret_hash,
    expiresAt,
    revokedAt,
    userStatus: row.user_status,
  };
}

export async function listUserSessions(
  db: NovaDrizzleDb,
  actorUserId: string,
): Promise<SessionSummaryDto[]> {
  return withTenantTx(db, actorUserId, async (tx) => {
    const rows = await tx
      .select({
        id: sessions.id,
        ipPrefix: sessions.ipPrefix,
        userAgentHash: sessions.userAgentHash,
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
      })
      .from(sessions)
      .where(eq(sessions.userId, actorUserId))
      .orderBy(desc(sessions.createdAt));

    return rows;
  });
}

export async function revokeSessionForUser(
  db: NovaDrizzleDb,
  actorUserId: string,
  sessionId: string,
): Promise<{ revoked: boolean; sessionTokenHash: string | null }> {
  return withTenantTx(db, actorUserId, async (tx) => {
    const updated = await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.userId, actorUserId),
          isNull(sessions.revokedAt),
        ),
      )
      .returning({
        id: sessions.id,
        sessionTokenHash: sessions.sessionTokenHash,
      });

    const row = updated[0];
    if (!row) {
      return { revoked: false, sessionTokenHash: null };
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: 'auth.session_revoked',
      resourceType: 'session',
      resourceId: row.id,
    });

    return { revoked: true, sessionTokenHash: row.sessionTokenHash };
  });
}
