// replay.js — publish a stream.jsonl fixture to the Kafka input topics.
//
// Usage (same KAFKA_* env as index.js, plus):
//   REPLAY_FILE     path to stream.jsonl (default ./stream.jsonl)
//   REPLAY_DELAY_MS ms between messages (default 50)
// Each line: {"topic":"<full topic name>","record":{...}}.
// The stream file is generated telemetry-first so every DTC's CAN join is
// already buffered when the DTC is processed.
const { Kafka, logLevel } = require("kafkajs");
const { createReadStream } = require("node:fs");
const readline = require("node:readline");
const { setTimeout: sleep } = require("node:timers/promises");

const brokers = (process.env.KAFKA_BROKERS || "20.219.168.118:9093,20.219.168.118:9094")
  .split(",")
  .map((b) => b.trim())
  .filter(Boolean);
const username = process.env.KAFKA_USERNAME || "tech-bro";
const password = process.env.KAFKA_SASL_PASSWORD;
const mechanism = process.env.KAFKA_MECHANISM || "scram-sha-512";
const ssl = process.env.KAFKA_SSL === "true";
if (!password) throw new Error("Set KAFKA_SASL_PASSWORD.");
const file = process.env.REPLAY_FILE || "./stream.jsonl";
const delayMs = Number(process.env.REPLAY_DELAY_MS ?? 50);

async function main() {
  const kafka = new Kafka({
    clientId: "faultline-replay",
    brokers,
    ssl,
    sasl: { mechanism, username, password },
    logLevel: logLevel.WARN,
  });
  const producer = kafka.producer({ allowAutoTopicCreation: false });
  await producer.connect();
  console.log(`FAULTLINE_REPLAY: connected, reading ${file}`);
  const counts = new Map();
  let n = 0;
  const lines = readline.createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const { topic, record } = JSON.parse(line);
    await producer.send({
      topic,
      acks: -1,
      messages: [
        {
          key: record.vin,
          value: JSON.stringify(record),
          timestamp: String(Date.parse(record.timestamp)),
        },
      ],
    });
    counts.set(topic, (counts.get(topic) ?? 0) + 1);
    n += 1;
    if (n % 50 === 0) console.log(`FAULTLINE_REPLAY: sent ${n}`);
    if (delayMs > 0) await sleep(delayMs);
  }
  await producer.disconnect();
  console.log(`FAULTLINE_REPLAY: done, ${n} messages`);
  for (const [topic, c] of counts) console.log(`FAULTLINE_REPLAY: ${topic} ${c}`);
}

main().catch((err) => {
  console.error("FAULTLINE_REPLAY: fatal", err);
  process.exit(1);
});
