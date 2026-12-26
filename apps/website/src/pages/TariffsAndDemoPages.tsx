import React from "react";
import { ArrowRight, Check, Handshake, Lock, Play, Server, ShieldCheck, Sparkles } from "../components/Icons";
import { TariffCardsGrid } from "../components/TariffCardsGrid";
import { TrustZonesDiagram } from "../components/TrustZonesDiagram";
import { CHANGELOG_ENTRIES } from "../data/siteCatalog";
import { IslandSlot } from "../layouts/BaseLayout";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";

export const TariffsPage: React.FC = () => (
	<div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-10">
		<div className="max-w-3xl space-y-3">
			<span className="dente-badge">Открытые цены без звонка менеджеру</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
				Тарифы DENTE: платите за клинику, а не за каждого ассистента
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Бесплатный старт без срока до 30 пациентов, 14 дней полного тест-драйва без привязки карты и счёт по ИНН за две минуты.
			</p>
		</div>

		<TariffCardsGrid mode="full" checkoutHref="#checkout" showHeader={false} />

		<div id="checkout">
			<IslandSlot
				name="SelfServiceCheckoutIsland"
				hydrate="visible"
				props={{ initialTariff: "clinic_pro" }}
			>
				<SelfServiceCheckoutIsland initialTariff="clinic_pro" />
			</IslandSlot>
		</div>
	</div>
);

export const DemoPage: React.FC = () => {
	const roles = [
		{
			id: "solo_doctor",
			title: "Я врач (1–3 кресла)",
			desc: "Открывается 2.5D зубная формула, голосовой дневник приёма, 3-тарифная смета и быстрая печать без командного шума.",
			preset: "implant",
			href: "https://demo.dentecrm.ru/?role=solo_doctor&preset=implant",
			primary: true,
		},
		{
			id: "owner",
			title: "Я владелец или главврач",
			desc: "Открываются отчёты по марже кресла, возврат зависших планов, расчёт зарплаты врачей и журнал защиты базы.",
			preset: "ortho",
			href: "https://demo.dentecrm.ru/?role=owner&preset=ortho",
			primary: false,
		},
		{
			id: "admin",
			title: "Я администратор ресепшена",
			desc: "Открывается расписание кресел, лист ожидания, приём смешанной оплаты и печать справки на налоговый вычет.",
			preset: "therapy",
			href: "https://demo.dentecrm.ru/?role=admin&preset=therapy",
			primary: false,
		},
	] as const;

	return (
		<div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
			<div className="max-w-3xl space-y-3">
				<span className="dente-badge">Вход без телефона и почты</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
					Живая песочница DENTE: выберите роль и начинайте работу
				</h1>
				<p className="text-base text-[var(--ink-2)]">
					Внутри загружены 30 вымышленных карт пациентов, расписание на сегодня, снимки, планы лечения и касса. Реальные SMS и чеки не отправляются — проверяйте любые сценарии.
				</p>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-3 gap-5">
				{roles.map((r) => (
					<div
						key={r.id}
						className={`dente-card p-6 flex flex-col justify-between gap-5 ${
							r.primary ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : ""
						}`}
					>
						<div className="space-y-2.5">
							<h2 className="text-lg font-bold text-[var(--ink)]">{r.title}</h2>
							<p className="text-sm text-[var(--ink-2)] leading-relaxed">{r.desc}</p>
						</div>
						<a
							href={r.href}
							className={r.primary ? "dente-btn-primary w-full" : "dente-btn-secondary w-full"}
						>
							<Play className="w-4 h-4" />
							<span>Запустить демо в этой роли</span>
						</a>
					</div>
				))}
			</div>

			<div className="dente-card-soft p-6 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm text-[var(--ink-2)]">
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">1. Отдельный контур</div>
					<p className="text-xs">Песочница изолирована от рабочих клиник и автоматически очищается каждые 2 часа.</p>
				</div>
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">2. Без звонков менеджера</div>
					<p className="text-xs">Номер телефона не нужен — если понадобится помощь с переносом, вы сами напишете нам.</p>
				</div>
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">3. Понравилось — сразу перенос</div>
					<p className="text-xs">В любой момент переходите к <a href="/tariffs" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">подключению клиники</a> или <a href="/pereezd-s-ident" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">переносу своей базы</a>.</p>
				</div>
			</div>
		</div>
	);
};

