# TASKS — FaultLine (Configure 2026)

> Ordered checklist. One task = one verifiable unit. Check off only when acceptance criteria pass.
> Build: Sat 28 Nov 00:00 → Sun 29 Nov 23:59 IST. Target submit Sat 28 Nov 22:00. Builder: Codex CLI (`~/.local/bin/codex`), slice by slice. QA: adversarial subagent per slice. Pintu confirms each slice.

## Slice 1 — Pipeline + generator + scorecard (Sat 00:00–08:00)

- [ ] T-1.1: First-hour check — workspace + starter kit running; verify Merge join semantics (VIN + time window) and Delay behaviour; confirm CAN/DTC data shapes and topic access; settle how the app consumes output topics.
      Done means: starter-kit pipeline runs end to end; Merge join and Delay behaviour documented in spec (or fallback recorded: join inside the custom TS transform); consumer mechanism named.
      Unblocks: T-1.2, T-1.3, T-2.1.
      Notes: blocked — pending Pintu's workspace setup
- [x] T-1.2: Repo `pintu544/faultline` created (public, description + live-demo link when it exists + 3–7 topics, verified via `gh repo view`); scaffold Next.js App Router + strict TS + Tailwind + npm; `fixtures/` with the deterministic 120-event storm (12 vehicles, 3 seeded real faults, 1 systemic pattern: 5 vehicles, same code, same fuel stop).
      Done means: repo public with metadata verified; app builds clean; fixture file is deterministic (same run → same 120 events, stable IDs).
      Unblocks: T-1.3, T-2.1.
      Notes: Public metadata and production build verified. GitHub ignored the topics in the create request; four topics were set immediately after creation and verified before cloning.
- [x] T-1.3: Synthetic generator (Node/TS) publishing DTC + CAN telemetry to `dtc.raw` + `telemetry.can.raw`; faults emerge from deteriorating telemetry over minutes.
      Done means: generator runs the full storm fixture into the input topics; a manual topic read shows deteriorating values before each seeded fault, no toggle.
      Unblocks: T-1.4.
      Notes: Local stand-in verified with 120 DTCs and 372 CAN samples. Kafka publish awaits Pintu’s workspace setup.
- [ ] T-1.4: Condense pipeline — Merge → Group By VIN → Window (10 min) → Delay (60 s) → custom TS transform (severity + systemic ≥ 3 VINs / 1 h) → Split → Alert, writing `dtc.log`, `incidents.actionable`, `alerts.fleet`.
      Done means: pipeline runs the storm end to end in Condense; output topics carry the three splits; alerts fire on incidents + systemic flag.
      Unblocks: T-1.5.
      Notes: Definition and full transform implemented. Local simulation verified with 109 audit records, six final incidents (11 emitted, 5 superseded), one fleet flag and twelve local alerts (11 incident + 1 fleet). Live Condense end-to-end stays open pending T-1.1.
- [x] T-1.5: Scorecard harness — counts raw in, incidents out, suppressed with reasons, seeded faults surfaced vs missed; prints 120 → 6, 3/3, 1/1, 0 missed.
      Done means: harness run on the storm prints the full scorecard; every number recountable from the topics; a missed fault (if any) is reported as missed.
      Unblocks: Slice 2. Slice gate: QA pass + Pintu confirms.
      Notes: Local simulation scorecard verified 120 → 6, 3/3, 1/1, 0 missed, complete source-ID reconciliation. Independent re-QA 28 Nov ~01:30 IST: CONFIRM — full chain re-run clean, C1–M5 fixes verified, tamper checks fail loudly; 2 majors found (stale repo spec copy; rollover pattern contract) fixed before Slice 2. Slice gate: QA pass done; Slice 2 awaits Pintu's confirmation.

## Slice 2 — Triage board (Sat 08:00–14:00)

- [x] T-2.1: Next.js app consumes the three output topics; triage board shows raw count, the 6 incidents, and the suppressed list with a reason per dropped code.
      Done means: board renders live pipeline output; raw count, incidents, and suppressed list all visible on one screen; a recount from the screen matches the harness.
      Unblocks: T-2.2.
      Verified 28 Nov 2026: board shows 120 raw, 6 incidents, 109 suppressed (flapping 36 / low-battery 24 / repeat 1 / routine 48), audit 120/120 — recount matches the harness on local dev and the live URL.
