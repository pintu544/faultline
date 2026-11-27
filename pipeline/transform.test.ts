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
  const episodes = windows.slice(2);
  assert.deepEqual(episodes.map(({ window_start }) => window_start), timestamps.slice(0, 3));
  const ids = members.map(({ event_id }) => event_id);
  assert.deepEqual(episodes.map(({ evidence_event_ids }) => evidence_event_ids),
    [ids.slice(0, 3), ids.slice(1, 4), ids.slice(2, 5)]);
  assert.deepEqual(episodes.map(({ event_ids }) => event_ids),
    [ids.slice(0, 3), ids.slice(3, 4), ids.slice(4, 5)]);
  for (const pattern of episodes) {
    assert.equal(pattern.vins.length, 3);
    assert.ok(Date.parse(pattern.window_end) - Date.parse(pattern.window_start) <= 3_600_000);
  }
});

function faultExample() {
  const { dtcs, telemetry } = storm();
  const fault = dtcs.find(({ code }) => code === "P0217")!;
  const sample = telemetry.find(({ vin, timestamp }) => vin === fault.vin && timestamp === fault.timestamp)!;
  return { fault, sample };
}

test("a corroborated repeat extends the incident and retains its own audit row", () => {
  const { fault, sample } = faultExample();
  const repeat = (minutes: number) => ({
    ...fault,
    event_id: `repeat:${minutes}`,
    timestamp: new Date(Date.parse(fault.timestamp) + minutes * 60_000).toISOString(),
  });
  const second = repeat(8);
  const third = repeat(16);
  const { topics } = simulate([fault, second, third], [sample, { ...sample, event_id: "can:8", timestamp: second.timestamp }]);
  const [incident] = topics["incidents.actionable"];
  assert.equal(topics["incidents.actionable"].length, 1);
  assert.deepEqual(topics["dtc.log"].map((row) => row.reason),
    ["repeat in 10-min window", "repeat in 10-min window"]);
  assert.ok(topics["dtc.log"].every((row) => row.status === "suppressed" && row.incident_id === incident.incident_id));
});

test("Delay suppresses a clear at 60 seconds and surfaces one at 61 seconds", () => {
  const { fault, sample } = faultExample();
  const run = (seconds: number) => simulate([{
    ...fault,
    cleared_at: new Date(Date.parse(fault.timestamp) + seconds * 1000).toISOString(),
  }], [sample]);
  const flapping = run(60);
  assert.equal(flapping.topics["dtc.log"][0].reason, "flapping ≤ 60 s");
  assert.deepEqual(flapping.alerts, []);
  const actionable = run(61);
  assert.equal(actionable.topics["incidents.actionable"].length, 1);
  assert.equal(actionable.alerts.length, 1);
});

test("zero telemetry caps severity and leaves the DTC unverified without alerts", () => {
  const { fault } = faultExample();
  const { topics, alerts } = simulate([fault], []);
  const [entry] = topics["dtc.log"];
  assert.equal(entry.status, "unverified");
  assert.equal(entry.severity, 1);
  assert.deepEqual(topics["incidents.actionable"], []);
  assert.deepEqual(topics["alerts.fleet"], []);
  assert.deepEqual(alerts, []);
});

test("duplicate delivery is audited without changing incidence, counts or alerts", () => {
  const { fault, sample } = faultExample();
  const { topics, alerts } = simulate([fault, { ...fault }], [sample]);
  assert.equal(topics["incidents.actionable"].length, 1);
  assert.equal(topics["incidents.actionable"][0].window_count, 1);
  assert.equal(alerts.length, 1);
  assert.deepEqual(topics["dtc.log"], [{
    event_id: fault.event_id, vin: fault.vin, code: fault.code, timestamp: fault.timestamp,
    reason: "duplicate delivery", status: "duplicate",
  }]);
});

test("a clear timestamp before the DTC is rejected", () => {
  const { fault, sample } = faultExample();
  const cleared_at = new Date(Date.parse(fault.timestamp) - 1000).toISOString();
  assert.throws(() => simulate([{ ...fault, cleared_at }], [sample]), /cleared_at before timestamp/);
});

test("severity combines code severity, corroboration fraction, and fleet frequency", () => {
  const { fault, sample } = faultExample();
  const earlier = {
    ...sample, event_id: "earlier", timestamp: new Date(Date.parse(sample.timestamp) - 60_000).toISOString(),
    coolant_temp: 92,
  };
  const second = { ...fault, event_id: "z-second-vin", vin: "second" };
  const { topics } = simulate([fault, second], [sample, { ...sample, event_id: "second-hot", vin: "second" },
    { ...earlier, event_id: "second-healthy", vin: "second" }]);
  const incident = topics["incidents.actionable"].find(({ event_id }) => event_id === second.event_id)!;
  assert.deepEqual(incident.corroboration, { factor: 0.5, signals: ["coolant_temp"] });
  assert.equal(incident.fleet_frequency.factor, 1.25);
  assert.equal(incident.severity, second.code_severity * 0.5 * 1.25);
});

test("shared fleet context follows the member telemetry", () => {
  const { dtcs, telemetry } = storm();
  const { topics } = simulate(dtcs, telemetry.map((sample) => ({
    ...sample,
    fuel_stop: sample.fuel_stop === "Depot X" ? "Depot Y" : sample.fuel_stop,
  })));
  assert.equal(topics["alerts.fleet"][0].shared_context, "Depot Y");
  const member = topics["alerts.fleet"][0].vins[0];
  const mixed = simulate(dtcs, telemetry.map((sample) =>
    sample.vin === member ? { ...sample, fuel_stop: null } : sample,
  ));
  assert.equal(mixed.topics["alerts.fleet"][0].shared_context, null);
});
