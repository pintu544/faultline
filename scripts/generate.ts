import { setTimeout as sleep } from "node:timers/promises";
import { Kafka, type KafkaConfig } from "kafkajs";
import { storm } from "../fixtures/storm.ts";
import { writeTopic } from "./topics.ts";

const dtcTopic = "dtc.raw";
const canTopic = "telemetry.can.raw";

async function publishToCondense({ dtcs, telemetry }: ReturnType<typeof storm>) {
  // Awaiting Pintu's workspace setup and confirmation of broker settings.
  const {
    CONDENSE_KAFKA_BROKERS, CONDENSE_KAFKA_USERNAME, CONDENSE_KAFKA_PASSWORD,
    CONDENSE_KAFKA_MECHANISM, CONDENSE_KAFKA_TLS,
  } = process.env;
  if (!CONDENSE_KAFKA_BROKERS?.trim()) throw new Error("Set CONDENSE_KAFKA_BROKERS.");
  if (Boolean(CONDENSE_KAFKA_USERNAME) !== Boolean(CONDENSE_KAFKA_PASSWORD)) {
    throw new Error("Set both Kafka username and password for SASL.");
  }
  if (CONDENSE_KAFKA_MECHANISM && !["plain", "scram-sha-256", "scram-sha-512"].includes(CONDENSE_KAFKA_MECHANISM)) {
    throw new Error("Unsupported Kafka SASL mechanism.");
  }
  const mechanism = (CONDENSE_KAFKA_MECHANISM ?? "scram-sha-512") as "plain" | "scram-sha-256" | "scram-sha-512";
  let sasl: KafkaConfig["sasl"];
  if (CONDENSE_KAFKA_USERNAME && CONDENSE_KAFKA_PASSWORD) {
    const credentials = { username: CONDENSE_KAFKA_USERNAME, password: CONDENSE_KAFKA_PASSWORD };
    switch (mechanism) {
      case "plain": sasl = { mechanism, ...credentials }; break;
      case "scram-sha-256": sasl = { mechanism, ...credentials }; break;
      case "scram-sha-512": sasl = { mechanism, ...credentials }; break;
    }
  }
  const kafka = new Kafka({
    clientId: "faultline",
    brokers: CONDENSE_KAFKA_BROKERS.split(",").map((broker) => broker.trim()),
    ssl: CONDENSE_KAFKA_TLS !== "false",
    sasl,
  });
  const producer = kafka.producer({ allowAutoTopicCreation: false });
  const samples = telemetry.map((record) => ({ topic: canTopic, record }));
  const faults = dtcs.map((record) => ({ topic: dtcTopic, record }));
  const stream = [...samples, ...faults].sort((a, b) => a.record.timestamp.localeCompare(b.record.timestamp));
  const start = Date.parse(stream[0].record.timestamp);
  await producer.connect();
  try {
    const replayStart = Date.now();
    for (const { topic, record } of stream) {
      const wait = replayStart + Date.parse(record.timestamp) - start - Date.now();
      if (wait > 0) await sleep(wait);
      await producer.send({
        topic, acks: -1,
        messages: [{ key: record.vin, value: JSON.stringify(record), timestamp: String(Date.parse(record.timestamp)) }],
      });
    }
  } finally {
    await producer.disconnect();
  }
}

const mode = process.argv[2] ?? "--local";
const fixture = storm();
if (mode === "--local") {
  await writeTopic(canTopic, fixture.telemetry);
  await writeTopic(dtcTopic, fixture.dtcs);
  console.log("Local stand-in");
} else if (mode === "--condense") {
  await publishToCondense(fixture);
  console.log("Condense Kafka publish complete");
} else {
  throw new Error("Use --local or --condense.");
}
console.log(`${dtcTopic} ${fixture.dtcs.length} | ${canTopic} ${fixture.telemetry.length}`);
