import "server-only";
import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { QuizError, recordAnswer, setConfidence } from "./attempts";
import { check, must } from "./db";
import { standings, type Standing } from "./kahoot";
import { acceptsAnswers, answerMsLeft, transition, type HostView, type LiveAction, type LivePosition, type LiveStatus, type PlayerView } from "./liveState";
import type { Session } from "./session";
import { CERTAIN, type ClipRef, type Confidence, type Question } from "./types";

const ACTIVE_HOURS = 3;
const UNIQUE_VIOLATION = "23505";

interface LiveRow {
	id: string;
	org_id: string;
	team: string;
	join_code: string;
	status: LiveStatus;
	current_question: number;
	phase_started_at: string | null;
	questions: Question[];
}

type Signer = (ref: ClipRef | null) => Promise<ClipRef | null>;

async function getRow(db: SupabaseClient, id: string, orgId: string): Promise<LiveRow> {
	const { data } = await db.from("live_sessions").select("id, org_id, team, join_code, status, current_question, phase_started_at, questions").eq("id", id).maybeSingle();
	if (!data || data.org_id !== orgId) throw new QuizError("Live session not found.");
	return data as LiveRow;
}

async function participants(db: SupabaseClient, id: string): Promise<{ id: string; member_id: string; score: number | null; total: number; name: string }[]> {
	const rows = check(await db.from("quiz_attempts").select("id, member_id, score, total, member:members(display_name)").eq("live_session_id", id), "participants") ?? [];
	return rows.map((r) => {
		const member = (Array.isArray(r.member) ? r.member[0] : r.member) as { display_name: string } | null;
		return { id: r.id, member_id: r.member_id, score: r.score, total: r.total, name: member?.display_name ?? "Removed player" };
	});
}

async function answersFor(db: SupabaseClient, attemptIds: string[], index?: number): Promise<{ attempt_id: string; question_idx: number; chosen: string | null; is_correct: boolean; confidence: number | null; answered_ms: number | null }[]> {
	if (!attemptIds.length) return [];
	let query = db.from("answers").select("attempt_id, question_idx, chosen, is_correct, confidence, answered_ms").in("attempt_id", attemptIds);
	if (index !== undefined) query = query.eq("question_idx", index);
	return check(await query, "answers") ?? [];
}

export async function createLiveSession(db: SupabaseClient, input: { orgId: string; hostId: string; team: string; questions: Question[] }): Promise<string> {
	const row = must(
		await db
			.from("live_sessions")
			.insert({ org_id: input.orgId, host_member_id: input.hostId, team: input.team, questions: input.questions, join_code: String(randomInt(1000, 10000)), status: "lobby" })
			.select("id")
			.single(),
		"create live session",
	);
	return row.id;
}

export async function listActiveSessions(db: SupabaseClient, orgId: string): Promise<{ id: string; team: string; status: LiveStatus; joinCode: string; host: string | null }[]> {
	const since = new Date(Date.now() - ACTIVE_HOURS * 3600 * 1000).toISOString();
	const rows = check(
		await db.from("live_sessions").select("id, team, status, join_code, created_at, host:members(display_name)").eq("org_id", orgId).neq("status", "finished").gte("created_at", since).order("created_at", { ascending: false }),
		"active sessions",
	);
	return (rows ?? []).map((row) => {
		const host = row.host as { display_name: string } | { display_name: string }[] | null;
		return { id: row.id, team: row.team, status: row.status, joinCode: row.join_code, host: (Array.isArray(host) ? host[0] : host)?.display_name ?? null };
	});
}

/**
 * Move the session forward. `expected` is where the host thinks it is, so a
 * double-click or a second host tab can't skip a question. Returns whether it moved.
 */
