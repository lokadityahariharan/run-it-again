import Link from "next/link";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { listActiveSessions } from "@/lib/live";

/** The address on the projector. One session running → go straight in. */
export default async function LiveIndex() {
	const session = await requireMember();
	const live = await listActiveSessions(adminDb(), session.orgId);
	if (live.length === 1) redirect(`/live/${live[0].id}`);
	return (
		<section className="panel narrow">
			<div className="meta">Live sessions</div>
			{live.length ? (
				<>
					<h2>Pick your session.</h2>
					{live.map((s) => (
						<div key={s.id} className="row spread session-row">
							<span><strong>{s.team}</strong>{s.host && ` · ${s.host}`} · #{s.joinCode}</span>
							<Link className="button" href={`/live/${s.id}`}>Join</Link>
						</div>
					))}
				</>
			) : (
				<>
					<h2>No live session right now.</h2>
					<p>When your coach starts one, it shows up here and on the home page.</p>
					<Link className="button" href="/">Back to quizzes</Link>
				</>
			)}
		</section>
	);
}
