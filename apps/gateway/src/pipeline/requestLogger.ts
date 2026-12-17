import {
  recordGatewayRequest,
  type DatabaseConnection,
  type RecordGatewayRequestInput,
} from '@nova/database';
import type { Logger } from '@nova/observability';

export async function safeRecordGatewayRequest(
  dbConn: DatabaseConnection,
  logger: Logger,
  input: RecordGatewayRequestInput,
): Promise<void> {
  try {
    const normalizedInput: RecordGatewayRequestInput =
      input.keyId === 'playground-session' ? { ...input, keyId: null } : input;
    await recordGatewayRequest(dbConn.db, normalizedInput);
  } catch (err: unknown) {
    logger.warn(
      {
        requestId: input.requestId,
        err: err instanceof Error ? err.message : String(err),
      },
      'Failed to persist gateway request record',
    );
  }
}
