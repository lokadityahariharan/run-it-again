import Link from "next/link";
import { requireCoach } from "@/lib/auth";
import { adminDb, check } from "@/lib/db";
import { listAttempts, PAGE_SIZE, type Mode } from "@/lib/results";
import AttemptsTable from "../_components/AttemptsTable";

export default async function AllQuizzes({ searchParams }: PageProps<"/coach/quizzes">) {
	const session = await requireCoach();
	const params = await searchParams;
	const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);
	const memberId = one(params.player);
	const team = one(params.team);
	const mode = one(params.style) as Mode | undefined;
	const page = Math.max(0, Number(one(params.page) ?? 0) || 0);

	const db = adminDb();
	const [members, teams, { rows, count }] = await Promise.all([
		db.from("members").select("id, display_name").eq("org_id", session.orgId).order("display_name").then((r) => check(r, "members") ?? []),
		db.from("quiz_attempts").select("team").eq("org_id", session.orgId).not("member_id", "is", null).limit(5000).then((r) => [...new Set((check(r, "teams") ?? []).map((t) => t.team))].sort()),
		listAttempts(db, session.orgId, { memberId, team, mode: mode === "solo" || mode === "live" ? mode : undefined, page }),
	]);
	const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
	const link = (p: number) => `/coach/quizzes?${new URLSearchParams({ ...(memberId && { player: memberId }), ...(team && { team }), ...(mode && { style: mode }), page: String(p) })}`;

	return (
		<section className="panel">
			<div className="meta">All quizzes</div>
			<h2 className="page-title">{count} {count === 1 ? "quiz" : "quizzes"}</h2>
			<form className="filters" method="get">
				<label>Player
					<select name="player" defaultValue={memberId ?? ""}>
						<option value="">Everyone</option>
						{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
					</select>
				</label>
				<label>Opponent
					<select name="team" defaultValue={team ?? ""}>
						<option value="">All opponents</option>
						{teams.map((t) => <option key={t} value={t}>{t}</option>)}
					</select>
				</label>
				<label>Style
					<select name="style" defaultValue={mode ?? ""}>
						<option value="">Solo and live</option>
						<option value="solo">Solo (Edpuzzle-style)</option>
						<option value="live">Live (Kahoot-style)</option>
					</select>
				</label>
				<button className="button small" type="submit">Filter</button>
			</form>
			<AttemptsTable rows={rows} />
			{pages > 1 && (
				<div className="row spread next-row">
					{page > 0 ? <Link className="button secondary small" href={link(page - 1)}>← Newer</Link> : <span />}
					<span className="hint">Page {page + 1} of {pages}</span>
					{page + 1 < pages ? <Link className="button secondary small" href={link(page + 1)}>Older →</Link> : <span />}
				</div>
			)}
		</section>
	);
}
