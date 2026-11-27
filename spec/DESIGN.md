# DESIGN — FaultLine (Configure 2026)

> Architecture and contracts. Written after SPEC.md is stable. Grill locked 27 Nov 2026 ~20:43 IST.

## Architecture
Three layers, intelligence in the middle:

1. **Generator (local, Node/TypeScript)** — produces synthetic DTC codes + CAN telemetry (coolant temp, oil pressure, RPM, battery voltage, vibration) + GPS, tagged VIN/timestamp, and publishes to Condense input topics. The demo storm (120 events) is one deterministic fixture run; faults emerge from deteriorating telemetry over minutes, never from a UI toggle.
2. **Condense pipeline (the product)** — `dtc.raw` + `telemetry.can.raw` → Merge (join each code to live telemetry by VIN + time window) → Group By VIN → Window (10-min code frequency) → Delay (suppress codes clearing within 60 s) → custom TypeScript transform (severity = code severity × telemetry corroboration × fleet frequency; same code on ≥ 3 VINs within 1 h → systemic flag) → Split (routine → `dtc.log`; actionable → `incidents.actionable`; systemic → `alerts.fleet`) → Alert on each incident + on the systemic flag.
3. **Next.js app (thin consumer)** — reads the Condense output topics and renders: triage board (raw count → 6 incidents), incident detail (severity breakdown + raw CAN trace), suppressed-list audit view (every dropped code + reason), systemic incident view ("suspected common cause" + quarantine-and-verify action). No detection logic lives in the app. Deployed on Vercel.

Data flow in one line: generator → Condense topics → in-pipeline transforms → output topics → Next.js board → operator.

## Data Model
- **DTC event**: `event_id` (stable, dedupe key), `vin`, `code` (e.g. P0300), `code_severity` (1–5), `timestamp`, `cleared_at` (null if still active), `source` (generator fixture id).
- **Telemetry sample**: `vin`, `timestamp`, `gps` (lat/lon), `coolant_temp`, `oil_pressure`, `rpm`, `battery_voltage`, `vibration_rms`.
- **Incident**: `incident_id`, `vin(s)`, `code`, `severity` (computed), `corroboration` (which telemetry signals agree), `fleet_frequency`, `status` (actionable | systemic | unverified), `first_seen`, `last_seen`.
- **Systemic pattern**: `pattern_id`, `code`, `vins[]` (≥ 3), `window_start`, `window_end`, `shared_context` (e.g. same fuel stop), `cause_wording` ("suspected common cause"), `action` ("quarantine batch and verify").
- **Suppressed entry**: `event_id`, `code`, `vin`, `reason` (flapping < 60 s | low-battery noise | routine), `timestamp`.
- Fixtures: versioned files in `fixtures/` with a documented contract (fixed reference time, stable IDs, refresh never duplicates). Demo storm fixture: 120 events, 12 vehicles, 3 seeded real faults, 1 systemic pattern (5 vehicles, same code, same fuel stop).

## API Contracts
No public REST API. Internal contracts:
- **Condense topics**: `dtc.raw`, `telemetry.can.raw` (in); `dtc.log`, `incidents.actionable`, `alerts.fleet` (out). Event payloads are JSON matching the data model above.
- **App data source**: the app consumes the three output topics (mechanism settled in T-1.1 first-hour check — starter-kit topic access + consumer pattern). If live consumption is not possible in the window, the app replays a recorded pipeline run from fixtures and the video discloses it as a replay.
- **Scorecard harness**: a script counts raw events in, incidents out, suppressed with reasons, seeded faults surfaced vs missed, and prints the scorecard (120 → 6, 3/3, 1/1, 0 missed). It is the verification tool for Slice 1 and the rehearsal gate for Slice 3.

## Key Decisions
- Decision: Condense pipeline does all detection; Next.js is a thin consumer. — Rationale: the 30% Condense weight rewards in-pipeline intelligence; a Node-side detector would score as a topic in / topic out. (Rejected: detection in the Next.js app.)
- Decision: TypeScript custom transform in the Condense IDE. — Rationale: Pintu's stack, first-class in Condense, keeps severity + systemic logic in one auditable place. (Rejected: Python/Go transform — unfamiliar, no gain.)
- Decision: Deterministic synthetic generator + versioned fixtures, no database. — Rationale: event rules require synthetic data; a fixed fixture makes the 120 → 6 claim recountable; no persistence to build or break in 48 h. (Rejected: random live generator — unreproducible scorecard.)
- Decision: Vercel for the demo app. — Rationale: fastest verified deploy path from this VM (vc wrapper, self-healing); live link needed for the submission. (Rejected: Azure — slower for a thin Next.js consumer; preference is Azure-first but this is a thin consumer, and the spec stack chose Vercel per the ADC precedent.)
- Decision: Codex CLI builds slice by slice; adversarial QA subagent per slice; Pintu confirms each slice. — Rationale: ADC proved the loop (Slice 1–3, QA cycles C1–C4). (Rejected: single big build — no verification checkpoints in a 48 h window.)
- Decision: Systemic threshold ≥ 3 VINs within 1 h. — Rationale: 2 vehicles is coincidence; 3+ with shared context is a pattern judges can follow. (Rejected: ≥ 2 — too noisy.)

- Decision: Emit qualifying per-VIN incidents immediately at the transform. At the three-VIN threshold, emit the fleet alert and append supersede events on `incidents.superseded` linking absorbed incident and source IDs to the fleet pattern ID. Retain incident history and count absorbed DTCs under the fleet flag in final dispositions. FR-9 timing through the live Delay and Alert stages awaits workspace validation.
- `evidence_event_ids` is authoritative for pattern membership; `event_ids` lists only newly absorbed incidents per pattern (no double-counting across rollover episodes); the scorecard asserts per-pattern `event_ids` coverage across the episode chain.

## Slice 2 — local-simulation adapter (status, 28 Nov 2026)
- T-1.1 (Condense workspace setup) is still open, so the Slice 2 board is built against the Slice 1 local-simulation adapter: `app/board-data.ts` reads the JSONL output topics from `.local/topics` in development and the committed recording `data/demo/topics.json` in production, labelled honestly ("Live — local pipeline simulation" / "Recorded pipeline run — local simulation").
- The live-Condense consumer is a swap-in at the `readLocalOutputs` seam in `app/board-data.ts` once T-1.1 lands; T-2.3 live timing is re-verified at that point through the live Delay and Alert stages. No detection logic moves into the app.
- Dev note (verified 28 Nov): open the board at `http://localhost:3000`, not `http://127.0.0.1:3000` — Next.js dev blocks cross-origin dev resources from 127.0.0.1, which silently prevents client hydration, so the 750 ms live poll never refreshes.

## Risks
Slice 1: Merge semantics remain unresolved pending Pintu’s workspace setup. If Merge cannot join DTC and telemetry by VIN and time window, perform the join inside the custom TypeScript transform.
1. **Condense learning curve eats the 48 h (platform new to Pintu).** De-risk: first-hour check T-1.1 verifies Merge join + Delay semantics in the starter kit before anything is built on them; first pipeline running by Sat 08:00 IST or scope shrinks to one topic + one transform + one alert (GRILL Q7).
2. **Fixtures look scripted (faults visibly injected by a toggle).** De-risk: faults emerge from deteriorating telemetry over minutes in the generator; the video never shows an inject button; the scorecard harness recounts from the stream, not from a fixture label.
3. **App cannot consume Condense output topics live in the window.** De-risk: T-1.1 settles the consumer mechanism in hour 1; fallback is a recorded pipeline run replayed from fixtures, disclosed as a replay in the video — never presented as live.
