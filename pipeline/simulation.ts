import definition from "./definition.json" with { type: "json" };
import { transform, type Dtc, type Telemetry, type DelayedDtc } from "./transform.ts";

const mergeMs = definition.stages[0].lookbackSeconds! * 1_000;
const windowMs = definition.stages[2].durationSeconds! * 1_000;
const delayMs = definition.stages[3].seconds! * 1_000;
const time = (record: { timestamp: string }) => Date.parse(record.timestamp);

function unique<T extends { event_id: string }>(records: readonly T[]) {
  const byId = new Map<string, T>();
  for (const record of records) if (!byId.has(record.event_id)) byId.set(record.event_id, record);
  return [...byId.values()];
}

function groupByVin<T>(records: readonly T[], vinFor: (record: T) => string) {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const vin = vinFor(record);
    const group = groups.get(vin) ?? [];
    group.push(record);
    groups.set(vin, group);
  }
  return groups;
}

export function simulate(dtcs: readonly Dtc[], can: readonly Telemetry[]) {
  // Merge retains DTCs with no CAN match for the unverified audit path.
  const canByVin = groupByVin(unique(can).sort((a, b) => time(a) - time(b)), (sample) => sample.vin);
  const merged = unique(dtcs).map((event) => ({
    event,
    telemetry: (canByVin.get(event.vin) ?? []).filter((sample) => {
      const age = time(event) - time(sample);
      return age >= 0 && age <= mergeMs;
    }),
  }));

  const grouped = groupByVin(merged, ({ event }) => event.vin);
  const windowed = [...grouped.values()].flatMap((rows) => {
    const timestampsByCode = new Map<string, number[]>();
    return rows.sort((a, b) => time(a.event) - time(b.event) || a.event.event_id.localeCompare(b.event.event_id)).map((row) => {
      const at = time(row.event);
      const timestamps = (timestampsByCode.get(row.event.code) ?? []).filter((previous) => at - previous <= windowMs);
      timestamps.push(at);
      timestampsByCode.set(row.event.code, timestamps);
      return { ...row, window_count: timestamps.length };
    });
  });

  // The local simulation advances event time through the delay, using the fixture's clear timestamps.
  const delayed: DelayedDtc[] = windowed.map((row) => {
    const clearAfter = row.event.cleared_at === null ? Infinity : Date.parse(row.event.cleared_at) - time(row.event);
    return { ...row, cleared_during_delay: clearAfter >= 0 && clearAfter <= delayMs };
  });

  const config = definition.stages[4];
  const transformed = transform(delayed, {
    fleetWindowMs: config.fleetWindowSeconds! * 1_000,
    fleetMinimumVins: config.fleetMinimumDistinctVins!,
    repeatWindowMs: windowMs,
  });
  const routes = definition.stages[5].routes!;
  return {
    topics: {
      [routes.log]: transformed.log,
      [routes.incidents]: transformed.incidents,
      [routes.patterns]: transformed.patterns,
    },
    alerts: [
      ...transformed.incidents.map(({ incident_id }) => ({ topic: routes.incidents, id: incident_id })),
      ...transformed.patterns.map(({ pattern_id }) => ({ topic: routes.patterns, id: pattern_id })),
    ],
  };
}
