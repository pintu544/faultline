import { Board } from "./board";
import { readBoardData } from "./board-data";
import { LocalPolling } from "./local-polling";

export const dynamic = "force-dynamic";

export default async function Home() {
  try {
    const data = await readBoardData();
    return (
      <>
        {data.live && <LocalPolling />}
        <Board data={data} />
      </>
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    return <main className="shell"><h1>FaultLine</h1><p>Pipeline outputs are missing or unreadable. Run <code>npm run generate && npm run simulate</code>, then reload.</p></main>;
  }
}
