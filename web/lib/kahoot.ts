import { ANSWER_SECONDS } from "./types";

// Kahoot-style scoring for live sessions. Coach dashboards still use questions
// right (quiz_attempts.score); points only drive the live leaderboard.

export const MAX_POINTS = 1000;
const ANSWER_MS = ANSWER_SECONDS * 1000;

/** Kahoot's formula: 1000 for an instant correct answer, 500 at the buzzer, 0 if wrong. */
export function questionPoints(correct: boolean, answeredMs: number | null): number {
	if (!correct) return 0;
	const t = Math.min(Math.max(answeredMs ?? ANSWER_MS, 0), ANSWER_MS);
	return Math.round(MAX_POINTS * (1 - t / ANSWER_MS / 2));
}

/** Answer streaks: +100 for the 2nd correct in a row, +200 for the 3rd… up to +500. */
export function streakBonus(streak: number): number {
	return streak >= 2 ? Math.min(100 * (streak - 1), 500) : 0;
}

export interface Standing {
	id: string;
	name: string;
	points: number;
	lastPoints: number; // earned on the latest counted question (incl. streak bonus)
	streak: number; // correct in a row, ending at the latest counted question
	rank: number; // ties share a rank
}

/**
 * Standings after questions 0..throughIndex. Pass the current question only
 * once it's revealed, so the board never leaks who got the live question right.
 */
export function standings(
	players: { id: string; name: string }[],
	answers: { attemptId: string; index: number; correct: boolean; ms: number | null }[],
	throughIndex: number,
): Standing[] {
	const byKey = new Map(answers.map((a) => [`${a.attemptId}|${a.index}`, a]));
	const rows = players.map((player) => {
		let points = 0, streak = 0, lastPoints = 0;
		for (let i = 0; i <= throughIndex; i++) {
			const answer = byKey.get(`${player.id}|${i}`);
			const correct = Boolean(answer?.correct);
			streak = correct ? streak + 1 : 0;
			const earned = correct ? questionPoints(true, answer!.ms) + streakBonus(streak) : 0;
			points += earned;
			if (i === throughIndex) lastPoints = earned;
		}
		return { id: player.id, name: player.name, points, lastPoints, streak };
	});
	return rows
		.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
		.map((row) => ({ ...row, rank: 1 + rows.filter((other) => other.points > row.points).length }));
}

export function ordinal(n: number): string {
	const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
	return `${n}${suffix}`;
}
