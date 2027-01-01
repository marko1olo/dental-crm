import React from "react";
import { ArrowRight, Check } from "./Icons";
import { TARIFF_PLANS, type TariffCode } from "../data/tariffsConfig";
import { formatWebsiteRubles } from "../lib/money";

function buildPlanCheckoutHref(checkoutHref: string, planCode: TariffCode): string {
	if (planCode === "start_free") return "/demo";
	const hashIdx = checkoutHref.indexOf("#");
	const base = hashIdx >= 0 ? checkoutHref.slice(0, hashIdx) : checkoutHref;
	const hash = hashIdx >= 0 ? checkoutHref.slice(hashIdx) : "";
	const sep = base.includes("?") ? "&" : "?";
	return `${base}${sep}plan=${encodeURIComponent(planCode)}${hash}`;
}

export interface TariffCardsGridProps {
	readonly mode?: "compact" | "full" | undefined;
	readonly checkoutHref?: string | undefined;
	readonly showHeader?: boolean | undefined;
}

export const TariffCardsGrid: React.FC<TariffCardsGridProps> = ({
	mode = "compact",
	checkoutHref = "/tariffs#checkout",
	showHeader = true,
}) => (
	<div className="flex flex-col gap-6">
		{showHeader && (
			<div className="flex flex-wrap items-end justify-between gap-4">
				<div className="max-w-2xl space-y-1.5">
					<span className="dente-eyebrow">Открытые цены без звонка менеджеру</span>
					<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						Платите за клинику, а не за каждого сотрудника
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Старт до 30 пациентов бесплатный. При оплате за год действует скидка 15%, при переезде с платной программы — ещё 20%.
					</p>
				</div>
				<a href={checkoutHref} className="dente-btn-secondary">
					<span>Рассчитать счёт по ИНН</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		)}

		<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
			{TARIFF_PLANS.map((plan) => {
				const visibleFeatures = mode === "full" ? plan.features : plan.features.slice(0, 3);
				return (
					<article
						key={plan.code}
						className={`dente-card p-5 flex flex-col justify-between gap-5 ${
							plan.highlighted ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : ""
						}`}
					>
						<div className="space-y-3">
							<div className="flex items-center justify-between gap-2">
								<h3 className="text-base font-bold text-[var(--ink)]">{plan.name}</h3>
								{plan.highlighted && <span className="dente-badge">Чаще выбирают</span>}
							</div>

							<div className="text-xs font-medium text-[var(--ink-muted)]">{plan.chairsLabel}</div>

							<div className="space-y-1 pt-0.5">
								<div className="flex items-baseline gap-1.5">
									<span className="dente-money text-2xl font-bold text-[var(--ink)]">
										{formatWebsiteRubles(plan.annualMonthlyPriceKopecks)}
									</span>
									{plan.annualMonthlyPriceKopecks > 0 && (
										<span className="text-xs text-[var(--ink-muted)]">/ мес</span>
									)}
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{plan.annualMonthlyPriceKopecks === 0 ? (
										<span>Бесплатно без срока</span>
									) : (
										<span>
											При оплате за год · помесячно{" "}
											<span className="dente-money font-semibold text-[var(--ink-2)]">
												{formatWebsiteRubles(plan.monthlyPriceKopecks)}
											</span>
										</span>
									)}
								</div>
							</div>

							<p className="text-xs text-[var(--ink-2)] leading-relaxed">{plan.subtitle}</p>

							<ul className="space-y-2 pt-3 border-t border-[var(--line)] text-xs text-[var(--ink-2)]">
								{visibleFeatures.map((feat) => (
									<li key={feat} className="flex items-start gap-2">
										<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 mt-0.5" />
										<span>{feat}</span>
									</li>
								))}
							</ul>
						</div>

						<a
							href={buildPlanCheckoutHref(checkoutHref, plan.code)}
							className={plan.highlighted ? "dente-btn-primary w-full" : "dente-btn-secondary w-full"}
						>
							{plan.ctaLabel}
						</a>
					</article>
				);
			})}
		</div>
	</div>
);
