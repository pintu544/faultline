import { randomUUID } from "node:crypto";
import { open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { simulate } from "../pipeline/simulation.ts";
import type { Dtc, Telemetry } from "../pipeline/transform.ts";
import { readTopic, writeTopic } from "./topics.ts";

// One distinct physical fault per inject, each with its own deteriorating
// telemetry the transform corroborates — so repeated live injections never
// cluster into a spurious fleet pattern (same code, >= 3 VINs, 1 h).
const BASE_SAMPLE = {
  gps: { lat: 12.97, lon: 77.59 }, coolant_temp: 96, oil_pressure: 35,
  rpm: 1_800, battery_voltage: 13.9, vibration_rms: 1.2, fuel_stop: null,
} as const;
export const FAULT_PROFILES = [
  { code: "P0217", label: "rising coolant temperature", signal: "coolant_temp" as const,
    values: [94, 103, 111, 119].map((coolant_temp) => ({ ...BASE_SAMPLE, coolant_temp })) },
  { code: "P0524", label: "falling oil pressure", signal: "oil_pressure" as const,
    values: [28, 20, 14, 11].map((oil_pressure) => ({ ...BASE_SAMPLE, oil_pressure })) },
  { code: "P0562", label: "falling battery voltage", signal: "battery_voltage" as const,
    values: [12.8, 11.6, 10.4, 9.8].map((battery_voltage) => ({ ...BASE_SAMPLE, battery_voltage })) },
] as const;
const FAULT_CODES = FAULT_PROFILES.map(({ code }) => code);

export async function inject() {
  const topicsDir = process.env.FAULTLINE_TOPICS_DIR ?? ".local/topics";
  const lockPath = join(topicsDir, ".inject.lock");
  // A lock older than 60 s is stale (an inject takes < 1 s; a killed run
  // would otherwise brick every future inject until someone deletes it).
  try {
    const info = await stat(lockPath);
    if (Date.now() - info.mtimeMs > 60_000) await rm(lockPath, { force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let lock;
  try {
    lock = await open(lockPath, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(
        `FaultLine inject: another injection is in progress (lock ${lockPath}). ` +
          `If no injection is running, remove it: rm ${lockPath}`,
      );
    }
    throw error;
  }
  try {
    const [dtcs, telemetry] = await Promise.all([
      readTopic<Dtc>("dtc.raw"), readTopic<Telemetry>("telemetry.can.raw"),
    ]);
    const faultCode = FAULT_CODES[
      dtcs.filter(({ event_id, code }) => event_id.startsWith("inject:") && (FAULT_CODES as readonly string[]).includes(code)).length % FAULT_CODES.length
    ];
    const profile = FAULT_PROFILES.find(({ code }) => code === faultCode)!;
    const vin = `FLT${randomUUID().replaceAll("-", "").slice(0, 14).toUpperCase()}`;
    const latest = dtcs.reduce((last, row) => Math.max(last, Date.parse(row.cleared_at ?? row.timestamp)), Date.now());
    const faultTime = latest + 5_000;
    const at = (offset: number) => new Date(faultTime + offset).toISOString();
    const samples: Telemetry[] = profile.values.map((value, index) => ({
      event_id: `inject:${vin}:can:${index}`, vin, timestamp: at((index - profile.values.length) * 1_000),
      ...value,
    }));
    const fault: Dtc = {
      event_id: `inject:${vin}:${faultCode}`, vin, code: faultCode, code_severity: 5,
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
  const profile = FAULT_PROFILES.find(({ code }) => code === fault.code)!;
  console.log(`Injected ${fault.vin}: ${fault.code} with ${profile.label}, ${flap.code} clearing after 20 s (event time).`);
}
