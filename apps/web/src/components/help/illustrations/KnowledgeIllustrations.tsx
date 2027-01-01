/**
 * apps/web/src/components/help/illustrations/KnowledgeIllustrations.tsx
 *
 * Лёгкие векторные SVG-схемы для встроенной Базы знаний DENTE (Wave W82).
 * - Только CSS-токены (Light & Dark темы без хардкода hex-цветов).
 * - Уникальные SVG #id через useId() — ноль коллизий в DOM.
 * - Выноски 1, 2, 3 напрямую соответствуют шагам инструкции под схемой.
 */

import React, { useId } from "react";

export const KNOWLEDGE_ILLUSTRATION_IDS = [
	"quick_start",
	"schedule",
	"medical_record",
	"odontogram_plans",
	"imaging_cbct",
	"cashbox",
	"warehouse_sanpin",
	"dental_lab",
	"ai_copilot",
	"lan_backup",
	"analytics_payroll",
	"install_windows",
	"leads_marketing",
] as const;

export type KnowledgeIllustrationId = (typeof KNOWLEDGE_ILLUSTRATION_IDS)[number];

export interface KnowledgeIllustrationProps {
	readonly id: KnowledgeIllustrationId;
	readonly activeStepNumber?: number | null | undefined;
	readonly className?: string | undefined;
}

const ILLUSTRATION_ARIA_LABELS: Readonly<Record<KnowledgeIllustrationId, string>> = {
	quick_start: "Схема рабочей панели: меню слева, строка поиска сверху и быстрый переход к смене",
	schedule: "Схема расписания: выбор дня и режима, свободное окно записи и карточка приёма",
	medical_record: "Схема медкарты приёма: заполнение нормы, голосовая диктовка и печать документов",
	odontogram_plans: "Схема зубной формулы и трёх тарифов плана лечения",
	imaging_cbct: "Схема раздела снимков и 3D-срезов с очередью непривязанных файлов",
	cashbox: "Схема кассы: итог счёта, смешанная оплата и печать чека",
	warehouse_sanpin: "Схема склада и пакетного журнала автоклавирования",
	dental_lab: "Схема наряда в зуботехническую лабораторию с оттенком VITA и сроком готовности",
	ai_copilot: "Схема работы ассистента: запрос голосом, проверка черновика и подтверждение",
	lan_backup: "Схема локальной сети кабинетов, автономной очереди и резервных копий",
	analytics_payroll: "Схема отчётов руководителя: выручка, загрузка кресел и расчёт зарплаты",
	install_windows: "Схема установки DENTE на Windows 10 и 11: защита Windows, экономичный режим 4 ГБ ОЗУ, сохранение базы и отчёт для поддержки",
	leads_marketing: "Схема работы с обращениями: воронка заявок, источники и акции, повторные приглашения пациентов",
};

interface CalloutBadgeProps {
	readonly cx: number;
	readonly cy: number;
	readonly num: 1 | 2 | 3;
	readonly active?: boolean | undefined;
}

const CalloutBadge: React.FC<CalloutBadgeProps> = ({ cx, cy, num, active = false }) => (
	<g aria-hidden="true">
		{active ? (
			<circle
				cx={cx}
				cy={cy}
				r={16}
				fill="none"
				stroke="var(--primary)"
				strokeWidth={2}
				opacity={0.45}
			/>
		) : null}
		<circle
			cx={cx}
			cy={cy}
			r={12}
			fill="var(--primary)"
			stroke="var(--paper)"
			strokeWidth={2}
		/>
		<text
			x={cx}
			y={cy + 4}
			textAnchor="middle"
			fontSize={11}
			fontWeight={700}
			fill="var(--primary-fg)"
		>
			{num}
		</text>
	</g>
);

