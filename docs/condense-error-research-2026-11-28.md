# Condense deployment Error — research note

Date: 28 Nov 2026 ~17:30 IST. Status: **paused on Pintu's word** ("pause it for now"). No further deploys, no support ticket sent. Filing proceeds with the local simulation + documented swap-in; the Discord form re-check cron (Sun 29 Nov 08:00 IST) stands.

## The symptom, precisely

- v1.0.6 (fix verified: `credsFile` gone, `node --check` clean, all five env vars confirmed on the deployment) deployed ~17:03 IST, watched 10 min: flapped Running → Error, settled Error. Pipeline 0 healthy / 1 in error.
- Logs tab blank (100 lines requested, only an empty line 1), log download empty, CPU/memory "No Data Available", pod listed as `faultline-v0wzj0-85f89cddbb-4zznx`, no alerts configured.
- Stream `faultline-techbro-cfgnz5m` unconfirmed.
- **The blank logs are not specific to v1.0.6.** Every version (v1.0.2, v1.0.3, v1.0.5, v1.0.6) showed blank logs and no metrics — including v1.0.5, whose crash was an import-time `TypeError` (`credsFile` is not a function) that Node *must* have written to stderr. So the Logger/observability stack is not delivering this deployment's logs at all, or the Sandbox free environment doesn't collect them. That is itself a platform-side finding, independent of why the app exits.

## What the latest docs actually say

Read 28 Nov 2026 (all live, crawled within the last few days):

