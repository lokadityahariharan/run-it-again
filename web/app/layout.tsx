import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { signOut } from "@/app/actions";
import { getSession } from "@/lib/auth";
import "./globals.css";

export const metadata: Metadata = {
	title: "Run It Again — Film Room Quiz",
	description: "Learn an opponent's personnel and tendencies from their film.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f4f1e9" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
	const session = await getSession();
	return (
		<html lang="en">
			<body>
				{process.env.ORG_ID && (
					<div className="test-banner">Local testing: names and results here go to the test team, not the real site.</div>
				)}
				<main className="shell">
					<header className="masthead">
						<Link href="/" className="brand">
							<span className="kicker">Film room quiz</span>
							<span className="title">Run It Again</span>
						</Link>
						<div className="account">
							{session ? (
								<>
									<span>
										Signed in as <strong>{session.name}</strong>
										{session.role === "coach" && " (coach)"}
									</span>
									<span className="row">
										{session.role === "coach" && <Link href="/coach">Dashboard</Link>}
										<form action={signOut}><button className="link-button" type="submit">Sign out</button></form>
									</span>
								</>
							) : (
								<Link className="button secondary small" href="/join">Sign in with team code</Link>
							)}
						</div>
					</header>
					{children}
				</main>
			</body>
		</html>
	);
}
