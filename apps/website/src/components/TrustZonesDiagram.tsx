import React, { useId } from "react";
import { Lock, Server, ShieldCheck, Smartphone } from "./Icons";

interface TrustZoneDef {
	readonly id: "clinic" | "gateway" | "patient";
	readonly stepLabel: string;
	readonly title: string;
	readonly subtitle: string;
	readonly items: readonly string[];
	readonly footerBadge: string;
}

export const TRUST_ZONES_DATA: readonly TrustZoneDef[] = [
	{
		id: "clinic",
		stepLabel: "Зона 1 · Контур клиники",
		title: "Данные пациентов остаются у вас",
		subtitle: "Локальная сеть врачей и регистратуры",
		items: [
			"ПК регистратуры и врачей",
			"Локальная база PostgreSQL 18",
			"Снимки КЛКТ и ОПТГ",
			"Онлайн-касса и печать",
		],
		footerBadge: "Работает без интернета",
	},
	{
		id: "gateway",
		stepLabel: "Зона 2 · Шифрованный шлюз в РФ (152-ФЗ)",
		title: "Только слоты и шифрованная копия",
		subtitle: "Дата-центры в Москве и Санкт-Петербурге",
		items: [
			"Обезличенные слоты расписания",
			"Доставка напоминаний",
			"Зашифрованная копия базы",
		],
		footerBadge: "Ключ из 12 слов только у владельца",
	},
	{
		id: "patient",
		stepLabel: "Зона 3 · Пациент и сайт клиники",
		title: "Внешний контур пациента",
		subtitle: "Сайт клиники и кабинет без входа в базу",
		items: [
			"Онлайн-запись 24/7",
			"Личный кабинет пациента",
			"Справка на налоговый вычет 13%",
		],
		footerBadge: "Уведомления без диагнозов и сумм",
	},
] as const;

export const TRUST_BOUNDARY_LABEL = "Граница защиты · Без фамилий и диагнозов наружу";

