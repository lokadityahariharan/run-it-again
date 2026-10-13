export type ResultBucket = "make" | "miss" | "turnover" | "fouled";

export interface Action {
	seq: number; // 1 = primary player
	jersey: string | null;
	player: string;
	play_type: string;
}

export interface FilmClip {
	id: string;
	game_id: string;
	period: number | null;
	clock: string | null;
	duration_s: number | null;
	result_raw: string | null;
	result_bucket: ResultBucket | null;
	synergy_string: string;
	video_key: string;
	video_uploaded: boolean;
	actions: Action[];
}

export interface GameInfo {
	id: string;
	date: string; // ISO
	opponent: string;
	location: "home" | "away" | null;
}

/** When a prediction clip freezes: seconds before the end, or a fraction of the way in. */
export type PauseRule = { fromEnd: number } | { fraction: number; min: number };

export interface ClipRef {
	id: string;
	videoKey: string;
	label: string; // "Feb 22 · 2nd half 12:34"
	pause: PauseRule | null;
	url?: string; // signed URL, added on the server just before sending to the browser
}

export type QuestionType =
	| "name_play_type"
	| "name_player"
	| "predict_action"
	| "name_read"
	| "defend_read"
	| "stat_player_top_action"
	| "stat_action_top_player"
	| "stat_team_top_action"
	| "stat_true_false"
	| "stat_player_read"
	| "stat_defend_read";

export interface Question {
	type: QuestionType;
	prompt: string;
	choices: string[];
	answer: string;
	detail: string; // shown after answering
	factKey: string; // the tendency being tested; answers are grouped by this for coach "weak spots"
	clip: ClipRef | null; // watched before answering
	evidence: ClipRef | null; // offered after answering a stat question
}

/** What the browser sees before answering: no answer, detail, or evidence. */
export interface PublicQuestion {
	type: QuestionType;
	prompt: string;
	choices: string[];
	clip: ClipRef | null;
}

/** What the server sends back once a question is answered (or times out). */
export interface Reveal {
	correct: boolean;
	answer: string;
	detail: string;
	evidence: ClipRef | null;
}

export const ANSWER_SECONDS = 20;

/** "How sure are you?" asked after picking, before the reveal. Stored as 1–3. */
export const CONFIDENCE_LEVELS = ["Guessing", "Fairly sure", "Certain"] as const;
export type Confidence = 1 | 2 | 3;
export const CERTAIN: Confidence = 3;

export function isConfidence(value: unknown): value is Confidence {
	return value === 1 || value === 2 || value === 3;
}
