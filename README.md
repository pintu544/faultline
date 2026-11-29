# FaultLine

Fleet triage, not a firehose. A fleet throws hundreds of fault codes a day at
its operators — most of them noise. FaultLine collapses the storm into the
incidents that matter, and flags the one pattern that matters most: the same
code on several vehicles pointing at a shared cause.

Built for **Configure 2026** (Condense × Bosch MPS), team **Tech Bro** (solo),
Team ID `CFG-NZ5M`.

- **Live demo:** https://faultline-six-virid.vercel.app
- **Demo video:** 123s (2:03), 1920×1080 — `faultline-demo.mp4` in the
  submission package (`~/workspace/faultline-video/`); YouTube link added
  after Pintu uploads it (see `faultline-video/UPLOAD.md`)
- **Repo:** https://github.com/pintu544/faultline

## The problem

Operators drown in the DTC firehose: most codes are noise (flapping, low
battery, routine), a few are real faults, and the pattern that matters — the
same code on several vehicles pointing at a shared cause — is invisible until
vehicles start failing. Alert fatigue means real faults get ignored.

## The pipeline

![FaultLine architecture](docs/architecture.svg)

Synthetic DTC codes + CAN telemetry enter through Condense topics, are joined
by VIN + time window (Merge), grouped by VIN, counted in 10-minute windows,
held 60 seconds (Delay — codes that clear in that time are suppressed, never
incidents), then scored by a custom TypeScript transform:

```
severity = code severity × telemetry corroboration × fleet frequency
```

The same code on **≥ 3 VINs within 1 hour** raises a systemic flag, naming
the shared cause as **"suspected"** with a **"quarantine batch and verify"**
action. Output splits into three topics — routine to `dtc.log`, actionable to
`incidents.actionable`, systemic to `alerts.fleet` — with an Alert on each
incident and on the systemic flag. All detection lives in the pipeline; the
Next.js board is a thin consumer that renders the output topics.

> **Live on Condense (29 Nov 2026):** the transform runs as FaultLine v1.0.9
> on the Condense production console, wired to the Configure 2026 Kafka
> sandbox (bootstrap 20.219.168.118:9093, SASL SCRAM-SHA-512, topics
> `tech-bro_*`). The 120-event storm replayed through the live pipeline on
> 29 Nov ~07:11 IST reproduces the local scorecard: 109 log rows, 11
> incidents emitted (5 absorbed by the fleet pattern = 6 net actionable), 5
> supersedes. One difference: the fleet alert was emitted 3 times for the
> same pattern (same alert key ×3) instead of once. The deployed board serves
> the recorded run (`data/demo/topics.json`); the live-Condense consumer is a
> documented swap-in at `readLocalOutputs` in `app/board-data.ts`.

## Scorecard

Demo storm: **120 raw DTC events** (12 vehicles, 3 seeded real faults,
1 systemic pattern — P0300 on 5 vehicles, same fuel stop Depot X).

| Measure | Result |
|---|---|
| Raw DTCs → active incidents | **120 → 6** (95% noise reduction) |
| Seeded faults surfaced | **3 / 3** |
| Seeded systemic patterns found | **1 / 1** |
| Seeded faults missed | **0** |
| Suppressed, with a reason each | **109** — flapping ≤ 60 s: 36 · low-battery noise: 24 · repeat in 10-min window: 1 · routine: 48 |
| Audit coverage | **120 / 120** source IDs accounted for |
| Live injection | new fault surfaces on the board in **< 3 s** (measured 993 ms–1,571 ms on screen); a flapping code injected in the same shot is suppressed and listed |

Every number is recountable on the board: the metrics row, the incident list,
and the suppression audit with a reason per dropped code. A missed fault
would be reported as missed, never hidden.

## How to run

```bash
npm install
npm run generate    # deterministic 120-event storm -> input topics
npm run simulate    # local pipeline simulation -> output topics
npm run scorecard   # prints the scorecard above
npm run dev         # board at http://localhost:3000 (NOT 127.0.0.1: Next.js dev blocks
                    # cross-origin dev resources from 127.0.0.1 and silently kills hydration)
npm run inject:timed  # inject a new fault + a flapping code; asserts both surface/suppress < 3 s
npm test            # pipeline transform tests
npm run build       # production build
```

The production board serves the committed recorded run
(`data/demo/topics.json`); development reads the live local topics in
`.local/topics`.

## AI disclosure

AI coding tools were used to build this project — **Codex CLI**, slice by
slice, with an adversarial QA review per slice. AI assistance is allowed in
Configure 2026 with disclosure. The demo storm, scorecard, and timings are
real runs of the code in this repo, not generated claims.

## Submission package

- Demo video (≤ 5 min, Playwright recording of the real app + voiceover)
- Architecture diagram: [`docs/architecture.svg`](docs/architecture.svg)
- Spec pack: [`spec/`](spec/) — `SPEC.md`, `DESIGN.md`, `TASKS.md`
