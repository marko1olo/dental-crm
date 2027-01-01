import React from "react";
import {
	ArrowRight,
	Building2,
	Check,
	Database,
	FileCheck2,
	Layers,
	Lock,
	Server,
	ShieldCheck,
	Smartphone,
	WifiOff,
} from "./Icons";
import type { ReconciliationActRow } from "../data/competitorPricingAtlas";
import { buildDemoPageUrl } from "../lib/demoLinks";

export const RF_ECOSYSTEM_CARDS = [
	{
		id: "gov",
		title: "ЕГИСЗ (РЭМД) и Честный ЗНАК (МДЛП)",
		badge: "Требования РФ",
		points: [
			"Контуры подготовки сведений для ЕГИСЗ и документов РЭМД (по готовности подключения)",
			"Учёт маркированных препаратов Честный ЗНАК (МДЛП) без лишних окон",
			"Размещение баз строго в РФ по 152-ФЗ и справки на налоговый вычет 13%",
		],
	},
	{
		id: "cashbox",
		title: "Онлайн-кассы, облачная фискализация и СБП",
		badge: "Касса и оплаты",
		points: [
			"Облачные кассы (CloudKassir, Комтет Касса, МодульКасса, LifePay, OFD.ru Ferma, OrangeData) и локальные кассы АТОЛ; другие модели и терминалы — по протоколу банка и драйверу",
			"Смешанные оплаты (нал, карта, СБП, семейный депозит) и сверка смены",
			"Работа с ДМС: гарантийные письма, отдельные прайсы и реестры страховым",
		],
	},
	{
		id: "imaging",
		title: "Томографы, визиографы и общая папка снимков",
		badge: "Диагностика",
		points: [
			"Автоподхват снимков из папок Vatech, Planmeca, Sirona, KaVo и RVG",
			"Встроенный тёмный просмотрщик 3D КЛКТ и панорамной реконструкции",
			"Если имя в снимке не совпадает точно, файл попадает в очередь ручной привязки — без тихих дублей карт",
		],
	},
	{
		id: "telephony",
		title: "IP-телефония и мессенджеры",
		badge: "Связь с пациентом",
		points: [
			"Подключение телефонии (Mango Office, UIS, Sipuni, Ростелеком, Билайн, МТС Exolve, МегаФон) и карточка звонящего",
			"Подтверждения и напоминания в WhatsApp, Telegram, MAX и по SMS",
			"Лист ожидания и обезличенные уведомления без раскрытия диагноза",
		],
	},
	{
		id: "aggregators",
		title: "ПроДокторов, 2ГИС, Яндекс Карты и сайт",
		badge: "Онлайн-запись",
		points: [
			"Онлайн-запись с сайта клиники, ПроДокторов, 2ГИС и Яндекс Карт; уведомления и ответы во ВКонтакте",
			"Свободное время подтягивается из расписания врачей без двойных записей",
			"Контроль источников обращений без накрученных комиссий за каждого пациента",
		],
	},
	{
		id: "hardware",
		title: "Любое железо: от 4 ГБ ОЗУ до macOS и Android",
		badge: "Оборудование",
		points: [
			"Работает на обычных ПК регистратуры с 4 ГБ ОЗУ и жёстким диском",
			"Windows, macOS, браузер, планшет у кресла и приложение для Android",
			"Кабинет зубного техника со скрытием лишних персональных данных пациента",
		],
	},
] as const;

export const RfEcosystemGrid: React.FC<{ readonly id?: string | undefined }> = ({ id = "ecosystem" }) => (
	<section className="px-4 sm:px-6" id={id} data-testid="rf-ecosystem-grid">
		<div className="max-w-7xl mx-auto flex flex-col gap-6">
			<div className="max-w-3xl space-y-1.5">
				<span className="dente-eyebrow">Экосистема, оборудование и требования РФ</span>
				<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
					Совместимо с кассами, томографами, телефонией и госсистемами РФ
				</h2>
				<p className="text-sm text-[var(--ink-2)]">
					Всё, что главврач и директор проверяют перед переездом — базовые интеграции входят в тариф.
				</p>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
				{RF_ECOSYSTEM_CARDS.map((card) => (
					<article key={card.id} className="dente-hairline-box p-5 flex flex-col gap-3">
						<div className="flex items-center justify-between gap-2">
							<span className="dente-badge">{card.badge}</span>
							<Layers className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
						</div>
						<h3 className="text-base font-bold text-[var(--ink)]">{card.title}</h3>
						<ul className="space-y-2 text-xs text-[var(--ink-2)] leading-relaxed">
							{card.points.map((pt) => (
								<li key={pt} className="flex items-start gap-2">
									<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>{pt}</span>
								</li>
							))}
						</ul>
					</article>
				))}
			</div>
		</div>
	</section>
);

