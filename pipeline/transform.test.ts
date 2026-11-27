import assert from "node:assert/strict";
import test from "node:test";
import { storm } from "../fixtures/storm.ts";
import { createTransform } from "./transform.ts";
import { simulate } from "./simulation.ts";

test("streaming fleet threshold supersedes earlier incident emissions", () => {
  const { dtcs, telemetry } = storm();
  const handle = createTransform();
  const members = dtcs.filter((event) => event.code === "P0300" && event.cleared_at === null);
  const outputs = members.map((event) => handle({
    event,
    telemetry: telemetry.filter((sample) => sample.vin === event.vin && sample.timestamp === event.timestamp),
    window_count: 1,
    cleared_during_delay: false,
  }));
  for (const output of outputs.slice(0, 2)) {
    assert.equal(output.incidents.length, 1);
    assert.deepEqual(output.supersedes, []);
    assert.deepEqual(output.patterns, []);
  }
  const third = outputs[2];
  assert.equal(third.patterns.length, 1);
  assert.deepEqual(third.supersedes.map(({ incident_id }) => incident_id),
    outputs.slice(0, 3).flatMap(({ incidents }) => incidents.map(({ incident_id }) => incident_id)));
  assert.ok(third.supersedes.every(({ pattern_id }) => pattern_id === third.patterns[0].pattern_id));
  assert.equal(outputs[0].incidents[0].status, "actionable");
  assert.equal(outputs.at(-1)?.patterns[0].window_end, members.at(-1)?.timestamp);
  const { topics } = simulate(dtcs, telemetry);
  const absorbed = new Set(topics["incidents.superseded"].map(({ event_id }) => event_id));
  const finalIncidents = topics["incidents.actionable"].filter(({ event_id }) => !absorbed.has(event_id));
  assert.equal(finalIncidents.length, 6);
  const dispositions = [
    ...topics["dtc.log"].map(({ event_id }) => event_id),
    ...finalIncidents.map(({ event_id }) => event_id),
    ...topics["alerts.fleet"].flatMap(({ event_ids }) => event_ids),
  ];
  assert.equal(dispositions.length, 120);
  assert.deepEqual(new Set(dispositions), new Set(dtcs.map(({ event_id }) => event_id)));
});

test("overlapping fleet evidence starts a new episode beyond one hour", () => {
  const { dtcs, telemetry } = storm();
  const handle = createTransform();
  const members = dtcs.filter((event) => event.code === "P0300" && event.cleared_at === null);
  const timestamps = [0, 30, 59, 89, 119].map((minute) =>
    new Date(Date.parse(members[0].timestamp) + minute * 60_000).toISOString(),
  );
  const windows = members.map((event, index) => handle({
    event: { ...event, timestamp: timestamps[index] },
    telemetry: telemetry.filter((sample) => sample.vin === event.vin && sample.timestamp === event.timestamp)
      .map((sample) => ({ ...sample, timestamp: timestamps[index] })),
    window_count: 1,
    cleared_during_delay: false,
  }).patterns[0]);
  assert.deepEqual(windows.slice(2).map(({ window_start }) => window_start), timestamps.slice(0, 3));
  for (const pattern of windows.slice(2)) {
    assert.ok(Date.parse(pattern.window_end) - Date.parse(pattern.window_start) <= 3_600_000);
  }
});
