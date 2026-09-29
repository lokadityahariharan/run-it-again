import { describe, expect, it } from "vitest";
import { decodeSession, encodeSession, generateCode, normalizeCode, normalizeName, SESSION_MAX_AGE_SECONDS, type Session } from "./session";

const SECRET = "test-secret";
const session: Session = { memberId: "m1", orgId: "cmu", name: "Sam", role: "player", issuedAt: 1_000_000 };

describe("session cookie", () => {
	it("round-trips", () => {
		expect(decodeSession(encodeSession(session, SECRET), SECRET, session.issuedAt)).toEqual(session);
	});

	it("rejects a tampered payload (e.g. promoting yourself to coach)", () => {
		const [, sig] = encodeSession(session, SECRET).split(".");
		const forged = Buffer.from(JSON.stringify({ ...session, role: "coach" })).toString("base64url");
		expect(decodeSession(`${forged}.${sig}`, SECRET, session.issuedAt)).toBeNull();
	});

	it("rejects the wrong secret, garbage, and expired cookies", () => {
		const token = encodeSession(session, SECRET);
		expect(decodeSession(token, "other", session.issuedAt)).toBeNull();
		expect(decodeSession("not-a-token", SECRET)).toBeNull();
		expect(decodeSession(undefined, SECRET)).toBeNull();
		expect(decodeSession(token, SECRET, session.issuedAt + SESSION_MAX_AGE_SECONDS * 1000 + 1)).toBeNull();
	});
});

describe("codes and names", () => {
	it("generates readable codes", () => {
		for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
	});

	it("normalizes what people type", () => {
		expect(normalizeCode(" ab-c 7k2 ")).toBe("ABC7K2");
		expect(normalizeCode("x'),role.eq.coach")).toBe("XROLEEQCOACH");
		expect(normalizeName("  Sam   Adams ")).toBe("Sam Adams");
	});
});
