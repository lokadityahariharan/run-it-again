// Pure helpers for the coach insights (spec §7, M4). No database access here.
import { READS } from "./synergy";

const READ_TITLES = new Map(Object.values(READS).flat().map((aspect) => [aspect.key, aspect.title]));
const DEFENSE_TITLES = new Map(Object.values(READS).flat().flatMap((aspect) => (aspect.defense ? [[aspect.key, aspect.defense.title]] : [])));

export interface FactAnswer {
	factKey: string;
	isCorrect: boolean;
	correctAnswer: string;
	clipId: string | null;
	name: string; // who answered
	confidence: number | null; // 3 = certain
}

export interface WeakSpot {
	factKey: string;
	label: string;
	player: string | null; // for finding clips
	playType: string | null;
	asked: number;
	correct: number;
	percent: number;
	missedBy: string[];
	sureButWrong: string[]; // said "Certain" and missed: the misconceptions worth fixing first
	clipIds: string[];
}

const stripJersey = (name: string) => name.replace(/^#\S+\s+/, "");

/**
 * Turn a question's fact key (see lib/questions.ts) into words a coach reads,
 * plus the player/play type it's about. `answer` is the question's correct answer.
 */
export function describeFact(factKey: string, answer: string): { label: string; player: string | null; playType: string | null } {
	const parts = factKey.split(":");
	if (parts[0] === "player" && parts[2] === "does") return { label: `${parts[1]} in ${parts.slice(3).join(":")}`, player: parts[1], playType: parts.slice(3).join(":") };
	if (parts[0] === "player" && parts[2] === "read") return { label: `${parts[1]}'s ${READ_TITLES.get(parts[3]) ?? parts[3]} (${answer})`, player: parts[1], playType: null };
	if (parts[0] === "player" && parts[2] === "defend") return { label: `Guarding ${parts[1]}: ${DEFENSE_TITLES.get(parts[3]) ?? parts[3]} (${answer})`, player: parts[1], playType: null };
	if (parts[0] === "player" && parts[2] === "recognize") return { label: `Recognizing ${parts[1]}`, player: parts[1], playType: null };
	if (parts[0] === "player" && parts[2] === "top_action") return { label: `${parts[1]}'s go-to (${answer})`, player: parts[1], playType: answer };
	if (parts[0] === "action" && parts[2] === "top_player") return { label: `Their go-to in ${parts[1]} (${stripJersey(answer)})`, player: stripJersey(answer), playType: parts[1] };
	if (parts[0] === "team" && parts[1] === "top_action") return { label: `What they run most (${answer})`, player: null, playType: answer };
	return { label: factKey, player: null, playType: null };
}

/**
 * Group answers by the tendency they test, weakest first. Facts answered fewer
 * than `minAnswers` times are left out: one miss isn't a pattern.
 */
export function weakSpots(answers: FactAnswer[], minAnswers = 3): WeakSpot[] {
	const groups = new Map<string, FactAnswer[]>();
	for (const a of answers) groups.set(a.factKey, [...(groups.get(a.factKey) ?? []), a]);
	const spots: WeakSpot[] = [];
	for (const [factKey, rows] of groups) {
		if (rows.length < minAnswers) continue;
		const correct = rows.filter((r) => r.isCorrect).length;
		const { label, player, playType } = describeFact(factKey, rows[rows.length - 1].correctAnswer);
		spots.push({
			factKey,
			label,
			player,
			playType,
			asked: rows.length,
			correct,
			percent: Math.round((100 * correct) / rows.length),
			missedBy: [...new Set(rows.filter((r) => !r.isCorrect).map((r) => r.name))].sort(),
			sureButWrong: [...new Set(rows.filter((r) => !r.isCorrect && r.confidence === 3).map((r) => r.name))].sort(),
			clipIds: [...new Set(rows.flatMap((r) => (r.clipId ? [r.clipId] : [])))],
		});
	}
	return spots.sort((a, b) => a.percent - b.percent || b.asked - a.asked || a.label.localeCompare(b.label));
}

export interface TrendPoint {
	weekStart: string; // YYYY-MM-DD (Monday)
	quizzes: number;
	percent: number;
}

/** Monday of the week containing `iso`, as YYYY-MM-DD (UTC; weeks are coarse enough). */
export function weekOf(iso: string): string {
	const d = new Date(iso);
	d.setUTCHours(0, 0, 0, 0);
	d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
	return d.toISOString().slice(0, 10);
}

/**
 * Accuracy per week, oldest first. Same rule as the dashboard: live counts
 * unanswered questions as misses; unfinished solo quizzes count what was answered.
 */
export function weeklyTrend(rows: { startedAt: string; mode: "solo" | "live"; score: number; total: number; answered: number }[]): TrendPoint[] {
	const weeks = new Map<string, { quizzes: number; correct: number; asked: number }>();
	for (const r of rows) {
		const key = weekOf(r.startedAt);
		const w = weeks.get(key) ?? { quizzes: 0, correct: 0, asked: 0 };
		w.quizzes++;
		w.correct += r.score;
		w.asked += r.mode === "live" ? r.total : r.answered;
		weeks.set(key, w);
	}
	return [...weeks]
		.filter(([, w]) => w.asked > 0)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([weekStart, w]) => ({ weekStart, quizzes: w.quizzes, percent: Math.round((100 * w.correct) / w.asked) }));
}
