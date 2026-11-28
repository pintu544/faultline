// core.js — createTransform transpiled verbatim from pipeline/transform.ts
// (TypeScript compiler output; do not hand-edit. Regenerate with:
//   ./node_modules/.bin/tsc pipeline/transform.ts --module commonjs --target es2022 --outDir pipeline-kafka --skipLibCheck
// then rename transform.js to core.js and re-add this header.)
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scoreCorroboration = scoreCorroboration;
exports.createTransform = createTransform;
function corroboratingSignals(code, latest) {
    if (!latest)
        return [];
    switch (code) {
        case "P0217": return latest.coolant_temp >= 110 ? ["coolant_temp"] : [];
        case "P0524": return latest.oil_pressure <= 15 && latest.rpm >= 1_000 ? ["oil_pressure"] : [];
        case "P0562": return latest.battery_voltage <= 10.5 ? ["battery_voltage"] : [];
        case "P0300": return latest.vibration_rms >= 3.5 ? ["vibration_rms"] : [];
        default: return [];
    }
}
function scoreCorroboration(code, samples) {
    const signals = corroboratingSignals(code, samples.at(-1));
    // Keep the latest sample as the qualification gate. Consistent evidence increases confidence.
    const supporting = samples.filter((sample) => corroboratingSignals(code, sample).length > 0).length;
    return { signals, factor: signals.length ? supporting / samples.length : 0.25 };
}
function createTransform({ fleetWindowMs = 3_600_000, fleetMinimumVins = 3, repeatWindowMs = 600_000 } = {}) {
    const seen = new Set();
    const routedToFleet = new Set();
    const recentByCode = new Map();
    const activeByCode = new Map();
    const latestIncidentByVin = new Map();
    return function transform(row) {
        const log = [];
        const incidents = [];
        const patterns = [];
        const supersedes = [];
        const output = { log, incidents, patterns, supersedes };
        const { event, telemetry } = row;
        const { event_id, vin, code, timestamp, code_severity } = event;
        const base = { event_id, vin, code, timestamp };
        if (seen.has(event_id)) {
            log.push({ ...base, reason: "duplicate delivery", status: "duplicate" });
            return output;
        }
        const now = Date.parse(timestamp);
        const clearedAt = event.cleared_at === null ? null : Date.parse(event.cleared_at);
        if (!Number.isFinite(now) || (clearedAt !== null && (!Number.isFinite(clearedAt) || clearedAt < now))) {
            throw new Error(`Invalid DTC timestamp or cleared_at before timestamp for ${event_id}`);
        }
        seen.add(event_id);
        const latest = telemetry.at(-1);
        const corroboration = scoreCorroboration(code, telemetry);
        const recent = (recentByCode.get(code) ?? []).filter(({ event: previous }) => now - Date.parse(previous.timestamp) <= fleetWindowMs);
        let reason;
        if (row.cleared_during_delay)
            reason = "flapping ≤ 60 s";
        else if (code === "U0100" && latest && latest.battery_voltage <= 12)
            reason = "low-battery noise";
        else if (code_severity <= 1)
            reason = "routine";
        else if (!corroboration.signals.length)
            reason = "unverified";
        const distinctVins = new Set([...recent.map(({ event: previous }) => previous.vin), vin]).size;
        const fleetFactor = 1 + (distinctVins - 1) * 0.25;
        if (reason) {
            if (reason === "unverified") {
                log.push({ ...base, reason, status: "unverified", severity: Math.min(1, code_severity * corroboration.factor * fleetFactor) });
            }
            else {
                log.push({ ...base, reason, status: "suppressed" });
            }
            return output;
        }
        const vinIncidents = latestIncidentByVin.get(vin) ?? new Map();
        const previous = vinIncidents.get(code);
        let incident;
        if (row.window_count > 1 && previous && now - Date.parse(previous.lastSeen) <= repeatWindowMs) {
            previous.lastSeen = timestamp;
            log.push({ ...base, reason: "repeat in 10-min window", status: "suppressed", incident_id: previous.incidentId });
        }
        else {
            incident = {
                incident_id: `incident:${event_id}`, event_id, vins: [vin], code, code_severity,
                severity: code_severity * corroboration.factor * fleetFactor, corroboration,
                fleet_frequency: { distinct_vins: distinctVins, factor: fleetFactor },
                status: "actionable", first_seen: timestamp, last_seen: timestamp,
                window_count: row.window_count, telemetry,
            };
            incidents.push(incident);
            vinIncidents.set(code, { incidentId: incident.incident_id, lastSeen: timestamp });
            latestIncidentByVin.set(vin, vinIncidents);
        }
        const rolling = [...recent, { event, fuelStop: latest?.fuel_stop ?? null, incident }];
        recentByCode.set(code, rolling);
        if (distinctVins < fleetMinimumVins)
            return output;
        let episode = activeByCode.get(code);
        if (!episode || now - Date.parse(episode.windowStart) > fleetWindowMs ||
            !recent.some(({ event: prior }) => episode?.evidence.has(prior.event_id))) {
            episode = {
                evidence: new Map(), members: new Set(),
                windowStart: rolling[0].event.timestamp, windowEnd: timestamp, lastSeen: timestamp,
            };
            activeByCode.set(code, episode);
        }
        episode.lastSeen = timestamp;
        episode.windowEnd = episode.lastSeen;
        for (const record of rolling) {
            const key = record.event.event_id;
            episode.evidence.set(key, record);
            if (record.incident && !routedToFleet.has(key)) {
                episode.members.add(key);
                routedToFleet.add(key);
                supersedes.push({
                    event_id: key, incident_id: record.incident.incident_id,
                    pattern_id: `fleet:${episode.evidence.keys().next().value}`,
                });
            }
        }
        const { evidence, members, windowStart, windowEnd, lastSeen } = episode;
        const records = [...evidence.values()];
        const vins = [...new Set(records.map(({ event }) => event.vin))].sort();
        const first = records[0].event;
        const stops = new Set(records.map((record) => record.fuelStop));
        patterns.push({
            pattern_id: `fleet:${first.event_id}`, code: first.code, status: "systemic",
            vins, event_ids: [...members], evidence_event_ids: [...evidence.keys()],
            window_start: windowStart, window_end: windowEnd, last_seen: lastSeen,
            shared_context: stops.size === 1 ? records[0].fuelStop : null,
            cause_wording: "suspected common cause", action: "quarantine batch and verify",
        });
        return output;
    };
}