export const VendorIndependenceSection: React.FC<{ readonly id?: string | undefined }> = ({
	id = "no-lock-in",
}) => (
	<section className="px-4 sm:px-6" id={id} data-testid="vendor-independence-section">
		<div className="max-w-7xl mx-auto dente-card p-6 sm:p-8 flex flex-col gap-6">
			<div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
				<div className="max-w-3xl space-y-1.5">
					<span className="dente-eyebrow">Гарантия независимости клиники</span>
					<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						Вы не в заложниках у разработчика
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Главный страх директора перед новой программой — зависимость от чужого облака. В DENTE база и работа клиники принадлежат вам на уровне архитектуры.
					</p>
				</div>
				<a href="/trust" className="dente-btn-secondary w-fit">
					<span>Схема защиты данных</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
				<div className="dente-hairline-box p-4 space-y-2 bg-[var(--paper-soft)]">
					<Database className="w-5 h-5 text-[var(--accent-text)]" />
					<h3 className="text-sm font-bold text-[var(--ink)]">Открытый PostgreSQL 18 у вас</h3>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						В локальном и гибридном режиме база хранится на компьютере клиники в открытой СУБД PostgreSQL 18 — без закрытых форматов.
					</p>
				</div>
				<div className="dente-hairline-box p-4 space-y-2 bg-[var(--paper-soft)]">
					<WifiOff className="w-5 h-5 text-[var(--accent-text)]" />
					<h3 className="text-sm font-bold text-[var(--ink)]">Приём при обрыве связи</h3>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Даже если пропадёт интернет или внешний сервер уйдёт на обслуживание, врачи и касса продолжают работать локально с льготным периодом лицензии.
					</p>
				</div>
				<div className="dente-hairline-box p-4 space-y-2 bg-[var(--paper-soft)]">
					<FileCheck2 className="w-5 h-5 text-[var(--accent-text)]" />
					<h3 className="text-sm font-bold text-[var(--ink)]">Полная выгрузка без выкупа</h3>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Владелец в любой момент выгружает карточки пациентов, историю лечения, финансовые реестры и снимки в стандартных форматах.
					</p>
				</div>
				<div className="dente-hairline-box p-4 space-y-2 bg-[var(--paper-soft)]">
					<Lock className="w-5 h-5 text-[var(--accent-text)]" />
					<h3 className="text-sm font-bold text-[var(--ink)]">Помесячная оплата без штрафов</h3>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Можно платить по месяцам без кабального годового контракта и тестировать систему параллельно со старой программой в режиме чтения.
					</p>
				</div>
			</div>
		</div>
	</section>
);

const WEEK_ONE_DAYS = [
	{
		day: "Пн · День 1",
		title: "Перенос копии, акт сверки и отчёт о расхождениях",
		detail:
			"Снимаем копию текущей базы, переносим пациентов, авансы и записи. Вы видите акт сверки и отчёт о расхождениях до переключения, а старая программа остаётся рядом в режиме чтения.",
	},
	{
		day: "Вт · День 2",
		title: "20 минут обучения ресепшена",
		detail:
			"Администратор видит только расписание, кассу и лист ожидания — лишние отчёты скрыты. Пробиваем тестовый чек и проверяем возврат без очереди на стойке.",
	},
	{
		day: "Ср · День 3",
		title: "Первые приёмы врачей без стресса",
		detail:
			"Физиологическая норма уже стоит в карте: врачи отмечают только изменения, диктуют дневник голосом и собирают смету в трёх вариантах. Кнопки сохранения не блокируются.",
	},
	{
		day: "Чт–Пт · Дни 4–5",
		title: "Контроль маржи, смен и зарплаты",
		detail:
			"Директор сверяет закрытые смены, наряды в лабораторию и расчёт зарплаты врачей без ручных таблиц. Старую программу можно спокойно отключать.",
	},
] as const;

