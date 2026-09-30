import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { check } from "./db";
import type { Question } from "./types";

export const PAGE_SIZE = 50;

export type Mode = "solo" | "live";

export interface AttemptRow {
	id: string;
	memberId: string;
	name: string;
	team: string;
	mode: Mode;
	score: number;
	total: number;
	answered: number;
	startedAt: string;
	finished: boolean;
	liveSessionId: string | null;
}

/**
 * Accuracy for one quiz. Live: missed questions count against you (score/total).
 * Solo: an unfinished quiz is judged on what was answered so far.
 */
export function accuracy(rows: Pick<AttemptRow, "mode" | "score" | "total" | "answered">[]): number | null {
	const correct = rows.reduce((sum, r) => sum + r.score, 0);
	const asked = rows.reduce((sum, r) => sum + (r.mode === "live" ? r.total : r.answered), 0);
	return asked ? Math.round((100 * correct) / asked) : null;
}

/**
 * Signed-in members' quizzes that have at least one answer (opening a quiz and
 * leaving without answering isn't a result), newest first.
 */
export async function listAttempts(db: SupabaseClient, orgId: string, filter: { memberId?: string; team?: string; mode?: Mode; page?: number; all?: boolean } = {}): Promise<{ rows: AttemptRow[]; count: number }> {
	let query = db
		.from("quiz_attempts")
		.select("id, member_id, team, mode, score, total, started_at, finished_at, live_session_id, member:members!inner(display_name), answers!inner(question_idx)", { count: "exact" })
		.eq("org_id", orgId)
		.order("started_at", { ascending: false });
	if (filter.memberId) query = query.eq("member_id", filter.memberId);
	if (filter.team) query = query.eq("team", filter.team);
	if (filter.mode) query = query.eq("mode", filter.mode);
	if (!filter.all) {
		const page = Math.max(0, filter.page ?? 0);
		query = query.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
	}
	const { data, count, error } = await query;
	if (error) throw new Error(`attempts: ${error.message}`);
	return {
		count: count ?? 0,
		rows: (data ?? []).map((a) => {
			const member = a.member as unknown as { display_name: string } | { display_name: string }[];
			return {
				id: a.id,
				memberId: a.member_id,
				name: (Array.isArray(member) ? member[0] : member)?.display_name ?? "",
				team: a.team,
				mode: a.mode,
				score: a.score ?? 0,
				total: a.total,
				answered: (a.answers as unknown[]).length,
				startedAt: a.started_at,
				finished: Boolean(a.finished_at),
				liveSessionId: a.live_session_id,
			};
		}),
	};
}

export interface SessionSummary {
	id: string;
	team: string;
	status: string;
	createdAt: string;
	joinCode: string;
	players: number;
	averagePercent: number | null;
}

export async function listLiveSessions(db: SupabaseClient, orgId: string): Promise<SessionSummary[]> {
	const rows = check(
		await db.from("live_sessions").select("id, team, status, created_at, join_code, attempts:quiz_attempts(score, total)").eq("org_id", orgId).order("created_at", { ascending: false }).limit(200),
		"live sessions",
	) ?? [];
	return rows.map((s) => {
		const attempts = (s.attempts ?? []) as { score: number | null; total: number }[];
		const total = attempts.reduce((sum, a) => sum + a.total, 0);
		return {
			id: s.id,
			team: s.team,
			status: s.status,
			createdAt: s.created_at,
			joinCode: s.join_code,
			players: attempts.length,
			averagePercent: total ? Math.round((100 * attempts.reduce((sum, a) => sum + (a.score ?? 0), 0)) / total) : null,
		};
	});
}

export interface SessionResults {
	team: string;
	status: string;
	createdAt: string;
	questions: { prompt: string; answer: string; type: string }[];
	players: { name: string; score: number; total: number; answers: ({ chosen: string | null; correct: boolean; confidence: number | null } | null)[] }[];
}

