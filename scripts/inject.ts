import { randomUUID } from "node:crypto";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { simulate } from "../pipeline/simulation.ts";
import type { Dtc, Telemetry } from "../pipeline/transform.ts";
import { readTopic, writeTopic } from "./topics.ts";

export async function inject() {
  const lockPath = join(process.env.FAULTLINE_TOPICS_DIR ?? ".local/topics", ".inject.lock");
  const lock = await open(lockPath, "wx");
  try {
    const [dtcs, telemetry] = await Promise.all([
      readTopic<Dtc>("dtc.raw"), readTopic<Telemetry>("telemetry.can.raw"),
    ]);
    const vin = `FLT${randomUUID().replaceAll("-", "").slice(0, 14).toUpperCase()}`;
    const latest = dtcs.reduce((last, row) => Math.max(last, Date.parse(row.cleared_at ?? row.timestamp)), Date.now());
    const faultTime = latest + 5_000;
    const at = (offset: number) => new Date(faultTime + offset).toISOString();
    const sampleValues = [94, 103, 111, 119];
    const samples: Telemetry[] = sampleValues.map((coolant_temp, index) => ({
      event_id: `inject:${vin}:can:${index}`, vin, timestamp: at((index - sampleValues.length) * 1_000),
      gps: { lat: 12.97, lon: 77.59 }, coolant_temp, oil_pressure: 35,
      rpm: 1_800, battery_voltage: 13.9, vibration_rms: 1.2, fuel_stop: null,
    }));
    const fault: Dtc = {
      event_id: `inject:${vin}:P0217`, vin, code: "P0217", code_severity: 5,
      timestamp: at(0), cleared_at: null, source: "faultline-local-injection",
    };
    const flap: Dtc = {
      ...fault, event_id: `inject:${vin}:U0100`, code: "U0100", code_severity: 3,
      timestamp: at(1_000), cleared_at: at(21_000),
    };

    telemetry.push(...samples);
    dtcs.push(fault, flap);
    await writeTopic("telemetry.can.raw", telemetry);
    await writeTopic("dtc.raw", dtcs);

    const { topics } = simulate(dtcs, telemetry);
    await writeTopic("dtc.log", topics["dtc.log"]);
    await writeTopic("alerts.fleet", topics["alerts.fleet"]);
    await writeTopic("incidents.superseded", topics["incidents.superseded"]);
    await writeTopic("incidents.actionable", topics["incidents.actionable"]);
    return { fault, flap };
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { fault, flap } = await inject();
  console.log(`Injected ${fault.vin}: ${fault.code} with rising coolant temperature, ${flap.code} clearing after 20 s (event time).`);
}
