// runner.js — live Merge / Window / Delay stages around the pure transform.
//
// Mirrors pipeline/simulation.ts exactly, but streaming: telemetry is buffered
// per VIN as it arrives, and each DTC is evaluated the moment it arrives.
// The 60 s Delay is evaluated from the DTC's own cleared_at field, identical
// to the local simulation — no wall-clock hold is needed, because clears are
// carried on the event itself. Window counts and fleet windows use event time,
// so a fast replay is equivalent to a real-time one.
const { createTransform } = require("./core.js");

const MERGE_MS = 600_000; // Merge lookback: past-or-simultaneous CAN within 10 min
const WINDOW_MS = 600_000; // rolling window: distinct event_id by code per VIN
const DELAY_MS = 60_000; // Delay: clears 0..60 s after the DTC count as flapping
const FLEET_WINDOW_MS = 3_600_000;
const FLEET_MIN_VINS = 3;

function createRunner() {
  const transform = createTransform({
    fleetWindowMs: FLEET_WINDOW_MS,
    fleetMinimumVins: FLEET_MIN_VINS,
    repeatWindowMs: WINDOW_MS,
  });
  const canByVin = new Map(); // vin -> Telemetry[] (arrival order)
  const seenCan = new Set(); // telemetry event_id, dedup like simulation unique()
  const seenWindow = new Map(); // dtc event_id -> window_count from first delivery
  const timestampsByCode = new Map(); // vin -> Map(code -> number[] event-ms)
  const seenPatterns = new Set(); // pattern_id already alerted on

  function onTelemetry(sample) {
    if (!sample || seenCan.has(sample.event_id)) return;
    seenCan.add(sample.event_id);
    const list = canByVin.get(sample.vin) ?? [];
    list.push(sample);
    canByVin.set(sample.vin, list);
  }

  function onDtc(event) {
    const at = Date.parse(event.timestamp);
    let windowCount;
    if (seenWindow.has(event.event_id)) {
      // Duplicate delivery: same window count as the first delivery.
      windowCount = seenWindow.get(event.event_id);
    } else {
      const byCode = timestampsByCode.get(event.vin) ?? new Map();
      const list = (byCode.get(event.code) ?? []).filter((t) => at - t <= WINDOW_MS);
      list.push(at);
      byCode.set(event.code, list);
      timestampsByCode.set(event.vin, byCode);
      windowCount = list.length;
      seenWindow.set(event.event_id, windowCount);
    }
    // Merge: past-or-simultaneous CAN samples for this VIN within 10 min.
    const buffered = canByVin.get(event.vin) ?? [];
    const telemetry = buffered.filter((s) => {
      const age = at - Date.parse(s.timestamp);
      return age >= 0 && age <= MERGE_MS;
    });
    // Prune samples no future DTC can join (older than 10 min before this DTC).
    canByVin.set(
      event.vin,
      buffered.filter((s) => Date.parse(s.timestamp) >= at - MERGE_MS),
    );
    const clearAfter =
      event.cleared_at === null ? Infinity : Date.parse(event.cleared_at) - at;
    const row = {
      event,
      telemetry,
      window_count: windowCount,
      cleared_during_delay: clearAfter >= 0 && clearAfter <= DELAY_MS,
    };
    const out = transform(row);
    const firstPatterns = out.patterns.filter((p) => !seenPatterns.has(p.pattern_id));
    for (const p of firstPatterns) seenPatterns.add(p.pattern_id);
    return { ...out, firstPatterns };
  }

  return { onTelemetry, onDtc };
}

module.exports = { createRunner };
