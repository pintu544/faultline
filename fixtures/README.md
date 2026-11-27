# Storm v1

`storm.ts` is the versioned fixture. It regenerates 120 DTC events and 372 supporting CAN samples across 12 synthetic VINs from the fixed UTC reference of 2026-11-27 18:30. IDs are stable across regeneration. A local refresh replaces the topic snapshots.

Six healthy-to-degraded trajectories cross thresholds on individual vehicles. The first three are the seeded faults tracked by the scorecard; three additional vehicles cross equivalent thresholds later. Five other vehicles develop the same misfire code after a shared fuel stop. Their records belong to one fleet flag, counted separately from the six individual incidents.
