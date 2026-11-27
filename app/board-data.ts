import type { Incident, LogEntry, Pattern, Supersede } from "../pipeline/transform";
import { expectations } from "../fixtures/storm";
import { readTopic } from "../scripts/topics";
import snapshot from "../data/demo/topics.json";

type OutputTopics = {
  "dtc.log": LogEntry[];
  "incidents.actionable": Incident[];
  "alerts.fleet": Pattern[];
  "incidents.superseded": Supersede[];
};

async function readLocalOutputs(): Promise<OutputTopics> {
  const [log, incidents, patterns, superseded] = await Promise.all([
    readTopic<LogEntry>("dtc.log"),
    readTopic<Incident>("incidents.actionable"),
    readTopic<Pattern>("alerts.fleet"),
    readTopic<Supersede>("incidents.superseded"),
  ]);
  return {
    "dtc.log": log, "incidents.actionable": incidents,
    "alerts.fleet": patterns, "incidents.superseded": superseded,
  };
}

// Swap readLocalOutputs for the Condense consumer after T-1.1, then re-verify T-2.3 timing.
export async function readBoardData() {
  const live = process.env.NODE_ENV === "development";
  const topics = live ? await readLocalOutputs() : snapshot as OutputTopics;
  const {
    "dtc.log": log, "incidents.actionable": emitted,
    "alerts.fleet": patterns, "incidents.superseded": superseded,
  } = topics;
  const absorbed = new Set(superseded.map(({ incident_id }) => incident_id));
  const incidents = emitted.filter(({ incident_id }) => !absorbed.has(incident_id)).reverse();
  const suppressed = log.filter(({ status }) => status !== "duplicate").reverse();
  const eventIds = new Set([...log, ...emitted].map(({ event_id }) => event_id));
  const auditedIds = new Set([
    ...suppressed.map(({ event_id }) => event_id),
    ...incidents.map(({ event_id }) => event_id),
    ...patterns.flatMap(({ event_ids }) => event_ids),
  ]);
  const reasons: Record<string, number> = {};
  for (const { reason } of suppressed) reasons[reason] = (reasons[reason] ?? 0) + 1;

  const surfaced = expectations.faults.filter(({ vin, code }) =>
    [...incidents, ...patterns].some((row) => row.code === code && row.vins.includes(vin)),
  ).length;
  const matchedPatterns = expectations.patterns.filter(({ code, fuel_stop, vins }) =>
    patterns.some((row) => row.code === code && row.shared_context === fuel_stop &&
      row.vins.length === vins.length && vins.every((vin) => row.vins.includes(vin))),
  ).length;

  return {
    live, incidents, patterns, suppressed, reasons,
    rawCount: eventIds.size, auditedCount: auditedIds.size,
    surfaced, seededFaults: expectations.faults.length, missed: expectations.faults.length - surfaced,
    matchedPatterns, seededPatterns: expectations.patterns.length,
  };
}

export type BoardData = Awaited<ReturnType<typeof readBoardData>>;
