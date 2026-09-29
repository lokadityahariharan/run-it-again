import "server-only";
import { AwsClient } from "aws4fetch";
import { env, publicDb as db } from "./db";
import type { ClipRef, FilmClip, GameInfo } from "./types";

const PAGE = 1000; // PostgREST's default row cap per request
// Links are signed as of the start of the hour, so every request in that hour
// gets the same URL (stable <video> src, browser caching) and it's valid 2–3 hours.
const URL_TTL_SECONDS = 3 * 60 * 60;

export interface Org {
	id: string;
	name: string;
	home_team: string;
	self_scout_enabled: boolean;
	upcoming_opponent: string | null;
	film_org_id: string | null; // test teams borrow the real team's film
}

const filmOrg = (org: Org) => org.film_org_id ?? org.id;

export interface TeamSummary {
	name: string;
	games: number;
	videoClips: number;
}

/** Fetch every row of a query, a page at a time. */
async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
	const rows: T[] = [];
	for (let from = 0; ; from += PAGE) {
		const { data, error } = await query(from, from + PAGE - 1);
		if (error) throw new Error(`Supabase: ${error.message}`);
		rows.push(...(data ?? []));
		if (!data || data.length < PAGE) return rows;
	}
}

/** The signed-in member's program, or the default one for guests (ORG_ID — the local test team — else "cmu"). */
export async function getOrg(orgId?: string): Promise<Org> {
	const id = orgId ?? process.env.ORG_ID ?? "cmu";
	const { data, error } = await db().from("orgs").select("id, name, home_team, self_scout_enabled, upcoming_opponent, film_org_id").eq("id", id).single();
	if (error || !data) throw new Error(`Org ${id} not found in Supabase. Did you run ingest/publish.py db?`);
	return data;
}

/** Teams a quiz can be about, with how many uploaded clips each has. Opponents with video come first. */
export async function listTeams(org: Org): Promise<TeamSummary[]> {
	const games = await all<{ id: string; opponent: string }>((from, to) => db().from("games").select("id, opponent").eq("org_id", filmOrg(org)).order("id").range(from, to));
	const uploaded = await all<{ game_id: string; offense_team: string }>((from, to) =>
		db().from("clips").select("game_id, offense_team").eq("video_uploaded", true).in("game_id", games.map((g) => g.id)).order("id").range(from, to),
	);
	const teams = new Map<string, TeamSummary>();
	const summary = (name: string) => teams.get(name) ?? teams.set(name, { name, games: 0, videoClips: 0 }).get(name)!;
	for (const game of games) summary(game.opponent).games++;
	if (org.self_scout_enabled) summary(org.home_team).games = games.length;
	for (const clip of uploaded) if (teams.has(clip.offense_team)) summary(clip.offense_team).videoClips++;
	return [...teams.values()].sort((a, b) => Number(b.videoClips > 0) - Number(a.videoClips > 0) || a.name.localeCompare(b.name));
}

/** A team's quizzable offensive clips (with actions) and the games they came from. */
export async function getTeamFilm(org: Org, team: string): Promise<{ clips: FilmClip[]; games: Record<string, GameInfo> }> {
	const selfScout = team === org.home_team;
	if (selfScout && !org.self_scout_enabled) return { clips: [], games: {} };
	const games = await all<GameInfo>((from, to) => {
		const query = db().from("games").select("id, date, opponent, location").eq("org_id", filmOrg(org));
		return (selfScout ? query : query.eq("opponent", team)).order("id").range(from, to);
	});
	if (!games.length) return { clips: [], games: {} };
	const clips = await all<FilmClip>((from, to) =>
		db()
			.from("clips")
			.select("id, game_id, period, clock, duration_s, result_raw, result_bucket, synergy_string, video_key, video_uploaded, actions:clip_actions(seq, jersey, player, play_type)")
			.in("game_id", games.map((g) => g.id))
			.eq("offense_team", team)
			.eq("quizzable", true)
			.order("id")
			.range(from, to),
	);
	for (const clip of clips) clip.actions.sort((a, b) => a.seq - b.seq);
	return { clips, games: Object.fromEntries(games.map((g) => [g.id, g])) };
}

let r2: AwsClient | null = null;

/** A time-limited GET URL for a clip in the private R2 bucket. */
export async function signedUrl(key: string): Promise<string> {
	r2 ??= new AwsClient({ accessKeyId: env("R2_ACCESS_KEY_ID"), secretAccessKey: env("R2_SECRET_ACCESS_KEY"), service: "s3", region: "auto" });
	const url = new URL(`https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com/${env("R2_BUCKET")}/${key}`);
	url.searchParams.set("X-Amz-Expires", String(URL_TTL_SECONDS));
	const hour = new Date();
	hour.setUTCMinutes(0, 0, 0);
	const datetime = hour.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20260928T170000Z
	const signed = await r2.sign(new Request(url), { aws: { signQuery: true, datetime } });
	return signed.url;
}

export async function signClip(ref: ClipRef | null): Promise<ClipRef | null> {
	return ref ? { ...ref, url: await signedUrl(ref.videoKey) } : null;
}
