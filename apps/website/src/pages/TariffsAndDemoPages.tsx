import React from "react";
import { ArrowRight, Check, Handshake, Lock, Play, Server, ShieldCheck, Sparkles } from "../components/Icons";
import { RfEcosystemGrid, VendorIndependenceSection } from "../components/RfEcosystemGrid";
import { TariffCardsGrid } from "../components/TariffCardsGrid";
import { TrustZonesDiagram } from "../components/TrustZonesDiagram";
import { CHANGELOG_ENTRIES } from "../data/siteCatalog";
import { IslandSlot } from "../layouts/BaseLayout";
import { CompetitorTcoIsland } from "../islands/CompetitorTcoIsland";
import { PartnerCabinetIsland } from "../islands/PartnerCabinetIsland";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";
import { buildLiveDemoUrl } from "../lib/demoLinks";

export const TariffsPage: React.FC = () => (
	<div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-10">
		<div className="max-w-3xl space-y-3">
			<span className="dente-badge">Открытые цены без звонка менеджеру</span>
			<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
				Тарифы DENTE: платите за клинику, а не за каждого ассистента
			</h1>
			<p className="text-base text-[var(--ink-2)]">
				Четыре понятных пути без скрытых условий: живое демо 2 ч без телефона, постоянный тариф «Старт 0 ₽» до 30 пациентов, 14-дневный параллельный пилот без карты или счёт по ИНН и СБП.
			</p>
		</div>

		<TariffCardsGrid mode="full" checkoutHref="#checkout" showHeader={false} />

		{/* Честное разделение 4 путей старта без противоречий */}
		<section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="four-entry-paths">
			<article className="dente-hairline-box p-4 space-y-2">
				<span className="dente-badge">1 · Сейчас в браузере</span>
				<h2 className="text-sm font-bold text-[var(--ink)]">Живое демо 2 ч без телефона</h2>
				<p className="text-xs text-[var(--ink-2)] leading-relaxed">
					30 вымышленных карт, 2.5D-формула, 3D КЛКТ и касса. Сбрасывается каждые 2 часа, телефон не нужен.
				</p>
				<a href="/demo" className="text-xs font-semibold text-[var(--accent-text)] inline-flex items-center gap-1 hover:underline">
					<span>Выбрать роль</span>
					<ArrowRight className="w-3.5 h-3.5" />
				</a>
			</article>
			<article className="dente-hairline-box p-4 space-y-2">
				<span className="dente-badge">2 · Постоянная база</span>
				<h2 className="text-sm font-bold text-[var(--ink)]">Старт 0 ₽ навсегда</h2>
				<p className="text-xs text-[var(--ink-2)] leading-relaxed">
					1 кресло и до 30 реальных пациентов на локальной базе клиники без сгорания через 2 часа и без карты.
				</p>
				<a href="/tariffs?plan=start_free#checkout" className="text-xs font-semibold text-[var(--accent-text)] inline-flex items-center gap-1 hover:underline">
					<span>Условия старта</span>
					<ArrowRight className="w-3.5 h-3.5" />
				</a>
			</article>
			<article className="dente-hairline-box p-4 space-y-2">
				<span className="dente-badge">3 · Без риска</span>
				<h2 className="text-sm font-bold text-[var(--ink)]">14 дней полного пилота</h2>
				<p className="text-xs text-[var(--ink-2)] leading-relaxed">
					Проверка на копии вашей базы со сверкой авансов и отчётом о расхождениях до запуска, без привязки банковской карты — старая программа остаётся рядом.
				</p>
				<a href="/pereezd" className="text-xs font-semibold text-[var(--accent-text)] inline-flex items-center gap-1 hover:underline">
					<span>Как проходит переезд</span>
					<ArrowRight className="w-3.5 h-3.5" />
				</a>
			</article>
			<article className="dente-hairline-box p-4 space-y-2">
				<span className="dente-badge">4 · Сразу в работу</span>
				<h2 className="text-sm font-bold text-[var(--ink)]">Счёт по ИНН или СБП</h2>
				<p className="text-xs text-[var(--ink-2)] leading-relaxed">
					Помесячно без штрафов либо со скидкой 15% за год и дополнительной скидкой 20% после подтверждения договора или счёта прежней программы.
				</p>
				<a href="#checkout" className="text-xs font-semibold text-[var(--accent-text)] inline-flex items-center gap-1 hover:underline">
					<span>Перейти к расчёту</span>
					<ArrowRight className="w-3.5 h-3.5" />
				</a>
			</article>
		</section>

		<div id="checkout">
			<IslandSlot
				name="SelfServiceCheckoutIsland"
				hydrate="visible"
				props={{ initialTariff: "clinic_pro" }}
			>
				<SelfServiceCheckoutIsland initialTariff="clinic_pro" />
			</IslandSlot>
		</div>

		<section id="tco" className="scroll-mt-20">
			<IslandSlot
				name="CompetitorTcoIsland"
				hydrate="visible"
				props={{ initialVendor: "ident", initialChairs: 3, initialHorizonYears: 3 }}
			>
				<CompetitorTcoIsland initialVendor="ident" initialChairs={3} initialHorizonYears={3} />
			</IslandSlot>
		</section>
	</div>
);

