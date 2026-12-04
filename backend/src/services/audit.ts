import type { DbClient } from '../db/pool.js';

export interface AuditInput {
  requestId: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeState?: unknown;
  afterState?: unknown;
}

export async function recordAudit(db: DbClient, input: AuditInput): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (request_id, actor_user_id, actor_role, action, entity_type, entity_id, before_state, after_state)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
    [
      input.requestId,
      input.actorUserId,
      input.actorRole,
      input.action,
      input.entityType,
      input.entityId,
      input.beforeState ? JSON.stringify(input.beforeState) : null,
      input.afterState ? JSON.stringify(input.afterState) : null,
    ]
  );
}
