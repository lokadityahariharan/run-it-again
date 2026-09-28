import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function env(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Missing ${name}. Add it to .env.local (see .env.example) and to Vercel's environment variables.`);
	return value;
}

let publicClient: SupabaseClient | null = null;
let adminClient: SupabaseClient | null = null;

/** Publishable key: film tables only (public-read under row-level security). */
export function publicDb(): SupabaseClient {
	publicClient ??= createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), { auth: { persistSession: false } });
	return publicClient;
}

/**
 * Secret key: bypasses row-level security. Server-only; every caller must
 * check the signed-in session before touching members, attempts, or sessions.
 */
export function adminDb(): SupabaseClient {
	adminClient ??= createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false } });
	return adminClient;
}

export function check<T>(result: { data: T; error: { message: string; code?: string } | null }, what: string): T {
	if (result.error) throw new Error(`${what}: ${result.error.message}`);
	return result.data;
}

/** Like check(), for queries that must return a row (e.g. insert … .select().single()). */
export function must<T>(result: { data: T; error: { message: string; code?: string } | null }, what: string): NonNullable<T> {
	if (result.error || result.data == null) throw new Error(`${what}: ${result.error?.message ?? "no row returned"}`);
	return result.data;
}
