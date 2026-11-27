import type { Incident } from "../pipeline/transform";
import type { BoardData } from "./board-data";

const formatTime = (timestamp: string) => timestamp.slice(11, 19);

function IncidentDetail({ incident }: { incident: Incident }) {
  const { code_severity, corroboration, fleet_frequency, severity, telemetry } = incident;
  return (
    <div className="incident-detail">
      <h3>Severity breakdown</h3>
      <p className="formula">
        <span>Code severity <b>{code_severity}</b></span>
        <span>× Telemetry corroboration <b>{corroboration.factor.toFixed(3)}</b></span>
        <span>× Fleet frequency <b>{fleet_frequency.factor.toFixed(2)}</b></span>
        <span>= Raw score <b>{severity.toFixed(3)}</b></span>
      </p>
      <p>Corroborating signals: {corroboration.signals.join(", ") || "None"}</p>
      <p>Fleet frequency: {fleet_frequency.distinct_vins} distinct vehicles</p>
      <h3>Raw CAN trace · {telemetry.length} samples</h3>
      <div className="trace-scroll" role="region" tabIndex={0} aria-label="Raw CAN trace">
        <table>
          <thead><tr>
            <th scope="col">UTC</th><th scope="col">Coolant (°C)</th><th scope="col">Oil (psi)</th>
            <th scope="col">RPM</th><th scope="col">Battery (V)</th><th scope="col">Vibration RMS</th><th scope="col">GPS (lat, lon)</th>
          </tr></thead>
          <tbody>
            {telemetry.map((sample) => (
              <tr key={sample.event_id}>
                <td><time dateTime={sample.timestamp}>{formatTime(sample.timestamp)}</time></td>
                <td>{sample.coolant_temp}</td><td>{sample.oil_pressure}</td><td>{sample.rpm}</td>
                <td>{sample.battery_voltage}</td><td>{sample.vibration_rms}</td><td>{sample.gps.lat}, {sample.gps.lon}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Board({ data }: { data: BoardData }) {
  return (
    <>
      <header className="masthead">
        <div className="shell masthead-inner">
          <a className="wordmark" href="/">FaultLine</a>
          <span className="source">{data.live ? "Live — local pipeline simulation" : "Recorded pipeline run — local simulation"}</span>
        </div>
      </header>
      <main className="shell dashboard">
        <h1>Fleet triage</h1>
        <div className="metrics" aria-label="Pipeline scorecard">
          <div><strong>{data.rawCount}</strong><span>Raw DTCs</span></div>
          <div><strong>{data.incidents.length}</strong><span>Active incidents</span></div>
          <div><strong>{data.surfaced}/{data.seededFaults}</strong><span>Seeded faults surfaced</span></div>
          <div><strong>{data.matchedPatterns}/{data.seededPatterns}</strong><span>Seeded fleet patterns</span></div>
          <div><strong>{data.missed}</strong><span>Seeded faults missed</span></div>
          <div><strong>{data.auditedCount}/{data.rawCount}</strong><span>Audit coverage</span></div>
        </div>
        {data.patterns.map((pattern) => (
          <section className="pattern" key={pattern.pattern_id} aria-label="Fleet pattern">
            <div><p className="pattern-label">Fleet pattern</p><h2>{pattern.code} <span>· {pattern.vins.length} vehicles</span></h2></div>
            <div><p><strong>{pattern.cause_wording}</strong></p><p>{pattern.shared_context ? `Same fuel stop, ${pattern.shared_context}` : "Shared context pending"}</p></div>
            <div className="pattern-controls">
              <p className="action">{pattern.action}</p>
              <details>
                <summary>View affected vehicles</summary>
                <ul className="fleet-vins">{pattern.vins.map((vin) => <li key={vin}><code>{vin}</code></li>)}</ul>
              </details>
            </div>
          </section>
        ))}
        <div className="worklist">
          <section className="panel" aria-labelledby="incidents">
            <h2 id="incidents">Active incidents <span>{data.incidents.length}</span></h2>
            {data.incidents.length === 0 && <p className="empty">No active incidents.</p>}
            <div className="incident-column-labels" aria-hidden="true"><span>Code</span><span>Vehicle</span><span>Severity</span></div>
            <p className="scale-note">Severity 0–100 = pipeline score × 20; click an incident for the raw score and breakdown.</p>
            <ul className="incidents">
              {data.incidents.map((incident) => (
                <li key={incident.incident_id}>
                  <details>
                    <summary className="incident-summary">
                      <code>{incident.code}</code>
                      <span>{incident.vins.join(", ")}</span>
                      <span title="Display scale: pipeline score × 20, capped at 100">
                        {Math.round(Math.min(incident.severity * 20, 100))}/100
                      </span>
                      <span className="chevron" aria-hidden="true" />
                    </summary>
                    <IncidentDetail incident={incident} />
                  </details>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel" aria-labelledby="audit">
            <h2 id="audit">Suppression audit <span>{data.suppressed.length}</span></h2>
            <ul className="reasons" aria-label="Counts by reason">
              {Object.entries(data.reasons).map(([reason, count]) => <li key={reason}>{reason} <b>{count}</b></li>)}
            </ul>
            {data.suppressed.length === 0 ? <p className="empty">No suppressed or held codes.</p> : (
              <div className="audit-scroll" tabIndex={0} role="region" aria-label="Suppressed codes">
                <table>
                  <thead><tr><th scope="col">Code</th><th scope="col">Vehicle</th><th scope="col">Reason</th><th scope="col">UTC</th></tr></thead>
                  <tbody>
                    {data.suppressed.map((row) => (
                      <tr key={row.event_id} title={row.event_id}><td><code>{row.code}</code></td><td>{row.vin}</td><td>{row.reason}</td><td><time dateTime={row.timestamp}>{formatTime(row.timestamp)}</time></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
