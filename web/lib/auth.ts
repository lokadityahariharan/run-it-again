import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { adminDb, check, env } from "./db";
import { decodeSession, encodeSession, normalizeCode, orgAllowed, SESSION_MAX_AGE_SECONDS, type Role, type Session } from "./session";

const COOKIE = "ria_session";

/**
 * The signed-in member, or null. Also confirms the member still exists, so a
 * coach removing someone signs them out everywhere.
 */
export async function getSession(): Promise<Session | null> {
	const session = decodeSession((await cookies()).get(COOKIE)?.value, env("SESSION_SECRET"));
	if (!session) return null;
	const { data } = await adminDb().from("members").select("id, display_name, org:orgs(is_sandbox)").eq("id", session.memberId).eq("org_id", session.orgId).maybeSingle();
	if (!data || !orgAllowed(session.orgId, isSandbox(data.org), process.env.ORG_ID)) return null;
	return { ...session, name: data.display_name };
}

export async function requireMember(): Promise<Session> {
	const session = await getSession();
	if (!session) redirect("/join");
	return session;
}

export async function requireCoach(): Promise<Session> {
	const session = await requireMember();
	if (session.role !== "coach") redirect("/");
	return session;
}

/** Only callable from Server Actions / Route Handlers (Next can't set cookies while rendering). */
export async function startSession(memberId: string, orgId: string, name: string, role: Role): Promise<void> {
	const token = encodeSession({ memberId, orgId, name, role, issuedAt: Date.now() }, env("SESSION_SECRET"));
	// HTTPS-only when the request came over HTTPS (Vercel). Plain-HTTP testing on
	// the local network (a phone at http://192.168.x.x:3000) would drop a Secure cookie.
	const secure = (await headers()).get("x-forwarded-proto")?.split(",")[0].trim() === "https";
	(await cookies()).set(COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE_SECONDS });
}

export async function endSession(): Promise<void> {
	(await cookies()).delete(COOKIE);
}

function isSandbox(org: unknown): boolean {
	const row = (Array.isArray(org) ? org[0] : org) as { is_sandbox?: boolean } | null;
	return Boolean(row?.is_sandbox);
}

/** Which org and role a team code unlocks, if any. */
export async function lookupCode(input: string): Promise<{ orgId: string; role: Role } | null> {
	const code = normalizeCode(input); // [A-Z0-9] only, so it's safe inside the filter below
	if (code.length < 4) return null;
	const rows = check(await adminDb().from("org_codes").select("org_id, player_code, coach_code, org:orgs(is_sandbox)").or(`player_code.eq.${code},coach_code.eq.${code}`), "code lookup");
	const row = rows?.[0];
	if (!row || !orgAllowed(row.org_id, isSandbox(row.org), process.env.ORG_ID)) return null;
	return { orgId: row.org_id, role: row.coach_code === code ? "coach" : "player" };
}
