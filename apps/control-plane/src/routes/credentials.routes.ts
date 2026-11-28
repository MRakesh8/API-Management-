import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  applyValidationCas,
  checkFingerprintDuplicate,
  createCredential,
  CredentialProjectNotFoundError,
  deleteCredential,
  DuplicateCredentialError,
  getCredentialById,
  getCredentialSecretMaterial,
  getProviderById,
  listCredentialsForProject,
  ProviderNotFoundError,
  rotateCredential,
  updateCredentialMetadata,
  type DatabaseConnection,
} from '@nova/database';
import { getProviderDriver, type ProviderValidationResult } from '@nova/providers';
import type { NovaRedisCache } from '@nova/redis';
import {
  computeAllCredentialFingerprints,
  decryptCredentialSecret,
  encryptCredentialSecret,
  maskApiKey,
} from '@nova/security';
import type { ControlPlaneConfig } from '../config.js';
import {
  createRequireCsrfMiddleware,
  HttpError,
  requireUserAuth,
} from '../middleware.js';

const uuidParamSchema = z.string().uuid();

const createCredentialBodySchema = z
  .object({
    providerId: z.string().uuid(),
    label: z.string().trim().min(1).max(80),
    apiKey: z.string().trim().min(8).max(500),
    quotaScopeTag: z.string().trim().max(60).optional(),
    validateOnSave: z.boolean().default(true),
  })
  .strict();

const updateCredentialBodySchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    quotaScopeTag: z.string().trim().max(60).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field to update must be provided.',
  });

const rotateCredentialBodySchema = z
  .object({
    apiKey: z.string().trim().min(8).max(500),
    validateOnRotate: z.boolean().default(true),
    expectedSecretVersion: z.number().int().min(1).optional(),
  })
  .strict();

