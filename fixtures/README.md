# Storm v1

`storm.ts` is the versioned fixture. It regenerates 120 DTC events and 372 supporting CAN samples across 12 synthetic VINs from the fixed UTC reference of 2026-11-27 18:30. IDs are stable across regeneration. A local refresh replaces the topic snapshots.

The 120 DTCs comprise 12 VINs × 9 startup reports, 6 individual fault reports, 5 fleet-pattern reports, and 1 corroborated repeat of the seeded overheating fault.

Six healthy-to-degraded trajectories cross thresholds on individual vehicles. The first three are the seeded faults tracked by the scorecard; three additional vehicles cross equivalent thresholds later. Five other vehicles develop the same misfire code after a shared fuel stop. Their records belong to one fleet flag, counted separately from the six individual incidents.

Run `npm run generate` to replace the local input snapshots at `.local/topics/{dtc.raw,telemetry.can.raw}.jsonl`. Set `FAULTLINE_TOPICS_DIR` to use a separate directory. Each CAN sample and DTC is independently available for inspection by VIN and timestamp.

The Kafka publisher awaits Pintu's Condense workspace setup. Once topic access and broker settings are confirmed, run `npm run generate -- --condense` with the workspace-provided `CONDENSE_KAFKA_BROKERS` (comma-separated). For SASL, supply `CONDENSE_KAFKA_USERNAME`, `CONDENSE_KAFKA_PASSWORD` and the workspace's `CONDENSE_KAFKA_MECHANISM` (defaults to `scram-sha-512`). TLS is enabled unless `CONDENSE_KAFKA_TLS=false` is set. The live adapter replays records at fixture speed and sends the fixed fixture timestamps. Use a fresh pipeline state for a fresh replay of the same IDs.
