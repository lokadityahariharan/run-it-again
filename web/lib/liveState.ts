import type { Standing } from "./kahoot";
import { ANSWER_SECONDS, type ClipRef, type Confidence, type QuestionType } from "./types";

/**
 * Live session flow (spec §2):
 *   lobby → [watching →] answering → reveal → next question … → finished
 * "watching" only happens for video questions: the projector plays the clip
 * and choices open when it freezes or ends.
 */
export type LiveStatus = "lobby" | "watching" | "answering" | "reveal" | "finished";
export type LiveAction = "start" | "open" | "reveal" | "next" | "end";

export interface LivePosition {
	status: LiveStatus;
	question: number;
}

/** Late answers are accepted briefly to absorb network lag. */
export const ANSWER_GRACE_MS = 1500;

export function transition(position: LivePosition, action: LiveAction, hasClip: boolean[]): LivePosition | null {
	const first = (question: number): LivePosition => ({ status: hasClip[question] ? "watching" : "answering", question });
	const { status, question } = position;
	switch (action) {
		case "start":
			return status === "lobby" && hasClip.length > 0 ? first(0) : null;
		case "open":
			return status === "watching" ? { status: "answering", question } : null;
		case "reveal":
			return status === "answering" ? { status: "reveal", question } : null;
		case "next":
			if (status !== "reveal") return null;
			return question + 1 < hasClip.length ? first(question + 1) : { status: "finished", question };
		case "end":
			return status === "finished" ? null : { status: "finished", question };
	}
}

/** Milliseconds left to answer, or null outside the answering phase. */
export function answerMsLeft(status: LiveStatus, phaseStartedAt: string | null, now = Date.now()): number | null {
	if (status !== "answering" || !phaseStartedAt) return null;
	return Math.max(0, ANSWER_SECONDS * 1000 - (now - Date.parse(phaseStartedAt)));
}

export function acceptsAnswers(status: LiveStatus, phaseStartedAt: string | null, now = Date.now()): boolean {
	if (status !== "answering" || !phaseStartedAt) return false;
	return now - Date.parse(phaseStartedAt) <= ANSWER_SECONDS * 1000 + ANSWER_GRACE_MS;
}

export function channelName(sessionId: string): string {
	return `live-${sessionId}`;
}

// What the projector and phones receive -------------------------------------------

interface LiveQuestionBase {
	index: number;
	total: number;
	type: QuestionType;
	prompt: string;
	choices: string[];
}

export interface HostView {
	id: string;
	team: string;
	status: LiveStatus;
	joinCode: string;
	participants: number;
	answered: number; // for the current question
	msLeft: number | null;
	question: (LiveQuestionBase & { clip: ClipRef | null }) | null;
	/** Only once revealed: the answer and an anonymous count per choice. */
	reveal: { answer: string; detail: string; split: { choice: string; count: number }[]; noAnswer: number; sureButWrong: number; evidence: ClipRef | null } | null;
	/** Only when finished: how the room did on each question. */
	summary: { averagePercent: number; questions: { prompt: string; percentCorrect: number }[] } | null;
	/** Kahoot-style standings after a reveal and at the end (shown to the whole room). */
	leaderboard: Standing[] | null;
}

export interface PlayerView {
	id: string;
	team: string;
	status: LiveStatus;
	joined: boolean;
	msLeft: number | null;
	question: LiveQuestionBase | null;
	myChoice: string | null; // what I picked for the current question
	myConfidence: Confidence | null;
	reveal: { answer: string; correct: boolean; detail: string } | null;
	final: { score: number; total: number } | null;
	/** My place on the leaderboard, after a reveal and at the end. */
	standing: { points: number; lastPoints: number; streak: number; rank: number; of: number } | null;
}