- **docs.condense.io v3.0.0** (current; matches our console, which is Condense v3) — "Write code in the browser IDE": lifecycle Create → Develop → Build → Publish → Deploy → Update/Rollback → Delete. Runtime logs are "stdout/stderr available via Logger/observability stack". Expose HTTP(s)/TCP toggles are **optional, for service testing**; the app must listen on the configured port only if the toggle is on. New in v3: the Publish/Subscribe testers can use a **saved broker connection**.
- **docs.condense.io v2.6.0 Transforms + v2.4.1 Deploy a Custom Transform + v2.4.0 Pipelines**: same lifecycle; component detail panel shows status (Running/stopped/error), version, topics, metrics, logs, actions (Restart, redeploy, edit config, delete). Common-pitfalls table covers wrong publish type, unreachable HTTP/TCP during testing, topic mismatch, missing deps, deleting a referenced app — **nothing about an Error status or blank logs**.
- **FAQs (v2.4.0)**: Q45 "Why can't I see any logs in the Activity Auditor?" — "If no logs are displayed, it means no activities have been performed yet." Q47 "Why am I unable to deploy a connector or pipeline?" — "Ensure you have the necessary permissions and verify that all configurations (e.g., credentials, endpoints) are correct." Neither explains our case.
- **docs.zeliot.in (older docs)**: a Dockerfile is mandatory with FROM / WORKDIR / COPY / RUN / **EXPOSE** / CMD; the IDE works on a Git repo checkout ("Selecting a repository and branch makes the relevant files and folders accessible"); you may "build directly if no changes need to be committed". This leaves the **build context ambiguous**: does a build use the IDE workspace files, or the Git branch state?
- **nats.js official docs (nats-io.github.io)**: `credsAuthenticator(creds: Uint8Array | (() => Uint8Array))` — "the contents of a creds file". So the v1.0.6 fix (`credsAuthenticator(readFileSync(...))`, Buffer is a Uint8Array) is **correct per the official API**. NATS auth is JWT + NKey challenge-response; Go/Java/JS clients all take creds contents, not a path (Go's `UserCredentials(path)` is the exception).

### What the docs do NOT answer

- No definition of the "Error" status or what causes it.
- No health-check / readiness-probe specification for deployed transforms.
- No way to see Kubernetes pod events (the one place a pre-start failure would appear).
- No statement on whether deployed pods can reach the public internet (egress).
- No statement on whether builds use the IDE workspace or the Git branch.

The docs' `?ask=` Q&A endpoint (docs.zeliot.in) returned 403 to a text fetch on 28 Nov — untested via the live browser.

## Grounded facts about our deployment

- index.js (10,367 B in the IDE): `natsAuth()` returns `{ authenticator: credsAuthenticator(readFileSync(process.env.NATS_CREDS_FILE)) }` when set; token / username-password branches untouched; `connect` spreads `...natsAuth()` and applies `tls: {}` when `NATS_TLS_ENABLED=true`. The app creates the JetStream stream at startup **after a successful NATS connection** (`NATS_STREAM=faultline-techbro-cfgnz5m`).
- The console's "FaultLine-NATS" broker connection test passed — but that test runs from **Condense's control plane, not from the deployed pod**, so it proves nothing about pod egress.
- v1.0.3's Error does **not** prove a platform failure: it deployed before any creds auth existed (anonymous connect to demo.nats.io; anonymous JetStream stream creation may be restricted there, or the pod couldn't reach demo.nats.io). Stream-name collision was ruled out by the rename. So all four versions have a plausible app-side explanation — except the blank logs, which don't.
- The IDE workspace files are: `.dockerignore, Dockerfile, README.md, index.js, node_modules, package-lock.json, package.json, transform.js` + `faultline.creds` (placed by Pintu's drag ~16:00 IST). `.dockerignore` excludes only node_modules, npm-debug.log, .git. Dockerfile does `WORKDIR /usr/src/app` + `COPY . .` (per task reports; full Dockerfile contents not recorded — see next steps).

## Ranked hypotheses for v1.0.6

1. **H1 — Pod cannot reach NGS (leading).** Egress from the Sandbox cluster to `tls://connect.ngs.global:4222` is blocked; `connect()` fails at startup, the process exits, crash-loop gives the Running→Error flap. Fits everything, including v1.0.3 (same failure against demo.nats.io).
2. **H2 — `.creds` file is not in the deployed image (strong).** If the build uses the Git branch state rather than the IDE workspace, the file — placed by drag, never committed, and it must *never* be committed (the repo is public) — is absent from the image. `readFileSync` then throws `ENOENT` synchronously at startup → immediate crash. Fits everything.
3. **H3 — Readiness/liveness probe failure.** The app listens on no port; the older docs make `EXPOSE` sound mandatory and the deploy form shows a Port Number field. If the platform probes a port, a healthy-but-portless app still shows Error. The v3 docs say the toggles are optional, so this is possible but not documented.
4. **H4 — NATS handshake failure.** Wrong `tls` option shape, JWT/user lacking stream-creation permission on NGS, or `streams.add()` failing. Weaker: the NGS user has JetStream enabled + unrestricted pub/sub, and the stream was never created, so no duplicate-name failure.
5. **H5 — Platform/environment failure.** Weakest as the cause of the deployment Error itself (every version has an app-side explanation), but **the blank-logs symptom across all versions is platform-side**: the observability stack is not delivering logs for this environment.

## Next steps when resumed (cheapest first)

1. **Minimal no-NATS transform deploy.** A hello-world transform with no broker, no creds, no startup work. If it goes healthy → the platform works and the fault is in our app's startup path (H1/H2). If it also Errors with blank logs → the environment itself is broken (H5) and only support can help. This is the cleanest discriminator.
2. **Check the v1.0.6 build log.** Does the COPY step include `faultline.creds`? Is the app connected to a Git repo, and which branch does the build use? (Settles H2.)
3. **Add startup logging to stdout** — one line on boot, one after `readFileSync`, one after `connect`, one after stream creation — so the next failure leaves a trace *if* the Logger stack works at all. If the minimal transform (step 1) also shows blank logs, skip this: the stack is broken.
4. **Add a `/health` HTTP listener + enable Expose HTTP(s).** Tests H3; costs one publish.
5. **Support ticket** (draft below) — only Condense can see pod events and backend logs.
6. **Ask in the Condense Discord #help** — Pintu's step (group interaction is his).

## Support ticket draft (NOT sent)

> Subject: Custom transform deployment stuck in Error with empty logs — workspace "Configure 2026 — FaultLine", app FaultLine
>
> Hi Condense support,
>
> My custom transform "FaultLine" (Tech Bro organisation, workspace "Configure 2026 — FaultLine", Sandbox environment) deploys successfully but settles into Error. Versions 1.0.2, 1.0.3, 1.0.5 and 1.0.6 all show the same pattern: the node shows Running briefly, then Error; the pipeline shows 0 healthy / 1 in error. The Logs tab is completely empty (100 lines requested, log download empty) and Observability shows "No Data Available" for CPU and memory, for every version — including one version whose crash was an import-time error that must have written to stderr. The latest deployment is v1.0.6, pod faultline-v0wzj0-85f89cddbb-4zznx.
>
> The app is a Node.js service that connects at startup to an external NATS server (tls://connect.ngs.global) using a credentials file, then creates a JetStream stream. Could you please check (1) the pod events and backend logs for this deployment, (2) whether deployed pods in the Sandbox environment can reach external hosts on port 4222, and (3) whether the Logger/observability stack is collecting logs for this workspace?
>
> Account: pksharmagh4@gmail.com. Thank you — Pintu Kumar, team Tech Bro (Configure 2026 hackathon, submission deadline 29 Nov 23:59 IST).

Support channels from the docs: support@zeliot.in / support@condense.io, or the support form in the console (addressed to pksharmagh4@gmail.com).

## Sources

- https://docs.condense.io/condense/v3.0.0/custom-application/write-code-in-the-browser-ide
- https://docs.condense.io/condense/v2.6.0/transform/transforms
- https://docs.condense.io/condense/v2.4.1/condense-guide/condense-core/deploy-a-custom-transform
- https://docs.condense.io/condense/v2.4.0/deep-dive/pipelines
- https://docs.condense.io/condense/v2.4.0/getting-started/faqs
- https://docs.zeliot.in/condense/fundamentals/getting-set-up/build-a-custom-transform-service-using-code-editor
- https://nats-io.github.io/nats.js/core/functions/credsAuthenticator.html
- Local evidence: ~/memory/2026-11-28.md (Condense entries 28 Nov), browser-task reports for 3fc91b3a (v1.0.4/v1.0.5) and b35f2cd2 (v1.0.6).
