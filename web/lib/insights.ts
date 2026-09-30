import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { check } from "./db";
import { getTeamFilm, signClip, type Org } from "./film";
import { weakSpots, type FactAnswer, type WeakSpot } from "./insightsCore";
import { clipLabel } from "./questions";
import type { ClipRef } from "./types";

const PAGE = 1000;
const CLIPS_PER_SPOT = 2;

/** Opponents that signed-in players have been quizzed on, most-quizzed first. */
export async function quizzedTeams(db: SupabaseClient, orgId: string): Promise<string[]> {
	const rows = check(await db.from("quiz_attempts").select("team, answers!inner(question_idx)").eq("org_id", orgId).not("member_id", "is", null).limit(5000), "quizzed teams") ?? [];
	const counts = new Map<string, number>();
	for (const r of rows) counts.set(r.team, (counts.get(r.team) ?? 0) + 1);
	return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([team]) => team);
}

/** Every signed-in answer about one opponent, solo and live. */
async function factAnswers(db: SupabaseClient, orgId: string, team: string): Promise<FactAnswer[]> {
	const out: FactAnswer[] = [];
	for (let from = 0; ; from += PAGE) {
		const rows =
			check(
				await db
					.from("answers")
					.select("fact_key, is_correct, correct_answer, clip_id, confidence, attempt:quiz_attempts!inner(org_id, team, member:members!inner(display_name))")
					.eq("attempt.org_id", orgId)
					.eq("attempt.team", team)
					.order("attempt_id")
					.order("question_idx")
					.range(from, from + PAGE - 1),
				"answers",
			) ?? [];
		for (const r of rows) {
			const attempt = (Array.isArray(r.attempt) ? r.attempt[0] : r.attempt) as { member: { display_name: string } | { display_name: string }[] };
			const member = Array.isArray(attempt.member) ? attempt.member[0] : attempt.member;
			out.push({ factKey: r.fact_key, isCorrect: r.is_correct, correctAnswer: r.correct_answer, clipId: r.clip_id, confidence: r.confidence, name: member.display_name });
		}
		if (rows.length < PAGE) return out;
	}
}

export type WeakSpotWithClips = WeakSpot & { clips: ClipRef[] };

/**
 * The team's weakest tendencies against one opponent, each with up to two
 * clips to review: the clips players actually missed, or, for stat questions,
 * clips of that player running that play.
 */
export async function teamWeakSpots(db: SupabaseClient, org: Org, team: string): Promise<WeakSpotWithClips[]> {
	const [answers, film] = await Promise.all([factAnswers(db, org.id, team), getTeamFilm(org, team)]);
	const spots = weakSpots(answers);
	const uploaded = film.clips.filter((c) => c.video_uploaded);
	const byId = new Map(uploaded.map((c) => [c.id, c]));
	return Promise.all(
		spots.map(async (spot) => {
			let picks = spot.clipIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
			if (!picks.length && (spot.player || spot.playType)) {
				picks = uploaded.filter((c) => c.actions.some((a) => (!spot.player || a.player === spot.player) && (!spot.playType || a.play_type === spot.playType)));
			}
			const clips = await Promise.all(
				picks.slice(0, CLIPS_PER_SPOT).map((c) => signClip({ id: c.id, videoKey: c.video_key, label: clipLabel(c, film.games[c.game_id]), pause: null })),
			);
			return { ...spot, clips: clips.filter((c): c is ClipRef => c !== null) };
		}),
	);
}
