import Link from "next/link";
import type { AttemptRow } from "@/lib/results";
import { styleName, when } from "./format";

/** One row per quiz. Live rows link to that session's full results. */
export default function AttemptsTable({ rows, showPlayer = true }: { rows: AttemptRow[]; showPlayer?: boolean }) {
	if (!rows.length) return <p className="hint">No quizzes yet.</p>;
	return (
		<div className="table-wrap">
			<table>
				<thead>
					<tr>
						<th>When</th>
						{showPlayer && <th>Player</th>}
						<th>Opponent</th>
						<th>Style</th>
						<th>Score</th>
						<th />
					</tr>
				</thead>
				<tbody>
					{rows.map((a) => {
						const unfinished = a.mode === "solo" && !a.finished;
						return (
							<tr key={a.id}>
								<td>{when(a.startedAt)}</td>
								{showPlayer && <td><Link href={`/coach/players/${a.memberId}`}>{a.name}</Link></td>}
								<td>{a.team}</td>
								<td>{a.mode === "live" && a.liveSessionId ? <Link href={`/coach/sessions/${a.liveSessionId}`}>{styleName(a.mode)}</Link> : styleName(a.mode)}</td>
								<td>
									{a.score}/{unfinished ? a.answered : a.total}
									{unfinished && <span className="tag">stopped at {a.answered} of {a.total}</span>}
								</td>
								<td><Link href={`/coach/quizzes/${a.id}`}>Answers</Link></td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
