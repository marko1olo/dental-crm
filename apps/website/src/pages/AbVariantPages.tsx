import React from "react";
import { ArrowRight, Check, Database, Lock, ShieldCheck, Stethoscope, TrendingUp } from "../components/Icons";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { TARIFF_PLANS } from "../data/tariffsConfig";
import { LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { WheelerHeroIsland } from "../islands/WheelerHeroIsland";
import { IslandSlot } from "../layouts/BaseLayout";
import { formatWebsiteRubles } from "../lib/money";

export type AbVariantId = "a" | "b" | "c" | "d";

const TariffStrip: React.FC = () => (
	<section className="px-4 sm:px-6">
		<div className="max-w-7xl mx-auto flex flex-col gap-5">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h2 className="text-2xl font-bold text-[var(--ink)]">Открытые тарифы без скрытых модулей</h2>
					<p className="text-sm text-[var(--ink-2)] mt-1">
						Бесплатный «Старт» до 30 пациентов и оплата по счёту или СБП. Окончательную сумму подтверждает сервер при оформлении.
					</p>
				</div>
				<a href="/tariffs#checkout" className="dente-btn-secondary">
					<span>Открыть калькулятор тарифа</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
				{TARIFF_PLANS.map((plan) => (
					<div
						key={plan.code}
						className={`dente-card p-5 flex flex-col justify-between gap-4 ${
							plan.highlighted ? "border-[var(--primary)] ring-1 ring-[var(--primary)]" : ""
						}`}
					>
						<div className="space-y-1.5">
							<div className="font-bold text-base text-[var(--ink)]">{plan.name}</div>
							<div className="text-xs text-[var(--ink-muted)]">{plan.chairsLabel}</div>
							<div className="dente-money text-xl font-bold text-[var(--ink)] pt-1">
								{formatWebsiteRubles(plan.annualMonthlyPriceKopecks)}
								{plan.annualMonthlyPriceKopecks > 0 ? " / мес" : ""}
							</div>
							<p className="text-xs text-[var(--ink-2)]">{plan.subtitle}</p>
						</div>
						<a
							href={plan.code === "start_free" ? "/demo" : "/tariffs#checkout"}
							className={plan.highlighted ? "dente-btn-primary w-full" : "dente-btn-secondary w-full"}
						>
							{plan.ctaLabel}
						</a>
					</div>
				))}
			</div>
		</div>
	</section>
);

const FaqBlock: React.FC<{
	readonly title: string;
	readonly items: readonly { readonly q: string; readonly a: string }[];
}> = ({ title, items }) => (
	<section className="px-4 sm:px-6">
		<div className="max-w-4xl mx-auto space-y-4">
			<h2 className="text-2xl font-bold text-[var(--ink)]">{title}</h2>
			<div className="space-y-3">
				{items.map((item) => (
					<details key={item.q} className="dente-card p-5 group">
						<summary className="text-base font-semibold text-[var(--ink)] cursor-pointer list-none flex items-center justify-between gap-3">
							<span>{item.q}</span>
							<span className="text-[var(--primary)] text-lg leading-none shrink-0">+</span>
						</summary>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed mt-3">{item.a}</p>
					</details>
				))}
			</div>
		</div>
	</section>
);

export const VariantAPage: React.FC = () => (
	<div className="flex flex-col gap-14 sm:gap-16 pb-8" data-ab-variant="a">
		<section className="pt-8 sm:pt-12 px-4 sm:px-6">
			<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
				<div className="lg:col-span-7 flex flex-col gap-5">
					<span className="dente-badge w-fit">
						<TrendingUp className="w-3.5 h-3.5" />
						<span>Для владельцев клиник на 2–10 кресел</span>
					</span>
					<h1 className="text-3xl sm:text-4xl lg:text-[40px] font-bold text-[var(--ink)] tracking-tight leading-[1.15]">
						Касса, зарплата врачей и незакрытые планы лечения — в одном окне без потерь на округлении
					</h1>
					<p className="text-base text-[var(--ink-2)] leading-relaxed">
						DENTE считает смешанные оплаты, возвраты, вычеты материалов и долю каждого врача в целых копейках. При обрыве интернета клиника продолжает принимать пациентов и печатать чеки.
					</p>
					<div className="flex flex-col sm:flex-row gap-3">
						<a href="https://demo.dentecrm.ru/?role=owner&preset=implant" className="dente-btn-primary">
							<span>Открыть демо для владельца</span>
							<ArrowRight className="w-4 h-4" />
						</a>
						<a href="#calculator" className="dente-btn-secondary">
							<span>Посчитать потери клиники</span>
						</a>
					</div>
					<div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--ink-2)]">
						<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--primary)]" />Вход без телефона</span>
						<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--primary)]" />Данные в РФ</span>
						<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--primary)]" />Без доплаты за модули</span>
					</div>
				</div>

				<div className="lg:col-span-5 dente-card p-5 space-y-4">
					<div className="text-xs font-semibold text-[var(--primary)]">Где чаще всего утекает выручка</div>
					<div className="space-y-3 text-sm">
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5">
							<div className="font-semibold text-[var(--ink)]">1. Пациент ушёл «подумать» после снимка</div>
							<p className="text-xs text-[var(--ink-2)] mt-1">Без наглядной сметы и напоминания план зависает в карте.</p>
						</div>
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5">
							<div className="font-semibold text-[var(--ink)]">2. Окно сгорело после отмены</div>
							<p className="text-xs text-[var(--ink-2)] mt-1">Лист ожидания подсказывает, кого пригласить на освободившееся время.</p>
						</div>
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5">
							<div className="font-semibold text-[var(--ink)]">3. Ручной расчёт зарплаты в таблицах</div>
							<p className="text-xs text-[var(--ink-2)] mt-1">Скидки, лаборатория, авансы и перенос долга считаются автоматически.</p>
						</div>
					</div>
				</div>
			</div>
		</section>

		<section className="px-4 sm:px-6" id="calculator">
			<div className="max-w-7xl mx-auto space-y-2">
				<IslandSlot
					name="LossCalculatorIsland"
					hydrate="visible"
					props={{ defaultChairs: 3, defaultAvgCheckRubles: 12500, defaultPrimaryPatients: 45 }}
				>
					<LossCalculatorIsland defaultChairs={3} defaultAvgCheckRubles={12500} defaultPrimaryPatients={45} />
				</IslandSlot>
				<p className="text-xs text-[var(--ink-muted)] px-1">
					Ориентировочный расчёт по вашим цифрам. Не является обещанием конкретной выручки.
				</p>
			</div>
		</section>

		<section className="px-4 sm:px-6">
			<div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-4">
				<div className="dente-card p-5 space-y-2">
					<Lock className="w-5 h-5 text-[var(--primary)]" />
					<h2 className="text-base font-bold text-[var(--ink)]">Защита базы от выгрузки</h2>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Номера телефонов скрыты в общих списках, каждое открытие пишется в журнал, массовый экспорт подтверждает владелец.
					</p>
				</div>
				<div className="dente-card p-5 space-y-2">
					<ShieldCheck className="w-5 h-5 text-[var(--primary)]" />
					<h2 className="text-base font-bold text-[var(--ink)]">Приём при обрыве связи</h2>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Локальная версия продолжает запись, ведение карты, кассу и печать чеков без интернета, а после возвращения сети синхронизируется.
					</p>
				</div>
				<div className="dente-card p-5 space-y-2">
					<Database className="w-5 h-5 text-[var(--primary)]" />
					<h2 className="text-base font-bold text-[var(--ink)]">Серверы в РФ</h2>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Хранилище баз и резервные копии размещаются в российских дата-центрах; выгрузка базы доступна владельцу в любой момент.
					</p>
				</div>
			</div>
		</section>

		<TariffStrip />

		<FaqBlock
			title="Вопросы владельца перед подключением"
			items={[
				{
					q: "Что происходит со старыми авансами и возвратами?",
					a: "При переносе авансы помечаются как уже учтённые на кассе, чтобы не пробивать чек повторно. Возвраты корректно откатывают оплаченные позиции плана и не смешивают безнал с наличным ящиком.",
				},
				{
					q: "Что будет, если провайдер отключит интернет?",
					a: "В локальном и гибридном режимах клиника продолжает записывать пациентов, заполнять карты и печатать документы на компьютере в клинике.",
				},
				{
					q: "Долго ли обучать администраторов?",
					a: "На старте включается упрощённый набор рабочих экранов — запись, пациенты, касса и задачи, без лишних панелей аналитики.",
				},
				{
					q: "Можем ли мы выгрузить свою базу, если решим уйти?",
					a: "Да. База принадлежит клинике и выгружается в стандартных форматах по запросу владельца.",
				},
				{
					q: "Как оформить счёт на ООО или ИП?",
					a: "Выберите тариф на странице тарифов, укажите ИНН, почту и телефон — заказ и номер счёта формируются через сервер биллинга после подключения платёжного контура.",
				},
			]}
		/>

		<section className="px-4 sm:px-6">
			<div className="max-w-5xl mx-auto dente-card p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
				<div className="space-y-1">
					<h2 className="text-xl font-bold text-[var(--ink)]">
						Проверьте кассу и зарплату на готовой базе из 30 пациентов
					</h2>
					<p className="text-sm text-[var(--ink-2)]">Без регистрации, карты и звонка менеджера.</p>
				</div>
				<a href="https://demo.dentecrm.ru/?role=owner&preset=implant" className="dente-btn-primary">
					<span>Открыть демо для владельца</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		</section>
	</div>
);