function renderSchemeBody(
	id: KnowledgeIllustrationId,
	uid: string,
	activeStepNumber?: number | null,
): React.ReactNode {
	const isActive = (num: 1 | 2 | 3) => activeStepNumber === num;
	switch (id) {
		case "quick_start":
			return (
				<g>
					<rect x="20" y="20" width="96" height="180" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<rect x="30" y="34" width="76" height="18" rx="5" fill="var(--primary-soft)" />
					<text x="68" y="46" textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--primary)">Смена</text>
					<rect x="30" y="58" width="76" height="18" rx="5" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="68" y="70" textAnchor="middle" fontSize="8.5" fill="var(--ink)">Записи</text>
					<rect x="30" y="82" width="76" height="18" rx="5" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="68" y="94" textAnchor="middle" fontSize="8.5" fill="var(--ink)">Пациенты</text>
					<rect x="30" y="106" width="76" height="18" rx="5" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="68" y="118" textAnchor="middle" fontSize="8.5" fill="var(--ink)">Снимки</text>
					<rect x="30" y="130" width="76" height="18" rx="5" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="68" y="142" textAnchor="middle" fontSize="8.5" fill="var(--ink)">Оплаты</text>

					<rect x="132" y="20" width="408" height="36" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<rect x="148" y="28" width="210" height="20" rx="6" fill="var(--paper-soft)" stroke="var(--primary)" strokeWidth="1.2" />
					<text x="160" y="41" fontSize="10" fill="var(--ink-muted)">Поиск пациента (Ctrl+K)</text>
					<rect x="444" y="28" width="82" height="20" rx="6" fill="var(--primary)" />
					<text x="485" y="41" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary-fg)">Запись</text>

					<rect x="132" y="68" width="408" height="132" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<rect x="148" y="84" width="176" height="46" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="160" y="103" fontSize="10" fontWeight="600" fill="var(--ink)">Смена сегодня</text>
					<text x="160" y="119" fontSize="9" fill="var(--ink-muted)">6 приёмов · 2 свободных окна</text>
					<rect x="340" y="84" width="184" height="46" rx="8" fill="var(--ok-bg)" stroke="var(--success)" strokeWidth="1" />
					<text x="352" y="103" fontSize="10" fontWeight="600" fill="var(--ink)">Следующий приём</text>
					<text x="352" y="119" fontSize="9" fill="var(--success)">10:30 · Пациент 1</text>
					<rect x="148" y="142" width="376" height="42" rx="8" fill="var(--paper-soft)" stroke="var(--line)" strokeDasharray="4 3" />
					<text x="160" y="167" fontSize="10" fill="var(--ink-muted)">Открытые задачи смены появляются здесь, а когда всё сделано — экран чист</text>

					<CalloutBadge cx={32} cy={36} num={1} active={isActive(1)} />
					<CalloutBadge cx={358} cy={38} num={2} active={isActive(2)} />
					<CalloutBadge cx={524} cy={86} num={3} active={isActive(3)} />
				</g>
			);

		case "schedule":
			return (
				<g>
					<rect x="20" y="18" width="520" height="36" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<rect x="34" y="25" width="128" height="22" rx="6" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="98" y="39" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">Лента | Сетка</text>
					<text x="240" y="39" fontSize="10" fontWeight="600" fill="var(--ink)">Сегодня · 2 кресла</text>
					<rect x="424" y="25" width="102" height="22" rx="6" fill="var(--primary)" />
					<text x="475" y="39" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary-fg)">Новая запись</text>

					<rect x="20" y="66" width="252" height="136" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="84" fontSize="10" fontWeight="600" fill="var(--ink)">Кабинет 1 · Терапия</text>
					<rect x="34" y="94" width="224" height="42" rx="8" fill="var(--warn-bg)" stroke="var(--warning)" strokeWidth="1.2" />
					<text x="46" y="111" fontSize="10" fontWeight="600" fill="var(--ink)">10:00 · Пациент 1</text>
					<text x="46" y="126" fontSize="9" fill="var(--warning)">В кресле · Зуб 26</text>
					<rect x="34" y="146" width="224" height="44" rx="8" fill="var(--primary-soft)" stroke="var(--primary)" strokeDasharray="4 3" strokeWidth="1.3" />
					<text x="46" y="164" fontSize="10" fontWeight="600" fill="var(--primary)">+ 11:00 — Свободное окно</text>
					<text x="46" y="179" fontSize="9" fill="var(--ink-muted)">Нажмите, чтобы записать пациента</text>

					<rect x="288" y="66" width="252" height="136" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="302" y="84" fontSize="10" fontWeight="600" fill="var(--ink)">Кабинет 2 · Хирургия</text>
					<rect x="302" y="94" width="224" height="42" rx="8" fill="var(--ok-bg)" stroke="var(--success)" strokeWidth="1.2" />
					<text x="314" y="111" fontSize="10" fontWeight="600" fill="var(--ink)">09:30 · Пациент 2</text>
					<text x="314" y="126" fontSize="9" fill="var(--success)">Подтверждён · Осмотр</text>
					<path d="M 262 115 C 280 115, 282 166, 300 166" fill="none" stroke="var(--primary)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />
					<rect x="302" y="146" width="224" height="44" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="314" y="164" fontSize="10" fontWeight="600" fill="var(--ink)">Перенос визита</text>
					<text x="314" y="179" fontSize="9" fill="var(--ink-muted)">Перетащите карточку на другое время</text>

					<CalloutBadge cx={162} cy={36} num={1} />
					<CalloutBadge cx={256} cy={166} num={2} />
					<CalloutBadge cx={524} cy={115} num={3} />
				</g>
			);

		case "medical_record":
			return (
				<g>
					<rect x="20" y="18" width="520" height="36" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="40" fontSize="10.5" fontWeight="600" fill="var(--ink)">Медкарта приёма · Пациент 1</text>
					<rect x="278" y="25" width="94" height="22" rx="6" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="325" y="39" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--success)">Норма</text>
					<rect x="382" y="25" width="76" height="22" rx="6" fill="var(--primary-soft)" stroke="var(--primary)" />
					<text x="420" y="39" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary)">Диктовка</text>
					<rect x="466" y="25" width="62" height="22" rx="6" fill="var(--primary)" />
					<text x="497" y="39" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary-fg)">Печать</text>

					<rect x="20" y="66" width="320" height="136" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="86" fontSize="10" fontWeight="600" fill="var(--ink)">Жалобы и осмотр</text>
					<rect x="34" y="94" width="292" height="28" rx="6" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="44" y="112" fontSize="9.5" fill="var(--ink-muted)">Боль на холодное в области 16 зуба, 3 дня</text>
					<text x="34" y="140" fontSize="10" fontWeight="600" fill="var(--ink)">Диагноз и лечение</text>
					<rect x="34" y="148" width="292" height="40" rx="6" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="44" y="165" fontSize="9.5" fill="var(--ink)">K02.1 Кариес дентина · Пломба композит</text>
					<text x="44" y="180" fontSize="8.8" fill="var(--success)">Черновик сохранён автоматически</text>

					<rect x="356" y="66" width="184" height="136" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="370" y="86" fontSize="10" fontWeight="600" fill="var(--ink)">Голосовой ввод</text>
					<rect x="370" y="98" width="156" height="48" rx="8" fill="var(--primary-soft)" stroke="var(--primary)" />
					<path d="M 378 122 L 385 114 L 392 130 L 399 108 L 406 134 L 413 116 L 420 126 L 426 120" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" />
					<text x="433" y="125" fontSize="8.5" fontWeight="600" fill="var(--primary)">Диктовка активна</text>
					<rect x="370" y="158" width="156" height="30" rx="6" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="448" y="177" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--ink)">Согласие и выписка (F12)</text>

					<CalloutBadge cx={278} cy={36} num={1} />
					<CalloutBadge cx={420} cy={98} num={2} />
					<CalloutBadge cx={526} cy={36} num={3} />
				</g>
			);

		case "odontogram_plans":
			return (
				<g>
					<rect x="20" y="18" width="520" height="92" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="37" fontSize="10" fontWeight="600" fill="var(--ink)">Зубная формула (верхняя дуга)</text>
					{[16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26].map((tooth, idx) => {
						const x = 34 + idx * 41;
						const highlighted = tooth === 16 || tooth === 26;
						return (
							<g key={tooth}>
								<rect
									x={x}
									y={48}
									width="34"
									height="44"
									rx="7"
									fill={highlighted ? "var(--primary-soft)" : "var(--paper-soft)"}
									stroke={highlighted ? "var(--primary)" : "var(--line)"}
									strokeWidth={highlighted ? 1.8 : 1.2}
								/>
								<text
									x={x + 17}
									y={66}
									textAnchor="middle"
									fontSize="10"
									fontWeight="700"
									fill={highlighted ? "var(--primary)" : "var(--ink)"}
								>
									{tooth}
								</text>
								<circle
									cx={x + 17}
									cy={80}
									r={4}
									fill={tooth === 16 ? "var(--warning)" : tooth === 26 ? "var(--primary)" : "var(--line)"}
								/>
							</g>
						);
					})}

					<rect x="20" y="122" width="164" height="80" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="142" fontSize="10" fontWeight="600" fill="var(--ink)">Эконом</text>
					<text x="34" y="160" fontSize="12" fontWeight="700" fill="var(--ink)">18 400 ₽</text>
					<text x="34" y="178" fontSize="9" fill="var(--ink-muted)">Базовые материалы</text>

					<rect x="198" y="122" width="164" height="80" rx="10" fill="var(--primary-soft)" stroke="var(--primary)" strokeWidth="1.8" />
					<text x="212" y="142" fontSize="10" fontWeight="700" fill="var(--primary)">Оптимум</text>
					<text x="212" y="160" fontSize="12" fontWeight="700" fill="var(--ink)">32 900 ₽</text>
					<text x="212" y="178" fontSize="9" fill="var(--ink-muted)">Этап 1 + Этап 2</text>

					<rect x="376" y="122" width="164" height="80" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="390" y="142" fontSize="10" fontWeight="600" fill="var(--ink)">Премиум</text>
					<text x="390" y="160" fontSize="12" fontWeight="700" fill="var(--ink)">54 000 ₽</text>
					<text x="390" y="178" fontSize="9" fill="var(--ink-muted)">Керамика и гарантия</text>

					<CalloutBadge cx={52} cy={46} num={1} />
					<CalloutBadge cx={503} cy={46} num={2} />
					<CalloutBadge cx={354} cy={130} num={3} />
				</g>
			);

		case "imaging_cbct":
			return (
				<g>
					<rect x="20" y="20" width="162" height="180" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="32" y="40" fontSize="10" fontWeight="600" fill="var(--ink)">Входящие снимки</text>
					<rect x="32" y="52" width="138" height="44" rx="7" fill="var(--warn-bg)" stroke="var(--warning)" />
					<text x="42" y="69" fontSize="9.5" fontWeight="600" fill="var(--ink)">Нужна проверка</text>
					<text x="42" y="84" fontSize="8.8" fill="var(--warning)">2 похожих пациента</text>
					<rect x="32" y="106" width="138" height="38" rx="7" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="42" y="122" fontSize="9.5" fontWeight="600" fill="var(--ink)">Привязан сам</text>
					<text x="42" y="136" fontSize="8.8" fill="var(--success)">КЛКТ · Пациент 1</text>
					<rect x="32" y="154" width="138" height="32" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="101" y="174" textAnchor="middle" fontSize="9" fill="var(--ink-muted)">Папка рентгена активна</text>

					<rect x="198" y="20" width="342" height="180" rx="10" fill="var(--ink)" stroke="var(--line-strong)" strokeWidth="1.5" />
					<rect x="212" y="34" width="150" height="72" rx="6" fill="none" stroke="var(--ink-muted)" strokeWidth="1" />
					<ellipse cx="287" cy="70" rx="46" ry="22" fill="none" stroke="var(--paper-soft)" strokeWidth="1.6" />
					<line x1="287" y1="38" x2="287" y2="102" stroke="var(--primary)" strokeWidth="1.2" strokeDasharray="3 2" />
					<line x1="224" y1="70" x2="350" y2="70" stroke="var(--primary)" strokeWidth="1.2" strokeDasharray="3 2" />
					<text x="220" y="48" fontSize="8.5" fill="var(--paper-soft)">Аксиальный срез</text>

					<rect x="374" y="34" width="152" height="72" rx="6" fill="none" stroke="var(--ink-muted)" strokeWidth="1" />
					<path d="M 392 84 Q 450 48 508 84" fill="none" stroke="var(--paper-soft)" strokeWidth="2.2" />
					<text x="382" y="48" fontSize="8.5" fill="var(--paper-soft)">Панорама ОПТГ</text>

					<rect x="212" y="118" width="314" height="68" rx="6" fill="none" stroke="var(--ink-muted)" strokeWidth="1" />
					<line x1="256" y1="152" x2="394" y2="152" stroke="var(--success)" strokeWidth="2" />
					<circle cx="256" cy="152" r="3" fill="var(--success)" />
					<circle cx="394" cy="152" r="3" fill="var(--success)" />
					<text x="325" y="144" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--paper)">11.4 мм · до канала</text>
					<text x="325" y="172" textAnchor="middle" fontSize="8.8" fill="var(--paper-soft)">Привязка к зубу 36 и плану лечения</text>

					<CalloutBadge cx={170} cy={54} num={1} />
					<CalloutBadge cx={216} cy={34} num={2} />
					<CalloutBadge cx={414} cy={152} num={3} />
				</g>
			);

		case "cashbox":
			return (
				<g>
					<rect x="20" y="20" width="520" height="50" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="36" y="41" fontSize="10" fill="var(--ink-muted)">Счёт за приём · Пациент 1</text>
					<text x="36" y="59" fontSize="14" fontWeight="700" fill="var(--ink)">12 500 ₽</text>
					<rect x="394" y="31" width="130" height="28" rx="7" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="459" y="49" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--success)">ИНН физлицу не нужен</text>

					<rect x="20" y="84" width="122" height="62" rx="9" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="32" y="106" fontSize="9.5" fill="var(--ink-muted)">Наличные</text>
					<text x="32" y="128" fontSize="12" fontWeight="700" fill="var(--ink)">5 000 ₽</text>

					<rect x="152" y="84" width="122" height="62" rx="9" fill="var(--primary-soft)" stroke="var(--primary)" strokeWidth="1.6" />
					<text x="164" y="106" fontSize="9.5" fill="var(--primary)">Карта</text>
					<text x="164" y="128" fontSize="12" fontWeight="700" fill="var(--ink)">5 000 ₽</text>

					<rect x="284" y="84" width="122" height="62" rx="9" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="296" y="106" fontSize="9.5" fill="var(--ink-muted)">СБП по QR</text>
					<text x="296" y="128" fontSize="12" fontWeight="700" fill="var(--ink)">2 500 ₽</text>

					<rect x="416" y="84" width="124" height="62" rx="9" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="428" y="106" fontSize="9.5" fill="var(--ink-muted)">Депозит</text>
					<text x="428" y="128" fontSize="12" fontWeight="700" fill="var(--ink)">0 ₽</text>

					<rect x="20" y="158" width="520" height="44" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="36" y="184" fontSize="10" fontWeight="600" fill="var(--success)">Сумма сошлась: 12 500 ₽ · Возврат и справка на вычет в карточке чека</text>
					<rect x="418" y="167" width="108" height="26" rx="7" fill="var(--primary)" />
					<text x="472" y="184" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary-fg)">Пробить чек</text>

					<CalloutBadge cx={142} cy={45} num={1} />
					<CalloutBadge cx={274} cy={88} num={2} />
					<CalloutBadge cx={524} cy={170} num={3} />
				</g>
			);

		case "warehouse_sanpin":
			return (
				<g>
					<rect x="20" y="20" width="250" height="180" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="36" y="42" fontSize="10.5" fontWeight="600" fill="var(--ink)">Склад материалов</text>
					<rect x="36" y="54" width="218" height="40" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="46" y="71" fontSize="9.5" fontWeight="600" fill="var(--ink)">Расходный материал · списан по техкарте</text>
					<text x="46" y="86" fontSize="8.8" fill="var(--ink-muted)">Остаток: 18 уп. · срок до 09.2027</text>
					<rect x="36" y="104" width="218" height="40" rx="7" fill="var(--warn-bg)" stroke="var(--warning)" />
					<text x="46" y="121" fontSize="9.5" fontWeight="600" fill="var(--ink)">Композит универсальный · остаток −1 шт.</text>
					<text x="46" y="136" fontSize="8.8" fill="var(--warning)">Приём не блокируется, внесите приход</text>
					<rect x="36" y="154" width="218" height="32" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="145" y="174" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary)">Оформить приход по накладной</text>

					<rect x="290" y="20" width="250" height="180" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="306" y="42" fontSize="10.5" fontWeight="600" fill="var(--ink)">Журнал автоклавирования</text>
					<rect x="306" y="54" width="218" height="58" rx="8" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="318" y="73" fontSize="10" fontWeight="600" fill="var(--ink)">Цикл №14 · 134 °C · 5 мин</text>
					<text x="318" y="90" fontSize="9" fill="var(--success)">Партия смены · Индикатор пройден</text>
					<text x="318" y="104" fontSize="8.5" fill="var(--ink-muted)">Сохранено одной записью на смену</text>
					<rect x="306" y="124" width="218" height="62" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="318" y="144" fontSize="9.5" fontWeight="600" fill="var(--ink)">Пакетная отметка в конце смены</text>
					<text x="318" y="160" fontSize="8.8" fill="var(--ink-muted)">1 запись на всю партию инструментов</text>
					<text x="318" y="174" fontSize="8.8" fill="var(--ink-muted)">Этикетки печатаются сразу пачкой</text>

					<CalloutBadge cx={254} cy={58} num={1} />
					<CalloutBadge cx={254} cy={170} num={2} />
					<CalloutBadge cx={524} cy={58} num={3} />
				</g>
			);

		case "dental_lab":
			return (
				<g>
					<rect x="20" y="20" width="520" height="180" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="36" y="42" fontSize="11" fontWeight="600" fill="var(--ink)">Наряд №204 · Коронка из циркония · Зуб 14</text>
					<rect x="36" y="54" width="156" height="64" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="48" y="73" fontSize="9.5" fontWeight="600" fill="var(--ink)">Оттенок по VITA</text>
					<rect x="48" y="84" width="44" height="22" rx="5" fill="var(--primary-soft)" stroke="var(--primary)" />
					<text x="70" y="99" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--primary)">A2</text>
					<text x="102" y="99" fontSize="9" fill="var(--ink-muted)">+ фотопротокол</text>

					<rect x="206" y="54" width="156" height="64" rx="8" fill="var(--warn-bg)" stroke="var(--warning)" />
					<text x="218" y="73" fontSize="9.5" fontWeight="600" fill="var(--ink)">Этап в работе</text>
					<text x="218" y="90" fontSize="10" fontWeight="700" fill="var(--warning)">В лаборатории</text>
					<text x="218" y="106" fontSize="8.8" fill="var(--ink-muted)">Примерка: 28 дек, 14:00</text>

					<rect x="376" y="54" width="148" height="64" rx="8" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="388" y="73" fontSize="9.5" fontWeight="600" fill="var(--ink)">Готово к выдаче</text>
					<text x="388" y="90" fontSize="9.5" fill="var(--success)">Принято в клинике</text>
					<text x="388" y="106" fontSize="8.8" fill="var(--ink-muted)">Стоимость учтена в ЗП</text>

					<line x1="192" y1="86" x2="206" y2="86" stroke="var(--primary)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />
					<line x1="362" y1="86" x2="376" y2="86" stroke="var(--primary)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />

					<rect x="36" y="132" width="488" height="52" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="48" y="153" fontSize="9.5" fontWeight="600" fill="var(--ink)">Контроль сроков перед визитом</text>
					<text x="48" y="170" fontSize="9" fill="var(--ink-muted)">Если наряд задерживается за 24 часа до примерки, задача сразу появится в смене</text>

					<CalloutBadge cx={186} cy={56} num={1} />
					<CalloutBadge cx={356} cy={56} num={2} />
					<CalloutBadge cx={518} cy={56} num={3} />
				</g>
			);

		case "ai_copilot":
			return (
				<g>
					<rect x="20" y="20" width="320" height="180" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="36" y="42" fontSize="10.5" fontWeight="600" fill="var(--ink)">Ассистент у кресла</text>
					<rect x="36" y="54" width="288" height="36" rx="8" fill="var(--primary-soft)" stroke="var(--primary)" />
					<text x="48" y="76" fontSize="9.5" fill="var(--ink)">«Отметь 16 кариес дентина и добавь пломбу в план»</text>

					<rect x="36" y="102" width="288" height="44" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="48" y="119" fontSize="9.5" fontWeight="600" fill="var(--ink)">Подготовлено 2 действия по карте</text>
					<text x="48" y="135" fontSize="8.8" fill="var(--ink-muted)">Формула 16 → Кариес · План №2 → +5 400 ₽</text>

					<rect x="36" y="156" width="136" height="28" rx="7" fill="var(--primary)" />
					<text x="104" y="174" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary-fg)">Применить</text>
					<rect x="184" y="156" width="140" height="28" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="254" y="174" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--ink)">Отменить шаг</text>

					<rect x="362" y="26" width="174" height="168" rx="18" fill="var(--paper)" stroke="var(--line-strong)" strokeWidth="1.8" />
					<rect x="424" y="34" width="50" height="4" rx="2" fill="var(--line-strong)" />
					<text x="378" y="60" fontSize="9.5" fontWeight="600" fill="var(--ink)">Телефон врача</text>
					<rect x="378" y="70" width="142" height="52" rx="8" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="388" y="88" fontSize="9" fill="var(--ink)">Общая история с ПК</text>
					<text x="388" y="104" fontSize="8.5" fill="var(--ink-muted)">Голос и фото приёма</text>
					<rect x="378" y="134" width="142" height="44" rx="8" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="449" y="153" textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--success)">Денежные действия</text>
					<text x="449" y="168" textAnchor="middle" fontSize="8.5" fill="var(--ink-muted)">только с подтверждением</text>

					<CalloutBadge cx={322} cy={56} num={1} />
					<CalloutBadge cx={322} cy={124} num={2} />
					<CalloutBadge cx={168} cy={168} num={3} />
				</g>
			);

		case "lan_backup":
			return (
				<g>
					<rect x="20" y="24" width="150" height="172" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="46" fontSize="10" fontWeight="600" fill="var(--ink)">Главный ПК</text>
					<rect x="34" y="58" width="122" height="42" rx="7" fill="var(--primary-soft)" stroke="var(--primary)" />
					<text x="95" y="76" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--primary)">Код: 482-915</text>
					<text x="95" y="91" textAnchor="middle" fontSize="8.5" fill="var(--ink-muted)">Подключение по Wi-Fi</text>
					<rect x="34" y="112" width="122" height="68" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="44" y="132" fontSize="9" fontWeight="600" fill="var(--ink)">База в клинике</text>
					<text x="44" y="148" fontSize="8.5" fill="var(--ink-muted)">Работает без внешнего</text>
					<text x="44" y="162" fontSize="8.5" fill="var(--ink-muted)">интернета</text>

					<line x1="170" y1="80" x2="206" y2="80" stroke="var(--primary)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />
					<line x1="354" y1="110" x2="390" y2="110" stroke="var(--success)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />

					<rect x="208" y="24" width="146" height="172" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="222" y="46" fontSize="10" fontWeight="600" fill="var(--ink)">Кабинеты и планшет</text>
					<rect x="222" y="58" width="118" height="48" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="232" y="76" fontSize="9" fontWeight="600" fill="var(--ink)">Офлайн-буфер</text>
					<text x="232" y="92" fontSize="8.5" fill="var(--ink-muted)">Сохранит при обрыве</text>
					<rect x="222" y="118" width="118" height="62" rx="7" fill="var(--warn-bg)" stroke="var(--warning)" />
					<text x="232" y="138" fontSize="9" fontWeight="600" fill="var(--ink)">Пропал интернет</text>
					<text x="232" y="154" fontSize="8.5" fill="var(--warning)">Синхронизация сама</text>
					<text x="232" y="168" fontSize="8.5" fill="var(--warning)">при появлении связи</text>

					<rect x="392" y="24" width="148" height="172" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="406" y="46" fontSize="10" fontWeight="600" fill="var(--ink)">Резервная копия</text>
					<rect x="406" y="58" width="120" height="58" rx="7" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="416" y="77" fontSize="9.5" fontWeight="600" fill="var(--success)">Архив проверен</text>
					<text x="416" y="93" fontSize="8.5" fill="var(--ink-muted)">Шифрование паролем</text>
					<text x="416" y="106" fontSize="8.5" fill="var(--ink-muted)">Сегодня · 22:00</text>
					<rect x="406" y="128" width="120" height="52" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="416" y="148" fontSize="9" fontWeight="600" fill="var(--ink)">Восстановление</text>
					<text x="416" y="164" fontSize="8.5" fill="var(--ink-muted)">Настройки → Копии</text>

					<CalloutBadge cx={154} cy={58} num={1} />
					<CalloutBadge cx={340} cy={120} num={2} />
					<CalloutBadge cx={524} cy={58} num={3} />
				</g>
			);

		case "analytics_payroll":
			return (
				<g>
					<rect x="20" y="18" width="166" height="62" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="38" fontSize="9.5" fill="var(--ink-muted)">Выручка за месяц</text>
					<text x="34" y="62" fontSize="15" fontWeight="700" fill="var(--ink)">1 420 000 ₽</text>

					<rect x="198" y="18" width="164" height="62" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="212" y="38" fontSize="9.5" fill="var(--ink-muted)">Загрузка кресел</text>
					<text x="212" y="62" fontSize="15" fontWeight="700" fill="var(--primary)">78%</text>

					<rect x="374" y="18" width="166" height="62" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="388" y="38" fontSize="9.5" fill="var(--ink-muted)">Средний чек</text>
					<text x="388" y="62" fontSize="15" fontWeight="700" fill="var(--success)">8 650 ₽</text>

					<rect x="20" y="92" width="252" height="110" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="34" y="112" fontSize="10" fontWeight="600" fill="var(--ink)">Загрузка по дням недели</text>
					{[48, 66, 74, 58, 82, 44].map((h, i) => (
						<rect
							key={i}
							x={38 + i * 36}
							y={190 - h}
							width="22"
							height={h}
							rx="4"
							fill={i === 4 ? "var(--primary)" : "var(--primary-soft)"}
							stroke="var(--primary)"
							strokeWidth="1"
						/>
					))}

					<rect x="288" y="92" width="252" height="110" rx="10" fill="var(--paper)" stroke="var(--line)" strokeWidth="1.5" />
					<text x="302" y="112" fontSize="10" fontWeight="600" fill="var(--ink)">Ведомость зарплаты врачей</text>
					<rect x="302" y="122" width="224" height="30" rx="6" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="312" y="141" fontSize="9.5" fill="var(--ink)">Врач 1 · ставка − лаборатория = 148 200 ₽</text>
					<rect x="302" y="160" width="224" height="30" rx="6" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="312" y="179" fontSize="9.5" fill="var(--ink)">Врач 2 · ставка − аванс = 192 500 ₽</text>

					<CalloutBadge cx={180} cy={28} num={1} />
					<CalloutBadge cx={264} cy={104} num={2} />
					<CalloutBadge cx={530} cy={104} num={3} />
				</g>
			);

		case "install_windows":
			return (
				<g>
					<rect x="20" y="20" width="164" height="180" rx="10" fill="var(--paper)" stroke={isActive(1) ? "var(--primary-text)" : "var(--line)"} strokeWidth={isActive(1) ? 2 : 1.5} />
					<text x="30" y="42" fontSize="10" fontWeight="600" fill="var(--ink)">1. Установка Windows</text>
					<rect x="30" y="54" width="144" height="40" rx="7" fill="var(--primary-soft)" stroke="var(--primary-text)" />
					<text x="38" y="70" fontSize="9" fontWeight="600" fill="var(--primary-text)">Установщик или папка</text>
					<text x="38" y="84" fontSize="8.5" fill="var(--ink)">без установки (Win 10/11)</text>
					<rect x="30" y="102" width="144" height="44" rx="7" fill="var(--warn-bg)" stroke="var(--warn-fg)" />
					<text x="38" y="117" fontSize="8.8" fontWeight="600" fill="var(--warn-fg)">Edge / Chrome / Яндекс</text>
					<text x="38" y="129" fontSize="8.2" fill="var(--ink)">SmartScreen → Подробнее</text>
					<text x="38" y="140" fontSize="8.2" fill="var(--ink)">Выполнить в любом случае</text>
					<rect x="30" y="154" width="144" height="36" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="38" y="169" fontSize="8.5" fontWeight="600" fill="var(--ink)">Smart App Control</text>
					<text x="38" y="182" fontSize="7.6" fill="var(--ink-muted)">.dcm, .dentalbackup (и .dente)</text>

					<rect x="198" y="20" width="164" height="180" rx="10" fill="var(--paper)" stroke={isActive(2) ? "var(--primary-text)" : "var(--line)"} strokeWidth={isActive(2) ? 2 : 1.5} />
					<text x="208" y="42" fontSize="10" fontWeight="600" fill="var(--ink)">2. 4 ГБ ОЗУ и база</text>
					<rect x="208" y="54" width="144" height="44" rx="7" fill="var(--ok-bg)" stroke="var(--ok-fg)" />
					<text x="216" y="70" fontSize="9" fontWeight="600" fill="var(--ok-fg)">Экономичный режим</text>
					<text x="216" y="82" fontSize="8.2" fill="var(--ink)">До 4,5 ГБ ОЗУ — касса</text>
					<text x="216" y="93" fontSize="8.2" fill="var(--ink)">работает без пауз</text>
					<rect x="208" y="106" width="144" height="44" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="216" y="121" fontSize="8.6" fontWeight="600" fill="var(--ink)">База клиники (pgdata)</text>
					<text x="216" y="133" fontSize="8.1" fill="var(--ink-muted)">Копия: backups/pre-update/</text>
					<text x="216" y="144" fontSize="8.1" fill="var(--ink-muted)">Откат 60 сек · не стирается</text>
					<rect x="208" y="158" width="144" height="32" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="216" y="172" fontSize="8.4" fontWeight="600" fill="var(--ink)">Сбой видеодрайвера</text>
					<text x="216" y="183" fontSize="8" fill="var(--ink-muted)">Безопасный режим графики</text>

					<rect x="376" y="20" width="164" height="180" rx="10" fill="var(--paper)" stroke={isActive(3) ? "var(--primary-text)" : "var(--line)"} strokeWidth={isActive(3) ? 2 : 1.5} />
					<text x="386" y="42" fontSize="10" fontWeight="600" fill="var(--ink)">3. Сеть и поддержка</text>
					<rect x="386" y="54" width="144" height="44" rx="7" fill="var(--primary-soft)" stroke="var(--primary-text)" />
					<text x="394" y="70" fontSize="8.8" fontWeight="600" fill="var(--primary-text)">Локальный адрес</text>
					<text x="394" y="83" fontSize="8.2" fill="var(--ink)">https://dente.local:4443</text>
					<text x="394" y="93" fontSize="7.9" fill="var(--ink-muted)">Сертификат обновляется сам</text>
					<rect x="386" y="106" width="144" height="44" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="394" y="121" fontSize="8.6" fontWeight="600" fill="var(--ink)">Пакет диагностики</text>
					<text x="394" y="133" fontSize="8.1" fill="var(--ink-muted)">В Настройках → Диагностика</text>
					<text x="394" y="144" fontSize="8.1" fill="var(--ink-muted)">Без данных пациентов</text>
					<rect x="386" y="158" width="144" height="32" rx="7" fill="var(--ok-bg)" stroke="var(--ok-fg)" />
					<text x="394" y="172" fontSize="8.5" fontWeight="600" fill="var(--ok-fg)">Скриншот: Win+Shift+S</text>
					<text x="394" y="183" fontSize="8" fill="var(--ink)">Без ФИО и контактов</text>

					<CalloutBadge cx={176} cy={26} num={1} active={isActive(1)} />
					<CalloutBadge cx={354} cy={26} num={2} active={isActive(2)} />
					<CalloutBadge cx={532} cy={26} num={3} active={isActive(3)} />
				</g>
			);

		case "leads_marketing":
			return (
				<g>
					<rect x="20" y="20" width="170" height="180" rx="10" fill="var(--paper)" stroke={isActive(1) ? "var(--primary-text)" : "var(--line)"} strokeWidth={isActive(1) ? 2 : 1.5} />
					<text x="32" y="42" fontSize="10" fontWeight="600" fill="var(--ink)">1. Воронка обращений</text>
					<rect x="32" y="54" width="146" height="36" rx="7" fill="var(--primary-soft)" stroke="var(--primary)" />
					<text x="42" y="70" fontSize="9" fontWeight="600" fill="var(--primary-text)">Новые заявки</text>
					<text x="42" y="83" fontSize="8.2" fill="var(--ink-muted)">Сайт · звонок · мессенджер</text>
					<rect x="32" y="98" width="146" height="36" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="42" y="114" fontSize="9" fontWeight="600" fill="var(--ink)">В работе</text>
					<text x="42" y="127" fontSize="8.2" fill="var(--ink-muted)">Причина и дата контакта</text>
					<rect x="32" y="142" width="146" height="44" rx="7" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="42" y="160" fontSize="9" fontWeight="600" fill="var(--ok-fg)">Записаны на приём</text>
					<text x="42" y="175" fontSize="8.2" fill="var(--ink-muted)">Переход в расписание</text>

					<line x1="190" y1="110" x2="206" y2="110" stroke="var(--primary)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />

					<rect x="208" y="20" width="152" height="180" rx="10" fill="var(--paper)" stroke={isActive(2) ? "var(--primary-text)" : "var(--line)"} strokeWidth={isActive(2) ? 2 : 1.5} />
					<text x="220" y="42" fontSize="10" fontWeight="600" fill="var(--ink)">2. Источники и акции</text>
					<rect x="220" y="54" width="128" height="42" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="230" y="71" fontSize="9" fontWeight="600" fill="var(--ink)">Карты и поиск</text>
					<text x="230" y="86" fontSize="8.2" fill="var(--ink-muted)">Отметка источника</text>
					<rect x="220" y="106" width="128" height="42" rx="7" fill="var(--primary-soft)" stroke="var(--primary)" />
					<text x="230" y="123" fontSize="9" fontWeight="600" fill="var(--primary-text)">Акция и промокод</text>
					<text x="230" y="138" fontSize="8.2" fill="var(--ink-muted)">Срок и условия</text>
					<rect x="220" y="158" width="128" height="28" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="284" y="176" textAnchor="middle" fontSize="8.3" fill="var(--ink-muted)">Доходимость канала</text>

					<line x1="360" y1="110" x2="376" y2="110" stroke="var(--primary)" strokeWidth="1.8" markerEnd={`url(#${uid}-arrow)`} />

					<rect x="378" y="20" width="162" height="180" rx="10" fill="var(--paper)" stroke={isActive(3) ? "var(--primary-text)" : "var(--line)"} strokeWidth={isActive(3) ? 2 : 1.5} />
					<text x="390" y="42" fontSize="10" fontWeight="600" fill="var(--ink)">3. Повторные визиты</text>
					<rect x="390" y="54" width="138" height="44" rx="7" fill="var(--ok-bg)" stroke="var(--success)" />
					<text x="400" y="72" fontSize="9" fontWeight="600" fill="var(--ok-fg)">Проверка согласия</text>
					<text x="400" y="87" fontSize="8.2" fill="var(--ink-muted)">Рассылка лишь при согласии</text>
					<rect x="390" y="108" width="138" height="40" rx="7" fill="var(--paper-soft)" stroke="var(--line)" />
					<text x="400" y="125" fontSize="9" fontWeight="600" fill="var(--ink)">Профосмотр</text>
					<text x="400" y="139" fontSize="8.2" fill="var(--ink-muted)">Приглашение и отзыв</text>
					<rect x="390" y="158" width="138" height="28" rx="7" fill="var(--warn-bg)" stroke="var(--warning)" />
					<text x="459" y="176" textAnchor="middle" fontSize="8.3" fill="var(--ink)">Переписка в одной ленте</text>

					<CalloutBadge cx={182} cy={26} num={1} active={isActive(1)} />
					<CalloutBadge cx={352} cy={26} num={2} active={isActive(2)} />
					<CalloutBadge cx={532} cy={26} num={3} active={isActive(3)} />
				</g>
			);
	}
}

export const KnowledgeIllustration: React.FC<KnowledgeIllustrationProps> = React.memo(({
	id,
	activeStepNumber = null,
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const label = ILLUSTRATION_ARIA_LABELS[id];

	return (
		<svg
			viewBox="0 0 560 220"
			role="img"
			aria-label={label}
			data-testid={`knowledge-illustration-${id}`}
			className={`block w-full h-auto rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] ${className}`.trim()}
		>
			<defs>
				<marker
					id={`${uid}-arrow`}
					viewBox="0 0 10 10"
					refX="8"
					refY="5"
					markerWidth="6"
					markerHeight="6"
					orient="auto-start-reverse"
				>
					<path d="M 0 1 L 10 5 L 0 9 z" fill="var(--primary)" />
				</marker>
				<clipPath id={`${uid}-frame`}>
					<rect x="0" y="0" width="560" height="220" rx="12" />
				</clipPath>
			</defs>
			<g clipPath={`url(#${uid}-frame)`}>
				<rect x="0" y="0" width="560" height="220" fill="var(--paper-soft)" />
				{renderSchemeBody(id, uid, activeStepNumber)}
			</g>
		</svg>
	);
});

KnowledgeIllustration.displayName = "KnowledgeIllustration";