export const TrustPage: React.FC = () => (
	<div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">Безопасность клиники и 152-ФЗ</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
				Где хранятся данные вашей клиники и как они защищены
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Клиника сохраняет контроль над базой пациентов и продолжает приём даже при отключении интернета.
			</p>
		</div>

		<TrustZonesDiagram />

		<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
			<div className="dente-hairline-box p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<Server className="w-5 h-5 text-[var(--accent-text)]" />
					<span>Серверы строго в России (152-ФЗ)</span>
				</div>
				<p className="text-sm text-[var(--ink-2)] leading-relaxed">
					Облачные базы клиник и хранилище снимков работают в сертифицированных дата-центрах в Москве и Санкт-Петербурге без зарубежных прокси. При подключении оформляется поручение на обработку персональных данных.
				</p>
			</div>

			<div className="dente-hairline-box p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<ShieldCheck className="w-5 h-5 text-[var(--accent-text)]" />
					<span>Локальная работа без интернета</span>
				</div>
				<p className="text-sm text-[var(--ink-2)] leading-relaxed">
					Версия для Windows и macOS хранит базу в клинике, работает при обрыве связи и автоматически собирает зашифрованные резервные копии.
				</p>
			</div>

			<div className="dente-hairline-box p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<Lock className="w-5 h-5 text-[var(--accent-text)]" />
					<span>Защита базы от копирования и увода</span>
				</div>
				<p className="text-sm text-[var(--ink-2)] leading-relaxed">
					В списках пациентов телефоны скрыты маской, каждое открытие номера фиксируется в журнале, а массовая выгрузка базы требует подтверждения владельца.
				</p>
			</div>

			<div className="dente-hairline-box p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<Sparkles className="w-5 h-5 text-[var(--accent-text)]" />
					<span>Приватность голосового ввода и снимков</span>
				</div>
				<p className="text-sm text-[var(--ink-2)] leading-relaxed">
					Снимки и диктовки не отправляются на обучение сторонних моделей, а врач всегда проверяет и утверждает черновик записи вручную.
				</p>
			</div>
		</div>

		<div className="dente-card-soft p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
			<div className="space-y-1">
				<h2 className="text-base font-bold text-[var(--ink)]">
					Обезличенные уведомления пациентам (врачебная тайна)
				</h2>
				<p className="text-sm text-[var(--ink-2)]">
					На заблокированный экран смартфона приходит только время визита и название клиники — без диагнозов, номеров зубов и сумм.
				</p>
			</div>
			<a href="/demo" className="dente-btn-primary">
				<span>Проверить в демо</span>
				<ArrowRight className="w-4 h-4" />
			</a>
		</div>
	</div>
);

export const ChangelogPage: React.FC = () => (
	<div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">Развитие продукта</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
				Журнал обновлений DENTE CRM
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Обновления приходят в программу без платного вызова программистов и простоя клиники.
			</p>
		</div>

		<div className="space-y-5">
			{CHANGELOG_ENTRIES.map((entry) => (
				<article key={entry.version} className="dente-hairline-box p-6 space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2.5">
							<span className="dente-badge">{entry.version}</span>
							<span className="text-xs font-medium text-[var(--ink-muted)]">{entry.date}</span>
						</div>
						<span className="text-xs font-semibold text-[var(--ink-2)]">{entry.tag}</span>
					</div>
					<h2 className="text-lg font-bold text-[var(--ink)]">{entry.title}</h2>
					<ul className="space-y-1.5 text-sm text-[var(--ink-2)]">
						{entry.points.map((pt) => (
							<li key={pt} className="flex items-start gap-2">
								<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
								<span>{pt}</span>
							</li>
						))}
					</ul>
				</article>
			))}
		</div>
	</div>
);

export const PartnerPage: React.FC = () => {
	const channels = [
		{
			profile: "Инженеры и дилеры оборудования",
			why: "При открытии клиники или установке КТ у вас спрашивают, какая программа работает со снимками без отдельного просмотрщика.",
			offer: "20% с каждого платежа клиники на весь срок работы и приоритетная настройка вашего оборудования.",
		},
		{
			profile: "Приходящие сисадмины клиник",
			why: "Вы обслуживаете компьютеры и сети сразу в нескольких стоматологиях и цените стабильный локальный софт.",
			offer: "100% оплаты за вашу настройку сетей и касс плюс 20% с каждого платежа и продления клиники.",
		},
		{
			profile: "Инженеры кассовых центров",
			why: "Клиники вызывают вас при регистрации и замене фискальных накопителей или сбоях печати чеков.",
			offer: "Вывод вознаграждения на расчётный счёт ИП или карту самозанятого по персональному коду.",
		},
		{
			profile: "Зуботехнические лаборатории и преподаватели",
			why: "Вы ежедневно работаете с десятками врачей и главных врачей, которые выбирают понятные инструменты.",
			offer: "Бесплатный кабинет лаборатории для приёма нарядов, учебные стенды и 20% партнёрских отчислений.",
		},
	] as const;

	return (
		<div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
			<div className="max-w-3xl space-y-3">
				<span className="dente-badge">
					<Handshake className="w-3.5 h-3.5" />
					<span>Партнёрская программа: 20% с каждого продления</span>
				</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
					Зарабатывайте 20% от каждого платежа приведённых клиник
				</h1>
				<p className="text-base text-[var(--ink-2)]">
					Клиника получает перенос базы и бонусный месяц по вашему коду, а вы — регулярные выплаты на ИП или карту самозанятого без доступа к медицинским данным пациентов.
				</p>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
				{channels.map((ch) => (
					<div key={ch.profile} className="dente-hairline-box p-6 space-y-3">
						<h2 className="text-lg font-bold text-[var(--ink)]">{ch.profile}</h2>
						<p className="text-sm text-[var(--ink-2)]">{ch.why}</p>
						<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-3 text-xs font-medium text-[var(--ink)]">
							{ch.offer}
						</div>
					</div>
				))}
			</div>

			<div className="dente-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
				<div className="space-y-1">
					<h2 className="text-lg font-bold text-[var(--ink)]">
						Вознаграждение считается в копейках с каждой оплаты и продления
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Пример расчёта при ставке 20%: при подключении 10 клиник на тарифе «Клиника Про» (7 900 ₽/мес) начисление составит 15 800 ₽ в месяц (1 580 ₽ с клиники).
					</p>
				</div>
				<a href="/tariffs#checkout" className="dente-btn-primary">
					<span>Указать код партнёра в расчёте</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		</div>
	);
};
