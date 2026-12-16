import React from "react";
import { ArrowRight, Check, Handshake, Lock, Play, Server, ShieldCheck, Sparkles } from "../components/Icons";
import { CHANGELOG_ENTRIES } from "../data/siteCatalog";
import { TARIFF_PLANS } from "../data/tariffsConfig";
import { DEMO_SANDBOX_URL } from "../lib/siteConfig";
import { IslandSlot } from "../layouts/BaseLayout";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";
import { formatWebsiteRubles } from "../lib/money";

export const TariffsPage: React.FC = () => (
	<div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-10">
		<div className="max-w-3xl space-y-3">
			<span className="dente-badge">Открытые цены без звонка менеджеру</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">
				Тарифы DENTE: платите за клинику, а не за каждого ассистента
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Бесплатный старт без ограничения по времени до 30 пациентов, 14 дней полного тест-драйва без привязки карты и автосчёт по ИНН за 2 минуты.
			</p>
		</div>

		<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
			{TARIFF_PLANS.map((plan) => (
				<div
					key={plan.code}
					className={`dente-card p-5 flex flex-col justify-between gap-5 ${
						plan.highlighted ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : ""
					}`}
				>
					<div className="space-y-3">
						<div className="flex items-center justify-between gap-2">
							<h2 className="text-lg font-bold text-[var(--ink)]">{plan.name}</h2>
							{plan.highlighted && <span className="dente-badge">Популярный</span>}
						</div>
						<div className="text-xs font-medium text-[var(--ink-muted)]">{plan.chairsLabel}</div>
						<div className="space-y-1">
							<div className="flex items-baseline gap-1.5">
								<span className="dente-money text-2xl font-bold text-[var(--ink)]">
									{formatWebsiteRubles(plan.annualMonthlyPriceKopecks)}
								</span>
								{plan.annualMonthlyPriceKopecks > 0 && (
									<span className="text-sm text-[var(--ink-muted)]">/ мес</span>
								)}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{plan.annualMonthlyPriceKopecks === 0 ? (
									<span>Бесплатно навсегда</span>
								) : (
									<span>
										При оплате за год · помесячно:{" "}
										<span className="dente-money font-medium text-[var(--ink-2)]">
											{formatWebsiteRubles(plan.monthlyPriceKopecks)}
										</span>
									</span>
								)}
							</div>
						</div>
						<p className="text-xs text-[var(--ink-2)]">{plan.subtitle}</p>
						<ul className="space-y-2 pt-2 border-t border-[var(--line)] text-xs text-[var(--ink-2)]">
							{plan.features.map((feat) => (
								<li key={feat} className="flex items-start gap-2">
									<Check className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
									<span>{feat}</span>
								</li>
							))}
						</ul>
					</div>
					<a
						href={`#checkout?tariff=${plan.code}`}
						className={plan.highlighted ? "dente-btn-primary w-full" : "dente-btn-secondary w-full"}
					>
						{plan.ctaLabel}
					</a>
				</div>
			))}
		</div>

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
			href: `${DEMO_SANDBOX_URL}/?role=solo_doctor&preset=implant`,
			primary: true,
		},
		{
			id: "owner",
			title: "Я владелец или главврач",
			desc: "Открываются отчёты по марже кресла, возврат зависших планов, расчёт зарплаты врачей и журнал защиты базы.",
			preset: "ortho",
			href: `${DEMO_SANDBOX_URL}/?role=owner&preset=ortho`,
			primary: false,
		},
		{
			id: "admin",
			title: "Я администратор ресепшена",
			desc: "Открывается расписание кресел, лист ожидания, приём смешанной оплаты и выдача справки 13% для ФНС за 5 секунд.",
			preset: "therapy",
			href: `${DEMO_SANDBOX_URL}/?role=admin&preset=therapy`,
			primary: false,
		},
	] as const;

	// Ссылки вида /demo?role=owner не теряют роль: при заходе с ролью пользователь
	// сразу проваливается в песочницу в обещанной роли (preset подбирается по карте).
	const demoForwardScript = `(function () {
	try {
		var params = new URLSearchParams(window.location.search);
		var role = params.get("role");
		var presets = { solo_doctor: "implant", owner: "ortho", admin: "therapy" };
		if (!role || !(role in presets)) return;
		var preset = params.get("preset") || presets[role];
		window.location.replace(${JSON.stringify(DEMO_SANDBOX_URL)} + "/?role=" + encodeURIComponent(role) + "&preset=" + encodeURIComponent(preset));
	} catch (err) {
		console.warn("[DENTE Website] Demo role forward failed:", err);
	}
})();`;

	return (
		<div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
			<div className="max-w-3xl space-y-3">
				<span className="dente-badge">Мгновенный вход без телефона и почты</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">
					Живая песочница DENTE: выберите роль и начинайте работу
				</h1>
				<p className="text-base text-[var(--ink-2)]">
					Внутри уже загружены 30 вымышленных карт пациентов, расписание на сегодня, снимки, планы лечения и касса. Реальные SMS и чеки не отправляются — можно смело проверять любые действия.
				</p>
			</div>

			<script dangerouslySetInnerHTML={{ __html: demoForwardScript }} />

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
					<p className="text-xs">Мы не требуем номер телефона и не ставим звонки в очередь — если нужна помощь, вы сами пишете нам.</p>
				</div>
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">3. Понравилось — сразу перенос</div>
					<p className="text-xs">В любой момент можно перейти к <a href="/tariffs" className="text-[var(--primary)] underline">подключению клиники</a> или <a href="/pereezd-s-ident" className="text-[var(--primary)] underline">перенести свою базу</a>.</p>
				</div>
			</div>
		</div>
	);
};

