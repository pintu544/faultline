# FaultLine on Kafka (Condense v1.0.8)

Live transform for the Configure 2026 Kafka sandbox, replacing the NATS
transport (v1.0.5/v1.0.6, Error) after the hello-world discriminator proved
the platform itself runs containers fine.

## Files

- `core.js` — `createTransform` transpiled verbatim from
  `pipeline/transform.ts` (tsc `--module commonjs --target es2022`).
  Do not hand-edit; regenerate from the TS source.
- `runner.js` — live Merge / Window / Delay stages around the core,
  mirroring `pipeline/simulation.ts`. The 60 s Delay is evaluated from the
  DTC's own `cleared_at` field, exactly like the simulation — no wall-clock
  hold, so a fast replay is equivalent to a real-time one.
- `index.js` — kafkajs consumer + producer. Consumes the two input topics,
  produces the four output topics.
- `replay.js` — publishes `stream.jsonl` to the input topics.
- `stream.jsonl` — the deterministic storm fixture (372 telemetry, then
  120 DTCs), telemetry-first so every DTC's CAN join is already buffered.
- `verify.mjs` — LOCAL ONLY. Proves the JS runner reproduces the TS
  simulation exactly on the fixture. Run from the repo root:
  `node pipeline-kafka/verify.mjs`

## Broker (Kafka sandbox console, Monitoring > Connection details)

- Bootstrap: `20.219.168.118:9093,20.219.168.118:9094`
- Security protocol: `SASL_PLAINTEXT`, mechanism `SCRAM-SHA-512`
- Username: `tech-bro` (same as the sandbox login; the SASL password is a
  different credential — read it from the console, never store it here)

## Topics (all prefixed `tech-bro_`, per the sandbox ACLs)

Inputs: `tech-bro_dtc.raw`, `tech-bro_telemetry.can.raw`
Outputs: `tech-bro_dtc.log`, `tech-bro_incidents.actionable`,
`tech-bro_alerts.fleet`, `tech-bro_incidents.superseded`

## Deploy env vars (Condense)

```
KAFKA_BROKERS=20.219.168.118:9093,20.219.168.118:9094
KAFKA_USERNAME=tech-bro
KAFKA_SASL_PASSWORD=<from the Kafka console — never in code/chat>
KAFKA_MECHANISM=scram-sha-512
KAFKA_SSL=false
KAFKA_CLIENT_ID=faultline
KAFKA_GROUP_ID=faultline-transform
```

## Expected replay result (storm fixture)

- `tech-bro_dtc.log` 109, `tech-bro_incidents.actionable` 11,
  `tech-bro_alerts.fleet` 1, `tech-bro_incidents.superseded` 5.
- 11 incidents emitted, 5 absorbed by the fleet pattern = 6 net actionable,
  matching the local scorecard (120 → 6, 95.0%).

## Verification (28 Nov 2026)

`verify.mjs` PASSED: JS runner output deep-equals the TS simulation on all
four topics; duplicate delivery produces one "duplicate delivery" log row
and no second incident. `node --check` clean on all files; the
no-password guard throws `Set KAFKA_SASL_PASSWORD.`

Tarball for the Condense IDE:
`faultline-kafka-v1.0.8.tar.gz` (remote-storage link expires 30 Nov ~23:00 IST).
