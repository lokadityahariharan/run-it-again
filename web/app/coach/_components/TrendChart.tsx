"use client";

import { useState } from "react";
import type { TrendPoint } from "@/lib/insightsCore";

// Geometry in viewBox units; the SVG scales to its container width.
const W = 640, H = 220;
const PAD = { top: 16, right: 52, bottom: 30, left: 40 };
const plotW = W - PAD.left - PAD.right, plotH = H - PAD.top - PAD.bottom;

const DAY = 86_400_000;
const fmt = (week: string) => new Date(`${week}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * One series (accuracy per week), so no legend: the heading names it. 2px line,
 * ringed 8px points, hairline grid at 0/50/100%, only the latest value labeled,
 * hover/focus tooltip per point, and a table view underneath.
 */
export default function TrendChart({ points }: { points: TrendPoint[] }) {
	const [active, setActive] = useState<number | null>(null);
	if (!points.length) return <p className="hint">No quizzes yet.</p>;

	const t = points.map((p) => Date.parse(`${p.weekStart}T00:00:00Z`));
	const span = Math.max(t[t.length - 1] - t[0], 7 * DAY);
	const x = (i: number) => (points.length === 1 ? PAD.left + plotW / 2 : PAD.left + ((t[i] - t[0]) / span) * plotW);
	const y = (pct: number) => PAD.top + plotH - (pct / 100) * plotH;
	const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.percent).toFixed(1)}`).join(" ");
	const last = points.length - 1;
	const shown = active ?? null;

	return (
		<div className="trend">
			<div className="trend-plot">
				<svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Accuracy by week, latest ${points[last].percent}%`} onMouseLeave={() => setActive(null)}>
					{[0, 50, 100].map((v) => (
						<g key={v}>
							<line x1={PAD.left} x2={PAD.left + plotW} y1={y(v)} y2={y(v)} className="trend-grid" />
							<text x={PAD.left - 8} y={y(v)} className="trend-axis" textAnchor="end" dominantBaseline="middle">{v}%</text>
						</g>
					))}
					<text x={x(0)} y={H - 8} className="trend-axis" textAnchor={points.length === 1 ? "middle" : "start"}>{fmt(points[0].weekStart)}</text>
					{last > 0 && <text x={x(last)} y={H - 8} className="trend-axis" textAnchor="end">{fmt(points[last].weekStart)}</text>}
					{shown !== null && <line x1={x(shown)} x2={x(shown)} y1={PAD.top} y2={PAD.top + plotH} className="trend-crosshair" />}
					{points.length > 1 && <path d={path} className="trend-line" />}
					{points.map((p, i) => (
						<circle key={p.weekStart} cx={x(i)} cy={y(p.percent)} r={shown === i ? 6 : 4} className="trend-dot" />
					))}
					<text x={x(last) + 10} y={y(points[last].percent)} className="trend-end" dominantBaseline="middle">{points[last].percent}%</text>
					{/* Hit targets: bigger than the dots, keyboard-focusable. */}
					{points.map((p, i) => (
						<circle
							key={`hit-${p.weekStart}`}
							cx={x(i)}
							cy={y(p.percent)}
							r={16}
							className="trend-hit"
							tabIndex={0}
							aria-label={`Week of ${fmt(p.weekStart)}: ${p.percent}%, ${p.quizzes} ${p.quizzes === 1 ? "quiz" : "quizzes"}`}
							onMouseEnter={() => setActive(i)}
							onFocus={() => setActive(i)}
							onBlur={() => setActive(null)}
						/>
					))}
				</svg>
				{shown !== null && (
					<div className="trend-tip" style={{ left: `${(x(shown) / W) * 100}%`, top: `${(y(points[shown].percent) / H) * 100}%` }} role="status">
						<strong>{points[shown].percent}%</strong> week of {fmt(points[shown].weekStart)}
						<span>{points[shown].quizzes} {points[shown].quizzes === 1 ? "quiz" : "quizzes"}</span>
					</div>
				)}
			</div>
			<details className="trend-table">
				<summary>Show as table</summary>
				<table>
					<thead><tr><th>Week of</th><th>Quizzes</th><th>Accuracy</th></tr></thead>
					<tbody>{points.map((p) => <tr key={p.weekStart}><td>{fmt(p.weekStart)}</td><td>{p.quizzes}</td><td>{p.percent}%</td></tr>)}</tbody>
				</table>
			</details>
		</div>
	);
}