export const TrustPage: React.FC = () => (
	<div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
		<div className="space-y-3">
			<span className="dente-badge">Безопасность клиники и 152-ФЗ</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">
				Где хранятся данные вашей клиники и как они защищены
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Архитектура DENTE спроектирована так, чтобы клиника сохраняла полный контроль над базой пациентов и продолжала приём даже при отключении интернета.
			</p>
		</div>

		<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
			<div className="dente-card p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<Server className="w-5 h-5 text-[var(--primary)]" />
					<span>Серверы строго в России (152-ФЗ)</span>
				</div>
				<p className="text-sm text-[var(--ink-2)]">
					Облачные базы клиник и хранилище снимков работают в сертифицированных дата-центрах в Москве и Санкт-Петербурге без проксирования медицинского трафика через зарубежные серверы. При подключении автоматически оформляется поручение на обработку персональных данных.
				</p>
			</div>

			<div className="dente-card p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<ShieldCheck className="w-5 h-5 text-[var(--primary)]" />
					<span>Локальная работа без интернета</span>
				</div>
				<p className="text-sm text-[var(--ink-2)]">
					Коробочная версия для Windows и macOS хранит базу в клинике, работает даже при обрыве связи и автоматически собирает зашифрованные резервные копии.
				</p>
			</div>

			<div className="dente-card p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<Lock className="w-5 h-5 text-[var(--primary)]" />
					<span>Защита базы от копирования и увода</span>
				</div>
				<p className="text-sm text-[var(--ink-2)]">
					В списках пациентов телефоны скрыты маской, каждое открытие номера и звонок фиксируются в журнале, а массовая выгрузка базы защищена двухэтапным подтверждением владельца.
				</p>
			</div>

			<div className="dente-card p-6 space-y-2.5">
				<div className="flex items-center gap-2 font-bold text-[var(--ink)]">
					<Sparkles className="w-5 h-5 text-[var(--primary)]" />
					<span>Приватность голосового ввода и снимков</span>
				</div>
				<p className="text-sm text-[var(--ink-2)]">
					Данные пациентов маскируются перед обработкой, снимки и диктовки не используются для обучения сторонних моделей, а врач всегда проверяет и утверждает черновик записи вручную.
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
			<span className="dente-badge">Живое развитие продукта</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">
				Журнал обновлений DENTE CRM
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Новые клинические и финансовые возможности выходят каждую неделю — обновления доставляются без платного вызова программистов.
			</p>
		</div>

		<div className="space-y-5">
			{CHANGELOG_ENTRIES.map((entry) => (
				<article key={entry.version} className="dente-card p-6 space-y-3">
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
								<Check className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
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
			why: "При открытии клиники или установке КТ у вас всегда спрашивают, какая программа надёжно работает со снимками.",
			offer: "20% с каждого платежа клиники на весь срок работы и приоритетная настройка вашего оборудования.",
		},
		{
			profile: "Приходящие сисадмины клиник",
			why: "Вы обслуживаете компьютеры и сети сразу в нескольких стоматологиях и цените стабильный локальный софт.",
			offer: "100% оплаты за вашу настройку сетей и касс плюс 20% рекуррентно от подписки клиники.",
		},
		{
			profile: "Инженеры кассовых центров",
			why: "Клиники вызывают вас при регистрации и замене фискальных накопителей или сбоях печати чеков.",
			offer: "Прозрачный вывод вознаграждения на расчётный счёт ИП или карту самозанятого по персональному коду.",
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
					<span>Партнёрская программа: 20% рекуррентных выплат</span>
				</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)]">
					Зарабатывайте 20% от каждого платежа приведённых клиник
				</h1>
				<p className="text-base text-[var(--ink-2)]">
					Клиника получает переезд под ключ и бонусный месяц по вашему коду, а вы — прозрачные регулярные выплаты на ИП или карту самозанятого без доступа к медицинским данным пациентов.
				</p>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-5">
				{channels.map((ch) => (
					<div key={ch.profile} className="dente-card p-6 space-y-3">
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
						При подключении 10 клиник со средним чеком 5 500 ₽/мес ваш пассивный доход составляет 11 000 ₽ каждый месяц.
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
