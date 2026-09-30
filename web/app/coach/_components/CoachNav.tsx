"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
	{ href: "/coach", label: "Players" },
	{ href: "/coach/insights", label: "Weak spots" },
	{ href: "/coach/quizzes", label: "All quizzes" },
	{ href: "/coach/sessions", label: "Live sessions" },
	{ href: "/live/host", label: "Host live" },
];

export default function CoachNav() {
	const path = usePathname();
	const active = (href: string) => (href === "/coach" ? path === "/coach" || path.startsWith("/coach/players") : path.startsWith(href));
	return (
		<nav className="tabs" aria-label="Coach">
			{TABS.map((tab) => (
				<Link key={tab.href} href={tab.href} className={active(tab.href) ? "active" : undefined} aria-current={active(tab.href) ? "page" : undefined}>
					{tab.label}
				</Link>
			))}
		</nav>
	);
}