export const TrustZonesDiagram: React.FC<{ readonly className?: string | undefined }> = ({
	className = "",
}) => {
	const rawId = useId();
	const trustUid = `tzd-${rawId.replace(/:/g, "")}`;

	const zone1 = TRUST_ZONES_DATA[0];
	const zone2 = TRUST_ZONES_DATA[1];
	const zone3 = TRUST_ZONES_DATA[2];

	if (!zone1 || !zone2 || !zone3) {
		return null;
	}

	return (
		<section
			id="trust-zones"
			className={`dente-card p-5 sm:p-7 flex flex-col gap-5 ${className}`}
			data-testid="trust-zones-diagram"
			data-trust-uid={trustUid}
		>
			<div className="space-y-1.5 max-w-3xl">
				<span className="dente-eyebrow">Архитектура защиты по 152-ФЗ</span>
				<h2 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
					Три зоны доверия: где живут карты, а что выходит в интернет
				</h2>
				<p className="text-sm text-[var(--ink-2)] leading-relaxed">
					В локальном и гибридном режиме основная база с историями болезни остаётся в контуре клиники. Наружу через границу защиты уходят только обезличенные интервалы расписания, уведомления и шифрованная резервная копия.
				</p>
			</div>

			{/* Десктоп (>= 768px): чистая векторная 3-зонная схема на CSS-токенах */}
			<div className="hidden md:block" data-testid="trust-zones-desktop">
				<svg
					viewBox="0 0 1040 370"
					className="w-full h-auto block"
					role="img"
					aria-label="Схема трёх зон доверия DENTE: Зона 1 — контур клиники с базой PostgreSQL 18 и снимками КЛКТ, граница защиты без фамилий и диагнозов наружу, Зона 2 — шифрованный шлюз в РФ по 152-ФЗ, Зона 3 — пациент и сайт клиники."
				>
					<defs id={`${trustUid}-defs`}>
						<marker
							id={`${trustUid}-arrow`}
							viewBox="0 0 10 10"
							refX="8"
							refY="5"
							markerWidth="7"
							markerHeight="7"
							orient="auto-start-reverse"
						>
							<path d="M 1 2 L 8 5 L 1 8 z" fill="var(--accent-text)" />
						</marker>
						<linearGradient id={`${trustUid}-zone1-bg`} x1="0%" y1="0%" x2="0%" y2="100%">
							<stop offset="0%" stopColor="var(--primary)" stopOpacity={0.1} />
							<stop offset="100%" stopColor="var(--primary)" stopOpacity={0.03} />
						</linearGradient>
					</defs>

					{/* Зона 1: Контур клиники */}
					<rect
						x={12}
						y={18}
						width={292}
						height={334}
						rx={16}
						fill={`url(#${trustUid}-zone1-bg)`}
						stroke="var(--primary)"
						strokeWidth={1.6}
					/>
					<text x={30} y={48} fill="var(--accent-text)" fontSize={12} fontWeight={700}>
						{zone1.stepLabel}
					</text>
					<text x={30} y={71} fill="var(--ink)" fontSize={14.5} fontWeight={700}>
						{zone1.title}
					</text>
					<text x={30} y={90} fill="var(--ink-muted)" fontSize={11}>
						{zone1.subtitle}
					</text>

					{zone1.items.map((item, idx) => {
						const rowY = 110 + idx * 44;
						return (
							<g key={item}>
								<rect
									x={28}
									y={rowY}
									width={260}
									height={34}
									rx={9}
									fill="var(--paper)"
									stroke="var(--line)"
									strokeWidth={1}
								/>
								<circle cx={44} cy={rowY + 17} r={3.5} fill="var(--primary)" />
								<text x={56} y={rowY + 21} fill="var(--ink)" fontSize={12.5} fontWeight={500}>
									{item}
								</text>
							</g>
						);
					})}

					<rect
						x={28}
						y={298}
						width={260}
						height={36}
						rx={10}
						fill="var(--primary-surface)"
						stroke="var(--primary)"
						strokeOpacity={0.45}
					/>
					<text x={158} y={320} textAnchor="middle" fill="var(--accent-text)" fontSize={12} fontWeight={700}>
						{zone1.footerBadge}
					</text>

					{/* Граница защиты между Зоной 1 и Зоной 2 */}
					<line
						x1={360}
						y1={14}
						x2={360}
						y2={356}
						stroke="var(--primary)"
						strokeWidth={2}
						strokeDasharray="6 6"
					/>
					<rect
						x={312}
						y={24}
						width={96}
						height={64}
						rx={12}
						fill="var(--paper)"
						stroke="var(--primary)"
						strokeWidth={1.4}
					/>
					<text x={360} y={45} textAnchor="middle" fill="var(--accent-text)" fontSize={11.5} fontWeight={700}>
						Граница
					</text>
					<text x={360} y={60} textAnchor="middle" fill="var(--accent-text)" fontSize={11.5} fontWeight={700}>
						защиты
					</text>
					<text x={360} y={76} textAnchor="middle" fill="var(--ink-muted)" fontSize={10}>
						без ФИО
					</text>

					{/* Стрелки через границу */}
					<line
						x1={308}
						y1={166}
						x2={412}
						y2={166}
						stroke="var(--accent-text)"
						strokeWidth={1.8}
						markerEnd={`url(#${trustUid}-arrow)`}
					/>
					<rect x={314} y={138} width={92} height={20} rx={6} fill="var(--paper-soft)" stroke="var(--line)" />
					<text x={360} y={152} textAnchor="middle" fill="var(--ink-2)" fontSize={10.5} fontWeight={600}>
						Только слоты
					</text>

					<line
						x1={308}
						y1={244}
						x2={412}
						y2={244}
						stroke="var(--accent-text)"
						strokeWidth={1.8}
						markerEnd={`url(#${trustUid}-arrow)`}
					/>
					<rect x={312} y={204} width={96} height={32} rx={6} fill="var(--paper-soft)" stroke="var(--line)" />
					<text x={360} y={217} textAnchor="middle" fill="var(--ink-2)" fontSize={10} fontWeight={600}>
						Резервная
					</text>
					<text x={360} y={230} textAnchor="middle" fill="var(--ink-2)" fontSize={10} fontWeight={600}>
						копия базы
					</text>

					{/* Плашка правила границы внизу */}
					<rect
						x={308}
						y={284}
						width={104}
						height={54}
						rx={10}
						fill="var(--paper)"
						stroke="var(--line-strong)"
					/>
					<text x={360} y={304} textAnchor="middle" fill="var(--ink)" fontSize={11} fontWeight={600}>
						Без фамилий
					</text>
					<text x={360} y={319} textAnchor="middle" fill="var(--ink)" fontSize={11} fontWeight={600}>
						и диагнозов
					</text>
					<text x={360} y={332} textAnchor="middle" fill="var(--ink-muted)" fontSize={10}>
						наружу
					</text>

					{/* Зона 2: Шифрованный шлюз в РФ (152-ФЗ) */}
					<rect
						x={416}
						y={18}
						width={308}
						height={334}
						rx={16}
						fill="var(--paper-soft)"
						stroke="var(--line-strong)"
						strokeWidth={1.4}
					/>
					<text x={434} y={48} fill="var(--accent-text)" fontSize={11.5} fontWeight={700}>
						{zone2.stepLabel}
					</text>
					<text x={434} y={71} fill="var(--ink)" fontSize={14.5} fontWeight={700}>
						{zone2.title}
					</text>
					<text x={434} y={90} fill="var(--ink-muted)" fontSize={11}>
						{zone2.subtitle}
					</text>

					{zone2.items.map((item, idx) => {
						const rowY = 116 + idx * 54;
						return (
							<g key={item}>
								<rect
									x={432}
									y={rowY}
									width={276}
									height={42}
									rx={9}
									fill="var(--paper)"
									stroke="var(--line)"
									strokeWidth={1}
								/>
								<circle cx={448} cy={rowY + 21} r={3.5} fill="var(--accent-text)" />
								<text x={460} y={rowY + 25} fill="var(--ink)" fontSize={12.5} fontWeight={500}>
									{item}
								</text>
							</g>
						);
					})}

					<rect
						x={432}
						y={298}
						width={276}
						height={36}
						rx={10}
						fill="var(--paper)"
						stroke="var(--line-strong)"
					/>
					<text x={570} y={320} textAnchor="middle" fill="var(--ink)" fontSize={12} fontWeight={600}>
						{zone2.footerBadge}
					</text>

					{/* Стрелка Зона 2 <-> Зона 3 */}
					<line
						x1={728}
						y1={186}
						x2={760}
						y2={186}
						stroke="var(--accent-text)"
						strokeWidth={1.8}
						markerEnd={`url(#${trustUid}-arrow)`}
						markerStart={`url(#${trustUid}-arrow)`}
					/>

					{/* Зона 3: Пациент и сайт клиники */}
					<rect
						x={764}
						y={18}
						width={264}
						height={334}
						rx={16}
						fill="var(--paper)"
						stroke="var(--line-strong)"
						strokeWidth={1.4}
					/>
					<text x={782} y={48} fill="var(--accent-text)" fontSize={12} fontWeight={700}>
						{zone3.stepLabel}
					</text>
					<text x={782} y={71} fill="var(--ink)" fontSize={14.5} fontWeight={700}>
						{zone3.title}
					</text>
					<text x={782} y={90} fill="var(--ink-muted)" fontSize={11}>
						{zone3.subtitle}
					</text>

					{zone3.items.map((item, idx) => {
						const rowY = 116 + idx * 54;
						return (
							<g key={item}>
								<rect
									x={780}
									y={rowY}
									width={232}
									height={42}
									rx={9}
									fill="var(--paper-soft)"
									stroke="var(--line)"
									strokeWidth={1}
								/>
								<circle cx={796} cy={rowY + 21} r={3.5} fill="var(--ink-2)" />
								<text x={808} y={rowY + 25} fill="var(--ink)" fontSize={12.5} fontWeight={500}>
									{item}
								</text>
							</g>
						);
					})}

					<rect
						x={780}
						y={298}
						width={232}
						height={36}
						rx={10}
						fill="var(--paper-soft)"
						stroke="var(--line)"
					/>
					<text x={896} y={320} textAnchor="middle" fill="var(--ink-2)" fontSize={11.5} fontWeight={600}>
						{zone3.footerBadge}
					</text>
				</svg>
			</div>

			{/* Мобильный вид (< 768px, 390×844): вертикальный 3-ступенчатый стек карточек */}
			<div className="md:hidden flex flex-col gap-3" data-testid="trust-zones-mobile">
				{/* Зона 1 */}
				<article className="rounded-2xl border border-[var(--primary-border)] bg-[var(--primary-surface)] p-4 space-y-3">
					<div className="flex items-start gap-2.5">
						<Server className="w-5 h-5 text-[var(--accent-text)] shrink-0 mt-0.5" />
						<div>
							<div className="text-xs font-bold text-[var(--accent-text)]">{zone1.stepLabel}</div>
							<h3 className="text-base font-bold text-[var(--ink)]">{zone1.title}</h3>
						</div>
					</div>
					<ul className="space-y-1.5 text-sm text-[var(--ink)]">
						{zone1.items.map((item) => (
							<li key={item} className="rounded-lg bg-[var(--paper)] border border-[var(--line)] px-3 py-2">
								{item}
							</li>
						))}
					</ul>
					<div className="text-xs font-semibold text-[var(--accent-text)]">{zone1.footerBadge}</div>
				</article>

				{/* Граница защиты */}
				<div
					className="rounded-xl border border-dashed border-[var(--primary)] bg-[var(--paper)] px-4 py-3 flex items-start gap-2.5"
					data-testid="trust-zones-boundary-mobile"
				>
					<Lock className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
					<div className="space-y-0.5">
						<div className="text-xs font-bold text-[var(--accent-text)]">{TRUST_BOUNDARY_LABEL}</div>
						<p className="text-xs text-[var(--ink-2)]">
							В локальном и гибридном режиме за пределы клиники передаются только свободные слоты и зашифрованная резервная копия.
						</p>
					</div>
				</div>

				{/* Зона 2 */}
				<article className="rounded-2xl border border-[var(--line-strong)] bg-[var(--paper-soft)] p-4 space-y-3">
					<div className="flex items-start gap-2.5">
						<ShieldCheck className="w-5 h-5 text-[var(--accent-text)] shrink-0 mt-0.5" />
						<div>
							<div className="text-xs font-bold text-[var(--accent-text)]">{zone2.stepLabel}</div>
							<h3 className="text-base font-bold text-[var(--ink)]">{zone2.title}</h3>
						</div>
					</div>
					<ul className="space-y-1.5 text-sm text-[var(--ink)]">
						{zone2.items.map((item) => (
							<li key={item} className="rounded-lg bg-[var(--paper)] border border-[var(--line)] px-3 py-2">
								{item}
							</li>
						))}
					</ul>
					<div className="text-xs font-semibold text-[var(--ink-2)]">{zone2.footerBadge}</div>
				</article>

				<div className="flex justify-center text-xs font-semibold text-[var(--accent-text)]" aria-hidden="true">
					↓ Защищённый обмен со страницей записи
				</div>

				{/* Зона 3 */}
				<article className="rounded-2xl border border-[var(--line-strong)] bg-[var(--paper)] p-4 space-y-3">
					<div className="flex items-start gap-2.5">
						<Smartphone className="w-5 h-5 text-[var(--accent-text)] shrink-0 mt-0.5" />
						<div>
							<div className="text-xs font-bold text-[var(--accent-text)]">{zone3.stepLabel}</div>
							<h3 className="text-base font-bold text-[var(--ink)]">{zone3.title}</h3>
						</div>
					</div>
					<ul className="space-y-1.5 text-sm text-[var(--ink)]">
						{zone3.items.map((item) => (
							<li key={item} className="rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] px-3 py-2">
								{item}
							</li>
						))}
					</ul>
					<div className="text-xs font-semibold text-[var(--ink-2)]">{zone3.footerBadge}</div>
				</article>
			</div>
		</section>
	);
};

export default TrustZonesDiagram;
