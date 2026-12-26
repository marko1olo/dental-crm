import React from "react";
import { ArrowRight, Check, Database, MinusCircle, ShieldCheck } from "../components/Icons";
import { ReconciliationActCard } from "../components/RfEcosystemGrid";
import {
	COMPETITOR_COMPARISONS,
	type CompetitorComparisonSpec,
} from "../data/competitorPricingAtlas";
import { CompetitorTcoIsland } from "../islands/CompetitorTcoIsland";
import { IslandSlot } from "../layouts/BaseLayout";
import { buildLiveDemoUrl } from "../lib/demoLinks";

export const CompetitorComparisonPage: React.FC<{
	readonly spec: CompetitorComparisonSpec;
}> = ({ spec }) => {
	const otherComparisons = COMPETITOR_COMPARISONS.filter((c) => c.slug !== spec.slug);

	return (
		<div
			className="max-w-6xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-10"
			data-testid={`comparison-page-${spec.slug}`}
		>
			{/* Hero */}
			<section className="space-y-4 max-w-4xl">
				<span className="dente-badge">
					<Database className="w-3.5 h-3.5" />
					<span>Честное сравнение · {spec.shortLabel}</span>
				</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight leading-tight">
					{spec.title}
				</h1>
				<p className="text-base text-[var(--ink-2)] leading-relaxed">{spec.heroVerdict}</p>

				<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
					<a
						href={buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "implant" })}
						className="dente-btn-primary"
					>
						<span>Открыть живое демо без телефона</span>
						<ArrowRight className="w-4 h-4" />
					</a>
					<a href={spec.migrationHref} className="dente-btn-secondary">
						<span>Инструкция переезда с {spec.vendorName}</span>
					</a>
				</div>
			</section>

			{/* Честный блок «В чём конкурент силён» vs «Почему переходят на DENTE» */}
			<section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
				<div
					className="dente-hairline-box p-6 space-y-3 bg-[var(--paper-soft)]"
					data-testid="competitor-strengths-box"
				>
					<div className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
						<MinusCircle className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
						<h2>{spec.strengthsTitle}</h2>
					</div>
					<ul className="space-y-2.5 text-sm text-[var(--ink-2)] leading-relaxed">
						{spec.competitorStrengths.map((item) => (
							<li key={item} className="flex items-start gap-2.5">
								<MinusCircle className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
								<span>{item}</span>
							</li>
						))}
					</ul>
				</div>

				<div
					className="dente-hairline-box p-6 space-y-3 border-[var(--primary-border)]"
					data-testid="dente-switch-reasons-box"
				>
					<div className="flex items-center gap-2 text-sm font-bold text-[var(--accent-text)]">
						<Check className="w-4 h-4 shrink-0" />
						<h2>Почему клиники переходят с {spec.vendorName} на DENTE</h2>
					</div>
					<ul className="space-y-2.5 text-sm text-[var(--ink)] leading-relaxed">
						{spec.whySwitchToDente.map((item) => (
							<li key={item} className="flex items-start gap-2.5">
								<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
								<span>{item}</span>
							</li>
						))}
					</ul>
				</div>
			</section>

			{/* Таблица 10 критериев (адаптивные карточки <640px + таблица >=640px) */}
			<section className="dente-hairline-box overflow-hidden" data-testid="vs-ten-criteria-matrix">
				<div className="px-5 py-4 border-b border-[var(--line)] bg-[var(--paper-soft)]">
					<h2 className="text-lg font-bold text-[var(--ink)]">
						Сравнение по 10 критериям: {spec.vendorName} и DENTE CRM
					</h2>
				</div>

				<div className="sm:hidden divide-y divide-[var(--line)]">
					{spec.axes.map((row) => (
						<article key={row.axis} className="p-4 flex flex-col gap-2">
							<h3 className="text-sm font-semibold text-[var(--ink)]">{row.axis}</h3>
							<div className="rounded-xl border border-[var(--primary-border)] bg-[var(--primary-surface)] px-3 py-2 space-y-0.5">
								<div className="text-[11px] font-bold text-[var(--accent-text)]">DENTE CRM</div>
								<div className="text-xs font-semibold text-[var(--ink)]">{row.dente}</div>
							</div>
							<div className="px-1 space-y-0.5">
								<div className="text-[11px] font-medium text-[var(--ink-muted)]">{spec.vendorName}</div>
								<div className="text-xs text-[var(--ink-2)]">{row.competitor}</div>
							</div>
						</article>
					))}
				</div>

				<div className="hidden sm:block overflow-x-auto">
					<table className="w-full text-left border-collapse">
						<thead>
							<tr className="border-b border-[var(--line)] bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink-muted)]">
								<th className="py-3.5 px-5">Критерий</th>
								<th className="py-3.5 px-5">{spec.vendorName}</th>
								<th className="py-3.5 px-5 text-[var(--accent-text)]">DENTE CRM</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-[var(--line)] text-sm">
							{spec.axes.map((row) => (
								<tr key={row.axis}>
									<td className="py-3.5 px-5 font-medium text-[var(--ink)]">{row.axis}</td>
									<td className="py-3.5 px-5 text-[var(--ink-2)]">{row.competitor}</td>
									<td
										className={`py-3.5 px-5 font-semibold ${
											row.highlight ? "text-[var(--accent-text)]" : "text-[var(--ink)]"
										}`}
									>
										{row.dente}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>

				<div className="px-5 py-3 border-t border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)]">
					{spec.snapshotCaveat}
				</div>
			</section>

			{/* 1/3-летний TCO-калькулятор, преднастроенный на этого конкурента */}
			<section id="tco" className="scroll-mt-20">
				<IslandSlot
					name="CompetitorTcoIsland"
					hydrate="visible"
					props={{
						initialVendor: spec.slug,
						initialChairs: 3,
						initialHorizonYears: 3,
						hideSelfVsLinkFor: spec.slug,
					}}
				>
					<CompetitorTcoIsland
						initialVendor={spec.slug}
						initialChairs={3}
						initialHorizonYears={3}
						hideSelfVsLinkFor={spec.slug}
					/>
				</IslandSlot>
			</section>

			{/* Образец Акта сверки переноса с расхождением 0,00 ₽ */}
			<ReconciliationActCard
				title={spec.reconciliationSampleTitle}
				sourceVendorName={spec.vendorName}
				rows={spec.reconciliationRows}
			/>

			{/* Нижний CTA + перелинковка на остальные /vs-* */}
			<section className="dente-card p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
				<div className="space-y-1.5 max-w-2xl">
					<div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
						<ShieldCheck className="w-4 h-4" />
						<span>Сравните на практике, а не по презентации менеджера</span>
					</div>
					<h2 className="text-xl font-bold text-[var(--ink)]">
						Откройте живую DENTE CRM сейчас и проверьте карту, КЛКТ и кассу сами
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Вход без телефона, почты и привязки карты. При переходе с платной программы действует скидка 20%.
					</p>
				</div>
				<div className="flex flex-col sm:flex-row gap-3 shrink-0">
					<a
						href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" })}
						className="dente-btn-primary"
					>
						<span>Открыть живое демо</span>
						<ArrowRight className="w-4 h-4" />
					</a>
					<a href="/tariffs#checkout" className="dente-btn-secondary">
						<span>Счёт по ИНН со скидкой 20%</span>
					</a>
				</div>
			</section>

			<section className="dente-card-soft p-5 space-y-3">
				<div className="text-xs font-semibold text-[var(--ink-muted)]">Другие сравнения</div>
				<div className="flex flex-wrap gap-2">
					{otherComparisons.map((item) => (
						<a
							key={item.slug}
							href={item.routePath}
							className="dente-btn-secondary !h-auto py-2 md:!h-9 md:!py-0 text-xs"
						>
							{item.shortLabel}
						</a>
					))}
				</div>
			</section>
		</div>
	);
};
