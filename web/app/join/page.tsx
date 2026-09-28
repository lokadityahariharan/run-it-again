import Link from "next/link";
import { getSession } from "@/lib/auth";
import JoinForm from "./JoinForm";

export default async function JoinPage() {
	const session = await getSession();
	if (session) {
		return (
			<section className="panel empty">
				<div className="meta">Signed in</div>
				<h2>You&apos;re in as {session.name}.</h2>
				<p>To switch people on this device, sign out first (top right).</p>
				<Link className="button" href="/">Go to quizzes</Link>
			</section>
		);
	}
	return <JoinForm />;
}
