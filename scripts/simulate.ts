import { simulate } from "../pipeline/simulation.ts";
import type { Dtc, Telemetry } from "../pipeline/transform.ts";
import { readTopic, writeTopic } from "./topics.ts";

const result = simulate(await readTopic<Dtc>("dtc.raw"), await readTopic<Telemetry>("telemetry.can.raw"));
console.log("LOCAL SIMULATION");
for (const [topic, records] of Object.entries(result.topics)) {
  await writeTopic(topic, records);
  console.log(`${topic}: ${records.length}`);
}
for (const alert of result.alerts) console.log(`Alert (local simulation) ${alert.topic} ${alert.id}`);
