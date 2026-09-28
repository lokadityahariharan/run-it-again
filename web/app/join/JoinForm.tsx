"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { checkCode, signIn } from "@/app/actions";

interface Team {
	role: "player" | "coach";
	orgName: string;
	members: { id: string; name: string }[];
}

export default function JoinForm() {
	const router = useRouter();
	const [code, setCode] = useState("");
	const [team, setTeam] = useState<Team | null>(null);
	const [newName, setNewName] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, startTransition] = useTransition();

	function submitCode(event: React.FormEvent) {
		event.preventDefault();
		startTransition(async () => {
			const result = await checkCode(code);
			if (result.ok) {
				setTeam(result.value);
				setError(null);
			} else setError(result.error);
		});
	}

	function finish(memberId: string | null, name: string | null) {
		startTransition(async () => {
			const result = await signIn(code, memberId, name);
			if (!result.ok) {
				setError(result.error);
				return;
			}
			router.push("/");
			router.refresh();
		});
	}

	if (!team) {
		return (
			<form className="panel narrow" onSubmit={submitCode}>
				<div className="meta">Sign in</div>
				<h2>Enter your team code.</h2>
				<label htmlFor="code">Team code</label>
				<input id="code" className="text-input code-input" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABC123" autoFocus />
				<button className="button" type="submit" disabled={pending || code.trim().length < 4}>{pending ? "Checking…" : "Continue"}</button>
				{error && <p className="error-text">{error}</p>}
				<p className="hint">Your coach has the code. Coaches use the coach code.</p>
			</form>
		);
	}

	return (
		<section className="panel narrow">
			<div className="meta">{team.orgName}{team.role === "coach" ? " · Coach" : ""}</div>
			<h2>Who are you?</h2>
			{team.members.length > 0 && (
				<div className="name-list">
					{team.members.map((m) => (
						<button key={m.id} className="button secondary" type="button" disabled={pending} onClick={() => finish(m.id, null)}>{m.name}</button>
					))}
				</div>
			)}
			<form onSubmit={(e) => { e.preventDefault(); finish(null, newName); }}>
				<label htmlFor="name">{team.members.length ? "Not on the list? Add your name" : "Your name"}</label>
				<input id="name" className="text-input" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} placeholder="First and last name" />
				<button className="button" type="submit" disabled={pending || newName.trim().length < 2}>{pending ? "Signing in…" : "Add me and sign in"}</button>
			</form>
			{error && <p className="error-text">{error}</p>}
			<p className="hint"><button className="link-button" type="button" onClick={() => { setTeam(null); setError(null); }}>Use a different code</button></p>
		</section>
	);
}
