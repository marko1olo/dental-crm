import React from "react";
import {
	ArrowRight,
	Check,
	Database,
	Handshake,
	Lock,
	MinusCircle,
	ShieldCheck,
	Stethoscope,
	WifiOff,
} from "../components/Icons";
import { FaqAccordion, type FaqItem } from "../components/FaqAccordion";
import { ProductProofSwitcher } from "../components/ProductProofSwitcher";
import {
	RfEcosystemGrid,
	VendorIndependenceSection,
	WeekOneNoSabotageSection,
} from "../components/RfEcosystemGrid";
import { TariffCardsGrid } from "../components/TariffCardsGrid";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { COMPETITOR_COMPARISONS } from "../data/competitorPricingAtlas";
import { CASE_STUDIES, FEATURE_PAGES, SUITABLE_ROLES } from "../data/siteCatalog";
import { IslandSlot } from "../layouts/BaseLayout";
import { CompetitorTcoIsland } from "../islands/CompetitorTcoIsland";
import { LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { VoiceDiaryDemoIsland } from "../islands/VoiceDiaryDemoIsland";
import { WheelerHeroIsland } from "../islands/WheelerHeroIsland";
import { WhiteLabelPhonePreviewIsland } from "../islands/WhiteLabelPhonePreviewIsland";
import { buildDemoPageUrl, buildLiveDemoUrl } from "../lib/demoLinks";

const HOME_FAQ_ITEMS: readonly FaqItem[] = [
	{
		q: "Не пробьёт ли новая касса второй чек на старые авансы при переезде?",
		a: "Нет. При переносе из IDENT, DentalPRO, 1С или Excel прежние авансы помечаются как уже учтённые по кассе — при закрытии визита сумма зачитывается без повторного чека.",
	},
	{
		q: "Что случится, если посреди приёма пропадёт интернет?",
		a: "В локальном и гибридном режимах клиника продолжает записывать пациентов, заполнять карты, принимать оплаты и печатать документы на компьютере клиники. После возвращения связи изменения синхронизируются автоматически.",
	},
	{
		q: "Потянет ли программа компьютер регистратуры с 4 ГБ оперативной памяти?",
		a: "Да. Облегчённый режим отключает тяжёлые визуальные эффекты, списки открываются порционно, а крупные архивы КТ загружаются по частям без зависания окна.",
	},
	{
		q: "Нужно ли доплачивать за КЛКТ, голосовой ввод или приложение для пациентов?",
		a: "Нет. 2.5D-формула, просмотр КЛКТ и ОПТГ, голосовой черновик дневника и мобильный кабинет под названием вашей клиники входят в базовый тариф без отдельных модулей.",
	},
	{
		q: "Можем ли мы выгрузить всю базу, если решим сменить программу?",
		a: "Да. База принадлежит клинике. Владелец может выгрузить карточки пациентов, историю приёмов, прайс и финансовые реестры в стандартных форматах в любой момент.",
	},
	{
		q: "Ставит ли встроенный ассистент медицинские диагнозы за врача?",
		a: "Нет. Ассистент лишь переводит надиктованную речь в структурированный черновик дневника и сметы. Врач всегда проверяет и утверждает черновик перед сохранением.",
	},
];

const COMPARISON_ROWS = [
	{
		item: "Базовая лицензия (1–3 кресла)",
		market: "8 892 – 13 180 ₽ / мес",
		dente: "2 465 ₽ / мес за год (помесячно 2 900 ₽, старт 0 ₽)",
		highlight: false,
	},
	{
		item: "Перенос базы и запуск",
		market: "40 000 ₽ разово (при оплате менее 6 мес.)",
		dente: "0 ₽ (перенос со сверкой сумм до переключения)",
		highlight: true,
	},
	{
		item: "Просмотр КЛКТ, ОПТГ и голосовой ввод",
		market: "+17 000 ₽ за снимки и +10 900 ₽ за контроль звонков",
		dente: "Включено в базовый тариф",
		highlight: true,
	},
	{
		item: "Соло-режим (1–3 кресла без администратора)",
		market: "Обязательные роли ресепшена и перегруженные отчёты сетей",
		dente: "Встроен: лишние экраны физически скрыты",
		highlight: false,
	},
	{
		item: "Веб-приложение (PWA) под брендом клиники",
		market: "+5 000 – 15 000 ₽ / мес и недели ожидания публикации",
		dente: "0 ₽ (настройка логотипа и цвета в программе)",
		highlight: true,
	},
	{
		item: "Работа при обрыве интернета",
		market: "Облачные системы (DentalPRO, Renovatio, Medesk, StomX) останавливают приём; локальный IDENT работает только на Windows",
		dente: "Локальный PostgreSQL 18 и гибридный режим на Windows, macOS и планшетах без остановки приёма",
		highlight: false,
	},
	{
		item: "Проверка программы до оплаты",
		market: "Заявка менеджеру или отправка документов на почту",
		dente: "Живое демо в браузере без телефона и карты",
		highlight: false,
	},
] as const;

export const HomePage: React.FC = () => {
	const firstScenario = CASE_STUDIES[0];

	return (
		<div className="flex flex-col gap-16 sm:gap-24 pb-10">
			{/* 1. HERO: Бетонный H1 (8 слов) + Dual CTA + живой 2.5D Wheeler */}
			<section className="pt-8 sm:pt-12 px-4 sm:px-6">
				<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
					<div className="lg:col-span-6 flex flex-col gap-5">
						<span className="dente-badge w-fit">
							<Stethoscope className="w-3.5 h-3.5" />
							<span>Для частных кабинетов (1–3 кресла) и клиник</span>
						</span>

						<h1 className="text-3xl sm:text-4xl lg:text-[44px] font-bold text-[var(--ink)] tracking-tight leading-[1.1]">
							Стоматологическая CRM: карта, КЛКТ и касса без доплат
						</h1>

						<p className="text-base text-[var(--ink-2)] leading-relaxed max-w-xl">
							Врач диктует дневник и отмечает только изменения — физиологическая норма уже стоит в карте. Программа работает локально без интернета, а базу из IDENT, DentalPRO, Renovatio, 1С или Excel переносим с актом сверки и отчётом о расхождениях до запуска.
						</p>

						<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
							<a
								href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" })}
								className="dente-btn-primary"
								data-testid="hero-live-demo-cta"
							>
								<span>Открыть живое демо</span>
								<ArrowRight className="w-4 h-4" />
							</a>
							<a href="#tariffs" className="dente-btn-secondary">
								<span>Тарифы от 2 465 ₽/мес</span>
							</a>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--line)] text-xs text-[var(--ink-2)]">
							<div className="flex items-center gap-2">
								<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
								<span>От 2 465 ₽/мес · старт 0 ₽</span>
							</div>
							<div className="flex items-center gap-2">
								<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
								<span>Демо без телефона и звонков</span>
							</div>
							<div className="flex items-center gap-2">
								<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
								<span>Офлайн в клинике · 152-ФЗ РФ</span>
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

			{/* 2. ЖИВОЙ ИНТЕРФЕЙС: 6 реальных экранов CRM */}
			<ProductProofSwitcher />

			{/* 3. СЦЕНАРНЫЕ WORKFLOW-СТРОКИ (чередующийся асимметричный ритм) */}
			<section className="px-4 sm:px-6" id="workflows">
				<div className="max-w-7xl mx-auto flex flex-col gap-10 sm:gap-14">
					<div className="max-w-2xl space-y-1.5">
						<span className="dente-eyebrow">Сценарии реальной смены</span>
						<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
							Меньше рутины у кресла, полный порядок в снимках и деньгах
						</h2>
					</div>

					{/* Строка 1: У кресла */}
					<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center py-6 border-t border-[var(--line)]">
						<div className="lg:col-span-6 space-y-4">
							<span className="dente-eyebrow">01 · Приём у кресла</span>
							<h3 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
								Пакетная отметка статусов, поверхности MODBL и горячие клавиши
							</h3>
							<p className="text-sm sm:text-base text-[var(--ink-2)] leading-relaxed">
								Выделяйте мост, имплантацию или поверхности зуба за один проход, надиктуйте жалобы и осмотр голосом и сразу покажите пациенту три варианта сметы на одном экране.
							</p>
							<ul className="space-y-2 text-sm text-[var(--ink-2)]">
								<li className="flex items-start gap-2">
									<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>Взрослый, сменный и молочный прикус с поверхностями зуба и горячими клавишами.</span>
								</li>
								<li className="flex items-start gap-2">
									<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>Главные кнопки сохранения и печати никогда не блокируются формальностями.</span>
								</li>
							</ul>
							<a href="/features/zubnaya-formula" className="dente-btn-secondary w-fit">
								<span>Подробнее о карте и формуле</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						</div>

						<div className="lg:col-span-6 dente-hairline-box p-5 sm:p-6 space-y-3">
							<div className="text-xs font-semibold text-[var(--ink-muted)]">
								Типичный приём без лишних экранов
							</div>
							<ol className="divide-y divide-[var(--line)] text-sm">
								<li className="py-3 flex items-baseline justify-between gap-4">
									<span className="font-semibold text-[var(--ink)]">1. Открыли карту</span>
									<span className="text-xs text-[var(--ink-2)] text-right">Физиологическая норма уже активна</span>
								</li>
								<li className="py-3 flex items-baseline justify-between gap-4">
									<span className="font-semibold text-[var(--ink)]">2. Надиктовали статус</span>
									<span className="text-xs text-[var(--ink-2)] text-right">Черновик разложен по разделам</span>
								</li>
								<li className="py-3 flex items-baseline justify-between gap-4">
									<span className="font-semibold text-[var(--ink)]">3. Отметили зубы 36 и 24</span>
									<span className="text-xs text-[var(--ink-2)] text-right">Собраны 3 варианта сметы</span>
								</li>
								<li className="py-3 flex items-baseline justify-between gap-4">
									<span className="font-semibold text-[var(--ink)]">4. Сохранили и распечатали</span>
									<span className="text-xs text-[var(--ink-2)] text-right">Расходники списались в фоне</span>
								</li>
							</ol>
						</div>
					</div>

					{/* Интерактивный пример голосовой диктовки */}
					<div id="voice-diary" className="scroll-mt-20">
						<IslandSlot
							name="VoiceDiaryDemoIsland"
							hydrate="visible"
							props={{ initialScenario: "acute_pain" }}
						>
							<VoiceDiaryDemoIsland initialScenario="acute_pain" />
						</IslandSlot>
					</div>

					{/* Строка 2: КЛКТ и ОПТГ в Darkroom */}
					<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center py-6 border-t border-[var(--line)]">
						<div className="lg:col-span-7 order-2 lg:order-1 dente-darkroom-window">
							<div className="px-4 py-2.5 border-b border-[#1c3332] bg-[#0c181a] flex items-center justify-between gap-3 text-xs text-[#8eb0aa]">
								<span className="font-mono text-[11px] truncate min-w-0">Darkroom · Панорамная реконструкция из КТ</span>
								<span className="text-[11px] font-medium text-[#5eead4] shrink-0 whitespace-nowrap">Встроено в базу</span>
							</div>
							<img
								src="/showcase/cbct-panoramic.webp"
								alt="Панорамная реконструкция ОПТГ из 3D томограммы внутри тёмного просмотрщика DENTE CRM"
								width={1280}
								height={800}
								loading="eager"
								decoding="sync"
								className="w-full h-auto block"
							/>
						</div>

						<div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
							<span className="dente-eyebrow">02 · Снимки без отдельной программы</span>
							<h3 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
								3D КЛКТ и панорамы прямо рядом с картой зуба
							</h3>
							<p className="text-sm sm:text-base text-[var(--ink-2)] leading-relaxed">
								Открывайте срезы томограммы и панорамную дугу в тёмном окне без переключения между тяжёлыми просмотрщиками. Снимки из папок Vatech, Planmeca и Sirona подхватываются автоматически, а при сомнении в пациенте попадают в очередь ручной привязки — без тихих дублей карт.
							</p>
							<a href="/klkt-i-ai" className="dente-btn-secondary w-fit">
								<span>Смотреть работу с КЛКТ и голосом</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						</div>
					</div>

					{/* Строка 3: Деньги и зарплата */}
					<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center py-6 border-t border-[var(--line)]">
						<div className="lg:col-span-5 space-y-4">
							<span className="dente-eyebrow">03 · Касса и зарплата врачей</span>
							<h3 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
								Смешанная оплата и расчёт зарплаты без ошибок округления
							</h3>
							<p className="text-sm sm:text-base text-[var(--ink-2)] leading-relaxed">
								Принимайте наличные, карту, СБП и семейный депозит в одном чеке. При возврате система возвращает оплаченные этапы в неоплаченные и не смешивает безнал с наличным ящиком. Зарплата врача считает скидки, материалы, лабораторию и перенос отрицательного остатка без таблиц.
							</p>
							<a href="/features/kassa-i-zarplata" className="dente-btn-secondary w-fit">
								<span>Как устроены касса и зарплата</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						</div>

						<div className="lg:col-span-7 dente-hairline-box overflow-hidden">
							<div className="px-5 py-3 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between text-xs">
								<span className="font-semibold text-[var(--ink)]">Пример структуры оплаты и расчёта</span>
								<span className="text-[var(--ink-muted)]">Сходится с фискальным чеком</span>
							</div>
							<div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
								<div className="space-y-2.5">
									<div className="text-xs font-semibold text-[var(--ink-muted)]">Смешанный чек визита</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-2)]">Оплата по СБП</span>
										<span className="dente-money font-semibold text-[var(--ink)]">10 000 ₽</span>
									</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-2)]">Банковская карта</span>
										<span className="dente-money font-semibold text-[var(--ink)]">5 000 ₽</span>
									</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-2)]">Списание с депозита</span>
										<span className="dente-money font-semibold text-[var(--ink)]">3 400 ₽</span>
									</div>
									<div className="pt-2 border-t border-[var(--line)] flex justify-between gap-2 font-bold">
										<span className="text-[var(--ink)]">Итого в чеке</span>
										<span className="dente-money text-[var(--accent-text)]">18 400 ₽</span>
									</div>
								</div>

								<div className="space-y-2.5 sm:border-l sm:border-[var(--line)] sm:pl-5">
									<div className="text-xs font-semibold text-[var(--ink-muted)]">Что считается автоматически</div>
									<ul className="space-y-2 text-xs text-[var(--ink-2)]">
										<li className="flex items-start gap-2">
											<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 mt-0.5" />
											<span>Вычет материалов и наряда зуботехнической лаборатории.</span>
										</li>
										<li className="flex items-start gap-2">
											<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 mt-0.5" />
											<span>Три модели учёта скидок, авансы и перенос долга.</span>
										</li>
										<li className="flex items-start gap-2">
											<Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0 mt-0.5" />
											<span>Справка на налоговый вычет 13% из оплаченной истории.</span>
										</li>
									</ul>
								</div>
							</div>
						</div>
					</div>

					{/* Строка 4: Офлайн и 4 ГБ ОЗУ */}
					<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center py-6 border-t border-[var(--line)]">
						<div className="lg:col-span-5 order-2 lg:order-1 dente-darkroom-window p-6 space-y-4 text-[#e6f2ef]">
							<div className="flex items-center gap-2.5 text-sm font-semibold text-[#5eead4]">
								<WifiOff className="w-4 h-4 shrink-0" />
								<span>Автономный контур клиники</span>
							</div>
							<div className="space-y-3 text-xs leading-relaxed text-[#bdd4cf]">
								<div className="rounded-xl border border-[#1f3937] bg-[#0d1c1e] p-3.5">
									<div className="font-semibold text-white">Локальная база в клинике</div>
									<p className="mt-1">Запись, медкарта, касса и печать чеков работают на ПК клиники без интернета.</p>
								</div>
								<div className="rounded-xl border border-[#1f3937] bg-[#0d1c1e] p-3.5">
									<div className="font-semibold text-white">Очередь синхронизации и бэкапы</div>
									<p className="mt-1">После возвращения сети изменения догружаются автоматически, а копии шифруются.</p>
								</div>
								<div className="rounded-xl border border-[#1f3937] bg-[#0d1c1e] p-3.5">
									<div className="font-semibold text-white">4 ГБ ОЗУ и обычный диск</div>
									<p className="mt-1">Программа работает без замены компьютеров на стойке и в кабинетах.</p>
								</div>
							</div>
						</div>

						<div className="lg:col-span-7 order-1 lg:order-2 space-y-4">
							<span className="dente-eyebrow">04 · Отказоустойчивость и 152-ФЗ</span>
							<h3 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
								Интернет пропал — клиника продолжает приём
							</h3>
							<p className="text-sm sm:text-base text-[var(--ink-2)] leading-relaxed">
								Облачные программы останавливают работу стойки, как только падает провайдер. В DENTE база может жить локально в сети клиники или в гибридном режиме с российскими дата-центрами: врачи продолжают вести карты, а администраторы — закрывать смены и печатать договоры.
							</p>
							<a href="/trust" className="dente-btn-secondary w-fit">
								<span>Безопасность, 152-ФЗ и локальный режим</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						</div>
					</div>
				</div>
			</section>

			{/* 4. ЧЕСТНОЕ СРАВНЕНИЕ (38-ФЗ) И TCO */}
			<section className="px-4 sm:px-6" id="comparison">
				<div className="max-w-7xl mx-auto flex flex-col gap-5">
					<div className="max-w-2xl space-y-1.5">
						<span className="dente-eyebrow">Архитектурные факты без налога на модули</span>
						<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
							Что входит в базовый тариф DENTE против модульной сборки
						</h2>
					</div>

					<div className="dente-hairline-box overflow-hidden">
						<div className="sm:hidden divide-y divide-[var(--line)]" data-testid="comparison-mobile-cards">
							{COMPARISON_ROWS.map((row) => (
								<article key={row.item} className="p-4 flex flex-col gap-2.5">
									<h3 className="text-sm font-semibold text-[var(--ink)]">{row.item}</h3>
									<div className="rounded-xl border border-[var(--primary-border)] bg-[var(--primary-surface)] px-3 py-2.5 space-y-0.5">
										<div className="text-[11px] font-bold tracking-wide text-[var(--accent-text)]">
											DENTE CRM
										</div>
										<div
											className={`text-sm font-semibold leading-snug ${
												row.highlight ? "text-[var(--accent-text)]" : "text-[var(--ink)]"
											}`}
										>
											{row.dente}
										</div>
									</div>
									<div className="px-1 space-y-0.5">
										<div className="text-[11px] font-medium text-[var(--ink-muted)]">
											Типичная связка с платными модулями
										</div>
										<div className="text-xs text-[var(--ink-2)] leading-snug">{row.market}</div>
									</div>
								</article>
							))}
						</div>

						<div className="hidden sm:block overflow-x-auto">
							<table className="w-full text-left border-collapse">
								<thead>
									<tr className="border-b border-[var(--line)] bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink-muted)]">
										<th className="py-3.5 px-5">Статья и возможности</th>
										<th className="py-3.5 px-5">Типичная связка с платными модулями</th>
										<th className="py-3.5 px-5 text-[var(--accent-text)]">DENTE CRM</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-[var(--line)] text-sm">
									{COMPARISON_ROWS.map((row) => (
										<tr key={row.item}>
											<td className="py-3.5 px-5 font-medium text-[var(--ink)]">{row.item}</td>
											<td className="py-3.5 px-5 text-[var(--ink-2)]">{row.market}</td>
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
						<div className="px-4 sm:px-5 py-3 border-t border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)]">
							Ориентиры цен модульной связки приведены по открытым прайсам поставщиков стоматологических систем на декабрь 2026 года и служат ориентиром. Актуальные тарифы уточняйте у выбранного поставщика.
						</div>
					</div>

					{/* 1/3-летний TCO-калькулятор по конкретному конкуренту */}
					<div id="tco-compare" className="scroll-mt-20">
						<IslandSlot
							name="CompetitorTcoIsland"
							hydrate="visible"
							props={{ initialVendor: "dentalpro", initialChairs: 3, initialHorizonYears: 3 }}
						>
							<CompetitorTcoIsland
								initialVendor="dentalpro"
								initialChairs={3}
								initialHorizonYears={3}
							/>
						</IslandSlot>
					</div>

					{/* Прямые страницы сравнения /vs-* */}
					<div className="dente-card-soft p-5 flex flex-wrap items-center justify-between gap-3">
						<span className="text-xs font-semibold text-[var(--ink-2)]">
							Подробные честные сравнения с конкурентами (включая сильные стороны каждого):
						</span>
						<div className="flex flex-wrap gap-2">
							{COMPETITOR_COMPARISONS.map((cmp) => (
								<a
									key={cmp.slug}
									href={cmp.routePath}
									className="dente-btn-secondary !h-auto py-2 md:!h-9 md:!py-0 text-xs"
								>
									{cmp.shortLabel}
								</a>
							))}
						</div>
					</div>
				</div>
			</section>

			{/* 4.5. ЭКОСИСТЕМА РФ И ОБОРУДОВАНИЕ */}
			<RfEcosystemGrid />

			{/* 5. КАЛЬКУЛЯТОР ПОТЕРЬ + WHITE-LABEL КАБИНЕТ */}
			<section className="px-4 sm:px-6" id="calculator">
				<div className="max-w-7xl mx-auto flex flex-col gap-3">
					<IslandSlot
						name="LossCalculatorIsland"
						hydrate="visible"
						props={{ defaultChairs: 3, defaultAvgCheckRubles: 12500, defaultPrimaryPatients: 45 }}
					>
						<LossCalculatorIsland defaultChairs={3} defaultAvgCheckRubles={12500} defaultPrimaryPatients={45} />
					</IslandSlot>
					<div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[var(--ink-muted)]">
						<span>Ориентировочный расчёт по вашим цифрам. Не является обещанием конкретной выручки.</span>
						{firstScenario && (
							<a
								href={`/cases/${firstScenario.slug}`}
								className="inline-flex items-center gap-1 min-h-[44px] md:min-h-0 text-[var(--accent-text)] font-medium hover:underline"
							>
								<span>Открыть готовые примеры расчёта для 1, 3 и 7 кресел</span>
								<ArrowRight className="w-3.5 h-3.5 shrink-0" />
							</a>
						)}
					</div>
				</div>
			</section>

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

			{/* 6. ПРОЗРАЧНЫЕ ТАРИФЫ ПРЯМО НА ГЛАВНОЙ */}
			<section className="px-4 sm:px-6" id="tariffs">
				<div className="max-w-7xl mx-auto">
					<TariffCardsGrid mode="compact" checkoutHref="/tariffs#checkout" />
				</div>
			</section>

			{/* 7. РАДИКАЛЬНАЯ ЧЕСТНОСТЬ: КОМУ ПОДОЙДЁТ И КОМУ НЕ ПОДОЙДЁТ */}
			<section className="px-4 sm:px-6" id="honest-fit" data-testid="honest-fit-section">
				<div className="max-w-7xl mx-auto flex flex-col gap-6">
					<div className="max-w-2xl space-y-1.5">
						<span className="dente-eyebrow">Честные границы продукта</span>
						<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
							Кому DENTE подходит точно — и кому лучше выбрать другую систему
						</h2>
					</div>

					<div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
						<div className="dente-hairline-box p-6 space-y-4 border-[var(--primary-border)]">
							<div className="flex items-center gap-2 text-sm font-bold text-[var(--accent-text)]">
								<Check className="w-4 h-4" />
								<span>DENTE подойдёт вашей клинике</span>
							</div>
							<ul className="space-y-3 text-sm text-[var(--ink-2)] leading-relaxed">
								<li className="flex items-start gap-2.5">
									<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>Частным кабинетам на 1–3 кресла, где врач сам ведёт запись, карту и смету без обязательного администратора.</span>
								</li>
								<li className="flex items-start gap-2.5">
									<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>Стоматологическим клиникам на 3–15 кресел с терапией, ортопедией, хирургией, КЛКТ и лабораторией.</span>
								</li>
								<li className="flex items-start gap-2.5">
									<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>Сетям филиалов с разными юрлицами, которым нужна единая карта пациента без смешивания кассовых чеков.</span>
								</li>
								<li className="flex items-start gap-2.5">
									<Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
									<span>Клиникам, которым критична работа без интернета и перенос базы со сверкой авансов до копейки.</span>
								</li>
							</ul>
						</div>

						<div className="dente-hairline-box p-6 space-y-4 bg-[var(--paper-soft)]">
							<div className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
								<MinusCircle className="w-4 h-4 text-[var(--ink-muted)]" />
								<span>Кому DENTE НЕ подойдёт</span>
							</div>
							<ul className="space-y-3 text-sm text-[var(--ink-2)] leading-relaxed">
								<li className="flex items-start gap-2.5">
									<MinusCircle className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
									<span>Многопрофильным стационарам и клиникам на 40 специальностей с лабораторной диагностикой крови и коечным фондом.</span>
								</li>
								<li className="flex items-start gap-2.5">
									<MinusCircle className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
									<span>Государственным поликлиникам с основным потоком по ОМС и ведомственным документооборотом госучреждений.</span>
								</li>
								<li className="flex items-start gap-2.5">
									<MinusCircle className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
									<span>Компаниям, которым нужна глубокая заказная разработка внутри платформы 1С силами штатного отдела 1С.</span>
								</li>
							</ul>
						</div>
					</div>

					<div className="dente-card-soft p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
						<div>
							<h3 className="text-sm font-bold text-[var(--ink)] mb-3">Сценарии по ролям</h3>
							<div className="flex flex-wrap gap-2">
								{SUITABLE_ROLES.map((r) => (
									<a
										key={r.slug}
										href={`/suitable/${r.slug}`}
										className="dente-btn-secondary !whitespace-normal !h-auto py-2 md:!h-9 md:!py-0 text-xs text-left"
									>
										{r.roleLabel}
									</a>
								))}
							</div>
						</div>
						<div>
							<h3 className="text-sm font-bold text-[var(--ink)] mb-3">Ключевые разделы системы</h3>
							<div className="flex flex-wrap gap-2">
								{FEATURE_PAGES.map((f) => (
									<a
										key={f.slug}
										href={`/features/${f.slug}`}
										className="dente-btn-secondary !whitespace-normal !h-auto py-2 md:!h-9 md:!py-0 text-xs text-left"
									>
										{f.title}
									</a>
								))}
							</div>
						</div>
					</div>
				</div>
			</section>

			{/* 7.5. СНЯТИЕ ГЛАВНЫХ СТРАХОВ ВЛАДЕЛЬЦА: НЕЗАВИСИМОСТЬ ОТ ВЕНДОРА И НЕДЕЛЯ 1 БЕЗ САБОТАЖА */}
			<VendorIndependenceSection />
			<WeekOneNoSabotageSection />

			{/* 8. ПЕРЕЕЗД С 8 CRM + БЕЗОПАСНОСТЬ И ПАРТНЁРЫ + FAQ + ФИНАЛЬНЫЙ CTA */}
			<section className="px-4 sm:px-6" id="migrations">
				<div className="max-w-7xl mx-auto flex flex-col gap-6">
					<div className="flex flex-wrap items-end justify-between gap-4">
						<div className="space-y-1.5">
							<span className="dente-eyebrow">Безопасная миграция данных</span>
							<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
								Переезд с вашей текущей программы без потери снимков и авансов
							</h2>
						</div>
						<a href="/tariffs#checkout" className="dente-btn-secondary">
							Скидка 20% при переезде
						</a>
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
						{COMPETITOR_MIGRATIONS.map((item) => (
							<a
								key={item.slug}
								href={`/pereezd-s-${item.slug}`}
								className="dente-hairline-box p-5 flex flex-col justify-between gap-4 hover:border-[var(--primary)] transition-colors no-underline"
							>
								<div className="space-y-2">
									<div className="flex items-center justify-between gap-2">
										<span className="font-bold text-base text-[var(--ink)]">
											Переезд с {item.vendorName}
										</span>
										<Database className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
									</div>
									<p className="text-xs text-[var(--ink-2)] leading-relaxed">
										{item.heroSubtitle}
									</p>
								</div>
								<div className="pt-3 border-t border-[var(--line)] flex items-center justify-between text-xs font-semibold text-[var(--accent-text)]">
									<span>{item.migrationDuration}</span>
									<ArrowRight className="w-4 h-4" />
								</div>
							</a>
						))}
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
						<div className="dente-hairline-box p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
							<div className="flex items-start gap-3">
								<Lock className="w-5 h-5 text-[var(--accent-text)] shrink-0 mt-0.5" />
								<div className="space-y-1">
									<div className="text-sm font-bold text-[var(--ink)]">152-ФЗ РФ и 3 зоны доверия</div>
									<p className="text-xs text-[var(--ink-2)]">
										База остаётся в клинике, наружу уходят только обезличенные слоты и шифрованная копия с ключом владельца.
									</p>
								</div>
							</div>
							<a
								href="/trust#trust-zones"
								className="dente-btn-secondary shrink-0 w-fit"
								data-testid="home-trust-zones-link"
							>
								<span>3 зоны доверия</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						</div>

						<div className="dente-hairline-box p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
							<div className="flex items-start gap-3">
								<Handshake className="w-5 h-5 text-[var(--accent-text)] shrink-0 mt-0.5" />
								<div className="space-y-1">
									<div className="text-sm font-bold text-[var(--ink)]">Партнёрам: 20% от каждого платежа</div>
									<p className="text-xs text-[var(--ink-2)]">
										Для дилеров КТ и установок, сисадминов клиник, кассовых центров и зубных техников.
									</p>
								</div>
							</div>
							<a href="/partner" className="dente-btn-secondary shrink-0 w-fit">
								<span>Условия</span>
							</a>
						</div>
					</div>
				</div>
			</section>

			<FaqAccordion
				id="faq"
				eyebrow="Короткие ответы по делу"
				title="Частые вопросы перед переходом на DENTE"
				items={HOME_FAQ_ITEMS}
			/>

			<section className="px-4 sm:px-6">
				<div className="max-w-7xl mx-auto dente-card p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
					<div className="space-y-2 max-w-2xl">
						<div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--accent-text)]">
							<ShieldCheck className="w-4 h-4" />
							<span>Без звонков менеджера и привязки карты</span>
						</div>
						<h2 className="text-xl sm:text-2xl font-bold text-[var(--ink)] tracking-tight">
							Проверьте живую программу на 30 тестовых пациентах прямо сейчас
						</h2>
						<p className="text-sm text-[var(--ink-2)]">
							2.5D-формула, просмотр КЛКТ, сметы в трёх вариантах, касса и расчёт зарплаты открываются в браузере в роли врача, владельца или администратора.
						</p>
					</div>
					<div className="flex flex-col sm:flex-row gap-3 shrink-0">
						<a href={buildDemoPageUrl()} className="dente-btn-primary">
							<span>Открыть живое демо</span>
							<ArrowRight className="w-4 h-4" />
						</a>
						<a href="/tariffs#checkout" className="dente-btn-secondary">
							<span>Оформить счёт по ИНН</span>
						</a>
					</div>
				</div>
			</section>
		</div>
	);
};