export const WeekOneNoSabotageSection: React.FC<{ readonly id?: string | undefined }> = ({
	id = "week-one",
}) => (
	<section className="px-4 sm:px-6" id={id} data-testid="week-one-no-sabotage">
		<div className="max-w-7xl mx-auto flex flex-col gap-6">
			<div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
				<div className="max-w-3xl space-y-1.5">
					<span className="dente-eyebrow">План спокойного запуска команды</span>
					<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						Неделя 1 без саботажа врачей и очередей на ресепшене
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Люди сопротивляются новому софту, когда им вываливают 50 незнакомых кнопок. В DENTE каждая роль видит только свой короткий рабочий экран.
					</p>
				</div>
				<a href={buildDemoPageUrl({ role: "admin", scale: "clinic" })} className="dente-btn-secondary w-fit">
					<span>Посмотреть экран ресепшена</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>

			<ol className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
				{WEEK_ONE_DAYS.map((step) => (
					<li key={step.day} className="dente-hairline-box p-5 flex flex-col gap-2.5">
						<span className="dente-badge w-fit">{step.day}</span>
						<h3 className="text-base font-bold text-[var(--ink)]">{step.title}</h3>
						<p className="text-xs text-[var(--ink-2)] leading-relaxed">{step.detail}</p>
					</li>
				))}
			</ol>
		</div>
	</section>
);

export const ReconciliationActCard: React.FC<{
	readonly title: string;
	readonly sourceVendorName: string;
	readonly rows: readonly ReconciliationActRow[];
}> = ({ title, sourceVendorName, rows }) => (
	<section className="dente-hairline-box overflow-hidden" data-testid="reconciliation-act-card">
		<div className="px-5 py-4 border-b border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-3">
			<div className="space-y-0.5">
				<div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
					<ShieldCheck className="w-4 h-4 shrink-0" />
					<span>Контроль переноса до переключения смен</span>
				</div>
				<h2 className="text-lg font-bold text-[var(--ink)]">{title}</h2>
			</div>
			<span className="dente-badge">Образец · расхождение 0,00 ₽</span>
		</div>

		{/* Мобильные карточки (<640px) без широкой таблицы */}
		<div className="sm:hidden divide-y divide-[var(--line)]">
			{rows.map((row) => (
				<div key={row.metric} className="p-4 space-y-1.5 text-xs">
					<div className="font-semibold text-[var(--ink)]">{row.metric}</div>
					<div className="flex justify-between gap-2 text-[var(--ink-2)]">
						<span>{sourceVendorName}:</span>
						<span className="dente-money font-medium text-[var(--ink)]">{row.sourceValue}</span>
					</div>
					<div className="flex justify-between gap-2 text-[var(--ink-2)]">
						<span>DENTE CRM:</span>
						<span className="dente-money font-semibold text-[var(--accent-text)]">{row.denteValue}</span>
					</div>
					<div className="flex justify-between gap-2 text-[var(--ink-2)]">
						<span>Расхождение:</span>
						<span className="dente-money font-bold text-[var(--success-fg)]">{row.delta}</span>
					</div>
				</div>
			))}
		</div>

		{/* Таблица на планшетах и ПК */}
		<div className="hidden sm:block overflow-x-auto">
			<table className="w-full text-left border-collapse">
				<thead>
					<tr className="border-b border-[var(--line)] bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink-muted)]">
						<th className="py-3 px-5">Контрольный показатель</th>
						<th className="py-3 px-5">{sourceVendorName}</th>
						<th className="py-3 px-5">После переноса в DENTE</th>
						<th className="py-3 px-5 text-right">Расхождение</th>
					</tr>
				</thead>
				<tbody className="divide-y divide-[var(--line)] text-sm">
					{rows.map((row) => (
						<tr key={row.metric}>
							<td className="py-3 px-5 font-medium text-[var(--ink)]">{row.metric}</td>
							<td className="py-3 px-5 dente-money text-[var(--ink-2)]">{row.sourceValue}</td>
							<td className="py-3 px-5 dente-money font-semibold text-[var(--ink)]">{row.denteValue}</td>
							<td className="py-3 px-5 dente-money font-bold text-[var(--success-fg)] text-right">
								{row.delta}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>

		<div className="px-5 py-3 border-t border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)] flex flex-wrap items-center justify-between gap-2">
			<span>
				Иллюстративный образец акта сверки. Перед переключением подготовим реальный акт и отчёт о расхождениях по вашей копии базы.
			</span>
			<span className="inline-flex items-center gap-1.5 text-[var(--ink-2)] font-medium">
				<Building2 className="w-3.5 h-3.5 text-[var(--accent-text)]" />
				<Server className="w-3.5 h-3.5 text-[var(--accent-text)]" />
				<Smartphone className="w-3.5 h-3.5 text-[var(--accent-text)]" />
				<span>Без остановки приёма</span>
			</span>
		</div>
	</section>
);