/** Every player's answer to every question in one live session, by name (coach only). */
export async function liveSessionResults(db: SupabaseClient, orgId: string, id: string): Promise<SessionResults | null> {
	const { data: session } = await db.from("live_sessions").select("org_id, team, status, created_at, questions").eq("id", id).maybeSingle();
	if (!session || session.org_id !== orgId) return null;
	const questions = session.questions as Question[];
	const attempts = check(await db.from("quiz_attempts").select("id, score, total, member:members(display_name)").eq("live_session_id", id), "session attempts") ?? [];
	const answers = attempts.length ? check(await db.from("answers").select("attempt_id, question_idx, chosen, is_correct, confidence").in("attempt_id", attempts.map((a) => a.id)), "session answers") ?? [] : [];
	const players = attempts.map((a) => {
		const member = a.member as unknown as { display_name: string } | { display_name: string }[] | null;
		const mine = new Map(answers.filter((x) => x.attempt_id === a.id).map((x) => [x.question_idx, { chosen: x.chosen, correct: x.is_correct, confidence: x.confidence }]));
		return {
			name: (Array.isArray(member) ? member[0] : member)?.display_name ?? "Removed player",
			score: a.score ?? 0,
			total: a.total,
			answers: questions.map((_, i) => mine.get(i) ?? null),
		};
	});
	players.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
	return {
		team: session.team,
		status: session.status,
		createdAt: session.created_at,
		questions: questions.map((q) => ({ prompt: q.prompt, answer: q.answer, type: q.type })),
		players,
	};
}

export interface AttemptDetail {
	id: string;
	name: string;
	memberId: string;
	team: string;
	mode: Mode;
	startedAt: string;
	score: number;
	total: number;
	liveSessionId: string | null;
	questions: { prompt: string; answer: string; chosen: string | null; answered: boolean; correct: boolean; confidence: number | null }[];
}

/** One quiz, question by question: what they picked, whether it was right, and how sure they were. */
export async function attemptDetail(db: SupabaseClient, orgId: string, attemptId: string): Promise<AttemptDetail | null> {
	const { data: a } = await db
		.from("quiz_attempts")
		.select("id, org_id, member_id, team, mode, score, total, started_at, live_session_id, questions, member:members(display_name)")
		.eq("id", attemptId)
		.maybeSingle();
	if (!a || a.org_id !== orgId || !a.member_id) return null;
	let questions = a.questions as Question[];
	if (a.mode === "live" && a.live_session_id) {
		const { data: s } = await db.from("live_sessions").select("questions").eq("id", a.live_session_id).maybeSingle();
		questions = (s?.questions as Question[]) ?? [];
	}
	const answers = check(await db.from("answers").select("question_idx, chosen, is_correct, confidence").eq("attempt_id", attemptId), "attempt answers") ?? [];
	const byIndex = new Map(answers.map((x) => [x.question_idx, x]));
	const member = a.member as unknown as { display_name: string } | { display_name: string }[] | null;
	return {
		id: a.id,
		name: (Array.isArray(member) ? member[0] : member)?.display_name ?? "Removed player",
		memberId: a.member_id,
		team: a.team,
		mode: a.mode,
		startedAt: a.started_at,
		score: a.score ?? 0,
		total: a.total,
		liveSessionId: a.live_session_id,
		questions: questions.map((q, i) => {
			const x = byIndex.get(i);
			return { prompt: q.prompt, answer: q.answer, chosen: x?.chosen ?? null, answered: Boolean(x), correct: x?.is_correct ?? false, confidence: x?.confidence ?? null };
		}),
	};
}

export interface ConfidenceRow {
	memberId: string;
	confidence: number | null;
	correct: boolean;
}

/** Every rated or unrated answer by signed-in players (optionally one player), for "how sure vs. how right". */
export async function confidenceRows(db: SupabaseClient, orgId: string, memberId?: string): Promise<ConfidenceRow[]> {
	const out: ConfidenceRow[] = [];
	for (let from = 0; ; from += 1000) {
		let query = db.from("answers").select("is_correct, confidence, attempt:quiz_attempts!inner(org_id, member_id)").eq("attempt.org_id", orgId).not("attempt.member_id", "is", null);
		if (memberId) query = query.eq("attempt.member_id", memberId);
		const rows = check(await query.order("attempt_id").order("question_idx").range(from, from + 999), "confidence rows") ?? [];
		for (const r of rows) {
			const attempt = (Array.isArray(r.attempt) ? r.attempt[0] : r.attempt) as { member_id: string };
			out.push({ memberId: attempt.member_id, confidence: r.confidence, correct: r.is_correct });
		}
		if (rows.length < 1000) return out;
	}
}

/** Per confidence level: how many answers, and how many were right. Level 0 = not rated. */
export function confidenceBreakdown(rows: Pick<ConfidenceRow, "confidence" | "correct">[]): { level: 0 | 1 | 2 | 3; answered: number; correct: number }[] {
	return ([3, 2, 1, 0] as const).map((level) => {
		const at = rows.filter((r) => (r.confidence ?? 0) === level);
		return { level, answered: at.length, correct: at.filter((r) => r.correct).length };
	});
}
