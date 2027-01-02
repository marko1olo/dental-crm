import React from "react";
import { ArrowRight, Check, Database, ShieldCheck } from "../components/Icons";
import { ReconciliationActCard } from "../components/RfEcosystemGrid";
import type { CompetitorMigrationPage } from "../data/competitorMigrations";
import {
	SAMPLE_RECONCILIATION_ACT_ROWS,
	getCompetitorComparison,
} from "../data/competitorPricingAtlas";
import type { CaseStudyDef, FeaturePageDef, SuitableRoleDef } from "../data/siteCatalog";
import { buildLiveDemoUrl } from "../lib/demoLinks";

export const CompetitorMigrationView: React.FC<{ readonly page: CompetitorMigrationPage }> = ({ page }) => {
	const comparisonSpec = getCompetitorComparison(page.slug);
	return (
	<div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-10">
		<section className="space-y-4 max-w-3xl">
			<span className="dente-badge">
				<Database className="w-3.5 h-3.5" />
				<span>Перенос из {page.vendorName}: {page.migrationDuration}</span>
			</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">{page.heroTitle}</h1>
			<p className="text-base text-[var(--ink-2)]">{page.heroSubtitle}</p>
			<div className="flex flex-col sm:flex-row gap-3 pt-1">
				<a
					href={buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "implant" })}
					className="dente-btn-primary"
				>
					<span>Открыть живое демо</span>
					<ArrowRight className="w-4 h-4" />
				</a>
				{comparisonSpec && (
					<a href={comparisonSpec.routePath} className="dente-btn-secondary">
						<span>Сравнение {comparisonSpec.shortLabel}</span>
					</a>
				)}
				<a href="/tariffs#checkout" className="dente-btn-secondary">
					Скидка 20% после проверки
				</a>
			</div>
		</section>

		<section className="grid grid-cols-1 md:grid-cols-2 gap-5">
			<div className="dente-hairline-box p-6 space-y-2">
				<div className="text-xs font-semibold text-[var(--ink-muted)]">Почему клиники уходят с {page.vendorName}</div>
				<p className="text-sm text-[var(--ink-2)] leading-relaxed">{page.painSummary}</p>
				<div className="pt-2 text-xs font-medium text-[var(--ink-muted)]">
					Оценка затрат: {page.competitorMonthlyNote}
				</div>
			</div>
			<div className="dente-hairline-box p-6 border-[var(--primary)] space-y-2">
				<div className="dente-eyebrow">Как это устроено в DENTE</div>
				<p className="text-sm text-[var(--ink)] leading-relaxed">{page.denteCounterPunch}</p>
				<div className="pt-2 text-xs font-semibold text-[var(--accent-text)]">
					В DENTE: {page.denteMonthlyNote}
				</div>
			</div>
		</section>

		<section className="dente-hairline-box overflow-hidden">
			<div className="px-5 py-4 border-b border-[var(--line)] bg-[var(--paper-soft)]">
				<h2 className="text-lg font-bold text-[var(--ink)]">
					Честная матрица переноса из {page.vendorName}
				</h2>
			</div>
			<div className="divide-y divide-[var(--line)]">
				{page.matrix.map((row) => (
					<div key={row.entity} className="p-5 grid grid-cols-1 md:grid-cols-12 gap-2 items-start text-sm">
						<div className="md:col-span-4 font-semibold text-[var(--ink)]">{row.entity}</div>
						<div className="md:col-span-3 font-medium text-[var(--accent-text)]">{row.status}</div>
						<div className="md:col-span-5 text-[var(--ink-2)]">{row.detail}</div>
					</div>
				))}
			</div>
		</section>

		<ReconciliationActCard
			title={`Пример Акта сверки переноса из ${page.vendorName} (иллюстративный образец)`}
			sourceVendorName={page.vendorName}
			rows={SAMPLE_RECONCILIATION_ACT_ROWS}
		/>

		<section className="dente-card-soft p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
			<div className="space-y-1 max-w-2xl">
				<h2 className="text-lg font-bold text-[var(--ink)]">
					Бесплатный аудит потерь по вашей текущей базе
				</h2>
				<p className="text-sm text-[var(--ink-2)]">
					Без остановки вашей программы проверим, сколько незакрытых планов лечения и спящих пациентов можно вернуть уже в первый месяц.
				</p>
			</div>
			<a href="/tariffs#checkout" className="dente-btn-secondary">
				Рассчитать переезд
			</a>
		</section>

		<section className="space-y-4">
			<h2 className="text-xl font-bold text-[var(--ink)]">Частые вопросы перед переездом</h2>
			<div className="dente-hairline-box divide-y divide-[var(--line)] overflow-hidden">
				{page.faq.map((item) => (
					<details key={item.question} className="group">
						<summary className="px-5 py-4 min-h-[52px] text-sm sm:text-base font-semibold text-[var(--ink)] cursor-pointer list-none flex items-center justify-between gap-4 hover:bg-[var(--paper-soft-hover)] transition-colors">
							<span>{item.question}</span>
							<span
								className="text-[var(--accent-text)] text-xl font-normal leading-none shrink-0 transition-transform duration-150 group-open:rotate-45"
								aria-hidden="true"
							>
								+
							</span>
						</summary>
						<p className="px-5 pb-5 pt-0.5 text-sm text-[var(--ink-2)] leading-relaxed">{item.answer}</p>
					</details>
				))}
			</div>
		</section>
	</div>
	);
};

