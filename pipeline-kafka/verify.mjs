// verify.mjs — LOCAL ONLY (not shipped to Condense).
// Proves the JS runner + transpiled core reproduce the TS local simulation
// exactly on the deterministic storm fixture.
// Run from the faultline repo root: node pipeline-kafka/verify.mjs
import assert from "node:assert";
import { createRequire } from "node:module";
import { storm } from "../fixtures/storm.ts";
import { simulate } from "../pipeline/simulation.ts";

const require = createRequire(import.meta.url);
const { createRunner } = require("./runner.js");

const fixture = storm();
const reference = simulate(fixture.dtcs, fixture.telemetry);

const runner = createRunner();
const got = {
  "dtc.log": [],
  "incidents.actionable": [],
  "alerts.fleet": [],
  "incidents.superseded": [],
};
// Telemetry first (all), then DTCs in event-time order — same as the replay.
for (const s of fixture.telemetry) runner.onTelemetry(s);
for (const d of fixture.dtcs) {
  const out = runner.onDtc(d);
  got["dtc.log"].push(...out.log);
  got["incidents.actionable"].push(...out.incidents);
  got["alerts.fleet"].push(...out.patterns);
  got["incidents.superseded"].push(...out.supersedes);
}
// alerts.fleet keeps the latest snapshot per pattern_id, like simulation.ts.
const patterns = new Map();
for (const p of got["alerts.fleet"]) patterns.set(p.pattern_id, p);
got["alerts.fleet"] = [...patterns.values()];

for (const topic of Object.keys(reference.topics)) {
  assert.deepStrictEqual(got[topic], reference.topics[topic], `topic ${topic} differs`);
  console.log(`OK ${topic}: ${got[topic].length}`);
}

// Duplicate delivery: same DTC twice -> "duplicate delivery" log row, no new incident.
const dupRunner = createRunner();
for (const s of fixture.telemetry) dupRunner.onTelemetry(s);
const first = dupRunner.onDtc(fixture.dtcs[0]);
const second = dupRunner.onDtc(fixture.dtcs[0]);
assert.strictEqual(second.log.length, 1, "duplicate should log once");
assert.strictEqual(second.log[0].reason, "duplicate delivery");
assert.strictEqual(second.log[0].status, "duplicate");
assert.strictEqual(second.incidents.length, 0, "duplicate must not re-emit an incident");
assert.strictEqual(first.log.length, second.log.length, "duplicate log count mismatch");
console.log("OK duplicate delivery handled");
console.log("VERIFY PASSED — JS runner matches the TS local simulation exactly");