export async function advance(db: SupabaseClient, input: { id: string; orgId: string; action: LiveAction; expected: LivePosition }): Promise<boolean> {
	const row = await getRow(db, input.id, input.orgId);
	const { status, question } = input.expected;
	if (row.status !== status || row.current_question !== question) return false;
	const next = transition({ status, question }, input.action, row.questions.map((q) => q.clip !== null));
	if (!next) return false;
	const moved = check(
		await db
			.from("live_sessions")
			.update({ status: next.status, current_question: next.question, phase_started_at: new Date().toISOString() })
			.eq("id", input.id)
			.eq("status", status)
			.eq("current_question", question)
			.select("id"),
		"advance",
	);
	if (!moved?.length) return false;
	if (next.status === "finished") {
		check(await db.from("quiz_attempts").update({ finished_at: new Date().toISOString() }).eq("live_session_id", input.id).is("finished_at", null), "finish attempts");
	}
	return true;
}

/** Join (idempotent). Returns the member's attempt id for this session. */
export async function joinSession(db: SupabaseClient, input: { id: string; session: Session }): Promise<string> {
	const row = await getRow(db, input.id, input.session.orgId);
	const find = async () => (await db.from("quiz_attempts").select("id").eq("live_session_id", input.id).eq("member_id", input.session.memberId).maybeSingle()).data?.id as string | undefined;
	const existing = await find();
	if (existing) return existing;
	if (row.status === "finished") throw new QuizError("That session has ended.");
	const { data, error } = await db
		.from("quiz_attempts")
		.insert({ org_id: row.org_id, member_id: input.session.memberId, team: row.team, mode: "live", live_session_id: input.id, total: row.questions.length, score: 0 })
		.select("id")
		.single();
	if (!error) return data.id;
	if (error.code === UNIQUE_VIOLATION) return (await find())!;
	throw new Error(`join session: ${error.message}`);
}

/** Lock in a live answer. Correctness isn't revealed until the host reveals. */
export async function submitLiveAnswer(db: SupabaseClient, input: { id: string; session: Session; index: number; choice: string }): Promise<{ accepted: boolean; answered: number }> {
	const row = await getRow(db, input.id, input.session.orgId);
	const question = row.questions[input.index];
	if (!question || !question.choices.includes(input.choice)) throw new QuizError("That isn't one of the choices.");
	if (row.current_question !== input.index || !acceptsAnswers(row.status, row.phase_started_at)) return { accepted: false, answered: -1 };
	const attemptId = await joinSession(db, { id: input.id, session: input.session });
	const ms = row.phase_started_at ? Date.now() - Date.parse(row.phase_started_at) : null;
	const counted = await recordAnswer(db, attemptId, input.index, question, input.choice, ms);
	const all = await participants(db, input.id);
	const answered = (await answersFor(db, all.map((a) => a.id), input.index)).length;
	return { accepted: counted === input.choice, answered };
}

/** "How sure were you?" for a live answer already locked in. Only until answers close. */
export async function rateLiveAnswer(db: SupabaseClient, input: { id: string; session: Session; index: number; confidence: Confidence }): Promise<boolean> {
	const row = await getRow(db, input.id, input.session.orgId);
	if (row.current_question !== input.index || !acceptsAnswers(row.status, row.phase_started_at)) return false;
	const { data: attempt } = await db.from("quiz_attempts").select("id").eq("live_session_id", input.id).eq("member_id", input.session.memberId).maybeSingle();
	if (!attempt) return false;
	await setConfidence(db, attempt.id, input.index, input.confidence);
	return true;
}

/**
 * The live leaderboard. It counts questions up to the one being revealed (or
 * all of them once finished), never the question still open.
 */
async function leaderboard(db: SupabaseClient, row: LiveRow, people: { id: string; name: string }[]): Promise<Standing[] | null> {
	const through = row.status === "reveal" ? row.current_question : row.status === "finished" ? row.questions.length - 1 : row.current_question - 1;
	if (through < 0 || row.status === "lobby") return null;
	const answers = await answersFor(db, people.map((p) => p.id));
	return standings(people, answers.map((a) => ({ attemptId: a.attempt_id, index: a.question_idx, correct: a.is_correct, ms: a.answered_ms })), through);
}

