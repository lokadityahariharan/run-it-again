import { actionDetails, defenseChoices, PHRASE, readsFor, ROLE, type ReadAspect } from "./synergy";
import type { Action, ClipRef, FilmClip, GameInfo, Question, QuestionType } from "./types";

/** Every Synergy play type, used to pad choices when a team runs fewer than four. */
export const ALL_PLAY_TYPES = ["Spot Up", "P&R BH", "Transition", "Off Reb", "Post Up", "Cut", "Handoff", "P&R Roll Man", "Iso", "Off Screen"];

export interface QuizOptions {
	count: number;
	videoShare?: number; // fraction of questions that are video questions (spec §5.3)
	minActions?: number; // a player needs this many tagged actions to appear in stat questions
	minPredictSeconds?: number; // clips shorter than this are too short to freeze meaningfully
	minReads?: number; // times a player must have run an action before we quiz on how they usually play it
	defendEvery?: number; // at least one defensive call per this many questions, when the film allows (spec §5.3)
	rng?: () => number;
}

const VIDEO_TYPES: QuestionType[] = ["name_play_type", "name_player", "predict_action", "name_read", "defend_read"];
const STAT_TYPES: QuestionType[] = ["stat_player_top_action", "stat_action_top_player", "stat_team_top_action", "stat_true_false", "stat_player_read", "stat_defend_read"];
const DEFEND_TYPES: QuestionType[] = ["defend_read", "stat_defend_read"];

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
	const { count, videoShare = 0.7, minActions = 5, minPredictSeconds = 6, minReads = 4, defendEvery = 5, rng = Math.random } = options;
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

	// How each action was played ("rejects the screen", "left shoulder"...), from the Synergy details.
	type Read = { aspect: ReadAspect; answer: string };
	const readsByClip = new Map<string, Read[][]>();
	const byPlayerRead = new Map<string, { player: string; aspect: ReadAspect; counts: Map<string, number> }>();
	for (const clip of tagged) {
		const details = actionDetails(clip.synergy_string);
		const perAction = clip.actions.map((action, i) => readsFor(action.play_type, details[i] ?? []));
		readsByClip.set(clip.id, perAction);
		clip.actions.forEach((action, i) => {
			for (const { aspect, answer } of perAction[i]) {
				const key = `${action.player}|${aspect.key}`;
				if (!byPlayerRead.has(key)) byPlayerRead.set(key, { player: action.player, aspect, counts: new Map() });
				increment(byPlayerRead.get(key)!.counts, answer);
			}
		});
	}
	const primaryReads = (clip: FilmClip): Read[] => readsByClip.get(clip.id)?.[0] ?? [];
	const teamPlayTypes = [...teamCounts.keys()];
	const roster = [...byPlayer.keys()].map(name);
	const total = (counts: Map<string, number>) => [...counts.values()].reduce((a, b) => a + b, 0);

	// Habits: a player's usual read, once there's enough film to call it one.
	type Habit = { player: string; aspect: ReadAspect; answer: string; times: number; of: number };
	const habits: Habit[] = [];
	for (const { player, aspect, counts } of byPlayerRead.values()) {
		const top = leader(counts);
		if (top && total(counts) >= minReads) habits.push({ player, aspect, answer: top[0], times: top[1], of: total(counts) });
	}
	const habitOf = new Map(habits.map((h) => [`${h.player}|${h.aspect.key}`, h]));

	const uploaded = tagged.filter((clip) => clip.video_uploaded);
	const ref = (clip: FilmClip, pause: ClipRef["pause"] = null): ClipRef => ({ id: clip.id, videoKey: clip.video_key, label: clipLabel(clip, games[clip.game_id]), pause });
	const describe = (clip: FilmClip) => {
		const lead = primary(clip);
		const read = primaryReads(clip)[0];
		return `${name(lead.player)} out of ${lead.play_type}${read ? `: ${read.answer.toLowerCase()}` : ""}.`;
	};
	const evidenceFor = (player: string | null, playType: string | null): ClipRef | null => {
		const match = shuffle(uploaded, rng).find((clip) => clip.actions.some((a) => (player == null || a.player === player) && (playType == null || a.play_type === playType)));
		return match ? ref(match) : null;
	};
	const habitExample = ({ player, aspect, answer }: Habit): ClipRef | null => {
		const match = shuffle(uploaded, rng).find((clip) => clip.actions.some((a, i) => a.player === player && readsByClip.get(clip.id)?.[i]?.some((r) => r.aspect.key === aspect.key && r.answer === answer)));
		return match ? ref(match) : null;
	};
	// "Defend" questions: the right call against a player's habit (the answer key is in lib/synergy.ts).
	const defendQuestion = (habit: Habit, type: "defend_read" | "stat_defend_read", clip: ClipRef | null): Question | null => {
		const defense = habit.aspect.defense!;
		const call = defense.respond[habit.answer];
		const choices = call ? choicesFor(call, defenseChoices(defense), rng) : null;
		if (!choices) return null;
		const who = name(habit.player);
		return {
			type,
			prompt: type === "defend_read" ? defense.watch(who) : defense.scout(who),
			choices,
			answer: call,
			detail: `${who}: ${habit.answer.toLowerCase()}, ${habit.times} of ${habit.of} times. ${call}.`,
			factKey: `player:${habit.player}:defend:${habit.aspect.key}`,
			clip,
			evidence: clip ? null : habitExample(habit),
		};
	};

	// Video question candidates.
	const video: Record<string, Candidate[]> = Object.fromEntries(VIDEO_TYPES.map((type) => [type, []]));
	for (const clip of uploaded) {
		const lead = primary(clip);
		video.name_play_type.push({ type: "name_play_type", clipId: clip.id, build: () => {
			const choices = choicesFor(lead.play_type, teamPlayTypes, rng, ALL_PLAY_TYPES);
			return choices && { type: "name_play_type", prompt: `Watch ${name(lead.player)}. What's the play type?`, choices, answer: lead.play_type, detail: describe(clip), factKey: `player:${lead.player}:does:${lead.play_type}`, clip: ref(clip), evidence: null };
		} });
		video.name_player.push({ type: "name_player", clipId: clip.id, build: () => {
			const choices = choicesFor(name(lead.player), roster, rng);
			return choices && { type: "name_player", prompt: `Who's ${ROLE[lead.play_type] ?? "the primary player on this possession"}?`, choices, answer: name(lead.player), detail: describe(clip), factKey: `player:${lead.player}:recognize`, clip: ref(clip), evidence: null };
		} });
		if ((clip.duration_s ?? 0) >= minPredictSeconds) {
			video.predict_action.push({ type: "predict_action", clipId: clip.id, build: () => {
				const choices = choicesFor(lead.play_type, teamPlayTypes, rng, ALL_PLAY_TYPES);
				return choices && { type: "predict_action", prompt: `Freeze. What's ${name(lead.player)}'s action here?`, choices, answer: lead.play_type, detail: describe(clip), factKey: `player:${lead.player}:does:${lead.play_type}`, clip: ref(clip, { fraction: 0.3, min: 2 }), evidence: null };
			} });
		}
		const reads = primaryReads(clip);
		if (reads.length) {
			video.name_read.push({ type: "name_read", clipId: clip.id, build: () => {
				const { aspect, answer } = reads[Math.floor(rng() * reads.length)];
				const choices = choicesFor(answer, aspect.choices, rng);
				return choices && { type: "name_read", prompt: aspect.watch(name(lead.player)), choices, answer, detail: describe(clip), factKey: `player:${lead.player}:read:${aspect.key}`, clip: ref(clip), evidence: null };
			} });
		}
		// Freeze before the action and ask for the call, on clips where the player shows their habit.
		const defendable = reads.flatMap(({ aspect, answer }) => {
			const habit = habitOf.get(`${lead.player}|${aspect.key}`);
			return aspect.defense && habit && habit.answer === answer ? [habit] : [];
		});
		if (defendable.length && (clip.duration_s ?? 0) >= minPredictSeconds) {
			video.defend_read.push({ type: "defend_read", clipId: clip.id, build: () => defendQuestion(defendable[Math.floor(rng() * defendable.length)], "defend_read", ref(clip, { fraction: 0.3, min: 2 })) });
		}
	}

	// Stat question candidates (players need enough film to have a real tendency).
	const stat: Record<string, Candidate[]> = Object.fromEntries(STAT_TYPES.map((type) => [type, []]));
	for (const [player, counts] of byPlayer) {
		const top = leader(counts);
		if (!top || total(counts) < minActions) continue;
		const [playType] = top;
		const detail = `${name(player)}'s go-to action is ${playType}.`;
		stat.stat_player_top_action.push({ type: "stat_player_top_action", clipId: null, build: () => {
			const choices = choicesFor(playType, teamPlayTypes, rng, ALL_PLAY_TYPES);
			return choices && { type: "stat_player_top_action", prompt: `What's ${name(player)}'s go-to action?`, choices, answer: playType, detail, factKey: `player:${player}:top_action`, clip: null, evidence: evidenceFor(player, playType) };
		} });
		stat.stat_true_false.push({ type: "stat_true_false", clipId: null, build: () => {
			const truth = rng() < 0.5;
			const claimed = truth ? playType : shuffle(teamPlayTypes.filter((type) => type !== playType), rng)[0];
			if (!claimed) return null;
			return { type: "stat_true_false", prompt: `True or false: ${name(player)}'s most common action is ${claimed}.`, choices: ["True", "False"], answer: truth ? "True" : "False", detail, factKey: `player:${player}:top_action`, clip: null, evidence: evidenceFor(player, playType) };
		} });
	}
	for (const [playType, counts] of byPlayType) {
		const top = leader(counts);
		if (!top || total(counts) < minActions) continue;
		const [player] = top;
		stat.stat_action_top_player.push({ type: "stat_action_top_player", clipId: null, build: () => {
			const choices = choicesFor(name(player), roster, rng);
			return choices && { type: "stat_action_top_player", prompt: `Who's their go-to option ${PHRASE[playType] ?? `in ${playType}`}?`, choices, answer: name(player), detail: `${name(player)} is their go-to option ${PHRASE[playType] ?? `in ${playType}`}.`, factKey: `action:${playType}:top_player`, clip: null, evidence: evidenceFor(player, playType) };
		} });
	}
	const teamTop = leader(teamCounts);
	if (teamTop && total(teamCounts) >= minActions) {
		const [playType] = teamTop;
		stat.stat_team_top_action.push({ type: "stat_team_top_action", clipId: null, build: () => {
			const choices = choicesFor(playType, teamPlayTypes, rng, ALL_PLAY_TYPES);
			return choices && { type: "stat_team_top_action", prompt: "What's their most common play type?", choices, answer: playType, detail: `${playType} is their bread and butter.`, factKey: "team:top_action", clip: null, evidence: evidenceFor(null, playType) };
		} });
	}

	// Scouting reads: a player's usual way of playing an action, once there's enough film to call it a habit.
	for (const habit of habits) {
		const { player, aspect, answer } = habit;
		stat.stat_player_read.push({ type: "stat_player_read", clipId: null, build: () => {
			const choices = choicesFor(answer, aspect.choices, rng);
			return choices && { type: "stat_player_read", prompt: aspect.tendency(name(player)), choices, answer, detail: `${name(player)}'s usual ${aspect.title}: ${answer.toLowerCase()}.`, factKey: `player:${player}:read:${aspect.key}`, clip: null, evidence: habitExample(habit) };
		} });
		if (aspect.defense) stat.stat_defend_read.push({ type: "stat_defend_read", clipId: null, build: () => defendQuestion(habit, "stat_defend_read", null) });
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

	const take = (kind: "video" | "stat", lastType: QuestionType | undefined, only?: QuestionType[]): Question | null => {
		const order = rotation[kind];
		for (let attempt = 0; attempt < order.length; attempt++) {
			const type = order[attempt];
			if (type === lastType || (only && !only.includes(type))) continue;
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

	// Defensive calls are the hardest questions, so every quiz gets at least one per
	// `defendEvery` questions, due around the middle of each stretch.
	const defendGoal = Math.max(1, Math.floor(count / defendEvery));
	let defended = 0;

	for (const [i, kind] of plan.entries()) {
		const lastType = questions.at(-1)?.type;
		const other = kind === "video" ? "stat" : "video";
		const behind = defended < Math.floor(((i + 1) * defendGoal) / count + 0.5);
		const defend = behind ? (take(kind, lastType, DEFEND_TYPES) ?? take(other, lastType, DEFEND_TYPES)) : null;
		// Repeating a type back-to-back is allowed only when nothing else is left.
		const question = defend ?? take(kind, lastType) ?? take(other, lastType) ?? take(kind, undefined) ?? take(other, undefined);
		if (!question) break;
		if (DEFEND_TYPES.includes(question.type)) defended++;
		questions.push(question);
	}
	return questions;
}
