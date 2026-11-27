import type { Dtc, Telemetry } from "../pipeline/transform.ts";

export const referenceTime = "2026-11-27T18:30:00.000Z";
export const vins = Array.from({ length: 12 }, (_, index) =>
  "FLT2026SIM" + String(index + 1).padStart(7, "0"),
);

export const expectations = {
  faults: [
    { vin: vins[0], code: "P0217" },
    { vin: vins[1], code: "P0524" },
    { vin: vins[2], code: "P0562" },
  ],
  patterns: [{ code: "P0300", vins: vins.slice(6, 11), fuel_stop: "Depot X" }],
};

function timestamp(seconds: number) {
  return new Date(Date.parse(referenceTime) + seconds * 1000).toISOString();
}

function dtc(vin: string, code: string, severity: number, minute: number, clearAfter?: number): Dtc {
  return {
    event_id: `storm-v1:${vin}:${code}:${minute}`,
    vin, code, code_severity: severity, timestamp: timestamp(minute * 60),
    cleared_at: clearAfter === undefined ? null : timestamp(minute * 60 + clearAfter),
    source: "storm-v1",
  };
}

export function storm() {
  const dtcs: Dtc[] = [];
  const telemetry: Telemetry[] = [];
  for (const [index, vin] of vins.entries()) {
    const faultMinute = index < 6 ? 15 + index : 20 + index - 6;
    for (let minute = 0; minute <= 30; minute++) {
      const drift = Math.max(0, Math.min(6, minute - faultMinute + 6));
      const sample: Telemetry = {
        event_id: `storm-v1:can:${vin}:${minute}`, vin, timestamp: timestamp(minute * 60),
        gps: { lat: Number((12.97 + index / 1000).toFixed(3)), lon: 77.59 },
        coolant_temp: index === 0 || index === 3 ? 92 + drift * 4 : 92,
        oil_pressure: index === 1 || index === 4 ? 42 - drift * 5 : 42,
        rpm: 1800,
        battery_voltage: minute <= 1 ? 11.5 : index === 2 || index === 5 ? (139 - drift * 6) / 10 : 13.9,
        vibration_rms: index >= 6 && index <= 10 ? (10 + drift * 5) / 10 : 1,
        fuel_stop: index >= 6 && index <= 10 ? "Depot X" : null,
      };
      telemetry.push(sample);
      if (minute < 9) {
        if (minute < 2) dtcs.push(dtc(vin, "U0100", 2, minute));
        else if (minute < 5) dtcs.push(dtc(vin, "P0300", 4, minute, 20));
        else dtcs.push(dtc(vin, "P0456", 1, minute));
      }
      const fault = (
        sample.coolant_temp >= 116 ? "P0217" :
        sample.oil_pressure <= 12 ? "P0524" :
        sample.battery_voltage <= 10.3 ? "P0562" :
        sample.vibration_rms >= 4 ? "P0300" : undefined
      );
      if (index === 0 && minute === faultMinute + 1 && fault === "P0217") {
        dtcs.push(dtc(vin, fault, 5, minute));
      }
      if (fault && !dtcs.some((event) => event.vin === vin && event.code === fault && !event.cleared_at)) {
        dtcs.push(dtc(vin, fault, fault === "P0300" ? 4 : 5, minute));
      }
    }
  }
  return {
    dtcs: dtcs.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.event_id.localeCompare(b.event_id)),
    telemetry: telemetry.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.event_id.localeCompare(b.event_id)),
  };
}
