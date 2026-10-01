/**
 * End-to-end checks against the real Supabase project (schema.sql must be applied).
 * Everything runs inside a throwaway org that's deleted afterwards.
 * Skipped when SUPABASE_SECRET_KEY isn't available.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerSolo, createSoloAttempt, QuizError } from "./attempts";
import { adminDb, publicDb } from "./db";
import { quizzedTeams, teamWeakSpots } from "./insights";
import { advance, createLiveSession, hostView, joinSession, listActiveSessions, playerView, rateLiveAnswer, submitLiveAnswer } from "./live";
import { accuracy, attemptDetail, confidenceBreakdown, confidenceRows, listAttempts, liveSessionResults } from "./results";
import { generateCode, type Session } from "./session";
import type { ClipRef, Question } from "./types";

const enabled = Boolean(process.env.SUPABASE_SECRET_KEY && process.env.NEXT_PUBLIC_SUPABASE_URL);
const orgId = `test-${randomUUID().slice(0, 8)}`;
const sign = async (ref: ClipRef | null) => (ref ? { ...ref, url: "signed" } : null);

describe.skipIf(!enabled)("solo and live flows (real database)", () => {
	const db = enabled ? adminDb() : (null as never);
	let coach: Session, p1: Session, p2: Session;
	let questions: Question[];

	beforeAll(async () => {
		const { error: orgError } = await db.from("orgs").insert({ id: orgId, name: "Test", home_team: "Test Home", home_code: "TST" });
		if (orgError) throw new Error(`Couldn't create test org (is schema.sql applied?): ${orgError.message}`);
		await db.from("org_codes").insert({ org_id: orgId, player_code: generateCode(8), coach_code: generateCode(8) });
		const { data: members, error } = await db.from("members").insert([
			{ org_id: orgId, display_name: "Coach", role: "coach" },
			{ org_id: orgId, display_name: "P One", role: "player" },
			{ org_id: orgId, display_name: "P Two", role: "player" },
		]).select("id, display_name, role");
		if (error) throw error;
		const as = (name: string): Session => {
			const m = members!.find((x) => x.display_name === name)!;
			return { memberId: m.id, orgId, name, role: m.role, issuedAt: Date.now() };
		};
		[coach, p1, p2] = [as("Coach"), as("P One"), as("P Two")];
		const { data: clip } = await db.from("clips").select("id, video_key").limit(1).single();
		questions = [
			{ type: "name_play_type", prompt: "What play type is this?", choices: ["A", "B", "C", "D"], answer: "A", detail: "d0", factKey: "f0", clip: { id: clip!.id, videoKey: clip!.video_key, label: "", pause: null }, evidence: null },
			{ type: "stat_true_false", prompt: "True or false?", choices: ["True", "False"], answer: "True", detail: "d1", factKey: "f1", clip: null, evidence: null },
		];
	});

	afterAll(async () => {
		if (enabled) await db.from("orgs").delete().eq("id", orgId); // cascades to everything above
	});

	it("keeps member data and scoring away from the public key", async () => {
		const { data } = await publicDb().from("members").select("id").eq("org_id", orgId);
		expect(data).toEqual([]);
		const { data: codes } = await publicDb().from("org_codes").select("*").eq("org_id", orgId);
		expect(codes).toEqual([]);
		const { error } = await publicDb().rpc("record_answer", { p_attempt: randomUUID(), p_idx: 0, p_type: "x", p_fact: "x", p_clip: null, p_chosen: "A", p_correct_answer: "A", p_ms: 0 });
		expect(error).not.toBeNull();
	});

	it("scores a solo quiz on the server", async () => {
		const attemptId = await createSoloAttempt(db, { orgId, memberId: p1.memberId, team: "Opp", questions });
		const first = await answerSolo(db, { attemptId, index: 0, choice: "A", ms: 1200, memberId: p1.memberId, confidence: 2 });
		expect(first.reveal).toMatchObject({ correct: true, answer: "A", detail: "d0" });
		// A second answer to the same question doesn't change anything.
		expect((await answerSolo(db, { attemptId, index: 0, choice: "B", ms: 10, memberId: p1.memberId })).reveal.correct).toBe(true);
		await expect(answerSolo(db, { attemptId, index: 1, choice: "True", ms: 1, memberId: p2.memberId })).rejects.toBeInstanceOf(QuizError);
		await expect(answerSolo(db, { attemptId, index: 1, choice: "Maybe", ms: 1, memberId: p1.memberId })).rejects.toBeInstanceOf(QuizError);
		expect((await answerSolo(db, { attemptId, index: 1, choice: null, ms: null, memberId: p1.memberId })).reveal.correct).toBe(false);
		const { data: rated } = await db.from("answers").select("question_idx, confidence").eq("attempt_id", attemptId).order("question_idx");
		expect(rated).toEqual([{ question_idx: 0, confidence: 2 }, { question_idx: 1, confidence: null }]); // timeouts aren't rated
		const { data } = await db.from("quiz_attempts").select("score, finished_at").eq("id", attemptId).single();
		expect(data!.score).toBe(1);
		expect(data!.finished_at).not.toBeNull();
	});

	it("runs a live session end to end", async () => {
		const id = await createLiveSession(db, { orgId, hostId: coach.memberId, team: "Opp", questions });
		expect((await listActiveSessions(db, orgId)).map((s) => s.id)).toContain(id);

		const a1 = await joinSession(db, { id, session: p1 });
		expect(await joinSession(db, { id, session: p1 })).toBe(a1); // idempotent
		await joinSession(db, { id, session: p2 });

		expect((await submitLiveAnswer(db, { id, session: p1, index: 0, choice: "A" })).accepted).toBe(false); // not open yet
		expect(await advance(db, { id, orgId, action: "start", expected: { status: "lobby", question: 0 } })).toBe(true);
		expect(await advance(db, { id, orgId, action: "start", expected: { status: "lobby", question: 0 } })).toBe(false); // stale double-click
		expect((await hostView(db, { id, orgId, sign })).status).toBe("watching");
		expect((await playerView(db, { id, session: p1 })).question?.choices).toEqual([]); // phones wait for the clip

		expect(await advance(db, { id, orgId, action: "open", expected: { status: "watching", question: 0 } })).toBe(true);
		expect(await submitLiveAnswer(db, { id, session: p1, index: 0, choice: "A" })).toEqual({ accepted: true, answered: 1 });
		expect(await submitLiveAnswer(db, { id, session: p2, index: 0, choice: "B" })).toEqual({ accepted: true, answered: 2 });
		expect((await submitLiveAnswer(db, { id, session: p1, index: 0, choice: "B" })).accepted).toBe(false); // already locked in
		expect(await rateLiveAnswer(db, { id, session: p2, index: 0, confidence: 3 })).toBe(true); // P Two: certain (and wrong)
		await rateLiveAnswer(db, { id, session: p2, index: 0, confidence: 1 }); // a second rating doesn't overwrite
		expect((await playerView(db, { id, session: p2 })).myConfidence).toBe(3);
		const answering = await hostView(db, { id, orgId, sign });
		expect(answering).toMatchObject({ participants: 2, answered: 2, reveal: null });
		expect(answering.msLeft).toBeGreaterThan(15000);
		expect(answering.question?.clip?.url).toBe("signed");
		expect((await playerView(db, { id, session: p2 })).reveal).toBeNull(); // no peeking before the reveal

		expect(await advance(db, { id, orgId, action: "reveal", expected: { status: "answering", question: 0 } })).toBe(true);
		expect(await rateLiveAnswer(db, { id, session: p1, index: 0, confidence: 3 })).toBe(false); // too late once revealed
		expect((await hostView(db, { id, orgId, sign })).reveal).toMatchObject({ answer: "A", noAnswer: 0, sureButWrong: 1, split: [{ choice: "A", count: 1 }, { choice: "B", count: 1 }, { choice: "C", count: 0 }, { choice: "D", count: 0 }] });
		expect((await playerView(db, { id, session: p1 })).reveal).toMatchObject({ correct: true, answer: "A" });
		expect((await playerView(db, { id, session: p2 })).reveal).toMatchObject({ correct: false, answer: "A" });
		// Kahoot leaderboard after Q1: P One answered right (fast), P Two wrong.
		const board = (await hostView(db, { id, orgId, sign })).leaderboard!;
		expect(board.map((s) => [s.name, s.rank])).toEqual([["P One", 1], ["P Two", 2]]);
		expect(board[0].points).toBeGreaterThan(900); // answered within a second or so of opening
		expect(board[1].points).toBe(0);
		expect((await playerView(db, { id, session: p2 })).standing).toMatchObject({ rank: 2, of: 2, points: 0, lastPoints: 0 });

		expect(await advance(db, { id, orgId, action: "next", expected: { status: "reveal", question: 0 } })).toBe(true);
		const answeringQ2 = await hostView(db, { id, orgId, sign });
		expect(answeringQ2.status).toBe("answering"); // stat question: no clip phase
		expect(answeringQ2.leaderboard).toBeNull(); // no board while a question is open
		await submitLiveAnswer(db, { id, session: p1, index: 1, choice: "True" });
		await advance(db, { id, orgId, action: "reveal", expected: { status: "answering", question: 1 } });
		expect(await advance(db, { id, orgId, action: "next", expected: { status: "reveal", question: 1 } })).toBe(true);

		expect((await playerView(db, { id, session: p1 })).final).toEqual({ score: 2, total: 2 });
		const final = await playerView(db, { id, session: p1 });
		expect(final.standing).toMatchObject({ rank: 1, of: 2, streak: 2 });
		expect(final.standing!.points).toBeGreaterThan(1900); // two fast right answers + a streak bonus
		expect((await playerView(db, { id, session: p2 })).final).toEqual({ score: 0, total: 2 });
		expect((await hostView(db, { id, orgId, sign })).summary).toEqual({ averagePercent: 50, questions: [{ prompt: "What play type is this?", percentCorrect: 50 }, { prompt: "True or false?", percentCorrect: 50 }] });
		expect((await listActiveSessions(db, orgId)).map((s) => s.id)).not.toContain(id);
		const { data: attempts } = await db.from("quiz_attempts").select("finished_at").eq("live_session_id", id);
		expect(attempts!.every((a) => a.finished_at)).toBe(true);

		// Coach view: every player's answer to every question, by name.
		const results = await liveSessionResults(db, orgId, id);
		expect(results?.players).toEqual([
			{ name: "P One", score: 2, total: 2, answers: [{ chosen: "A", correct: true, confidence: null }, { chosen: "True", correct: true, confidence: null }] },
			{ name: "P Two", score: 0, total: 2, answers: [{ chosen: "B", correct: false, confidence: 3 }, null] },
		]);
		expect(await liveSessionResults(db, "cmu", id)).toBeNull(); // other orgs can't see it
	});

	it("lists every quiz with answers for the coach", async () => {
		const opened = await createSoloAttempt(db, { orgId, memberId: p2.memberId, team: "Opp", questions }); // opened, never answered
		const { rows, count } = await listAttempts(db, orgId, {});
		expect(rows.map((r) => r.id)).not.toContain(opened);
		expect(count).toBe(rows.length);
		const p1Solo = rows.filter((r) => r.memberId === p1.memberId && r.mode === "solo");
		expect(p1Solo).toHaveLength(1);
		expect(p1Solo[0]).toMatchObject({ name: "P One", score: 1, total: 2, answered: 2, finished: true });
		const p2Live = (await listAttempts(db, orgId, { memberId: p2.memberId, mode: "live" })).rows;
		expect(p2Live.every((r) => r.mode === "live" && r.memberId === p2.memberId)).toBe(true);
		// Live accuracy counts unanswered questions as misses: P Two answered 1 of 2, got 0 right.
		expect(accuracy(p2Live)).toBe(0);
		expect(accuracy([{ mode: "solo", score: 3, total: 10, answered: 4 }])).toBe(75); // unfinished solo: 3 of 4 answered
	});

	it("gives coaches every confidence rating", async () => {
		// Question by question, solo: P One said "fairly sure" (2) on Q1, ran out of time on Q2.
		const [p1Solo] = (await listAttempts(db, orgId, { memberId: p1.memberId, mode: "solo" })).rows;
		expect((await attemptDetail(db, orgId, p1Solo.id))?.questions).toEqual([
			{ prompt: "What play type is this?", answer: "A", chosen: "A", answered: true, correct: true, confidence: 2 },
			{ prompt: "True or false?", answer: "True", chosen: null, answered: true, correct: false, confidence: null },
		]);
		// Live: P Two was certain about the wrong pick and never answered Q2.
		const [p2Live] = (await listAttempts(db, orgId, { memberId: p2.memberId, mode: "live" })).rows;
		const live = await attemptDetail(db, orgId, p2Live.id);
		expect(live?.questions.map((q) => [q.chosen, q.correct, q.confidence, q.answered])).toEqual([["B", false, 3, true], [null, false, null, false]]);
		expect(await attemptDetail(db, "cmu", p2Live.id)).toBeNull(); // other orgs can't open it

		const rows = await confidenceRows(db, orgId);
		expect(rows.filter((r) => r.memberId === p2.memberId && r.confidence === 3 && !r.correct)).toHaveLength(1);
		expect(confidenceBreakdown(await confidenceRows(db, orgId, p1.memberId))).toEqual([
			{ level: 3, answered: 0, correct: 0 },
			{ level: 2, answered: 1, correct: 1 },
			{ level: 1, answered: 0, correct: 0 },
			{ level: 0, answered: 3, correct: 2 }, // solo timeout + two unrated live answers
		]);
	});

	it("finds weak spots across solo and live answers", async () => {
		expect(await quizzedTeams(db, orgId)).toEqual(["Opp"]);
		const org = { id: orgId, name: "Test", home_team: "Test Home", self_scout_enabled: false, upcoming_opponent: null };
		const spots = await teamWeakSpots(db, org, "Opp");
		// f0: P One right (solo), P One right (live), P Two wrong (live). f1 has only 2 answers, so it's not shown yet.
		expect(spots.map((s) => ({ factKey: s.factKey, asked: s.asked, correct: s.correct, percent: s.percent, missedBy: s.missedBy, sureButWrong: s.sureButWrong }))).toEqual([
			{ factKey: "f0", asked: 3, correct: 2, percent: 67, missedBy: ["P Two"], sureButWrong: ["P Two"] },
		]);
		expect(await teamWeakSpots(db, { ...org, id: "cmu" }, "Opp")).toEqual([]); // another org sees none of it
	});

	it("won't show one org's session to another org", async () => {
		const id = await createLiveSession(db, { orgId, hostId: coach.memberId, team: "Opp", questions });
		await expect(playerView(db, { id, session: { ...p1, orgId: "cmu" } })).rejects.toBeInstanceOf(QuizError);
	});
});
