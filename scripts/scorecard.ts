import { isDeepStrictEqual } from "node:util";
import definition from "../pipeline/definition.json" with { type: "json" };
import { expectations } from "../fixtures/storm.ts";
import { scoreCorroboration, type Dtc, type Incident, type LogEntry, type Pattern, type Supersede, type Telemetry } from "../pipeline/transform.ts";
import { readTopic } from "./topics.ts";

async function requireTopic<T>(topic: string) {
  try {
    return await readTopic<T>(topic);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    console.error(`FaultLine scorecard · LOCAL SIMULATION: Missing topic ${topic}. Run npm run generate && npm run simulate first.`);
    process.exit(1);
  }
}

const time = (row: { timestamp: string }) => Date.parse(row.timestamp);
const lookbackMs = definition.stages[0].lookbackSeconds! * 1000;
const repeatWindowMs = definition.stages[2].durationSeconds! * 1000;
const delayMs = definition.stages[3].seconds! * 1000;
const fleetWindowMs = definition.stages[4].fleetWindowSeconds! * 1000;
const fleetMinimumVins = definition.stages[4].fleetMinimumDistinctVins!;
const raw = await requireTopic<Dtc>("dtc.raw");
const rawCan = await requireTopic<Telemetry>("telemetry.can.raw");
const canById = new Map<string, Telemetry>();
for (const sample of rawCan) if (!canById.has(sample.event_id)) canById.set(sample.event_id, sample);
const can = [...canById.values()].sort((a, b) => time(a) - time(b));
const log = await requireTopic<LogEntry>("dtc.log");
const emitted = await requireTopic<Incident>("incidents.actionable");
const patterns = await requireTopic<Pattern>("alerts.fleet");

const supersedes = await requireTopic<Supersede>("incidents.superseded");
const absorbed = new Set(supersedes.map(({ incident_id }) => incident_id));
const incidents = emitted.filter(({ incident_id }) => !absorbed.has(incident_id));
const invalidSupersedes = supersedes.filter((row) =>
  !emitted.some((incident) => incident.incident_id === row.incident_id && incident.event_id === row.event_id) ||
  !patterns.some((pattern) => pattern.pattern_id === row.pattern_id && pattern.event_ids.includes(row.event_id)),
).length + supersedes.length - absorbed.size;

const rawById = new Map<string, Dtc>();
const expectedDuplicates = new Map<string, number>();
for (const event of raw) {
  const { event_id } = event;
  if (rawById.has(event_id)) expectedDuplicates.set(event_id, (expectedDuplicates.get(event_id) ?? 0) + 1);
  else rawById.set(event_id, event);
}
const dispositionLog = log.filter(({ status }) => status !== "duplicate");
const duplicateAudit = log.filter(({ status }) => status === "duplicate");
for (const { event_id } of duplicateAudit) {
  expectedDuplicates.set(event_id, (expectedDuplicates.get(event_id) ?? 0) - 1);
}
const invalidDuplicateAudit = [...expectedDuplicates.values()].some((count) => count !== 0);
const rawIds = new Set(rawById.keys());
const dispositions = [
  ...dispositionLog.map(({ event_id }) => event_id),
  ...incidents.map(({ event_id }) => event_id),
  ...patterns.flatMap(({ event_ids }) => event_ids),
];
const dispositionIds = new Set(dispositions);
const missing = [...rawIds].filter((id) => !dispositionIds.has(id));
const unknown = [...dispositionIds].filter((id) => !rawIds.has(id));
const duplicateDispositions = dispositions.length - dispositionIds.size;

function matchesSource(id: string, vin: string, code: string) {
  const source = rawById.get(id);
  return source?.vin === vin && source.code === code;
}

const invalidLog = log.filter((row) => !matchesSource(row.event_id, row.vin, row.code));
const invalidIncidents = emitted.filter((row) =>
  row.vins.length !== 1 || !matchesSource(row.event_id, row.vins[0], row.code),
);
function traceFor(source: Dtc) {
  return can.filter((sample) => sample.vin === source.vin &&
    time(source) - time(sample) >= 0 && time(source) - time(sample) <= lookbackMs);
}

function precedes(prior: Dtc, source: Dtc, windowMs: number) {
  const age = time(source) - time(prior);
  return age >= 0 && age <= windowMs && (age > 0 || prior.event_id.localeCompare(source.event_id) <= 0);
}

const invalidScores = emitted.filter((row) => {
  const source = rawById.get(row.event_id);
  if (!source) return true;
  const trace = traceFor(source);
  const corroboration = scoreCorroboration(source.code, trace);
  const sameCode = [...rawById.values()].filter(({ code }) => code === source.code);
  const windowCount = sameCode.filter((prior) =>
    prior.vin === source.vin && precedes(prior, source, repeatWindowMs),
  ).length;
  const distinctVins = new Set(sameCode.filter((prior) =>
    precedes(prior, source, fleetWindowMs) && prior.code_severity > 1 &&
    (prior.cleared_at === null || Date.parse(prior.cleared_at) - time(prior) > delayMs) &&
    scoreCorroboration(prior.code, traceFor(prior)).signals.length > 0,
  ).map(({ vin }) => vin)).size;
  const fleetFactor = 1 + (distinctVins - 1) * 0.25;
  return !Number.isFinite(row.severity) || row.severity <= 0 || row.code_severity !== source.code_severity ||
    !corroboration.signals.length || !isDeepStrictEqual(row.corroboration, corroboration) ||
    !isDeepStrictEqual(row.telemetry, trace) || row.window_count !== windowCount || windowCount < 1 ||
    distinctVins < 1 || row.fleet_frequency?.distinct_vins !== distinctVins || row.fleet_frequency.factor !== fleetFactor ||
    row.severity !== source.code_severity * corroboration.factor * fleetFactor;
});
const invalidWindows = patterns.filter((row) => {
  const start = Date.parse(row.window_start);
  const end = Date.parse(row.window_end);
  const memberTimes = row.evidence_event_ids.map((id) => Date.parse(rawById.get(id)?.timestamp ?? ""));
  return row.vins.length < fleetMinimumVins || !Number.isFinite(start) || !Number.isFinite(end) ||
    start > end || end - start > fleetWindowMs || end !== Date.parse(row.last_seen) ||
    !memberTimes.length || memberTimes.some((timestamp) => !Number.isFinite(timestamp) || timestamp < start || timestamp > end);
});
const invalidPatterns = patterns.filter((row) => {
  const sourceVins = new Set(row.evidence_event_ids.map((id) => rawById.get(id)?.vin));
  return row.evidence_event_ids.some((id) => rawById.get(id)?.code !== row.code) ||
    sourceVins.size !== row.vins.length || row.vins.some((vin) => !sourceVins.has(vin));
});

