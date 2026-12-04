const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';
const isVercel = Boolean(process.env.VERCEL);

function requireSecret(name: string, fallback: string): string {
  const val = process.env[name]?.trim();
  if (val && val.length >= 16) return val;
  if (isProd && !isVercel && Boolean(process.env.DATABASE_URL?.trim()) && process.env.ALLOW_DEV_FALLBACK !== 'true') {
    throw new Error(`Missing required secret environment variable: ${name}`);
  }
  return fallback;
}

export const env = {
  nodeEnv,
  isProd,
  isVercel,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL?.trim() || '',
  redisUrl: process.env.REDIS_URL?.trim() || '',
  jwtSecret: requireSecret('JWT_SECRET', 'dev-insurecore-jwt-secret-change-in-production-32chars'),
  jwtRefreshSecret: requireSecret('JWT_REFRESH_SECRET', 'dev-insurecore-refresh-secret-change-in-production-32chars'),
  webhookSecret: requireSecret('WEBHOOK_SECRET', 'dev-insurecore-webhook-hmac-secret-32chars'),
  docSigningSecret: requireSecret('DOCUMENT_SIGNING_SECRET', 'dev-insurecore-doc-signing-secret-32chars'),
  pyServiceUrl:
    process.env.PY_SERVICE_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}/api/py` : 'http://127.0.0.1:8000'),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  uploadDir: process.env.UPLOAD_DIR?.trim() || (isVercel ? '/tmp/insurecore-uploads' : './uploads'),
  simulateOutboxOutage: process.env.OUTBOX_SIMULATE_OUTAGE === 'true',
};
