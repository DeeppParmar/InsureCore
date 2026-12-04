interface MetricsState {
  startedAt: string;
  requestsTotal: number;
  errorsTotal: number;
  byStatus: Record<string, number>;
  avgLatencyMs: number;
  totalLatencyMs: number;
}

const state: MetricsState = {
  startedAt: new Date().toISOString(),
  requestsTotal: 0,
  errorsTotal: 0,
  byStatus: {},
  avgLatencyMs: 0,
  totalLatencyMs: 0,
};

export function recordHttpMetric(statusCode: number, durationMs: number): void {
  state.requestsTotal += 1;
  if (statusCode >= 500) state.errorsTotal += 1;
  const bucket = `${Math.floor(statusCode / 100)}xx`;
  state.byStatus[bucket] = (state.byStatus[bucket] ?? 0) + 1;
  state.totalLatencyMs += durationMs;
  state.avgLatencyMs = Number((state.totalLatencyMs / state.requestsTotal).toFixed(2));
}

export function getMetricsSnapshot(): MetricsState {
  return { ...state, byStatus: { ...state.byStatus } };
}