const emittedEventIds = new Set(emitted.map(({ event_id }) => event_id));
const previouslyCovered = new Set<string>();
const episodes = [...patterns].sort((a, b) => Date.parse(a.window_start) - Date.parse(b.window_start));
const invalidCoverage = episodes.filter((pattern) => {
  const expected = new Set(pattern.evidence_event_ids.filter((id) =>
    emittedEventIds.has(id) && !previouslyCovered.has(id),
  ));
  for (const id of expected) previouslyCovered.add(id);
  const actual = new Set(pattern.event_ids);
  const missing = [...expected].filter((id) => !actual.has(id));
  const unexpected = [...actual].filter((id) => !expected.has(id));
  const duplicates = pattern.event_ids.length - actual.size;
  if (!missing.length && !unexpected.length && !duplicates) return false;
  console.error(`Invalid fleet event_ids coverage for ${pattern.pattern_id}: missing [${missing.join(", ")}], unexpected [${unexpected.join(", ")}], ${duplicates} duplicates`);
  return true;
});
const invalidAttributions = Number(invalidDuplicateAudit) + invalidSupersedes + invalidLog.length +
  invalidIncidents.length + invalidPatterns.length + invalidCoverage.length;

const missedFaults = expectations.faults.filter(({ vin, code }) =>
  !incidents.some((incident) =>
    incident.code === code && incident.vins.includes(vin) && matchesSource(incident.event_id, vin, code),
  ) &&
  !patterns.some((pattern) =>
    pattern.code === code && pattern.vins.includes(vin) &&
    pattern.evidence_event_ids.some((id) => matchesSource(id, vin, code)),
  ),
);
const surfaced = expectations.faults.length - missedFaults.length;
const matchedPatterns = expectations.patterns.filter((expected) => patterns.some((pattern) =>
  pattern.code === expected.code &&
  pattern.shared_context === expected.fuel_stop &&
  new Set(pattern.vins).size === expected.vins.length &&
  expected.vins.every((vin) =>
    pattern.vins.includes(vin) &&
    pattern.evidence_event_ids.some((id) => matchesSource(id, vin, expected.code)),
  ),
));
const countsByReason = new Map<string, number>();
for (const { reason } of dispositionLog) countsByReason.set(reason, (countsByReason.get(reason) ?? 0) + 1);

console.log("FaultLine scorecard · LOCAL SIMULATION");
console.log(`Raw unique DTCs → actionable incidents: ${rawIds.size} → ${incidents.length}`);
const reduction = rawIds.size ? ((1 - incidents.length / rawIds.size) * 100).toFixed(1) + "%" : "n/a";
console.log(`Reduction in individual incident count: ${reduction}`);
console.log(`Fleet flags: ${patterns.length} (${patterns.flatMap(({ event_ids }) => event_ids).length} source DTCs)`);
console.log(`Suppressed or held: ${dispositionLog.length}`);
for (const [reason, count] of [...countsByReason].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`  ${reason}: ${count}`);
}
console.log(`Seeded faults surfaced: ${surfaced}/${expectations.faults.length}`);
console.log(`Seeded faults missed: ${missedFaults.length}`);
for (const { vin, code } of missedFaults) console.log(`  MISSED ${vin} ${code}`);
console.log(`Seeded systemic patterns found: ${matchedPatterns.length}/${expectations.patterns.length}`);
console.log(`Audit: ${dispositionIds.size - unknown.length}/${rawIds.size} unique source IDs accounted for, ${missing.length} missing, ${unknown.length} unknown, ${duplicateDispositions} duplicate dispositions, ${invalidAttributions} invalid source attributions`);
if (raw.length !== rawIds.size) console.log(`Duplicate raw deliveries audited: ${duplicateAudit.length}/${raw.length - rawIds.size}`);
if (missing.length) console.log(`Missing IDs: ${missing.join(", ")}`);
if (unknown.length) console.log(`Unknown IDs: ${unknown.join(", ")}`);

for (const { incident_id } of invalidScores) console.error(`Invalid incident scoring: ${incident_id}`);
for (const { pattern_id } of invalidWindows) console.error(`Invalid fleet window: ${pattern_id}`);

if (
  invalidScores.length || invalidWindows.length ||
  rawIds.size !== 120 || incidents.length !== 6 || missedFaults.length ||
  matchedPatterns.length !== expectations.patterns.length || patterns.length !== expectations.patterns.length ||
  missing.length || unknown.length || duplicateDispositions || invalidAttributions
) process.exitCode = 1;
