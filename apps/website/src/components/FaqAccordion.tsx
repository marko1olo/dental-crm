import React from "react";

export interface FaqItem {
	readonly q: string;
	readonly a: string;
}

export interface FaqAccordionProps {
	readonly id?: string | undefined;
	readonly eyebrow?: string | undefined;
	readonly title: string;
	readonly items: readonly FaqItem[];
}

export const FaqAccordion: React.FC<FaqAccordionProps> = ({ id, eyebrow, title, items }) => (
	<section className="px-4 sm:px-6" id={id}>
		<div className="max-w-4xl mx-auto space-y-5">
			<div className="space-y-1">
				{eyebrow && <span className="dente-eyebrow">{eyebrow}</span>}
				<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">{title}</h2>
			</div>
			<div className="dente-hairline-box divide-y divide-[var(--line)] overflow-hidden">
				{items.map((item) => (
					<details key={item.q} className="group">
						<summary className="px-5 py-4 min-h-[52px] text-sm sm:text-base font-semibold text-[var(--ink)] cursor-pointer list-none flex items-center justify-between gap-4 hover:bg-[var(--paper-soft-hover)] transition-colors">
							<span>{item.q}</span>
							<span
								className="text-[var(--accent-text)] text-xl font-normal leading-none shrink-0 transition-transform duration-150 group-open:rotate-45"
								aria-hidden="true"
							>
								+
							</span>
						</summary>
						<div className="px-5 pb-5 pt-0.5 text-sm text-[var(--ink-2)] leading-relaxed">
							{item.a}
						</div>
					</details>
				))}
			</div>
		</div>
	</section>
);