export const FeatureView: React.FC<{ readonly feature: FeaturePageDef }> = ({ feature }) => (
	<div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">{feature.eyebrow}</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">{feature.title}</h1>
			<p className="text-base text-[var(--ink-2)]">{feature.summary}</p>
			<div className="flex flex-wrap gap-3 pt-1">
				<a
					href={buildLiveDemoUrl({
						role: feature.demoRole,
						scale: feature.demoRole === "solo_doctor" ? "solo" : "clinic",
						preset: feature.demoPreset,
					})}
					className="dente-btn-primary"
				>
					<span>Попробовать в живом демо</span>
					<ArrowRight className="w-4 h-4" />
				</a>
				<a href="/tariffs" className="dente-btn-secondary">
					Посмотреть тарифы
				</a>
			</div>
		</div>

		<div className={feature.isDarkroom ? "dente-darkroom-window" : "dente-app-window"}>
			<div
				className={`px-4 py-2.5 border-b flex items-center justify-between gap-3 text-xs ${
					feature.isDarkroom
						? "bg-[#0c181a] border-[#1c3332] text-[#8eb0aa]"
						: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"
				}`}
			>
				<span className="font-mono text-[11px] truncate">clinic.dentecrm.ru/{feature.slug}</span>
				<span className="text-[11px] font-medium shrink-0">Живой экран программы</span>
			</div>
			<img
				src={feature.screenshotSrc}
				alt={feature.screenshotAlt}
				width={1280}
				height={800}
				loading="eager"
				decoding="async"
				className="w-full h-auto block"
			/>
		</div>

		<div className="grid grid-cols-1 md:grid-cols-3 gap-5">
			{feature.highlights.map((h) => (
				<div key={h.title} className="dente-card p-5 space-y-2">
					<h2 className="text-base font-bold text-[var(--ink)]">{h.title}</h2>
					<p className="text-sm text-[var(--ink-2)] leading-relaxed">{h.text}</p>
				</div>
			))}
		</div>

		<section className="dente-hairline-box p-6 space-y-3">
			<h2 className="text-lg font-bold text-[var(--ink)]">Как это работает в реальную смену</h2>
			<ol className="space-y-2.5 text-sm text-[var(--ink-2)] list-decimal pl-5">
				{feature.workflowSteps.map((step) => (
					<li key={step}>{step}</li>
				))}
			</ol>
		</section>
	</div>
);

