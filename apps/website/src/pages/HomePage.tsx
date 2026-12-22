import React from "react";
import { ArrowRight, Check, Database, Lock, ShieldCheck, Smartphone, Stethoscope, TrendingUp } from "../components/Icons";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { CASE_STUDIES, FEATURE_PAGES, SUITABLE_ROLES } from "../data/siteCatalog";
import { COMPETITOR_TCO_DEFAULTS, formatCompetitorPriceRange } from "../data/tariffsConfig";
import { IslandSlot } from "../layouts/BaseLayout";
import { LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { formatWebsiteRubles } from "../lib/money";
import { WheelerHeroIsland } from "../islands/WheelerHeroIsland";
import { WhiteLabelPhonePreviewIsland } from "../islands/WhiteLabelPhonePreviewIsland";

export const HomePage: React.FC = () => {
	return (
		<div className="flex flex-col gap-16 sm:gap-20 pb-8">
			{/* 1. HERO: 2.5D Wheeler + 0 звонков менеджеров */}
			<section className="pt-8 sm:pt-12 px-4 sm:px-6">
				<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
					<div className="lg:col-span-6 flex flex-col gap-5">
						<span className="dente-badge w-fit">
							<Stethoscope className="w-3.5 h-3.5" />
							<span>Для частных кабинетов (1–3 кресла) и клиник</span>
						</span>

						<h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-[var(--ink)] tracking-tight leading-[1.15]">
							Стоматологическая CRM, где врач ведёт приём за 30 секунд, а клиника не теряет повторные визиты и планы лечения
						</h1>

						<p className="text-base text-[var(--ink-2)] leading-relaxed">
							Перенесём пациентов, снимки и цены из IDENT, DentalPRO, 1С или Excel за 1 вечер. Работает в клинике даже без интернета на ПК, на Mac, iPad и Android, со встроенной кассой, справками для ФНС и передачей данных в ЕГИСЗ.
						</p>

						<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
							<a href="/demo?role=solo_doctor" className="dente-btn-primary">
								<span>Открыть живое демо</span>
								<ArrowRight className="w-4 h-4" />
							</a>
							<a href="/tariffs" className="dente-btn-secondary">
								<span>Посмотреть тарифы</span>
							</a>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs text-[var(--ink-2)]">
							<div className="flex items-center gap-2">
								<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />
								<span>Демо сразу в браузере без телефона</span>
							</div>
							<div className="flex items-center gap-2">
								<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />
								<span>0 ₽ за приложение вашей клиники</span>
							</div>
							<div className="flex items-center gap-2">
								<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />
								<span>Серверы в РФ (152-ФЗ) и офлайн-режим</span>
							</div>
						</div>
					</div>

					<div className="lg:col-span-6" id="wheeler-hero">
						<IslandSlot
							name="WheelerHeroIsland"
							hydrate="load"
							props={{ initialScenario: "implant_36" }}
						>
							<WheelerHeroIsland initialScenario="implant_36" />
						</IslandSlot>
					</div>
				</div>
			</section>

			{/* 2. TCO-БАТТЛ: Всё в базе вместо налога на аддоны */}
			<section className="px-4 sm:px-6">
				<div className="max-w-7xl mx-auto flex flex-col gap-6">
					<div className="max-w-2xl">
						<span className="text-xs font-semibold text-[var(--primary)]">
							Честная экономика вместо доплат за каждый модуль
						</span>
						<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] mt-1">
							Всё включено в базовый тариф без платного внедрения
						</h2>
					</div>

					<div className="dente-card overflow-hidden">
						<div className="overflow-x-auto">
							<table className="w-full text-left border-collapse min-w-[640px]">
								<thead>
									<tr className="border-b border-[var(--line)] bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink-muted)]">
										<th className="py-3.5 px-5">Статья расходов клиники</th>
										<th className="py-3.5 px-5">Типичная связка с платными модулями</th>
										<th className="py-3.5 px-5 text-[var(--primary)]">DENTE CRM</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-[var(--line)] text-sm">
									<tr>
										<td className="py-3.5 px-5 font-medium text-[var(--ink)]">Базовая лицензия (1–3 кресла)</td>
										<td className="py-3.5 px-5 text-[var(--ink-2)]">
										{formatCompetitorPriceRange(
											COMPETITOR_TCO_DEFAULTS.dentalProBaseMinMonthlyKopecks,
											COMPETITOR_TCO_DEFAULTS.dentalProBaseMonthlyKopecks,
										)}{" "}
										в месяц
									</td>
										<td className="py-3.5 px-5 font-semibold text-[var(--ink)] dente-money">3 900 ₽ в месяц (или 0 ₽ на старте)</td>
									</tr>
									<tr>
										<td className="py-3.5 px-5 font-medium text-[var(--ink)]">Перенос базы и запуск</td>
										<td className="py-3.5 px-5 text-[var(--ink-2)]">
										{formatWebsiteRubles(COMPETITOR_TCO_DEFAULTS.dentalProOnboardingOnceKopecks)} разово (при оплате менее 6 мес.)
									</td>
										<td className="py-3.5 px-5 font-semibold text-[var(--primary)]">0 ₽ (автоперенос за 1 вечер)</td>
									</tr>
									<tr>
										<td className="py-3.5 px-5 font-medium text-[var(--ink)]">Голос, 2.5D-формула и анализ снимков</td>
										<td className="py-3.5 px-5 text-[var(--ink-2)]">+17 000 ₽ за снимки и +10 900 ₽ за звонки</td>
										<td className="py-3.5 px-5 font-semibold text-[var(--primary)]">Включено в базу</td>
									</tr>
									<tr>
										<td className="py-3.5 px-5 font-medium text-[var(--ink)]">Брендированное приложение для пациентов</td>
										<td className="py-3.5 px-5 text-[var(--ink-2)]">+5 000 – 15 000 ₽ в месяц и 6 недель ожидания</td>
										<td className="py-3.5 px-5 font-semibold text-[var(--primary)]">0 ₽ (запуск за 60 секунд)</td>
									</tr>
									<tr>
										<td className="py-3.5 px-5 font-medium text-[var(--ink)]">Демо-доступ до оплаты</td>
										<td className="py-3.5 px-5 text-[var(--ink-2)]">Заявка менеджеру или скан паспорта на почту</td>
										<td className="py-3.5 px-5 font-semibold text-[var(--ink)]">Открывается за 2 секунды без телефона</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
				</div>
			</section>

			{/* 3. КАЛЬКУЛЯТОР ПОТЕРЬ */}
			<section className="px-4 sm:px-6" id="calculator">
				<div className="max-w-7xl mx-auto">
					<IslandSlot
						name="LossCalculatorIsland"
						hydrate="visible"
						props={{ defaultChairs: 3, defaultAvgCheckRubles: 12500, defaultPrimaryPatients: 45 }}
					>
						<LossCalculatorIsland defaultChairs={3} defaultAvgCheckRubles={12500} defaultPrimaryPatients={45} />
					</IslandSlot>
				</div>
			</section>

			{/* 4. WHITE-LABEL ПРЕВЬЮ ПРИЛОЖЕНИЯ */}
			<section className="px-4 sm:px-6" id="whitelabel">
				<div className="max-w-7xl mx-auto">
					<IslandSlot
						name="WhiteLabelPhonePreviewIsland"
						hydrate="visible"
						props={{ defaultClinicName: "Дента Люкс" }}
					>
						<WhiteLabelPhonePreviewIsland defaultClinicName="Дента Люкс" />
					</IslandSlot>
				</div>
			</section>

			{/* 5. ПЕРЕЕЗД С КОНКУРЕНТОВ */}
			<section className="px-4 sm:px-6">
				<div className="max-w-7xl mx-auto flex flex-col gap-6">
					<div className="flex flex-wrap items-end justify-between gap-4">
						<div>
							<span className="text-xs font-semibold text-[var(--primary)]">
								Безопасная миграция данных
							</span>
							<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] mt-1">
								Переезд с вашей текущей программы без потери снимков и авансов
							</h2>
						</div>
						<a href="/tariffs" className="dente-btn-secondary">
							Зачесть остаток старой лицензии
						</a>
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
						{COMPETITOR_MIGRATIONS.map((item) => (
							<a
								key={item.slug}
								href={`/pereezd-s-${item.slug}`}
								className="dente-card p-5 flex flex-col justify-between gap-4 hover:border-[var(--primary)] transition-colors no-underline"
							>
								<div className="space-y-2">
									<div className="flex items-center justify-between gap-2">
										<span className="font-bold text-base text-[var(--ink)]">
											Переезд с {item.vendorName}
										</span>
										<Database className="w-4 h-4 text-[var(--primary)] shrink-0" />
									</div>
									<p className="text-xs text-[var(--ink-2)] leading-relaxed">
										{item.heroSubtitle}
									</p>
								</div>
								<div className="pt-3 border-t border-[var(--line)] flex items-center justify-between text-xs font-semibold text-[var(--primary)]">
									<span>{item.migrationDuration}</span>
									<ArrowRight className="w-4 h-4" />
								</div>
							</a>
						))}
					</div>
				</div>
			</section>

			{/* 6. ДОВЕРИЕ 152-ФЗ, РОЛИ И КЕЙСЫ */}
			<section className="px-4 sm:px-6">
				<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-5">
					<div className="dente-card p-6 flex flex-col justify-between gap-4">
						<div className="space-y-2.5">
							<div className="w-10 h-10 rounded-xl bg-[var(--primary-surface)] text-[var(--primary)] flex items-center justify-center">
								<Lock className="w-5 h-5" />
							</div>
							<h3 className="text-lg font-bold text-[var(--ink)]">
								152-ФЗ РФ и работа без интернета
							</h3>
							<p className="text-sm text-[var(--ink-2)]">
								Серверы в России, маскировка телефонов в общих списках от копирования и автономная работа клиники при обрыве связи.
							</p>
						</div>
						<a href="/trust" className="dente-btn-secondary w-fit">
							<span>Читать про безопасность</span>
							<ArrowRight className="w-4 h-4" />
						</a>
					</div>

					<div className="dente-card p-6 flex flex-col justify-between gap-4">
						<div className="space-y-2.5">
							<div className="w-10 h-10 rounded-xl bg-[var(--primary-surface)] text-[var(--primary)] flex items-center justify-center">
								<TrendingUp className="w-5 h-5" />
							</div>
							<h3 className="text-lg font-bold text-[var(--ink)]">
								Расчётные примеры экономики клиники
							</h3>
							<p className="text-sm text-[var(--ink-2)]">
								{CASE_STUDIES[0]?.clinicTitle}: {CASE_STUDIES[0]?.netGainRubles} за {CASE_STUDIES[0]?.period}.
							</p>
						</div>
						<a
							href={`/cases/${CASE_STUDIES[0]?.slug ?? "klinika-3-kresla-vozvrashchenie-planov"}`}
							className="dente-btn-secondary w-fit"
						>
							<span>Открыть разбор кейса</span>
							<ArrowRight className="w-4 h-4" />
						</a>
					</div>

					<div className="dente-card p-6 flex flex-col justify-between gap-4">
						<div className="space-y-2.5">
							<div className="w-10 h-10 rounded-xl bg-[var(--primary-surface)] text-[var(--primary)] flex items-center justify-center">
								<Smartphone className="w-5 h-5" />
							</div>
							<h3 className="text-lg font-bold text-[var(--ink)]">
								Партнёрам: 20% со всех продлений
							</h3>
							<p className="text-sm text-[var(--ink-2)]">
								Для поставщиков томографов и установок, сисадминов клиник, инженеров кассовых центров и зубных техников.
							</p>
						</div>
						<a href="/partner" className="dente-btn-secondary w-fit">
							<span>Условия для партнёров</span>
							<ArrowRight className="w-4 h-4" />
						</a>
					</div>
				</div>
			</section>

			{/* 7. НАВИГАЦИЯ ПО РОЛЯМ И ВОЗМОЖНОСТЯМ */}
			<section className="px-4 sm:px-6">
				<div className="max-w-7xl mx-auto dente-card-soft p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
					<div>
						<h3 className="text-base font-bold text-[var(--ink)] mb-3">
							Кому подходит DENTE
						</h3>
						<div className="flex flex-wrap gap-2">
							{SUITABLE_ROLES.map((r) => (
								<a key={r.slug} href={`/suitable/${r.slug}`} className="dente-btn-secondary !h-9 text-xs">
									{r.roleLabel}
								</a>
							))}
						</div>
					</div>
					<div>
						<h3 className="text-base font-bold text-[var(--ink)] mb-3">
							Ключевые разделы системы
						</h3>
						<div className="flex flex-wrap gap-2">
							{FEATURE_PAGES.map((f) => (
								<a key={f.slug} href={`/features/${f.slug}`} className="dente-btn-secondary !h-9 text-xs">
									{f.title}
								</a>
							))}
						</div>
					</div>
				</div>
			</section>
		</div>
	);
};