export async function hostView(db: SupabaseClient, input: { id: string; orgId: string; sign: Signer }): Promise<HostView> {
	const row = await getRow(db, input.id, input.orgId);
	const people = await participants(db, input.id);
	const ids = people.map((p) => p.id);
	const inQuestion = row.status === "watching" || row.status === "answering" || row.status === "reveal";
	const question = inQuestion ? row.questions[row.current_question] : null;
	const current = question ? await answersFor(db, ids, row.current_question) : [];

	let summary: HostView["summary"] = null;
	if (row.status === "finished") {
		const all = await answersFor(db, ids);
		const questions = row.questions.map((q, i) => ({
			prompt: q.prompt,
			percentCorrect: people.length ? Math.round((100 * all.filter((a) => a.question_idx === i && a.is_correct).length) / people.length) : 0,
		}));
		const averagePercent = questions.length ? Math.round(questions.reduce((sum, q) => sum + q.percentCorrect, 0) / questions.length) : 0;
		summary = { averagePercent, questions };
	}

	return {
		id: row.id,
		team: row.team,
		status: row.status,
		joinCode: row.join_code,
		participants: people.length,
		answered: current.length,
		msLeft: answerMsLeft(row.status, row.phase_started_at),
		question: question && { index: row.current_question, total: row.questions.length, type: question.type, prompt: question.prompt, choices: question.choices, clip: await input.sign(question.clip) },
		reveal:
			question && row.status === "reveal"
				? {
						answer: question.answer,
						detail: question.detail,
						split: question.choices.map((choice) => ({ choice, count: current.filter((a) => a.chosen === choice).length })),
						noAnswer: Math.max(0, people.length - current.length),
						sureButWrong: current.filter((a) => !a.is_correct && a.confidence === CERTAIN).length,
						evidence: await input.sign(question.evidence),
					}
				: null,
		summary,
		leaderboard: row.status === "reveal" || row.status === "finished" ? await leaderboard(db, row, people) : null,
	};
}

export async function playerView(db: SupabaseClient, input: { id: string; session: Session }): Promise<PlayerView> {
	const row = await getRow(db, input.id, input.session.orgId);
	const { data: attempt } = await db.from("quiz_attempts").select("id, score, total").eq("live_session_id", input.id).eq("member_id", input.session.memberId).maybeSingle();
	const board = attempt && (row.status === "reveal" || row.status === "finished") ? await leaderboard(db, row, await participants(db, input.id)) : null;
	const me = board?.find((s) => s.id === attempt?.id);
	const inQuestion = row.status === "watching" || row.status === "answering" || row.status === "reveal";
	const question = inQuestion ? row.questions[row.current_question] : null;
	const mine = attempt && question ? (await answersFor(db, [attempt.id], row.current_question))[0] : undefined;
	return {
		id: row.id,
		team: row.team,
		status: row.status,
		joined: Boolean(attempt),
		msLeft: answerMsLeft(row.status, row.phase_started_at),
		// Choices appear on phones only once answers open.
		question: question && { index: row.current_question, total: row.questions.length, type: question.type, prompt: question.prompt, choices: row.status === "watching" ? [] : question.choices },
		myChoice: mine?.chosen ?? null,
		myConfidence: (mine?.confidence as Confidence | null) ?? null,
		reveal: question && row.status === "reveal" ? { answer: question.answer, correct: mine?.is_correct ?? false, detail: question.detail } : null,
		final: row.status === "finished" && attempt ? { score: attempt.score ?? 0, total: attempt.total } : null,
		standing: me && board ? { points: me.points, lastPoints: me.lastPoints, streak: me.streak, rank: me.rank, of: board.length } : null,
	};
}