export const VariantBPage: React.FC = () => (
	<div className="flex flex-col gap-14 sm:gap-16 pb-8" data-ab-variant="b">
		<section className="pt-8 sm:pt-12 px-4 sm:px-6">
			<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
				<div className="lg:col-span-6 flex flex-col gap-5">
					<span className="dente-badge w-fit">
						<Stethoscope className="w-3.5 h-3.5" />
						<span>Режим для кабинета на 1–3 кресла</span>
					</span>
					<h1 className="text-3xl sm:text-4xl lg:text-[40px] font-bold text-[var(--ink)] tracking-tight leading-[1.15]">
						Программа для кабинета на 1–3 кресла: приём, карта, смета и чек без лишних экранов
					</h1>
					<p className="text-base text-[var(--ink-2)] leading-relaxed">
						Врачи не обязаны видеть отделы продаж, графики филиалов и штат администраторов. Физиологическая норма уже стоит в карте — отмечайте только изменения, диктуйте дневник голосом и работайте даже без интернета.
					</p>
					<div className="flex flex-col sm:flex-row gap-3">
						<a href="https://demo.dentecrm.ru/?role=solo_doctor&preset=therapy" className="dente-btn-primary">
							<span>Открыть кабинет врача</span>
							<ArrowRight className="w-4 h-4" />
						</a>
						<a href="/tariffs" className="dente-btn-secondary">
							<span>Тариф для кабинета</span>
						</a>
					</div>
				</div>
				<div className="lg:col-span-6" id="wheeler-hero-solo">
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

		<section className="px-4 sm:px-6">
			<div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-5">
				<div className="dente-card p-6 space-y-3">
					<h2 className="text-lg font-bold text-[var(--ink)]">Что скрыто в режиме «Соло»</h2>
					<ul className="space-y-2 text-sm text-[var(--ink-2)]">
						<li className="flex items-start gap-2"><Check className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" /><span>Нет обязательного поля «Ассистент» в расписании и карте.</span></li>
						<li className="flex items-start gap-2"><Check className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" /><span>Скрыты воронки лидов, координаторы и межфилиальные отчёты.</span></li>
						<li className="flex items-start gap-2"><Check className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" /><span>Не нужно вводить реквизиты компании при простой оплате на приёме.</span></li>
					</ul>
				</div>
				<div className="dente-card p-6 space-y-3">
					<h2 className="text-lg font-bold text-[var(--ink)]">Один приём по шагам</h2>
					<ol className="space-y-2 text-sm text-[var(--ink-2)] list-decimal pl-5">
						<li>Выберите время пациента в расписании.</li>
						<li>Надиктуйте жалобы и осмотр, проверьте черновик карты.</li>
						<li>Покажите смету «Эконом / Оптимум / Премиум» на экране.</li>
						<li>Примите оплату и напечатайте договор со справкой на налоговый вычет.</li>
					</ol>
				</div>
			</div>
		</section>

		<TariffStrip />

		<FaqBlock
			title="Частые вопросы соло-врача"
			items={[
				{
					q: "Нужен ли администратор или ассистент?",
					a: "Нет. В режиме одного кабинета всё расписание, карта, смета и оплата работают на одного врача без обязательных ролей.",
				},
				{
					q: "Можно ли работать на macOS или планшете?",
					a: "Да, интерфейс открывается в браузере на ноутбуке, планшете и телефоне; на компьютере клиники доступна локальная работа без интернета.",
				},
				{
					q: "Что делать, когда появится второе или третье кресло?",
					a: "Переключите режим клиники в настройках — база пациентов, формула и история останутся на месте без переезда.",
				},
				{
					q: "Как перенести прайс из Excel?",
					a: "Загрузите таблицу услуг через мастер импорта и проверьте цены перед первым приёмом.",
				},
			]}
		/>

		<section className="px-4 sm:px-6">
			<div className="max-w-5xl mx-auto dente-card p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
				<div className="space-y-1">
					<h2 className="text-xl font-bold text-[var(--ink)]">
						Попробуйте кабинет на 30 вымышленных пациентах
					</h2>
					<p className="text-sm text-[var(--ink-2)]">Установка на компьютер и телефон не требуются.</p>
				</div>
				<a href="https://demo.dentecrm.ru/?role=solo_doctor&preset=therapy" className="dente-btn-primary">
					<span>Открыть кабинет врача</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		</section>
	</div>
);

