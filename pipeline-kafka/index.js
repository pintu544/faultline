// index.js — FaultLine Kafka transform for Condense (v1.0.8).
//
// Consumes tech-bro_dtc.raw + tech-bro_telemetry.can.raw, runs the same
// collapse logic as the local simulation (pipeline/simulation.ts), and
// produces tech-bro_dtc.log, tech-bro_incidents.actionable,
// tech-bro_alerts.fleet and tech-bro_incidents.superseded.
//
// Broker (Configure 2026 Kafka sandbox, from the console Monitoring page):
//   bootstrap 20.219.168.118:9093,9094 — SASL_PLAINTEXT, SCRAM-SHA-512.
// Env:
//   KAFKA_BROKERS       comma list (default 20.219.168.118:9093,20.219.168.118:9094)
//   KAFKA_USERNAME      (default tech-bro)
//   KAFKA_SASL_PASSWORD (required — set in the Condense deploy, never in code)
//   KAFKA_MECHANISM     (default scram-sha-512)
//   KAFKA_SSL           "true" only if the broker needs TLS (default false: SASL_PLAINTEXT)
//   KAFKA_CLIENT_ID     (default faultline)
//   KAFKA_GROUP_ID      (default faultline-transform)
//   KAFKA_TOPIC_PREFIX  (default tech-bro_)
const { Kafka, logLevel } = require("kafkajs");
const { createRunner } = require("./runner.js");

const PREFIX = process.env.KAFKA_TOPIC_PREFIX ?? "tech-bro_";
const T = {
  dtcRaw: `${PREFIX}dtc.raw`,
  canRaw: `${PREFIX}telemetry.can.raw`,
  log: `${PREFIX}dtc.log`,
  incidents: `${PREFIX}incidents.actionable`,
  alerts: `${PREFIX}alerts.fleet`,
  superseded: `${PREFIX}incidents.superseded`,
};
const brokers = (process.env.KAFKA_BROKERS || "20.219.168.118:9093,20.219.168.118:9094")
  .split(",")
  .map((b) => b.trim())
  .filter(Boolean);
const username = process.env.KAFKA_USERNAME || "tech-bro";
const password = process.env.KAFKA_SASL_PASSWORD;
const mechanism = process.env.KAFKA_MECHANISM || "scram-sha-512";
const ssl = process.env.KAFKA_SSL === "true";
if (!password) throw new Error("Set KAFKA_SASL_PASSWORD.");
if (!["plain", "scram-sha-256", "scram-sha-512"].includes(mechanism)) {
  throw new Error(`Unsupported Kafka SASL mechanism: ${mechanism}`);
}

const kafka = new Kafka({
  clientId: process.env.KAFKA_CLIENT_ID || "faultline",
  brokers,
  ssl,
  sasl: { mechanism, username, password },
  logLevel: logLevel.INFO,
});

async function main() {
  const runner = createRunner();
  const producer = kafka.producer({ allowAutoTopicCreation: false });
  const consumer = kafka.consumer({
    groupId: process.env.KAFKA_GROUP_ID || "faultline-transform",
    allowAutoTopicCreation: false,
  });
  await producer.connect();
  console.log(`FAULTLINE_KAFKA: producer connected to ${brokers.join(",")}`);
  await consumer.connect();
  console.log("FAULTLINE_KAFKA: consumer connected");
  await consumer.subscribe({ topics: [T.dtcRaw, T.canRaw], fromBeginning: false });
  console.log(`FAULTLINE_KAFKA: subscribed ${T.dtcRaw}, ${T.canRaw}`);

  let processed = 0;
  const heartbeat = setInterval(() => {
    console.log(`FAULTLINE_KAFKA: alive, processed=${processed} DTCs`);
  }, 60_000);

  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      const record = JSON.parse(message.value.toString());
      if (topic === T.canRaw) {
        runner.onTelemetry(record);
        return;
      }
      const out = runner.onDtc(record);
      processed += 1;
      const byTopic = new Map();
      const add = (t, key, value) => {
        const list = byTopic.get(t) ?? [];
        list.push({ key, value: JSON.stringify(value) });
        byTopic.set(t, list);
      };
      for (const e of out.log) add(T.log, e.vin, e);
      for (const i of out.incidents) add(T.incidents, i.vins[0], i);
      for (const p of out.patterns) add(T.alerts, p.pattern_id, p);
      for (const s of out.supersedes) add(T.superseded, s.incident_id, s);
      for (const [t, messages] of byTopic) await producer.send({ topic: t, messages });
      if (out.log.length || out.incidents.length || out.patterns.length) {
        console.log(
          `FAULTLINE_KAFKA: ${record.event_id} log=${out.log.length} ` +
            `incidents=${out.incidents.length} patterns=${out.patterns.length} ` +
            `supersedes=${out.supersedes.length}`,
        );
      }
      for (const p of out.firstPatterns) {
        console.log(`FAULTLINE_KAFKA: ALERT first pattern ${p.pattern_id} code=${p.code}`);
      }
    },
  });
  console.log("FAULTLINE_KAFKA: transform running");

  const shutdown = async () => {
    clearInterval(heartbeat);
    try {
      await consumer.disconnect();
      await producer.disconnect();
    } finally {
      process.exit(0);
    }
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("FAULTLINE_KAFKA: fatal", err);
  process.exit(1);
});