export const SuitableRoleView: React.FC<{ readonly role: SuitableRoleDef }> = ({ role }) => (
	<div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">{role.roleLabel}</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">{role.title}</h1>
			<p className="text-base text-[var(--ink-2)]">{role.summary}</p>
			<div className="flex flex-wrap gap-3 pt-1">
				<a
					href={buildLiveDemoUrl({
						role: role.demoRole,
						scale: role.demoRole === "solo_doctor" ? "solo" : "clinic",
					})}
					className="dente-btn-primary"
				>
					<span>Открыть программу в роли «{role.roleLabel}»</span>
					<ArrowRight className="w-4 h-4" />
				</a>
				<a href="/tariffs" className="dente-btn-secondary">
					Рассчитать стоимость
				</a>
			</div>
		</div>

		<div className="dente-app-window">
			<div className="px-4 py-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-3 text-xs text-[var(--ink-muted)]">
				<span className="font-mono text-[11px] truncate">clinic.dentecrm.ru/workspace/{role.slug}</span>
				<span className="text-[11px] font-medium shrink-0">Рабочее место роли</span>
			</div>
			<img
				src={role.screenshotSrc}
				alt={role.screenshotAlt}
				width={1280}
				height={800}
				loading="eager"
				decoding="async"
				className="w-full h-auto block"
			/>
		</div>

		<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
			<div className="dente-card p-6 space-y-4">
				<h2 className="text-lg font-bold text-[var(--ink)]">Что на экране у этой роли</h2>
				<ul className="space-y-2.5 text-sm text-[var(--ink-2)]">
					{role.visibleWorkspaceItems.map((item) => (
						<li key={item} className="flex items-start gap-2.5">
							<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
							<span>{item}</span>
						</li>
					))}
				</ul>
			</div>

			<div className="dente-card p-6 space-y-4">
				<h2 className="text-lg font-bold text-[var(--ink)]">Что меняется в ежедневной работе</h2>
				<ul className="space-y-2.5 text-sm text-[var(--ink-2)]">
					{role.painsSolved.map((p) => (
						<li key={p} className="flex items-start gap-2.5">
							<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
							<span>{p}</span>
						</li>
					))}
				</ul>
			</div>
		</div>

		<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-4 flex items-start gap-2.5 text-xs text-[var(--ink-2)]">
			<ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
			<span>{role.hiddenNoiseNote}</span>
		</div>
	</div>
);

export const CaseStudyView: React.FC<{ readonly item: CaseStudyDef }> = ({ item }) => (
	<div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">Иллюстративный расчёт · {item.chairs} кресла</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">{item.clinicTitle}</h1>
			<p className="text-base text-[var(--ink-2)]">
				Допущения: {item.assumptionsSummary}. Оценка потерь по формуле:{" "}
				<strong className="dente-money text-[var(--accent-text)]">{item.netGainRubles}</strong> · Тариф:{" "}
				{item.subscriptionCostRubles}.
			</p>
		</div>

		<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
			<div className="dente-card p-6 space-y-3">
				<h2 className="text-base font-bold text-[var(--ink)]">Статьи расчётных потерь</h2>
				<ul className="space-y-2 text-sm text-[var(--ink-2)]">
					{item.beforeMetrics.map((m) => (
						<li key={m}>• {m}</li>
					))}
				</ul>
			</div>
			<div className="dente-card p-6 border-[var(--primary)] space-y-3">
				<h2 className="text-base font-bold text-[var(--accent-text)]">Как работает возвратный контур</h2>
				<ul className="space-y-2 text-sm text-[var(--ink)]">
					{item.afterMetrics.map((m) => (
						<li key={m} className="flex items-start gap-2">
							<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
							<span>{m}</span>
						</li>
					))}
				</ul>
			</div>
		</div>

		<div className="dente-card-soft p-6 text-sm text-[var(--ink-2)] flex items-start gap-2.5">
			<ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
			<span>{item.methodologyNote}</span>
		</div>

		<div className="flex flex-wrap gap-3">
			<a href="/#calculator" className="dente-btn-primary">
				<span>Подставить свои цифры в калькулятор</span>
				<ArrowRight className="w-4 h-4" />
			</a>
			<a href="/demo?role=owner" className="dente-btn-secondary">
				<span>Открыть живое демо</span>
			</a>
		</div>
	</div>
);