export const DemoPage: React.FC = () => {
	const roles = [
		{
			id: "solo_doctor",
			title: "Личная практика",
			badge: "Один врач · без лишних панелей",
			desc: "Открывается 2.5D зубная формула, голосовой дневник приёма, 3-тарифная смета и быстрая печать без командных панелей и обязательного ассистента.",
			href: buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" }),
			primary: true,
		},
		{
			id: "owner",
			title: "Небольшая клиника (владелец)",
			badge: "Финансы, ЗП и контроль",
			desc: "Открываются отчёты по марже кресла, возврат зависших планов, расчёт зарплаты врачей, лаборатория и защита базы от выгрузки.",
			href: buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "ortho" }),
			primary: false,
		},
		{
			id: "admin",
			title: "Ресепшен (администратор)",
			badge: "Расписание и касса",
			desc: "Открывается расписание кресел, лист ожидания, приём смешанной оплаты и печать справки на налоговый вычет — без лишней аналитики прибыли.",
			href: buildLiveDemoUrl({ role: "admin", scale: "clinic", preset: "therapy" }),
			primary: false,
		},
	] as const;

	return (
		<div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-8">
			<div className="max-w-3xl space-y-3">
				<span className="dente-badge">Вход без телефона, почты и звонка менеджера</span>
				<h1 className="text-3xl sm:text-4xl font-bold text-[var(--ink)] tracking-tight">
					Живая CRM прямо в браузере: выберите роль и масштаб
				</h1>
				<p className="text-base text-[var(--ink-2)]">
					В IDENT и DentalPRO демо открывают после заявки менеджеру. У нас вы заходите в рабочую программу сразу — на 30 вымышленных пациентах с расписанием, снимками КЛКТ, планами и кассой. Масштаб «Личная практика» / «Небольшая клиника» можно переключать прямо внутри верхней полосы.
				</p>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-3 gap-5" data-demo-role-cards="">
				{roles.map((r) => (
					<div
						key={r.id}
						data-demo-role-card={r.id}
						className={`dente-card p-6 flex flex-col justify-between gap-5 ${
							r.primary ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : ""
						}`}
					>
						<div className="space-y-2.5">
							<span className="dente-badge w-fit">{r.badge}</span>
							<h2 className="text-lg font-bold text-[var(--ink)]">{r.title}</h2>
							<p className="text-sm text-[var(--ink-2)] leading-relaxed">{r.desc}</p>
						</div>
						<a
							href={r.href}
							data-demo-launch-role={r.id}
							className={r.primary ? "dente-btn-primary w-full" : "dente-btn-secondary w-full"}
						>
							<Play className="w-4 h-4" />
							<span>Открыть живую CRM</span>
						</a>
					</div>
				))}
			</div>

			<div className="dente-card-soft p-6 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm text-[var(--ink-2)]">
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">1. Песочница (сброс каждые 2 часа)</div>
					<p className="text-xs">Изолированный контур без реальных SMS и фискальных чеков. Для постоянной работы на своей базе используйте тариф «Старт 0 ₽» (до 30 пациентов).</p>
				</div>
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">2. Без звонков менеджера</div>
					<p className="text-xs">Номер телефона не требуется — проверяйте формулу, КЛКТ, кассу и зарплату в своём темпе.</p>
				</div>
				<div className="space-y-1">
					<div className="font-semibold text-[var(--ink)]">3. Хотите проверить на своей базе?</div>
					<p className="text-xs">Запустите <a href="/pereezd" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">14-дневный параллельный пилот с актом сверки до запуска</a>, откройте <a href="/download" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">страницу загрузки для Windows</a> или перейдите к <a href="/tariffs#checkout" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">расчёту тарифа по ИНН</a>.</p>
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
					Облачные базы клиник и хранилище снимков работают в сертифицированных дата-центрах на территории РФ без зарубежных прокси. При подключении оформляется поручение на обработку персональных данных.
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
					В локальном режиме или на платном корпоративном тарифе снимки и диктовки не отправляются на обучение сторонних моделей; врач всегда проверяет и утверждает черновик записи вручную.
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

		<div className="-mx-4 sm:-mx-6 flex flex-col gap-10">
			<VendorIndependenceSection id="trust-no-lock-in" />
			<RfEcosystemGrid id="trust-ecosystem" />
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

			<div id="partner-register" className="scroll-mt-20">
				<IslandSlot name="PartnerCabinetIsland" hydrate="visible">
					<PartnerCabinetIsland />
				</IslandSlot>
			</div>

			<div className="dente-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
				<div className="space-y-1">
					<h2 className="text-lg font-bold text-[var(--ink)]">
						Точное начисление 20% с каждого платежа и продления — видно в кабинете партнёра
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Пример расчёта при ставке 20%: при подключении 10 клиник на тарифе «Клиника Про» (7 900 ₽/мес) начисление составит 15 800 ₽ в месяц (1 580 ₽ с клиники).
					</p>
				</div>
				<a href="/tariffs#checkout" className="dente-btn-secondary">
					<span>Указать код партнёра в расчёте</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		</div>
	);
};
