import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { recordAudit } from '../../services/audit.js';
import { enqueueNotification } from '../../services/outbox.js';
import { callEligibilityEngine } from '../../services/pythonClient.js';
import { readDocumentBytes, saveDocumentBytes } from '../../services/storage.js';
import { signDocumentToken, verifyDocumentToken } from '../../utils/crypto.js';

export const claimsRouter = Router();

export const VALID_CLAIM_TRANSITIONS: Record<string, string[]> = {
  submitted: ['completeness_check', 'under_review', 'rejected'],
  completeness_check: ['under_review', 'approved', 'rejected'],
  under_review: ['approved', 'rejected'],
  rejected: ['appealed'],
  appealed: ['approved', 'closed'],
  approved: ['settled'],
  settled: [],
  closed: [],
};

const createClaimSchema = z.object({
  policyId: z.string().uuid(),
  claimType: z.string().min(2).max(64),
  incidentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  incidentLocation: z.string().min(2).max(160),
  incidentRef: z.string().min(3).max(64),
  description: z.string().min(10).max(1000),
  claimedAmount: z.coerce.number().positive(),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

claimsRouter.get(
  '/claims',
  requireAuth,
  requireRole('policyholder', 'claims_officer', 'finance_officer', 'administrator'),
  async (req, res, next) => {
    try {
      const user = req.user!;
      let sql = `
        SELECT c.*, p.policy_number, p.coverage_limit, p.deductible_amount,
               pr.code AS product_code, pr.name AS product_name,
               u.full_name AS policyholder_name,
               s.settlement_number, s.status AS settlement_status, s.amount AS settled_amount, s.payment_provider_ref
        FROM claims c
        JOIN policies p ON p.id = c.policy_id
        JOIN products pr ON pr.id = p.product_id
        JOIN users u ON u.id = c.policyholder_id
        LEFT JOIN claim_settlements s ON s.claim_id = c.id
      `;
      const params: unknown[] = [];
      if (user.role === 'policyholder') {
        sql += ' WHERE c.policyholder_id = $1';
        params.push(user.id);
      } else if (user.role === 'finance_officer') {
        sql += " WHERE c.status IN ('approved', 'settled')";
      }
      sql += ' ORDER BY c.created_at DESC LIMIT 100';
      const claimsRes = await query(sql, params);
      res.json({ claims: claimsRes.rows });
    } catch (err) {
      next(err);
    }
  }
);

claimsRouter.get(
  '/claims/:id',
  requireAuth,
  requireRole('policyholder', 'claims_officer', 'finance_officer', 'administrator'),
  async (req, res, next) => {
    try {
      const cRes = await query<Record<string, unknown>>(
        `SELECT c.*, p.policy_number, p.coverage_limit, p.deductible_amount, p.effective_date, p.expiry_date,
                p.status AS policy_status, pr.code AS product_code, pr.name AS product_name,
                pr.covered_perils, pr.exclusions, u.full_name AS policyholder_name
         FROM claims c
         JOIN policies p ON p.id = c.policy_id
         JOIN products pr ON pr.id = p.product_id
         JOIN users u ON u.id = c.policyholder_id
         WHERE c.id = $1`,
        [req.params.id]
      );
      const claim = cRes.rows[0];
      if (!claim) throw new AppError(404, 'CLAIM_NOT_FOUND', 'Claim not found');

      if (req.user!.role === 'policyholder' && claim.policyholder_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only inspect your own claims');
      }

      const [docsRes, assessRes, appealsRes, settleRes] = await Promise.all([
        query('SELECT id, claim_id, file_name, mime_type, file_size_bytes, sha256_checksum, doc_category, verified, created_at FROM claim_documents WHERE claim_id = $1 ORDER BY created_at DESC', [
          claim.id,
        ]),
        query(
          `SELECT a.*, u.full_name AS officer_name FROM claim_assessments a JOIN users u ON u.id = a.officer_id WHERE a.claim_id = $1 ORDER BY a.created_at DESC`,
          [claim.id]
        ),
        query('SELECT * FROM claim_appeals WHERE claim_id = $1 ORDER BY created_at DESC', [claim.id]),
        query('SELECT * FROM claim_settlements WHERE claim_id = $1', [claim.id]),
      ]);

      const exp = Math.floor(Date.now() / 1000) + 900;
      const docsWithSignedUrl = docsRes.rows.map((d) => ({
        ...d,
        downloadPath: `/api/v1/claims/${claim.id}/documents/${d.id}/download?sig=${encodeURIComponent(
          signDocumentToken(String(d.id), req.user!.id, exp)
        )}`,
      }));

      res.json({
        claim,
        documents: docsWithSignedUrl,
        assessments: assessRes.rows,
        appeals: appealsRes.rows,
        settlement: settleRes.rows[0] ?? null,
      });
    } catch (err) {
      next(err);
    }
  }
);

claimsRouter.post('/claims', requireAuth, requireRole('policyholder'), async (req, res, next) => {
  try {
    const input = createClaimSchema.parse(req.body);
    const idempotencyKey =
      input.idempotencyKey || req.header('idempotency-key') || `clm-${req.user!.id}-${input.policyId}-${input.incidentRef}`;

    // Idempotent replay if same key already succeeded
    const existingByKey = await query<Record<string, unknown>>(
      'SELECT * FROM claims WHERE idempotency_key = $1',
      [idempotencyKey]
    );
    if (existingByKey.rows[0]) {
      res.status(200).json({ claim: existingByKey.rows[0], idempotentReplay: true });
      return;
    }

    const created = await withTransaction(async (db) => {
      const pRes = await db.query<Record<string, unknown>>(
        `SELECT p.*, pr.covered_perils, pr.exclusions, u.email AS holder_email
         FROM policies p
         JOIN products pr ON pr.id = p.product_id
         JOIN users u ON u.id = p.policyholder_id
         WHERE p.id = $1 FOR UPDATE`,
        [input.policyId]
      );
      const policy = pRes.rows[0];
      if (!policy) throw new AppError(404, 'POLICY_NOT_FOUND', 'Policy not found');
      if (policy.policyholder_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only file claims against your own policy');
      }

      const effStr = new Date(String(policy.effective_date)).toISOString().slice(0, 10);
      const expStr = new Date(String(policy.expiry_date)).toISOString().slice(0, 10);

      const elig = await callEligibilityEngine({
        policy_status: String(policy.status),
        effective_date: effStr,
        expiry_date: expStr,
        incident_date: input.incidentDate,
        claim_type: input.claimType,
        claimed_amount: input.claimedAmount.toFixed(2),
        coverage_limit: String(policy.coverage_limit),
        deductible_amount: String(policy.deductible_amount),
        covered_perils: (policy.covered_perils as string[]) ?? [],
        exclusions: (policy.exclusions as string[]) ?? [],
        rule_version: String(policy.rule_version),
      });

      const claimNumber = `CLM-2026-${crypto.randomInt(2000, 9999)}`;
      const ins = await db.query<Record<string, unknown>>(
        `INSERT INTO claims (
           claim_number, policy_id, policyholder_id, claim_type, incident_date, incident_location,
           incident_ref, description, claimed_amount, calculated_payable_cap, status,
           completeness_passed, eligibility_passed, eligibility_reasons, rule_version, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'submitted', FALSE, $11, $12::jsonb, $13, $14)
         RETURNING *`,
        [
          claimNumber,
          policy.id,
          req.user!.id,
          input.claimType,
          input.incidentDate,
          input.incidentLocation,
          input.incidentRef,
          input.description,
          input.claimedAmount.toFixed(2),
          elig.payable_cap,
          elig.eligible,
          JSON.stringify(elig.reasons),
          elig.rule_version,
          idempotencyKey,
        ]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'claim.submitted',
        entityType: 'claim',
        entityId: String(ins.rows[0].id),
        afterState: {
          claimNumber,
          eligible: elig.eligible,
          payableCap: elig.payable_cap,
        },
      });

      await enqueueNotification(db, {
        eventType: 'claim.submitted',
        recipientEmail: String(policy.holder_email),
        channel: 'email',
        payload: { claimNumber, eligible: elig.eligible, payableCap: elig.payable_cap },
        idempotencyKey: `claim-submitted-${ins.rows[0].id}`,
      });

      return { claim: ins.rows[0], eligibility: elig };
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

claimsRouter.post(
  '/claims/:id/documents',
  requireAuth,
  requireRole('policyholder', 'claims_officer'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          fileName: z.string().min(3).max(160),
          mimeType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'text/plain']).default('application/pdf'),
          docCategory: z.enum(['police_report', 'photo', 'invoice', 'medical', 'identity']),
          contentBase64: z.string().min(4).max(2_000_000),
        })
        .parse(req.body);

      const doc = await withTransaction(async (db) => {
        const cRes = await db.query<Record<string, unknown>>('SELECT * FROM claims WHERE id = $1 FOR UPDATE', [req.params.id]);
        const claim = cRes.rows[0];
        if (!claim) throw new AppError(404, 'CLAIM_NOT_FOUND', 'Claim not found');
        if (req.user!.role === 'policyholder' && claim.policyholder_id !== req.user!.id) {
          throw new AppError(403, 'FORBIDDEN', 'You can only upload evidence for your own claims');
        }

        const bytes = Buffer.from(body.contentBase64, 'base64');
        if (bytes.length === 0) throw new AppError(400, 'EMPTY_DOCUMENT', 'Document content is empty');
        const saved = saveDocumentBytes(String(claim.id), body.fileName, bytes);

        const ins = await db.query<Record<string, unknown>>(
          `INSERT INTO claim_documents (claim_id, uploaded_by, file_name, mime_type, file_size_bytes, sha256_checksum, storage_key, doc_category, verified)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
           RETURNING *`,
          [claim.id, req.user!.id, saved.safeName, body.mimeType, bytes.length, saved.checksum, saved.storageKey, body.docCategory]
        );

        if (claim.status === 'submitted') {
          await db.query(
            `UPDATE claims SET status = 'completeness_check', completeness_passed = TRUE, version = version + 1, updated_at = NOW() WHERE id = $1`,
            [claim.id]
          );
        } else {
          await db.query(`UPDATE claims SET completeness_passed = TRUE, updated_at = NOW() WHERE id = $1`, [claim.id]);
        }

        await recordAudit(db, {
          requestId: req.requestId,
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'claim.evidence_uploaded',
          entityType: 'claim_document',
          entityId: String(ins.rows[0].id),
          afterState: { claimId: claim.id, fileName: saved.safeName, category: body.docCategory },
        });

        return ins.rows[0];
      });

      res.status(201).json({ document: doc });
    } catch (err) {
      next(err);
    }
  }
);

claimsRouter.get('/claims/:claimId/documents/:docId/download', requireAuth, async (req, res, next) => {
  try {
    // Strictly restrict document access: ONLY owning policyholder, claims_officer, or administrator
    if (!['policyholder', 'claims_officer', 'administrator'].includes(req.user!.role)) {
      throw new AppError(403, 'DOCUMENT_ACCESS_DENIED', 'Your role is not authorized to view claim evidence documents');
    }

    const docRes = await query<Record<string, unknown>>(
      `SELECT d.*, c.policyholder_id FROM claim_documents d JOIN claims c ON c.id = d.claim_id WHERE d.id = $1 AND d.claim_id = $2`,
      [req.params.docId, req.params.claimId]
    );
    const doc = docRes.rows[0];
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Evidence document not found');

    if (req.user!.role === 'policyholder' && doc.policyholder_id !== req.user!.id) {
      throw new AppError(403, 'DOCUMENT_ACCESS_DENIED', 'Cannot access evidence belonging to another policyholder');
    }

    const sig = req.query.sig ? String(req.query.sig) : '';
    if (sig && !verifyDocumentToken(String(doc.id), req.user!.id, sig)) {
      throw new AppError(403, 'INVALID_DOCUMENT_SIGNATURE', 'Signed document link expired or invalid');
    }

    const bytes = readDocumentBytes(String(doc.storage_key), String(doc.file_name));
    res.setHeader('content-type', String(doc.mime_type));
    res.setHeader('content-disposition', `inline; filename="${String(doc.file_name)}"`);
    res.send(bytes);
  } catch (err) {
    next(err);
  }
});

claimsRouter.post('/claims/:id/assign', requireAuth, requireRole('claims_officer'), async (req, res, next) => {
  try {
    const updated = await withTransaction(async (db) => {
      const cRes = await db.query<Record<string, unknown>>('SELECT * FROM claims WHERE id = $1 FOR UPDATE', [req.params.id]);
      const claim = cRes.rows[0];
      if (!claim) throw new AppError(404, 'CLAIM_NOT_FOUND', 'Claim not found');

      if (!['submitted', 'completeness_check'].includes(String(claim.status))) {
        throw new AppError(409, 'INVALID_TRANSITION', `Claim in status '${claim.status}' cannot be moved to under_review`);
      }

      const docs = await db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM claim_documents WHERE claim_id = $1', [claim.id]);
      const hasEvidence = Number(docs.rows[0]?.cnt ?? 0) > 0;
      if (!hasEvidence) {
        throw new AppError(422, 'MISSING_EVIDENCE', 'At least one supporting evidence document is required before review assignment');
      }

      const up = await db.query<Record<string, unknown>>(
        `UPDATE claims
         SET assigned_officer_id = $1, completeness_passed = TRUE, status = 'under_review', version = version + 1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [req.user!.id, claim.id]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'claim.assigned_for_review',
        entityType: 'claim',
        entityId: String(claim.id),
        beforeState: { status: claim.status },
        afterState: { status: 'under_review', assignedOfficerId: req.user!.id },
      });

      return up.rows[0];
    });

    res.json({ claim: updated });
  } catch (err) {
    next(err);
  }
});

claimsRouter.post('/claims/:id/assess', requireAuth, requireRole('claims_officer'), async (req, res, next) => {
  try {
    const body = z
      .object({
        decision: z.enum(['approve', 'reject', 'request_info']),
        approvedAmount: z.coerce.number().min(0).optional(),
        rationale: z.string().min(5).max(800),
        expectedVersion: z.coerce.number().int().positive().optional(),
        forceOutage: z.boolean().optional(),
      })
      .parse(req.body);

    const outcome = await withTransaction(async (db) => {
      const cRes = await db.query<Record<string, unknown>>(
        `SELECT c.*, p.status AS policy_status, p.effective_date, p.expiry_date, p.coverage_limit, p.deductible_amount,
                pr.covered_perils, pr.exclusions, u.email AS holder_email
         FROM claims c
         JOIN policies p ON p.id = c.policy_id
         JOIN products pr ON pr.id = p.product_id
         JOIN users u ON u.id = c.policyholder_id
         WHERE c.id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const claim = cRes.rows[0];
      if (!claim) throw new AppError(404, 'CLAIM_NOT_FOUND', 'Claim not found');

      if (body.expectedVersion !== undefined && Number(claim.version) !== body.expectedVersion) {
        throw new AppError(409, 'OPTIMISTIC_LOCK_CONFLICT', 'Claim was updated concurrently; refresh before deciding');
      }

      // Prevent duplicate approval or re-adjudicating an already finalized claim
      if (['approved', 'settled', 'closed'].includes(String(claim.status))) {
        throw new AppError(409, 'CLAIM_ALREADY_DECIDED', `Claim is already '${claim.status}' and cannot be approved or modified again`);
      }

      const docs = await db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM claim_documents WHERE claim_id = $1', [claim.id]);
      const completenessOk = Number(docs.rows[0]?.cnt ?? 0) > 0;

      const elig = await callEligibilityEngine({
        policy_status: String(claim.policy_status),
        effective_date: new Date(String(claim.effective_date)).toISOString().slice(0, 10),
        expiry_date: new Date(String(claim.expiry_date)).toISOString().slice(0, 10),
        incident_date: new Date(String(claim.incident_date)).toISOString().slice(0, 10),
        claim_type: String(claim.claim_type),
        claimed_amount: String(claim.claimed_amount),
        coverage_limit: String(claim.coverage_limit),
        deductible_amount: String(claim.deductible_amount),
        covered_perils: (claim.covered_perils as string[]) ?? [],
        exclusions: (claim.exclusions as string[]) ?? [],
        rule_version: String(claim.rule_version),
      });

      let nextStatus = String(claim.status);
      let finalAmount = 0;

      if (body.decision === 'approve') {
        if (!completenessOk) {
          throw new AppError(422, 'MISSING_EVIDENCE', 'Cannot approve a claim without supporting evidence documents');
        }
        if (!elig.eligible) {
          throw new AppError(422, 'INELIGIBLE_CLAIM', `Claim failed eligibility verification: ${elig.reasons.join('; ')}`);
        }
        const payableCap = Number(elig.payable_cap);
        finalAmount = body.approvedAmount ?? payableCap;
        if (finalAmount <= 0 || finalAmount > payableCap) {
          throw new AppError(
            422,
            'AMOUNT_EXCEEDS_PAYABLE_CAP',
            `Approved amount ($${finalAmount.toFixed(2)}) must be > $0 and <= payable cap ($${payableCap.toFixed(2)})`
          );
        }
        nextStatus = 'approved';
      } else if (body.decision === 'reject') {
        nextStatus = 'rejected';
        finalAmount = 0;
      } else {
        nextStatus = 'completeness_check';
        finalAmount = 0;
      }

      const allowed = VALID_CLAIM_TRANSITIONS[String(claim.status)] ?? [];
      if (nextStatus !== claim.status && !allowed.includes(nextStatus)) {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition claim from '${claim.status}' to '${nextStatus}'`);
      }

      await db.query(
        `INSERT INTO claim_assessments (claim_id, officer_id, completeness_ok, eligibility_ok, recommended_amount, decision, rationale, rule_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [claim.id, req.user!.id, completenessOk, elig.eligible, finalAmount.toFixed(2), body.decision, body.rationale, elig.rule_version]
      );

      const up = await db.query<Record<string, unknown>>(
        `UPDATE claims
         SET assigned_officer_id = $1,
             completeness_passed = $2,
             eligibility_passed = $3,
             eligibility_reasons = $4::jsonb,
             calculated_payable_cap = $5,
             approved_amount = $6,
             status = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $8
         RETURNING *`,
        [
          req.user!.id,
          completenessOk,
          elig.eligible,
          JSON.stringify(elig.reasons),
          elig.payable_cap,
          body.decision === 'request_info' ? null : finalAmount.toFixed(2),
          nextStatus,
          claim.id,
        ]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `claim.assessment_${body.decision}`,
        entityType: 'claim',
        entityId: String(claim.id),
        beforeState: { status: claim.status, version: claim.version },
        afterState: { status: nextStatus, approvedAmount: finalAmount.toFixed(2), rationale: body.rationale },
      });

      await enqueueNotification(db, {
        eventType: `claim.${nextStatus}`,
        recipientEmail: String(claim.holder_email),
        channel: 'email',
        payload: { claimNumber: claim.claim_number, status: nextStatus, approvedAmount: finalAmount.toFixed(2) },
        idempotencyKey: `claim-assess-${claim.id}-v${Number(claim.version) + 1}`,
        forceFail: body.forceOutage,
      });

      return up.rows[0];
    });

    res.json({ claim: outcome });
  } catch (err) {
    next(err);
  }
});

claimsRouter.post('/claims/:id/appeal', requireAuth, requireRole('policyholder'), async (req, res, next) => {
  try {
    const body = z
      .object({
        reason: z.string().min(5).max(500),
        additionalNotes: z.string().max(800).optional(),
      })
      .parse(req.body);

    const appeal = await withTransaction(async (db) => {
      const cRes = await db.query<Record<string, unknown>>('SELECT * FROM claims WHERE id = $1 FOR UPDATE', [req.params.id]);
      const claim = cRes.rows[0];
      if (!claim) throw new AppError(404, 'CLAIM_NOT_FOUND', 'Claim not found');
      if (claim.policyholder_id !== req.user!.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only appeal your own claims');
      }
      if (claim.status !== 'rejected') {
        throw new AppError(409, 'INVALID_APPEAL_STATE', 'Only rejected claims can be appealed');
      }

      const appealNumber = `APL-2026-${crypto.randomInt(2000, 9999)}`;
      const ins = await db.query<Record<string, unknown>>(
        `INSERT INTO claim_appeals (appeal_number, claim_id, policyholder_id, reason, additional_notes)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [appealNumber, claim.id, req.user!.id, body.reason, body.additionalNotes ?? null]
      );

      await db.query(`UPDATE claims SET status = 'appealed', version = version + 1, updated_at = NOW() WHERE id = $1`, [claim.id]);

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'claim.appealed',
        entityType: 'claim_appeal',
        entityId: String(ins.rows[0].id),
        afterState: { appealNumber, claimId: claim.id },
      });

      return ins.rows[0];
    });

    res.status(201).json({ appeal });
  } catch (err) {
    next(err);
  }
});

claimsRouter.post('/appeals/:id/decision', requireAuth, requireRole('claims_officer'), async (req, res, next) => {
  try {
    const body = z
      .object({
        decision: z.enum(['upheld_rejection', 'overturned_approved']),
        notes: z.string().min(5).max(500),
        revisedAmount: z.coerce.number().positive().optional(),
      })
      .parse(req.body);

    const updated = await withTransaction(async (db) => {
      const aRes = await db.query<Record<string, unknown>>('SELECT * FROM claim_appeals WHERE id = $1 FOR UPDATE', [req.params.id]);
      const appeal = aRes.rows[0];
      if (!appeal) throw new AppError(404, 'APPEAL_NOT_FOUND', 'Appeal not found');
      if (appeal.decision !== 'pending') {
        throw new AppError(409, 'APPEAL_DECIDED', 'Appeal has already been decided');
      }

      const cRes = await db.query<Record<string, unknown>>('SELECT * FROM claims WHERE id = $1 FOR UPDATE', [appeal.claim_id]);
      const claim = cRes.rows[0];
      if (!claim || claim.status !== 'appealed') {
        throw new AppError(409, 'INVALID_CLAIM_STATE', 'Associated claim is not in appealed status');
      }

      let nextClaimStatus = 'closed';
      let finalAmt = 0;

      if (body.decision === 'overturned_approved') {
        if (!claim.eligibility_passed) {
          throw new AppError(422, 'INELIGIBLE_CLAIM', 'Cannot overturn rejection on a claim that failed policy eligibility');
        }
        const cap = Number(claim.calculated_payable_cap);
        finalAmt = body.revisedAmount ?? cap;
        if (finalAmt <= 0 || finalAmt > cap) {
          throw new AppError(422, 'AMOUNT_EXCEEDS_PAYABLE_CAP', `Revised amount exceeds payable cap $${cap.toFixed(2)}`);
        }
        nextClaimStatus = 'approved';
      }

      const upAppeal = await db.query<Record<string, unknown>>(
        `UPDATE claim_appeals SET decision = $1, reviewed_by = $2, decision_notes = $3, revised_amount = $4, decided_at = NOW() WHERE id = $5 RETURNING *`,
        [body.decision, req.user!.id, body.notes, body.decision === 'overturned_approved' ? finalAmt.toFixed(2) : null, appeal.id]
      );

      await db.query(
        `UPDATE claims SET status = $1, approved_amount = $2, version = version + 1, updated_at = NOW() WHERE id = $3`,
        [nextClaimStatus, body.decision === 'overturned_approved' ? finalAmt.toFixed(2) : claim.approved_amount, claim.id]
      );

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `appeal.${body.decision}`,
        entityType: 'claim_appeal',
        entityId: String(appeal.id),
        afterState: { decision: body.decision, nextClaimStatus, revisedAmount: finalAmt },
      });

      return upAppeal.rows[0];
    });

    res.json({ appeal: updated });
  } catch (err) {
    next(err);
  }
});

claimsRouter.post('/claims/:id/settle', requireAuth, requireRole('finance_officer'), async (req, res, next) => {
  try {
    const body = z
      .object({
        payoutAccountMasked: z.string().min(4).max(32).default('ACH-****-9412'),
        idempotencyKey: z.string().min(4).max(128).optional(),
      })
      .parse(req.body ?? {});

    const idempotencyKey = body.idempotencyKey || req.header('idempotency-key') || `settle-${req.params.id}`;

    const settlement = await withTransaction(async (db) => {
      const existingByKey = await db.query<Record<string, unknown>>(
        'SELECT * FROM claim_settlements WHERE idempotency_key = $1',
        [idempotencyKey]
      );
      if (existingByKey.rows[0]) {
        return { row: existingByKey.rows[0], replayed: true };
      }

      const cRes = await db.query<Record<string, unknown>>(
        `SELECT c.*, u.full_name AS holder_name, u.email AS holder_email
         FROM claims c JOIN users u ON u.id = c.policyholder_id
         WHERE c.id = $1 FOR UPDATE`,
        [req.params.id]
      );
      const claim = cRes.rows[0];
      if (!claim) throw new AppError(404, 'CLAIM_NOT_FOUND', 'Claim not found');

      if (claim.status === 'settled') {
        throw new AppError(409, 'CLAIM_ALREADY_SETTLED', 'This claim has already been paid and settled; duplicate payout blocked');
      }
      if (claim.status !== 'approved') {
        throw new AppError(409, 'CLAIM_NOT_APPROVED', `Only approved claims can be settled (current status: '${claim.status}')`);
      }

      const payoutAmount = Number(claim.approved_amount ?? 0);
      if (payoutAmount <= 0 || payoutAmount > Number(claim.calculated_payable_cap)) {
        throw new AppError(422, 'INVALID_PAYOUT_AMOUNT', 'Approved payout amount fails payable cap validation');
      }

      const settlementNumber = `STL-2026-${crypto.randomInt(2000, 9999)}`;
      const providerRef = `PAYOUT-SBX-${crypto.randomInt(10000, 99999)}`;

      const ins = await db.query<Record<string, unknown>>(
        `INSERT INTO claim_settlements (
           settlement_number, claim_id, approved_by_finance_id, payee_name,
           payout_account_masked, amount, idempotency_key, payment_provider_ref, status, paid_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'paid', NOW())
         RETURNING *`,
        [
          settlementNumber,
          claim.id,
          req.user!.id,
          claim.holder_name,
          body.payoutAccountMasked,
          payoutAmount.toFixed(2),
          idempotencyKey,
          providerRef,
        ]
      );

      await db.query(`UPDATE claims SET status = 'settled', version = version + 1, updated_at = NOW() WHERE id = $1`, [
        claim.id,
      ]);

      await recordAudit(db, {
        requestId: req.requestId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: 'settlement.paid',
        entityType: 'claim_settlement',
        entityId: String(ins.rows[0].id),
        beforeState: { claimStatus: 'approved' },
        afterState: {
          claimStatus: 'settled',
          settlementNumber,
          amount: payoutAmount.toFixed(2),
          providerRef,
        },
      });

      await enqueueNotification(db, {
        eventType: 'settlement.paid',
        recipientEmail: String(claim.holder_email),
        channel: 'email',
        payload: { claimNumber: claim.claim_number, settlementNumber, amount: payoutAmount.toFixed(2), providerRef },
        idempotencyKey: `settlement-paid-${claim.id}`,
      });

      return { row: ins.rows[0], replayed: false };
    });

    res.status(settlement.replayed ? 200 : 201).json({
      settlement: settlement.row,
      idempotentReplay: settlement.replayed,
    });
  } catch (err) {
    next(err);
  }
});
