import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signHmacHex(payload: string | Buffer, secret: string = env.webhookSecret): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyHmacSignature(
  payload: string | Buffer,
  signatureHeader: string | undefined,
  secret: string = env.webhookSecret
): boolean {
  if (!signatureHeader) return false;
  const clean = signatureHeader.startsWith('sha256=') ? signatureHeader.slice(7) : signatureHeader;
  const expected = signHmacHex(payload, secret);
  const a = Buffer.from(clean, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signDocumentToken(documentId: string, userId: string, expiresAtEpochSec: number): string {
  const data = `${documentId}:${userId}:${expiresAtEpochSec}`;
  const sig = signHmacHex(data, env.docSigningSecret);
  return `${expiresAtEpochSec}.${sig}`;
}

export function verifyDocumentToken(documentId: string, userId: string, token: string): boolean {
  const dotIdx = token.indexOf('.');
  if (dotIdx === -1) return false;
  const expStr = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return false;
  const expectedSig = signHmacHex(`${documentId}:${userId}:${exp}`, env.docSigningSecret);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
