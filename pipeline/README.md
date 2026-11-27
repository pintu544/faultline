# FaultLine pipeline

From the repository root, run `npm run generate && npm run simulate && npm run scorecard` to reproduce the **LOCAL SIMULATION** and recount the persisted JSONL topics. The scorecard reconciles final dispositions by source ID.

[definition.json](definition.json) describes the Condense stages. [transform.ts](transform.ts) exports the dependency-free `createTransform` factory. Create one handler for the fleet and feed it one post-Delay record at a time in DTC event-time order. Each record carries the DTC, time-ordered CAN samples, rolling same-code count for its VIN, and the Delay decision. Workspace setup remains with Pintu and will validate the live stage adapter, ordering, state scope and notification timing.

A qualifying DTC emits immediately on `incidents.actionable`. When three corroborated VINs qualify within one hour, the handler emits a fleet alert on `alerts.fleet` and records on `incidents.superseded` linking the absorbed incident IDs and source IDs to the pattern ID. Consumers retain the original incident records and apply the supersede events to their active view. Later evidence can update the fleet record by pattern ID. The Alert stage notifies on initial pattern emission. The simulator retains incident emissions and supersede events and persists the latest snapshot per fleet pattern. The scorecard counts absorbed DTCs under the fleet flag.

Merge retains unmatched DTCs and joins past or simultaneous CAN samples within 10 minutes. Window counts reports of the same code within 10 minutes for each VIN. Delay audits clears occurring from 0 through 60 seconds after the DTC. Reports without corroboration are logged as unverified with severity capped at 1. A corroborated repeat advances the repeat window and is logged with its source ID.

Individual severity equals code severity multiplied by telemetry corroboration and fleet frequency. The fleet factor starts at 1 and adds 0.25 per additional corroborated VIN for the code in the trailing hour. The fleet record carries the evidence IDs separately from the absorbed incident source IDs. Corroborated repeats contribute evidence and retain their audit disposition.
