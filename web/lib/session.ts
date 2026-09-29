import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export type Role = "player" | "coach";

/** Who is signed in on this device. Stored in an HMAC-signed cookie (no server-side session table). */
export interface Session {
	memberId: string;
	orgId: string;
	name: string;
	role: Role; // from the code used to sign in, not just the member row
	issuedAt: number; // ms since epoch
}

export const SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

function signature(payload: string, secret: string): Buffer {
	return createHmac("sha256", secret).update(payload).digest();
}

export function encodeSession(session: Session, secret: string): string {
	const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
	return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function decodeSession(token: string | undefined, secret: string, now = Date.now()): Session | null {
	if (!token) return null;
	const [payload, sig] = token.split(".");
	if (!payload || !sig) return null;
	const expected = signature(payload, secret);
	const given = Buffer.from(sig, "base64url");
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
	try {
		const session = JSON.parse(Buffer.from(payload, "base64url").toString()) as Session;
		if (!session.memberId || !session.orgId || (session.role !== "player" && session.role !== "coach")) return null;
		if (now - session.issuedAt > SESSION_MAX_AGE_SECONDS * 1000) return null;
		return session;
	} catch {
		return null;
	}
}

// No 0/O/1/I/L so codes survive being read off a projector or texted.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateCode(length = 6): string {
	return Array.from({ length }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

export function normalizeCode(input: string): string {
	return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function normalizeName(input: string): string {
	return input.trim().replace(/\s+/g, " ").slice(0, 40);
}

/**
 * Which teams this copy of the site accepts. A local copy is pinned to its test
 * team (ORG_ID in .env.local) so testing never writes to the real team; the
 * deployed site (no ORG_ID) accepts real teams and refuses test teams.
 */
export function orgAllowed(orgId: string, isSandbox: boolean, pinnedOrg: string | undefined): boolean {
	return pinnedOrg ? orgId === pinnedOrg : !isSandbox;
}