export const VariantCPage: React.FC = () => (
	<div className="flex flex-col gap-14 sm:gap-16 pb-8" data-ab-variant="c">
		<section className="pt-8 sm:pt-12 px-4 sm:px-6">
			<div className="max-w-6xl mx-auto space-y-5">
				<span className="dente-badge w-fit">
					<Database className="w-3.5 h-3.5" />
					<span>Перенос базы без остановки записи</span>
				</span>
				<h1 className="text-3xl sm:text-4xl lg:text-[40px] font-bold text-[var(--ink)] tracking-tight leading-[1.15] max-w-4xl">
					Перенесите базу из IDENT, DentalPRO, 1С или Excel — сначала сверяем суммы до копейки, потом переключаем клинику
				</h1>
				<p className="text-base text-[var(--ink-2)] leading-relaxed max-w-3xl">
					Мы не просим выключать старую программу вслепую. Сначала выполняем пробный прогон на копии базы и выдаём акт сверки: пациенты, авансы, долги и будущие записи совпадают до рубля. Старая система остаётся в режиме чтения на первую неделю.
				</p>
				<div className="flex flex-col sm:flex-row gap-3">
					<a href="#migration-matrix" className="dente-btn-primary">
						<span>Посмотреть матрицу переноса</span>
						<ArrowRight className="w-4 h-4" />
					</a>
					<a href="https://demo.dentecrm.ru/?role=owner&preset=therapy" className="dente-btn-secondary">
						<span>Открыть демо клиники</span>
					</a>
				</div>
				<div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--ink-2)]">
					<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--primary)]" />Авансы не пробиваются второй раз</span>
					<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--primary)]" />Снимки догружаются в фоне</span>
					<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--primary)]" />Старая база доступна для чтения</span>
				</div>
			</div>
		</section>

		<section className="px-4 sm:px-6" id="migration-matrix">
			<div className="max-w-6xl mx-auto space-y-5">
				<h2 className="text-2xl font-bold text-[var(--ink)]">Откуда переезжаете: сравнение по программам</h2>
				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
					{COMPETITOR_MIGRATIONS.map((item) => (
						<a
							key={item.slug}
							href={`/pereezd-s-${item.slug}`}
							className="dente-card p-5 flex flex-col justify-between gap-4 hover:border-[var(--primary)] transition-colors no-underline"
						>
							<div className="space-y-2">
								<div className="font-bold text-base text-[var(--ink)]">Переезд с {item.vendorName}</div>
								<p className="text-xs text-[var(--ink-2)] leading-relaxed">{item.heroSubtitle}</p>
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

		<section className="px-4 sm:px-6">
			<div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-4">
				<div className="dente-card p-5 space-y-1.5">
					<div className="text-xs font-semibold text-[var(--primary)]">Шаг 1 · Пятница вечер</div>
					<h3 className="text-base font-bold text-[var(--ink)]">Пробный прогон на копии</h3>
					<p className="text-xs text-[var(--ink-2)]">Снимаем копию базы в режиме чтения — запись пациентов не прерывается.</p>
				</div>
				<div className="dente-card p-5 space-y-1.5">
					<div className="text-xs font-semibold text-[var(--primary)]">Шаг 2 · Суббота</div>
					<h3 className="text-base font-bold text-[var(--ink)]">Сверка сумм и дублей</h3>
					<p className="text-xs text-[var(--ink-2)]">Проверяем число карточек, авансы, долги, будущее расписание и спорные строки в карантине.</p>
				</div>
				<div className="dente-card p-5 space-y-1.5">
					<div className="text-xs font-semibold text-[var(--primary)]">Шаг 3 · Понедельник</div>
					<h3 className="text-base font-bold text-[var(--ink)]">Старт в упрощённом режиме</h3>
					<p className="text-xs text-[var(--ink-2)]">Команда видит только основные экраны (расписание, пациенты, касса, задачи), старая программа открыта на чтение.</p>
				</div>
			</div>
		</section>

		<TariffStrip />

		<FaqBlock
			title="Жёсткие вопросы про переезд"
			items={[
				{
					q: "Не пробьётся ли второй чек на старые авансы?",
					a: "Нет. Прежние авансы переносятся с признаком выполненной оплаты и зачитываются при закрытии визита без повторного чека.",
				},
				{
					q: "Как читаются старые архивы в устаревшей кодировке?",
					a: "Мастер миграции переводит текст в UTF-8 и очищает служебное форматирование без искажения кириллицы.",
				},
				{
					q: "Что делать со снимками объёмом более 100 ГБ?",
					a: "Тяжёлые архивы догружаются в фоновом режиме, не задерживая запуск расписания и приёма.",
				},
				{
					q: "Как работает скидка при переезде с другой программы?",
					a: "При оформлении тарифа укажите текущую программу и номер договора или счёта — сервер применит скидку 20% за переезд.",
				},
			]}
		/>
	</div>
);

export const VariantDPage: React.FC = () => (
	<div className="flex flex-col gap-14 sm:gap-16 pb-8" data-ab-variant="d">
		<section className="pt-8 sm:pt-12 px-4 sm:px-6">
			<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
				<div className="lg:col-span-6 flex flex-col gap-5">
					<span className="dente-badge w-fit">
						<Stethoscope className="w-3.5 h-3.5" />
						<span>Для главврачей, ортопедов и хирургов</span>
					</span>
					<h1 className="text-3xl sm:text-4xl lg:text-[40px] font-bold text-[var(--ink)] tracking-tight leading-[1.15]">
						2.5D зубная формула, 3D КЛКТ и голосовой ввод карты — в одном окне без отдельных просмотрщиков
					</h1>
					<p className="text-base text-[var(--ink-2)] leading-relaxed">
						Диктуйте статус приёма обычной речью — ассистент разложит черновик по полям карты и соберёт 3 варианта плана лечения для пациента. Открывайте томограммы прямо рядом с картой зуба.
					</p>
					<div className="flex flex-col sm:flex-row gap-3">
						<a href="https://demo.dentecrm.ru/?role=solo_doctor&preset=implant" className="dente-btn-primary">
							<span>Открыть формулу и ассистента</span>
							<ArrowRight className="w-4 h-4" />
						</a>
						<a href="#three-windows" className="dente-btn-secondary">
							<span>Как устроены 3 окна</span>
						</a>
					</div>
				</div>
				<div className="lg:col-span-6" id="wheeler-hero-d">
					<IslandSlot
						name="WheelerHeroIsland"
						hydrate="load"
						props={{ initialScenario: "three_tier" }}
					>
						<WheelerHeroIsland initialScenario="three_tier" />
					</IslandSlot>
				</div>
			</div>
		</section>

		<section className="px-4 sm:px-6" id="three-windows">
			<div className="max-w-6xl mx-auto space-y-4">
				<h2 className="text-2xl font-bold text-[var(--ink)]">Три рабочих окна в одном интерфейсе</h2>
				<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
					<div className="dente-card p-5 space-y-2">
						<div className="text-xs font-semibold text-[var(--primary)]">1. Голос → дневник приёма</div>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed">
							Диктуйте жалобы, осмотр и проведённое лечение — текст раскладывается по разделам карты для быстрой проверки врачом.
						</p>
					</div>
					<div className="dente-card p-5 space-y-2">
						<div className="text-xs font-semibold text-[var(--primary)]">2. 3D КЛКТ Darkroom</div>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed">
							Просмотр срезов, панорамной дуги и зоны имплантации рядом с 2.5D-формулой без переключения между тяжёлыми окнами.
						</p>
					</div>
					<div className="dente-card p-5 space-y-2">
						<div className="text-xs font-semibold text-[var(--primary)]">3. Смета в 3 вариантах</div>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed">
							Сравнение материалов, сроков и стоимости по вариантам «Эконом / Оптимум / Премиум» на одном экране для пациента.
						</p>
					</div>
				</div>
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 text-xs text-[var(--ink-2)] flex items-start gap-2.5">
					<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
					<span>
						Врач всегда проверяет и утверждает черновик — программа не ставит диагнозы вместо врача. Данные пациентов не отправляются на обучение сторонних моделей.
					</span>
				</div>
			</div>
		</section>

		<TariffStrip />

		<FaqBlock
			title="Вопросы про снимки и голосовой ввод"
			items={[
				{
					q: "Кто отвечает за итоговый текст карты?",
					a: "Всегда лечащий врач. Ассистент лишь ускоряет набор черновика и раскладывает надиктованный текст по полям.",
				},
				{
					q: "С каких томографов открываются снимки?",
					a: "Поддерживаются стандартные медицинские архивы снимков из Vatech, Planmeca, Sirona и локальных папок клиники.",
				},
				{
					q: "Потянет ли программу компьютер с 4 ГБ оперативной памяти?",
					a: "Да, тяжёлые визуальные эффекты автоматически отключаются в облегчённом режиме, а снимки подгружаются порционно.",
				},
				{
					q: "Нужно ли доплачивать за формулу и просмотр КТ отдельно?",
					a: "Нет, они входят в базовую поставку без отдельных подписок на модули снимков.",
				},
			]}
		/>

		<section className="px-4 sm:px-6">
			<div className="max-w-5xl mx-auto dente-card p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
				<div className="space-y-1">
					<h2 className="text-xl font-bold text-[var(--ink)]">
						Откройте тестовую карту с готовым снимком
					</h2>
					<p className="text-sm text-[var(--ink-2)]">Сразу в браузере, без установки и звонка менеджера.</p>
				</div>
				<a href="https://demo.dentecrm.ru/?role=solo_doctor&preset=implant" className="dente-btn-primary">
					<span>Открыть формулу и ассистента</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		</section>
	</div>
);
