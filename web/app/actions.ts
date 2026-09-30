"use server";

import { redirect } from "next/navigation";
import { answerSolo, QuizError } from "@/lib/attempts";
import { endSession, lookupCode, requireCoach, requireMember, getSession, startSession } from "@/lib/auth";
import { adminDb, check, must } from "@/lib/db";
import { getOrg, getTeamFilm, signClip } from "@/lib/film";
import { advance, createLiveSession, joinSession, listActiveSessions, rateLiveAnswer, submitLiveAnswer } from "@/lib/live";
import type { LiveAction, LivePosition } from "@/lib/liveState";
import { generateQuiz } from "@/lib/questions";
import { notify } from "@/lib/realtime";
import { generateCode, normalizeName } from "@/lib/session";
import { isConfidence, type Reveal } from "@/lib/types";

// Every function here is reachable by a direct POST, so each one checks who's calling.

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

async function attempt<T>(work: () => Promise<T>): Promise<Result<T>> {
	try {
		return { ok: true, value: await work() };
	} catch (error) {
		if (error instanceof QuizError) return { ok: false, error: error.message };
		throw error;
	}
}

// Sign-in ------------------------------------------------------------------------

export async function checkCode(code: string): Promise<Result<{ role: "player" | "coach"; orgName: string; members: { id: string; name: string }[] }>> {
	const match = await lookupCode(code);
	if (!match) return { ok: false, error: "That code doesn't match a team. Check with your coach." };
	const db = adminDb();
	const [{ data: org }, { data: members }] = await Promise.all([
		db.from("orgs").select("name").eq("id", match.orgId).single(),
		db.from("members").select("id, display_name").eq("org_id", match.orgId).order("display_name"),
	]);
	return { ok: true, value: { role: match.role, orgName: org?.name ?? "", members: (members ?? []).map((m) => ({ id: m.id, name: m.display_name })) } };
}

/** Sign in as an existing member (memberId) or add yourself (newName). The code is checked again here. */
export async function signIn(code: string, memberId: string | null, newName: string | null): Promise<Result<null>> {
	const match = await lookupCode(code);
	if (!match) return { ok: false, error: "That code doesn't match a team." };
	const db = adminDb();
	let member: { id: string; display_name: string; role: string } | null = null;
	if (memberId) {
		member = (await db.from("members").select("id, display_name, role").eq("id", memberId).eq("org_id", match.orgId).maybeSingle()).data;
		if (!member) return { ok: false, error: "That name isn't on the list anymore. Pick again." };
	} else {
		const name = normalizeName(newName ?? "");
		if (name.length < 2) return { ok: false, error: "Enter your name (at least 2 letters)." };
		// Case-insensitive exact match, so "sam adams" signs in as "Sam Adams" instead of creating a duplicate.
		const pattern = name.replace(/[\\%_]/g, "\\$&");
		const existing = (await db.from("members").select("id, display_name, role").eq("org_id", match.orgId).ilike("display_name", pattern).maybeSingle()).data;
		member = existing ?? must(await db.from("members").insert({ org_id: match.orgId, display_name: name, role: match.role }).select("id, display_name, role").single(), "add member");
	}
	if (!member) return { ok: false, error: "Couldn't sign you in. Try again." };
	// Signing in with the coach code marks the member as a coach.
	if (match.role === "coach" && member.role !== "coach") await db.from("members").update({ role: "coach" }).eq("id", member.id);
	await startSession(member.id, match.orgId, member.display_name, match.role);
	return { ok: true, value: null };
}

export async function signOut(): Promise<void> {
	await endSession();
	redirect("/");
}

// Solo quiz ----------------------------------------------------------------------

export async function answerQuestion(attemptId: string, index: number, choice: string | null, ms: number | null, confidence: number | null = null): Promise<Result<Reveal>> {
	const session = await getSession(); // guests (no session) can answer their own guest quizzes
	return attempt(async () => {
		const { reveal } = await answerSolo(adminDb(), { attemptId, index, choice, ms, memberId: session?.memberId ?? null, confidence: isConfidence(confidence) ? confidence : null });
		return { ...reveal, evidence: await signClip(reveal.evidence) };
	});
}

