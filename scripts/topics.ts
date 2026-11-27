import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const directory = process.env.FAULTLINE_TOPICS_DIR ?? ".local/topics";

export async function writeTopic(topic: string, records: readonly unknown[]) {
  await mkdir(directory, { recursive: true });
  const target = join(directory, `${topic}.jsonl`);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, records.map((record) => JSON.stringify(record) + "\n").join(""));
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readTopic<T>(topic: string): Promise<T[]> {
  const body = await readFile(join(directory, `${topic}.jsonl`), "utf8");
  return body.split("\n").filter(Boolean).map((line) => {
    try {
      return JSON.parse(line) as T;
    } catch {
      throw new SyntaxError(
        `FaultLine: corrupt line in topic ${topic}. Regenerate with npm run generate && npm run simulate.`,
      );
    }
  });
}
