import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { Incident, LogEntry, Supersede } from "../pipeline/transform.ts";
import { inject } from "./inject.ts";
import { readTopic } from "./topics.ts";

const start = performance.now();
const { fault, flap } = await inject();
const deadline = 3_000;
let elapsed = performance.now() - start;

while (elapsed < deadline) {
  const [incidents, log, superseded] = await Promise.all([
    readTopic<Incident>("incidents.actionable"),
    readTopic<LogEntry>("dtc.log"),
    readTopic<Supersede>("incidents.superseded"),
  ]);
  elapsed = performance.now() - start;
  const incident = incidents.find(({ event_id }) => event_id === fault.event_id);
  const suppressed = log.find(({ event_id }) => event_id === flap.event_id);
  if (incident && suppressed) {
    assert.ok(!superseded.some(({ incident_id }) => incident_id === incident.incident_id));
    assert.ok(!incidents.some(({ event_id }) => event_id === flap.event_id));
    assert.equal(suppressed.status, "suppressed");
    assert.equal(suppressed.reason, "flapping ≤ 60 s");
    assert.deepEqual(incident.telemetry.map(({ coolant_temp }) => coolant_temp), [94, 103, 111, 119]);
    break;
  }
  await sleep(50);
  elapsed = performance.now() - start;
}

console.log(`Local simulation topic visibility: ${elapsed.toFixed(1)} ms (limit < 3000 ms)`);
assert.ok(elapsed < deadline, "Injected fault and flap did not both reach their output topics in time.");
console.log(`${fault.code} active for ${fault.vin} | ${flap.code} suppressed as flapping`);
