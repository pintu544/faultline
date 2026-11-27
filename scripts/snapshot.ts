import { mkdir, writeFile } from "node:fs/promises";
import { readTopic } from "./topics.ts";

const topics = ["dtc.log", "incidents.actionable", "alerts.fleet", "incidents.superseded"];
const snapshot = Object.fromEntries(await Promise.all(topics.map(async (topic) => [topic, await readTopic(topic)])));
await mkdir("data/demo", { recursive: true });
await writeFile("data/demo/topics.json", JSON.stringify(snapshot, null, 2) + "\n");