export function createCredentialRoutes(deps: {
  config: ControlPlaneConfig;
  dbConn: DatabaseConnection;
  cache: NovaRedisCache;
  disableRateLimit?: boolean;
}): Router {
  const router = Router();
  const requireCsrf = createRequireCsrfMiddleware(deps.config.sessionSecret);

  // Per-credential validation rate limiter (prevents aggressive probe loops against a credential)
  const validateProbeRateLimiter = deps.disableRateLimit
    ? ((_req, _res, next) => next()) as import('express').RequestHandler
    : rateLimit({
        windowMs: 60 * 1000,
        limit: 5,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) =>
          `${req.authSession?.userId ?? req.ip}:${req.params.credentialId}`,
        handler: (_req, res) => {
          res.status(429).json({
            error: {
              code: 'RATE_LIMITED',
              message:
                'Too many validation requests for this credential. Maximum 5 per minute.',
            },
          });
        },
      });

  // Project-level validation limiter (prevents creating/rotating many credentials to flood upstream)
  const projectValidationRateLimiter = deps.disableRateLimit
    ? ((_req, _res, next) => next()) as import('express').RequestHandler
    : rateLimit({
        windowMs: 60 * 1000,
        limit: 15,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        skip: (req) => !req.body?.validateOnSave && !req.body?.validateOnRotate,
        keyGenerator: (req) =>
          `${req.authSession?.userId ?? req.ip}:${req.params.projectId}:validation`,
        handler: (_req, res) => {
          res.status(429).json({
            error: {
              code: 'RATE_LIMITED',
              message:
                'Project validation rate limit reached. Maximum 15 validations per minute.',
            },
          });
        },
      });

  // List all credentials for a project
  router.get('/projects/:projectId/credentials', requireUserAuth, async (req, res, next) => {
    try {
      const projectId = uuidParamSchema.parse(req.params.projectId);
      const actorUserId = req.authSession!.userId;
      const credentials = await listCredentialsForProject(deps.dbConn.db, actorUserId, projectId);
      res.json({ credentials });
    } catch (err) {
      next(err);
    }
  });

  // Get a single credential by ID
  router.get(
    '/projects/:projectId/credentials/:credentialId',
    requireUserAuth,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;

        const credential = await getCredentialById(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
        );
        if (!credential) {
          throw new HttpError(404, 'NOT_FOUND', 'Credential not found.');
        }
        res.json({ credential });
      } catch (err) {
        next(err);
      }
    },
  );

  // Create a new credential
  router.post(
    '/projects/:projectId/credentials',
    requireUserAuth,
    requireCsrf,
    projectValidationRateLimiter,
    async (req, res, next) => {
      let rawKey: string | null = null;
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const actorUserId = req.authSession!.userId;
        const body = createCredentialBodySchema.parse(req.body);
        rawKey = body.apiKey;

        // 1. Verify provider exists
        const provider = await getProviderById(deps.dbConn.db, body.providerId);
        if (!provider || !provider.isActive) {
          throw new HttpError(400, 'INVALID_PROVIDER', 'Specified provider is invalid or inactive.');
        }

        // 2. Compute fingerprints across all active versions in keyring
        const fingerprintPairs = computeAllCredentialFingerprints(
          deps.config.fingerprintKeyring,
          projectId,
          provider.slug,
          rawKey,
        ).map((f) => ({
          fingerprintVersion: f.version,
          fingerprint: f.fingerprint,
        }));

        // 3. Short Tx #1 check: duplicate fingerprint in project+provider
        const isDuplicate = await checkFingerprintDuplicate(
          deps.dbConn.db,
          actorUserId,
          projectId,
          provider.id,
          fingerprintPairs,
        );
        if (isDuplicate) {
          throw new HttpError(
            409,
            'DUPLICATE_CREDENTIAL',
            'A credential with this API key already exists in this project.',
          );
        }

        // 4. External HTTP Validation Probe (OUTSIDE DB TX)
        let validationResult: ProviderValidationResult | null = null;
        if (body.validateOnSave && provider.supportsValidation) {
          const driver = getProviderDriver(provider.slug);
          if (driver && driver.supportsValidation) {
            validationResult = await driver.validateCredential(rawKey);
          }
        }

        // 5. Envelope Encryption
        const credentialId = crypto.randomUUID();
        const encrypted = encryptCredentialSecret({
          plaintext: rawKey,
          projectId,
          credentialId,
          providerSlug: provider.slug,
          keyring: deps.config.kekKeyring,
        });

        const currentFp = fingerprintPairs.find(
          (f) => f.fingerprintVersion === deps.config.fingerprintKeyring.currentVersion,
        ) ?? fingerprintPairs[0]!;

        // 6. Short Tx #2 write
        const credential = await createCredential(deps.dbConn.db, actorUserId, {
          credentialId,
          projectId,
          providerId: provider.id,
          label: body.label,
          keyMask: maskApiKey(rawKey),
          encryptedSecret: encrypted.encryptedSecret,
          wrappedDek: encrypted.wrappedDek,
          keyVersion: encrypted.keyVersion,
          secretVersion: 1,
          secretFingerprint: currentFp.fingerprint,
          fingerprintVersion: currentFp.fingerprintVersion,
          quotaScopeTag: body.quotaScopeTag ?? null,
          status: 'active',
          validationStatus: validationResult ? validationResult.status : 'untested',
          lastValidatedAt: validationResult ? new Date(validationResult.validatedAt) : null,
          lastValidationStartedAt: validationResult ? new Date(validationResult.validatedAt) : null,
          lastValidationError: validationResult ? validationResult.message : null,
          discoveredModels: validationResult?.discoveredModels ?? [],
          fingerprintPairs,
        });

        res.status(201).json({
          credential,
          validation: validationResult
            ? {
                validationStatus: validationResult.status,
                discoveredModelCount: validationResult.discoveredModels?.length ?? 0,
                errorMessage: validationResult.message,
              }
            : null,
        });
      } catch (err) {
        if (err instanceof DuplicateCredentialError) {
          next(new HttpError(409, 'DUPLICATE_CREDENTIAL', err.message));
          return;
        }
        if (err instanceof CredentialProjectNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', 'Project not found.'));
          return;
        }
        if (err instanceof ProviderNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', 'Provider not found.'));
          return;
        }
        next(err);
      } finally {
        // Clear memory
        rawKey = null;
      }
    },
  );

  // Update credential metadata (label, status, quotaScopeTag) - NEVER modifies secrets or validationStatus
  router.patch(
    '/projects/:projectId/credentials/:credentialId',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;
        const body = updateCredentialBodySchema.parse(req.body);

        const updated = await updateCredentialMetadata(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
          body,
        );

        if (!updated) {
          throw new HttpError(404, 'NOT_FOUND', 'Credential not found.');
        }

        res.json({ credential: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  // Rotate a credential's secret (guarded by OCC and multi-version duplicate check)
  router.post(
    '/projects/:projectId/credentials/:credentialId/rotate',
    requireUserAuth,
    requireCsrf,
    projectValidationRateLimiter,
    async (req, res, next) => {
      let rawKey: string | null = null;
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;
        const body = rotateCredentialBodySchema.parse(req.body);
        rawKey = body.apiKey;

        // 1. Short Tx #1: Fetch existing credential material
        const existing = await getCredentialSecretMaterial(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
        );
        if (!existing) {
          throw new HttpError(404, 'NOT_FOUND', 'Credential not found.');
        }

        // Verify caller's expectedSecretVersion if provided
        if (
          body.expectedSecretVersion !== undefined &&
          body.expectedSecretVersion !== existing.secretVersion
        ) {
          throw new HttpError(
            409,
            'CONCURRENT_MODIFICATION',
            'Credential was modified concurrently. Please refresh and retry.',
          );
        }

        // 2. Compute fingerprints for new secret
        const fingerprintPairs = computeAllCredentialFingerprints(
          deps.config.fingerprintKeyring,
          projectId,
          existing.providerSlug,
          rawKey,
        ).map((f) => ({
          fingerprintVersion: f.version,
          fingerprint: f.fingerprint,
        }));

        // 3. Short Tx #1 check: duplicate fingerprint across other credentials
        const isDuplicate = await checkFingerprintDuplicate(
          deps.dbConn.db,
          actorUserId,
          projectId,
          existing.providerId,
          fingerprintPairs,
          credentialId,
        );
        if (isDuplicate) {
          throw new HttpError(
            409,
            'DUPLICATE_CREDENTIAL',
            'This API key is already used by another credential in this project.',
          );
        }

        // 4. External HTTP Validation Probe (OUTSIDE DB TX)
        let validationResult: ProviderValidationResult | null = null;
        if (body.validateOnRotate && existing.supportsValidation) {
          const driver = getProviderDriver(existing.providerSlug);
          if (driver && driver.supportsValidation) {
            validationResult = await driver.validateCredential(rawKey);
          }
        }

        // 5. Envelope Encryption
        const encrypted = encryptCredentialSecret({
          plaintext: rawKey,
          projectId,
          credentialId,
          providerSlug: existing.providerSlug,
          keyring: deps.config.kekKeyring,
        });

        const currentFp = fingerprintPairs.find(
          (f) => f.fingerprintVersion === deps.config.fingerprintKeyring.currentVersion,
        ) ?? fingerprintPairs[0]!;

        // 6. Short Tx #2 write (OCC conditional on captured secretVersion)
        const updated = await rotateCredential(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
          {
            keyMask: maskApiKey(rawKey),
            encryptedSecret: encrypted.encryptedSecret,
            wrappedDek: encrypted.wrappedDek,
            keyVersion: encrypted.keyVersion,
            secretFingerprint: currentFp.fingerprint,
            fingerprintVersion: currentFp.fingerprintVersion,
            capturedSecretVersion: existing.secretVersion,
            validationStatus: validationResult ? validationResult.status : 'untested',
            lastValidatedAt: validationResult ? new Date(validationResult.validatedAt) : null,
            lastValidationStartedAt: validationResult ? new Date(validationResult.validatedAt) : null,
            lastValidationError: validationResult ? validationResult.message : null,
            discoveredModels: validationResult?.discoveredModels ?? [],
            fingerprintPairs,
          },
        );

        res.json({
          credential: updated,
          validation: validationResult
            ? {
                validationStatus: validationResult.status,
                discoveredModelCount: validationResult.discoveredModels?.length ?? 0,
                errorMessage: validationResult.message,
              }
            : null,
        });
      } catch (err) {
        if (err instanceof DuplicateCredentialError) {
          next(new HttpError(409, 'DUPLICATE_CREDENTIAL', err.message));
          return;
        }
        if (err instanceof CredentialProjectNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', 'Project not found.'));
          return;
        }
        if (err instanceof ProviderNotFoundError) {
          next(new HttpError(404, 'NOT_FOUND', 'Provider not found.'));
          return;
        }
        next(err);
      } finally {
        rawKey = null;
      }
    },
  );

  // Validate an existing credential against upstream provider (non-blocking probe + conditional CAS)
  router.post(
    '/projects/:projectId/credentials/:credentialId/validate',
    requireUserAuth,
    requireCsrf,
    validateProbeRateLimiter,
    async (req, res, next) => {
      let decryptedKey: string | null = null;
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;

        // 1. Short Tx #1: Read credential and capture tokens
        const credMaterial = await getCredentialSecretMaterial(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
        );
        if (!credMaterial) {
          throw new HttpError(404, 'NOT_FOUND', 'Credential not found.');
        }

        if (!credMaterial.supportsValidation) {
          throw new HttpError(
            400,
            'VALIDATION_NOT_SUPPORTED',
            `Live validation is not supported for provider '${credMaterial.providerSlug}'.`,
          );
        }

        const probeStartedAt = new Date();
        const expectedSecretVersion = credMaterial.secretVersion;
        const expectedFingerprint = credMaterial.secretFingerprint;
        const expectedFingerprintVersion = credMaterial.fingerprintVersion;

        // Decrypt secret in memory
        decryptedKey = decryptCredentialSecret({
          encryptedSecret: credMaterial.encryptedSecret,
          wrappedDek: credMaterial.wrappedDek,
          keyVersion: credMaterial.keyVersion,
          projectId,
          credentialId,
          providerSlug: credMaterial.providerSlug,
          keyring: deps.config.kekKeyring,
        });

        // 2. External HTTP Probe (OUTSIDE DB TX)
        const driver = getProviderDriver(credMaterial.providerSlug);
        if (!driver || !driver.supportsValidation) {
          throw new HttpError(
            400,
            'VALIDATION_NOT_SUPPORTED',
            `Live validation is not supported for provider '${credMaterial.providerSlug}'.`,
          );
        }
        const validationResult = await driver.validateCredential(decryptedKey);

        // Opportunistic multi-version fingerprint calculation for backfill
        const allKeyringFps = computeAllCredentialFingerprints(
          deps.config.fingerprintKeyring,
          projectId,
          credMaterial.providerSlug,
          decryptedKey,
        ).map((f) => ({
          fingerprintVersion: f.version,
          fingerprint: f.fingerprint,
        }));

        // 3. Short Tx #2: Conditional CAS update (never touches status)
        const casResult = await applyValidationCas(deps.dbConn.db, actorUserId, {
          credentialId,
          projectId,
          expectedSecretVersion,
          expectedFingerprint,
          expectedFingerprintVersion,
          probeStartedAt,
          validationStatus: validationResult.status,
          validatedAt: new Date(validationResult.validatedAt),
          validationError: validationResult.message,
          discoveredModels: validationResult.discoveredModels ?? [],
          missingFingerprintPairs: allKeyringFps,
        });

        if (!casResult.ok) {
          if (casResult.reason === 'not_found') {
            throw new HttpError(404, 'NOT_FOUND', 'Credential was deleted during validation.');
          }
          // Stale validation conflict: key was rotated or newer probe completed
          res.status(409).json({
            error: {
              code: 'STALE_VALIDATION_CONFLICT',
              message: 'Validation completed against a stale secret version or newer probe.',
            },
            currentCredential: casResult.currentCredential,
          });
          return;
        }

        res.json({
          credential: casResult.credential,
          validation: {
            validationStatus: validationResult.status,
            discoveredModelCount: validationResult.discoveredModels?.length ?? 0,
            errorMessage: validationResult.message,
          },
        });
      } catch (err) {
        next(err);
      } finally {
        decryptedKey = null;
      }
    },
  );

  // Delete a credential
  router.delete(
    '/projects/:projectId/credentials/:credentialId',
    requireUserAuth,
    requireCsrf,
    async (req, res, next) => {
      try {
        const projectId = uuidParamSchema.parse(req.params.projectId);
        const credentialId = uuidParamSchema.parse(req.params.credentialId);
        const actorUserId = req.authSession!.userId;

        const deleted = await deleteCredential(
          deps.dbConn.db,
          actorUserId,
          projectId,
          credentialId,
        );

        if (!deleted) {
          throw new HttpError(404, 'NOT_FOUND', 'Credential not found.');
        }

        res.json({ success: true, credentialId });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