// Live sessions --------------------------------------------------------------------

export async function hostLiveSession(formData: FormData): Promise<void> {
	const session = await requireCoach();
	const team = String(formData.get("team") ?? "");
	const count = [5, 10, 15].includes(Number(formData.get("count"))) ? Number(formData.get("count")) : 10;
	const { clips, games } = await getTeamFilm(await getOrg(session.orgId), team);
	const questions = generateQuiz(team, clips, games, { count });
	if (!questions.length) redirect("/live/host?error=nofilm");
	const id = await createLiveSession(adminDb(), { orgId: session.orgId, hostId: session.memberId, team, questions });
	redirect(`/live/host/${id}`);
}

/** Kahoot-style join: the 4-digit number on the projector. */
export async function joinLiveByCode(formData: FormData): Promise<void> {
	const session = await getSession();
	if (!session) redirect("/join");
	const code = String(formData.get("code") ?? "").replace(/\D/g, "");
	const match = (await listActiveSessions(adminDb(), session.orgId)).find((s) => s.joinCode === code);
	redirect(match ? `/live/${match.id}` : `/?live=notfound`);
}

export async function moveLiveSession(id: string, action: LiveAction, expected: LivePosition): Promise<boolean> {
	const session = await requireCoach();
	const moved = await advance(adminDb(), { id, orgId: session.orgId, action, expected });
	if (moved) await notify(id, "state");
	return moved;
}

export async function joinLiveSession(id: string): Promise<Result<null>> {
	const session = await requireMember();
	return attempt(async () => {
		await joinSession(adminDb(), { id, session });
		await notify(id, "answers"); // host's participant count
		return null;
	});
}

export async function answerLive(id: string, index: number, choice: string): Promise<Result<{ accepted: boolean }>> {
	const session = await requireMember();
	return attempt(async () => {
		const { accepted, answered } = await submitLiveAnswer(adminDb(), { id, session, index, choice });
		if (accepted) await notify(id, "answers", { answered });
		return { accepted };
	});
}

export async function rateLive(id: string, index: number, confidence: number): Promise<boolean> {
	const session = await requireMember();
	if (!isConfidence(confidence)) return false;
	return rateLiveAnswer(adminDb(), { id, session, index, confidence });
}

// Coach dashboard ------------------------------------------------------------------

export async function rotateCode(formData: FormData): Promise<void> {
	const session = await requireCoach();
	const kind = formData.get("kind") === "coach" ? "coach_code" : "player_code";
	check(await adminDb().from("org_codes").update({ [kind]: generateCode() }).eq("org_id", session.orgId), "rotate code");
	redirect("/coach");
}

/** Upcoming opponent (the default team everywhere) and whether players can quiz on our own film. */
export async function updateTeamSettings(formData: FormData): Promise<void> {
	const session = await requireCoach();
	const db = adminDb();
	const upcoming = String(formData.get("upcoming") ?? "");
	// Only accept an opponent we actually have film on.
	const known = upcoming ? Boolean((await db.from("games").select("id").eq("org_id", session.orgId).eq("opponent", upcoming).limit(1)).data?.length) : true;
	if (!known) redirect("/coach?error=team");
	check(await db.from("orgs").update({ upcoming_opponent: upcoming || null, self_scout_enabled: formData.get("selfScout") === "on" }).eq("id", session.orgId), "team settings");
	redirect("/coach?saved=1");
}

export async function removeMember(formData: FormData): Promise<void> {
	const session = await requireCoach();
	const id = String(formData.get("id") ?? "");
	if (id === session.memberId) redirect("/coach?error=self");
	check(await adminDb().from("members").delete().eq("id", id).eq("org_id", session.orgId), "remove member");
	redirect("/coach");
}
