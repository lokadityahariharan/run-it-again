import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "./db";
import { grade } from "./grading";
import { isConfidence, type Confidence, type Question, type Reveal } from "./types";

export class QuizError extends Error {}

const UNIQUE_VIOLATION = "23505";

/** Save a freshly generated solo quiz; the answers stay on the server. */
export async function createSoloAttempt(db: SupabaseClient, input: { orgId: string; memberId: string | null; team: string; questions: Question[] }): Promise<string> {
	const row = must(
		await db
			.from("quiz_attempts")
			.insert({ org_id: input.orgId, member_id: input.memberId, team: input.team, mode: "solo", total: input.questions.length, score: 0, questions: input.questions })
			.select("id")
			.single(),
		"create attempt",
	);
	return row.id;
}

/**
 * Record a solo answer (null = timed out) and return the reveal. Answering the
 * same question twice returns the first answer's result instead of re-scoring.
 */
export async function answerSolo(db: SupabaseClient, input: { attemptId: string; index: number; choice: string | null; ms: number | null; memberId: string | null; confidence?: Confidence | null }): Promise<{ question: Question; reveal: Reveal }> {
	const { data: attempt } = await db.from("quiz_attempts").select("id, member_id, mode, questions").eq("id", input.attemptId).maybeSingle();
	if (!attempt || attempt.mode !== "solo") throw new QuizError("Quiz not found. Start a new one.");
	if (attempt.member_id && attempt.member_id !== input.memberId) throw new QuizError("This quiz belongs to someone else.");
	const question = (attempt.questions as Question[])[input.index];
	if (!question) throw new QuizError("No such question.");
	if (input.choice !== null && !question.choices.includes(input.choice)) throw new QuizError("That isn't one of the choices.");
	const choice = await recordAnswer(db, input.attemptId, input.index, question, input.choice, input.ms);
	if (choice !== null && choice === input.choice && isConfidence(input.confidence)) await setConfidence(db, input.attemptId, input.index, input.confidence);
	return { question, reveal: grade(question, choice) };
}

/** Record "how sure" for an answer. Only the first rating counts. */
export async function setConfidence(db: SupabaseClient, attemptId: string, index: number, confidence: Confidence): Promise<void> {
	const { error } = await db.from("answers").update({ confidence }).eq("attempt_id", attemptId).eq("question_idx", index).is("confidence", null);
	if (error) throw new Error(`confidence: ${error.message}`);
}

/** Returns the choice that counts: this one, or the earlier one if already answered. */
export async function recordAnswer(db: SupabaseClient, attemptId: string, index: number, question: Question, choice: string | null, ms: number | null): Promise<string | null> {
	const { error } = await db.rpc("record_answer", {
		p_attempt: attemptId,
		p_idx: index,
		p_type: question.type,
		p_fact: question.factKey,
		p_clip: question.clip?.id ?? null,
		p_chosen: choice,
		p_correct_answer: question.answer,
		p_ms: ms == null ? null : Math.round(ms),
	});
	if (!error) return choice;
	if (error.code !== UNIQUE_VIOLATION) throw new Error(`record answer: ${error.message}`);
	const { data } = await db.from("answers").select("chosen").eq("attempt_id", attemptId).eq("question_idx", index).single();
	return data?.chosen ?? null;
}
