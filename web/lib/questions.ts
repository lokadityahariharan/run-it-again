import type { Action, ClipRef, FilmClip, GameInfo, Question, QuestionType } from "./types";

/** Every Synergy play type, used to pad choices when a team runs fewer than four. */
export const ALL_PLAY_TYPES = ["Spot Up", "P&R BH", "Transition", "Off Reb", "Post Up", "Cut", "Handoff", "P&R Roll Man", "Iso", "Off Screen"];

export interface QuizOptions {
	count: number;
	videoShare?: number; // fraction of questions that are video questions (spec §5.3)
	minActions?: number; // a player needs this many tagged actions to appear in stat questions
	minPredictSeconds?: number; // clips shorter than this are too short to freeze meaningfully
	rng?: () => number;
}

const VIDEO_TYPES: QuestionType[] = ["name_play_type", "name_player", "predict_action"];
const STAT_TYPES: QuestionType[] = ["stat_player_top_action", "stat_action_top_player", "stat_team_top_action", "stat_true_false"];

/** Deterministic RNG for tests. */
export function seededRng(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function shuffle<T>(values: T[], rng: () => number): T[] {
	const out = [...values];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** The answer plus up to three distractors, shuffled. Null if there's nothing to choose between. */
function choicesFor(answer: string, pool: string[], rng: () => number, padding: string[] = []): string[] | null {
	const others = shuffle([...new Set(pool)].filter((choice) => choice !== answer), rng);
	for (const extra of shuffle(padding, rng)) {
		if (others.length >= 3) break;
		if (extra !== answer && !others.includes(extra)) others.push(extra);
	}
	if (others.length === 0) return null;
	return shuffle([answer, ...others.slice(0, 3)], rng);
}

/** The single most common key, or null if the top spot is tied. */
function leader(counts: Map<string, number>): [string, number] | null {
	const ranked = [...counts].sort((a, b) => b[1] - a[1]);
	if (!ranked.length || (ranked.length > 1 && ranked[0][1] === ranked[1][1])) return null;
	return ranked[0];
}

function increment(counts: Map<string, number>, key: string): void {
	counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function clipLabel(clip: FilmClip, game: GameInfo | undefined): string {
	const date = game ? new Date(`${game.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
	const period = clip.period == null ? "" : clip.period === 1 ? "1st half" : clip.period === 2 ? "2nd half" : clip.period === 3 ? "OT" : `${clip.period - 2}OT`;
	return [date, [period, clip.clock].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
}

interface Candidate {
	type: QuestionType;
	clipId: string | null; // each clip is used at most once per quiz
	build: () => Question | null;
}

/**
 * Build a quiz for one team from its offensive clips (spec §5): a mix of video
 * questions on uploaded clips and tendency questions over all tagged clips.
 */
export function generateQuiz(team: string, clips: FilmClip[], games: Record<string, GameInfo>, options: QuizOptions): Question[] {
	const { count, videoShare = 0.7, minActions = 5, minPredictSeconds = 6, rng = Math.random } = options;
	const tagged = clips.filter((clip) => clip.actions.length > 0);
	const primary = (clip: FilmClip): Action => clip.actions[0];

	// Tendencies across every tagged action for this team.
	const jerseys = new Map<string, string>();
	const byPlayer = new Map<string, Map<string, number>>();
	const byPlayType = new Map<string, Map<string, number>>();
	const teamCounts = new Map<string, number>();
	for (const clip of tagged) {
		for (const action of clip.actions) {
			if (action.jersey) jerseys.set(action.player, action.jersey);
			if (!byPlayer.has(action.player)) byPlayer.set(action.player, new Map());
			if (!byPlayType.has(action.play_type)) byPlayType.set(action.play_type, new Map());
			increment(byPlayer.get(action.player)!, action.play_type);
			increment(byPlayType.get(action.play_type)!, action.player);
			increment(teamCounts, action.play_type);
		}
	}
	const name = (player: string) => (jerseys.has(player) ? `#${jerseys.get(player)} ${player}` : player);
	const teamPlayTypes = [...teamCounts.keys()];
	const roster = [...byPlayer.keys()].map(name);
	const total = (counts: Map<string, number>) => [...counts.values()].reduce((a, b) => a + b, 0);

	const uploaded = tagged.filter((clip) => clip.video_uploaded);
	const ref = (clip: FilmClip, pause: ClipRef["pause"] = null): ClipRef => ({ id: clip.id, videoKey: clip.video_key, label: clipLabel(clip, games[clip.game_id]), pause });
	const describe = (clip: FilmClip) => {
		const lead = primary(clip);
		return `${name(lead.player)} out of ${lead.play_type}.`;
	};
	const evidenceFor = (player: string | null, playType: string | null): ClipRef | null => {
		const match = shuffle(uploaded, rng).find((clip) => clip.actions.some((a) => (player == null || a.player === player) && (playType == null || a.play_type === playType)));
		return match ? ref(match) : null;
	};

	// Video question candidates.
	const video: Record<string, Candidate[]> = Object.fromEntries(VIDEO_TYPES.map((type) => [type, []]));
	for (const clip of uploaded) {
		const lead = primary(clip);
		video.name_play_type.push({ type: "name_play_type", clipId: clip.id, build: () => {
			const choices = choicesFor(lead.play_type, teamPlayTypes, rng, ALL_PLAY_TYPES);
			return choices && { type: "name_play_type", prompt: "What play type is this?", choices, answer: lead.play_type, detail: describe(clip), factKey: `player:${lead.player}:does:${lead.play_type}`, clip: ref(clip), evidence: null };
		} });
		video.name_player.push({ type: "name_player", clipId: clip.id, build: () => {
			const choices = choicesFor(name(lead.player), roster, rng);
			return choices && { type: "name_player", prompt: "Who's the primary player on this possession?", choices, answer: name(lead.player), detail: describe(clip), factKey: `player:${lead.player}:recognize`, clip: ref(clip), evidence: null };
		} });
		if ((clip.duration_s ?? 0) >= minPredictSeconds) {
			video.predict_action.push({ type: "predict_action", clipId: clip.id, build: () => {
				const choices = choicesFor(lead.play_type, teamPlayTypes, rng, ALL_PLAY_TYPES);
				return choices && { type: "predict_action", prompt: "What are they running here?", choices, answer: lead.play_type, detail: describe(clip), factKey: `player:${lead.player}:does:${lead.play_type}`, clip: ref(clip, { fraction: 0.3, min: 2 }), evidence: null };
			} });
		}
	}

	// Stat question candidates (players need enough film to have a real tendency).
	const stat: Record<string, Candidate[]> = Object.fromEntries(STAT_TYPES.map((type) => [type, []]));
	for (const [player, counts] of byPlayer) {
		const top = leader(counts);
		if (!top || total(counts) < minActions) continue;
		const [playType] = top;
		const detail = `${playType} is ${name(player)}'s go-to.`;
		stat.stat_player_top_action.push({ type: "stat_player_top_action", clipId: null, build: () => {
			const choices = choicesFor(playType, teamPlayTypes, rng, ALL_PLAY_TYPES);
			return choices && { type: "stat_player_top_action", prompt: `What does ${name(player)} do most often?`, choices, answer: playType, detail, factKey: `player:${player}:top_action`, clip: null, evidence: evidenceFor(player, playType) };
		} });
		stat.stat_true_false.push({ type: "stat_true_false", clipId: null, build: () => {
			const truth = rng() < 0.5;
			const claimed = truth ? playType : shuffle(teamPlayTypes.filter((type) => type !== playType), rng)[0];
			if (!claimed) return null;
			return { type: "stat_true_false", prompt: `True or false: ${claimed} is ${name(player)}'s go-to.`, choices: ["True", "False"], answer: truth ? "True" : "False", detail, factKey: `player:${player}:top_action`, clip: null, evidence: evidenceFor(player, playType) };
		} });
	}
	for (const [playType, counts] of byPlayType) {
		const top = leader(counts);
		if (!top || total(counts) < minActions) continue;
		const [player] = top;
		stat.stat_action_top_player.push({ type: "stat_action_top_player", clipId: null, build: () => {
			const choices = choicesFor(name(player), roster, rng);
			return choices && { type: "stat_action_top_player", prompt: `Who do they look to in ${playType}?`, choices, answer: name(player), detail: `${name(player)} is who they look to in ${playType}.`, factKey: `action:${playType}:top_player`, clip: null, evidence: evidenceFor(player, playType) };
		} });
	}
	const teamTop = leader(teamCounts);
	if (teamTop && total(teamCounts) >= minActions) {
		const [playType] = teamTop;
		stat.stat_team_top_action.push({ type: "stat_team_top_action", clipId: null, build: () => {
			const choices = choicesFor(playType, teamPlayTypes, rng, ALL_PLAY_TYPES);
			return choices && { type: "stat_team_top_action", prompt: "What do they run the most?", choices, answer: playType, detail: `${playType} is their bread and butter.`, factKey: "team:top_action", clip: null, evidence: evidenceFor(null, playType) };
		} });
	}

	for (const pool of [...Object.values(video), ...Object.values(stat)]) pool.splice(0, pool.length, ...shuffle(pool, rng));

	// Spread stat slots evenly through the quiz, then fill each slot by rotating
	// question types so the same type never appears twice in a row.
	const statSlots = Math.round(count * (1 - videoShare));
	const plan = Array.from({ length: count }, (_, i) => (Math.floor(((i + 1) * statSlots) / count) > Math.floor((i * statSlots) / count) ? "stat" : "video"));
	const rotation = { video: shuffle(VIDEO_TYPES, rng), stat: shuffle(STAT_TYPES, rng) };
	const pools = { video, stat };
	const usedClips = new Set<string>();
	const usedFacts = new Set<string>();
	const questions: Question[] = [];

	const take = (kind: "video" | "stat", lastType: QuestionType | undefined): Question | null => {
		const order = rotation[kind];
		for (let attempt = 0; attempt < order.length; attempt++) {
			const type = order[attempt];
			if (type === lastType) continue;
			const pool = pools[kind][type];
			while (pool.length) {
				const candidate = pool.shift()!;
				if (candidate.clipId && usedClips.has(candidate.clipId)) continue;
				const question = candidate.build();
				if (!question || (kind === "stat" && usedFacts.has(question.factKey))) continue;
				order.push(...order.splice(attempt, 1)); // move this type to the back of the rotation
				if (candidate.clipId) usedClips.add(candidate.clipId);
				usedFacts.add(question.factKey);
				return question;
			}
		}
		return null;
	};

	for (const kind of plan) {
		const lastType = questions.at(-1)?.type;
		const other = kind === "video" ? "stat" : "video";
		// Repeating a type back-to-back is allowed only when nothing else is left.
		const question = take(kind, lastType) ?? take(other, lastType) ?? take(kind, undefined) ?? take(other, undefined);
		if (!question) break;
		questions.push(question);
	}
	return questions;
}