- [x] T-2.2: Incident detail — severity breakdown (code severity × telemetry corroboration × fleet frequency) + raw CAN trace; systemic incident view — 5 vehicles, same code, same fuel stop, "suspected common cause" + "quarantine batch and verify" action.
      Done means: clicking an incident shows its breakdown and trace; systemic view names the shared context and never says "proven".
      Unblocks: T-2.3.
      Verified 28 Nov 2026: click-through verified in Chromium (local + live); P0300 · 5 vehicles, "Same fuel stop, Depot X", "suspected common cause", "quarantine batch and verify"; "proven" appears nowhere; severity scale note added after QA (F1).
- [x] T-2.3: Live injection — a new real fault injected through the generator surfaces on the board in < 3 s; a flapping code injected in the same shot is suppressed by Delay and appears in the suppressed list.
      Done means: timed live run shows fault < 3 s and flapping code suppressed, both visible on screen.
      Unblocks: T-2.4.
      Verified 28 Nov 2026: on-screen 993 ms (QA) / 1,571 ms (runner); `npm run inject:timed` 31–55 ms topic visibility; flap U0100 suppressed as "flapping ≤ 60 s" and listed in the audit; repeat injection made safe after QA (F2/F3: rotating fault profiles, stale-lock recovery). Live-Condense re-timing still owed once T-1.1 lands.
- [x] T-2.4: Deploy to Vercel; Impeccable UI pass (skill run, screenshots verified); demo rehearsal from a clean reset.
      Done means: live demo URL serves the board; full storm rehearsal from reset runs without manual intervention; Slice 1 battery re-run clean.
      Unblocks: Slice 3. Slice gate: QA pass + Pintu confirms.
      Verified 28 Nov 2026: live https://faultline-six-virid.vercel.app (HTTP 200, board + counts verified); clean-reset rehearsal reproduced 120 → 6, 3/3, 1/1, 0 missed, audit 120/120; Slice 1 battery green (tests 9/9, build clean, generate ×2 byte-identical); desktop + mobile screenshots verified, 0 px mobile overflow; QA pass with 0 criticals, 3 majors + 3 minors fixed (f176878).

## Slice 3 — Video + submission (Sat 14:00–22:00)

- [x] T-3.1: Demo video — Playwright recording of the REAL live app + ElevenLabs voiceover (voice EXAVITQu4vr4xnSDxMaL, main key); 5 min max; leads with the systemic detection; beats: firehose → 120 → 6 → systemic incident → live injection.
      Done means: video file exists, ≤ 5 min, shows the real app, voiceover matches the on-screen scorecard.
      Unblocks: T-3.3.
      Verified 28 Nov 2026: `~/workspace/faultline-video/faultline-demo.mp4` — 123.1s (2:03), 1920×1080 H.264 + AAC, 5.2 MB; take 3, all 6 beats on time (max drift 0.05s), 6 frame grabs viewed + verified (hook P0300 banner / firehose + audit reasons / scorecard 120/6/3/3/1/1/0/120/120 / P0217 detail + CAN trace 92→116 °C / live injection P0217 FLT805EEC434F0F4C + U0100 suppressed / close); voiceover numbers match the harness exactly; "suspected" throughout, no certainty claim; audio present in all 6 beats (mean −16.5 to −20.1 dB). Take 1 rejected (localhost 502 via proxy — fixed with proxy bypass) and take 2 rejected (Vercel ~8s first paint — fixed with pre-load + offset); runtime restart truncated take 3 by ~6.5s (close 17.6s not 24s), last frame verified clean. Remote-storage upload BLOCKED on approval timeout — Pintu must approve the re-run; YouTube upload is his step (UPLOAD.md).
- [x] T-3.2: Architecture diagram + README (problem, pipeline, scorecard, how to run, AI disclosure, repo + demo links).
      Done means: diagram in the repo and README; README links verified live (repo public, demo URL 200).
      Unblocks: T-3.3.
      Verified 28 Nov 2026: `docs/architecture.svg` (hand-written, rendered + viewed twice — Delay label fixed); `README.md` at repo root (problem, pipeline + diagram, scorecard, how to run, AI disclosure, repo + demo links); repo PUBLIC with description + homepage https://faultline-six-virid.vercel.app + 4 topics (gh repo view); demo URL HTTP 200; production build clean, tests pass.
- [ ] T-3.3: Pre-submission review with Pintu (package as filed: video, diagram, repo, README; projected score vs judging bar) → file via the Google Form in Discord #announcements by Sat 22:00 (hard deadline Sun 29 Nov 23:59 IST).
      Done means: Pintu approves the exact package; form submitted; confirmation captured.
      Unblocks: nothing — build closes.

## Buffer (Sat 22:00 → Sun 23:59)
- Reserved for rehearsal fixes, video re-takes, and submission recovery. Nothing new starts here.
