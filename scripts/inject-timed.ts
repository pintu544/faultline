import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Incident, LogEntry, Pattern, Supersede } from "../pipeline/transform.ts";
import { FAULT_PROFILES, inject } from "./inject.ts";
import { readTopic } from "./topics.ts";

const start = performance.now();
const { fault, flap } = await inject();
const profile = FAULT_PROFILES.find(({ code }) => code === fault.code)!;
const deadline = 3_000;
let elapsed = performance.now() - start;

while (elapsed < deadline) {
  const [incidents, log, superseded, patterns] = await Promise.all([
    readTopic<Incident>("incidents.actionable"),
    readTopic<LogEntry>("dtc.log"),
    readTopic<Supersede>("incidents.superseded"),
    readTopic<Pattern>("alerts.fleet"),
  ]);
  elapsed = performance.now() - start;
  const incident = incidents.find(({ event_id }) => event_id === fault.event_id);
  const suppressed = log.find(({ event_id }) => event_id === flap.event_id);
  if (incident && suppressed) {
    // The fault surfaces either as an active incident or absorbed into a
    // fleet pattern (same code, >= 3 VINs, 1 h) — both are a surfacing.
    const absorbed = superseded.find(({ incident_id }) => incident_id === incident.incident_id);
    if (absorbed) {
      assert.ok(patterns.some(({ pattern_id }) => pattern_id === absorbed.pattern_id));
    }
    assert.ok(!incidents.some(({ event_id }) => event_id === flap.event_id));
    assert.equal(suppressed.status, "suppressed");
    assert.equal(suppressed.reason, "flapping ≤ 60 s");
    assert.deepEqual(
      incident.telemetry.map((sample) => sample[profile.signal]),
      profile.values.map((value) => value[profile.signal]),
    );
    break;
  }
  await sleep(50);
  elapsed = performance.now() - start;
}

console.log(`Local simulation topic visibility: ${elapsed.toFixed(1)} ms (limit < 3000 ms)`);
assert.ok(elapsed < deadline, "Injected fault and flap did not both reach their output topics in time.");
console.log(`${fault.code} surfaced for ${fault.vin} | ${flap.code} suppressed as flapping`);
