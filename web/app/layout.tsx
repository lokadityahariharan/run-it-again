import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
	title: "Run It Again — Film Room Quiz",
	description: "Learn an opponent's personnel and tendencies from their film.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f4f1e9" };

export default function RootLayout({ children }: LayoutProps<"/">) {
	return (
		<html lang="en">
			<body>
				<main className="shell">
					<header className="masthead">
						<Link href="/" className="brand">
							<span className="kicker">Film room quiz</span>
							<span className="title">Run It Again</span>
						</Link>
						<p className="tagline">Study the opponent.<br /><strong>Know their next move.</strong></p>
					</header>
					{children}
				</main>
			</body>
		</html>
	);
}
