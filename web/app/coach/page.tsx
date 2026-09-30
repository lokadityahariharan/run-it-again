import Link from "next/link";
import { removeMember, rotateCode, updateTeamSettings } from "@/app/actions";
import { requireCoach } from "@/lib/auth";
import { adminDb, check } from "@/lib/db";
import { getOrg, listTeams } from "@/lib/film";
import { accuracy, confidenceRows, listAttempts, type AttemptRow } from "@/lib/results";
import AttemptsTable from "./_components/AttemptsTable";
import { pct, when } from "./_components/format";

export default async function CoachPage({ searchParams }: PageProps<"/coach">) {
	const session = await requireCoach();
	const params = await searchParams;
	const db = adminDb();
	const org = await getOrg(session.orgId);
	const [{ data: codes }, members, { rows: attempts }, teams, rated] = await Promise.all([
		db.from("org_codes").select("player_code, coach_code").eq("org_id", session.orgId).maybeSingle(),
		db.from("members").select("id, display_name, role").eq("org_id", session.orgId).order("display_name").then((r) => check(r, "members") ?? []),
		listAttempts(db, session.orgId, { all: true }),
		listTeams({ ...org, self_scout_enabled: false }), // opponents only for "upcoming"
		confidenceRows(db, session.orgId),
	]);
	const sureMisses = new Map<string, number>();
	for (const r of rated) if (r.confidence === 3 && !r.correct) sureMisses.set(r.memberId, (sureMisses.get(r.memberId) ?? 0) + 1);

	const byMember = new Map<string, AttemptRow[]>();
	for (const a of attempts) byMember.set(a.memberId, [...(byMember.get(a.memberId) ?? []), a]);

	return (
		<div className="stack">
			<section className="panel">
				<div className="meta">Players</div>
				<h2 className="page-title">Scores by player</h2>
				<p className="hint">Click a name to see every quiz they&apos;ve taken, solo and live.</p>
				{params.error === "self" && <p className="error-text">You can&apos;t remove yourself.</p>}
				<div className="table-wrap">
					<table>
						<thead>
							<tr><th>Name</th><th>Quizzes</th><th>Solo accuracy</th><th>Live accuracy</th><th title="Answers they said they were certain about, but got wrong">Certain but wrong</th><th>Last quiz</th><th /></tr>
						</thead>
						<tbody>
							{members.map((m) => {
								const mine = byMember.get(m.id) ?? [];
								return (
									<tr key={m.id}>
										<td>
											<Link href={`/coach/players/${m.id}`}>{m.display_name}</Link>
											{m.role === "coach" && <span className="tag">coach</span>}
										</td>
										<td>{mine.length}</td>
										<td>{pct(accuracy(mine.filter((a) => a.mode === "solo")))}</td>
										<td>{pct(accuracy(mine.filter((a) => a.mode === "live")))}</td>
										<td>{sureMisses.get(m.id) ?? 0}</td>
										<td>{mine[0] ? `${when(mine[0].startedAt)} · ${mine[0].team}` : "—"}</td>
										<td>
											{m.id !== session.memberId && (
												<details className="remove">
													<summary>Remove</summary>
													<form action={removeMember}>
														<input type="hidden" name="id" value={m.id} />
														<button className="button small" type="submit">Remove {m.display_name}</button>
													</form>
												</details>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
				{!members.length && <p className="hint">No one has signed in yet. Share the player code.</p>}
			</section>

			<section className="panel">
				<div className="row spread">
					<div>
						<div className="meta">Recent</div>
						<h2 className="page-title">Latest quizzes</h2>
					</div>
					<Link className="button secondary small" href="/coach/quizzes">See all quizzes</Link>
				</div>
				<AttemptsTable rows={attempts.slice(0, 10)} />
			</section>

			<section className="panel">
				<div className="meta">Settings</div>
				<h2 className="page-title">Team settings</h2>
				{params.saved && <p className="saved-text">Saved.</p>}
				{params.error === "team" && <p className="error-text">Pick an opponent from the list.</p>}
				<form action={updateTeamSettings} className="settings">
					<label htmlFor="upcoming">Upcoming opponent</label>
					<select id="upcoming" name="upcoming" defaultValue={org.upcoming_opponent ?? ""}>
						<option value="">None (first team with video)</option>
						{teams.map((t) => <option key={t.name} value={t.name}>{t.name}{t.videoClips ? "" : " (stats only)"}</option>)}
					</select>
					<p className="hint">The default team for solo quizzes, live sessions, and weak spots.</p>
					<label className="check">
						<input type="checkbox" name="selfScout" defaultChecked={org.self_scout_enabled} /> Self-scout: let players quiz on {org.home_team}&apos;s own possessions
					</label>
					<button className="button small" type="submit">Save settings</button>
				</form>
			</section>

			<section className="panel">
				<div className="meta">Sign-in</div>
				<h2 className="page-title">Team codes</h2>
				{codes ? (
					<div className="codes">
						<CodeCard label="Player code" code={codes.player_code} kind="player" note="Share with players to sign in." />
						<CodeCard label="Coach code" code={codes.coach_code} kind="coach" note="Unlocks this dashboard and hosting. Keep it to staff." />
					</div>
				) : (
					<p className="error-text">No codes yet. Run <code>python3 ingest/publish.py codes</code> to create them.</p>
				)}
			</section>
		</div>
	);
}

function CodeCard({ label, code, kind, note }: { label: string; code: string; kind: "player" | "coach"; note: string }) {
	return (
		<div className="code-card">
			<label>{label}</label>
			<div className="code">{code}</div>
			<p className="hint">{note}</p>
			<details className="remove">
				<summary>Change code</summary>
				<form action={rotateCode}>
					<input type="hidden" name="kind" value={kind} />
					<button className="button small" type="submit">Make a new {kind} code</button>
					<p className="hint">The old code stops working for new sign-ins. People already signed in stay signed in.</p>
				</form>
			</details>
		</div>
	);
}
