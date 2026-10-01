import { ordinal, type Standing } from "@/lib/kahoot";

/** Kahoot-style scoreboard for the projector: top players by points, with what each just earned. */
export function Scoreboard({ standings, limit = 5 }: { standings: Standing[]; limit?: number }) {
	if (!standings.length) return <p className="hint">No one has joined yet.</p>;
	const top = standings[0].points || 1;
	return (
		<ol className="scoreboard">
			{standings.slice(0, limit).map((s) => (
				<li key={s.id}>
					<span className="sb-rank">{ordinal(s.rank)}</span>
					<span className="sb-name">
						{s.name}
						{s.streak >= 2 && <span className="sb-streak">{s.streak} in a row</span>}
					</span>
					<span className="sb-bar" aria-hidden><span style={{ width: `${(100 * s.points) / top}%` }} /></span>
					<span className="sb-points">
						{s.points.toLocaleString()}
						{s.lastPoints > 0 && <span className="sb-gain">+{s.lastPoints.toLocaleString()}</span>}
					</span>
				</li>
			))}
		</ol>
	);
}

/** Final top three, Kahoot podium style (2nd · 1st · 3rd). */
export function Podium({ standings }: { standings: Standing[] }) {
	const [first, second, third] = standings;
	const step = (s: Standing | undefined, place: "first" | "second" | "third") =>
		s ? (
			<div className={`podium-step podium-${place}`}>
				<div className="podium-name">{s.name}</div>
				<div className="podium-points">{s.points.toLocaleString()}</div>
				<div className="podium-block">{ordinal(s.rank)}</div>
			</div>
		) : <div className={`podium-step podium-${place}`} />;
	return (
		<div className="podium">
			{step(second, "second")}
			{step(first, "first")}
			{step(third, "third")}
		</div>
	);
}
