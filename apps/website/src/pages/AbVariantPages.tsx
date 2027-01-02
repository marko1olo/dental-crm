import React from "react";
import { ArrowRight, Check, Database, Lock, ShieldCheck, Stethoscope, TrendingUp } from "../components/Icons";
import { FaqAccordion } from "../components/FaqAccordion";
import { TariffCardsGrid } from "../components/TariffCardsGrid";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { VoiceDiaryDemoIsland } from "../islands/VoiceDiaryDemoIsland";
import { WheelerHeroIsland } from "../islands/WheelerHeroIsland";
import { IslandSlot } from "../layouts/BaseLayout";
import { buildLiveDemoUrl } from "../lib/demoLinks";

export type AbVariantId = "a" | "b" | "c" | "d";

export const VariantAPage: React.FC = () => (
	<div className="flex flex-col gap-14 sm:gap-16 pb-8" data-ab-variant="a">
		<section className="pt-8 sm:pt-12 px-4 sm:px-6">
			<div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
				<div className="lg:col-span-7 flex flex-col gap-5">
					<span className="dente-badge w-fit">
						<TrendingUp className="w-3.5 h-3.5" />
						<span>Для владельцев клиник на 2–10 кресел</span>
					</span>
					<h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-[var(--ink)] tracking-tight leading-[1.12]">
						Касса, зарплата и планы лечения без утечек
					</h1>
					<p className="text-base text-[var(--ink-2)] leading-relaxed">
						Смешанные оплаты, возвраты, вычет материалов и доля каждого врача считаются без потерь при округлении и сходятся с фискальным чеком. При обрыве интернета клиника продолжает принимать пациентов и печатать чеки.
					</p>
					<div className="flex flex-col sm:flex-row gap-3">
						<a href={buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "implant" })} className="dente-btn-primary">
							<span>Открыть демо для владельца</span>
							<ArrowRight className="w-4 h-4" />
						</a>
						<a href="#calculator" className="dente-btn-secondary">
							<span>Посчитать потери клиники</span>
						</a>
					</div>
					<div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--ink-2)]">
						<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--accent-text)]" />Вход без телефона</span>
						<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--accent-text)]" />Данные в РФ</span>
						<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--accent-text)]" />Без доплат за модули</span>
					</div>
				</div>

				<div className="lg:col-span-5 dente-hairline-box p-5 space-y-4">
					<div className="dente-eyebrow">Где чаще всего утекает выручка</div>
					<div className="space-y-3 text-sm">
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5">
							<div className="font-semibold text-[var(--ink)]">1. Пациент ушёл «подумать» после снимка</div>
							<p className="text-xs text-[var(--ink-2)] mt-1">Без трёх вариантов сметы и напоминания план зависает в карте.</p>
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
				<div className="dente-hairline-box p-5 space-y-2">
					<Lock className="w-5 h-5 text-[var(--accent-text)]" />
					<h2 className="text-base font-bold text-[var(--ink)]">Защита базы от выгрузки</h2>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Номера телефонов скрыты в общих списках, каждое открытие пишется в журнал, массовый экспорт подтверждает владелец.
					</p>
				</div>
				<div className="dente-hairline-box p-5 space-y-2">
					<ShieldCheck className="w-5 h-5 text-[var(--accent-text)]" />
					<h2 className="text-base font-bold text-[var(--ink)]">Приём при обрыве связи</h2>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Локальная версия продолжает запись, ведение карты, кассу и печать чеков без интернета, а после возвращения сети синхронизируется.
					</p>
				</div>
				<div className="dente-hairline-box p-5 space-y-2">
					<Database className="w-5 h-5 text-[var(--accent-text)]" />
					<h2 className="text-base font-bold text-[var(--ink)]">Серверы в РФ</h2>
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Базы и резервные копии размещаются в российских дата-центрах; выгрузка базы доступна владельцу в любой момент.
					</p>
				</div>
			</div>
		</section>

		<section className="px-4 sm:px-6">
			<div className="max-w-7xl mx-auto">
				<TariffCardsGrid mode="compact" checkoutHref="/tariffs#checkout" />
			</div>
		</section>

		<FaqAccordion
			title="Вопросы владельца перед подключением"
			items={[
				{
					q: "Что происходит со старыми авансами и возвратами?",
					a: "При переносе авансы помечаются как уже учтённые на кассе, чтобы не пробивать чек повторно. При возврате оплаченные позиции плана снова становятся неоплаченными, а безнал не смешивается с наличным ящиком.",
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
					a: "Выберите тариф на странице тарифов, укажите ИНН, почту и телефон — заказ и номер счёта сразу формируются в системе.",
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
				<a href={buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "implant" })} className="dente-btn-primary">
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
					<h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-[var(--ink)] tracking-tight leading-[1.12]">
						Кабинет на 1–3 кресла: карта, смета и чек
					</h1>
					<p className="text-base text-[var(--ink-2)] leading-relaxed">
						Врачу не нужны отделы продаж, графики филиалов и штат администраторов. Норма уже стоит в карте — отмечайте только изменения, диктуйте дневник голосом и работайте без интернета.
					</p>
					<div className="flex flex-col sm:flex-row gap-3">
						<a href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "therapy" })} className="dente-btn-primary">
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
				<div className="dente-hairline-box p-6 space-y-3">
					<h2 className="text-lg font-bold text-[var(--ink)]">Что скрыто в режиме «Соло»</h2>
					<ul className="space-y-2 text-sm text-[var(--ink-2)]">
						<li className="flex items-start gap-2"><Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" /><span>Нет обязательного поля «Ассистент» в расписании и карте.</span></li>
						<li className="flex items-start gap-2"><Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" /><span>Скрыты воронки лидов, координаторы и межфилиальные отчёты.</span></li>
						<li className="flex items-start gap-2"><Check className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" /><span>Не нужно вводить реквизиты компании при простой оплате на приёме.</span></li>
					</ul>
				</div>
				<div className="dente-hairline-box p-6 space-y-3">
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

		<section className="px-4 sm:px-6">
			<div className="max-w-7xl mx-auto">
				<TariffCardsGrid mode="compact" checkoutHref="/tariffs#checkout" />
			</div>
		</section>

		<FaqAccordion
			title="Частые вопросы соло-врача"
			items={[
				{
					q: "Нужен ли администратор или ассистент?",
					a: "Нет. В режиме одного кабинета расписание, карта, смета и оплата работают на одного врача без обязательных ролей.",
				},
				{
					q: "Можно ли работать на macOS или планшете?",
					a: "Да, программа открывается в браузере на ноутбуке, планшете и телефоне; на компьютере клиники доступна локальная работа без интернета.",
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
				<a href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "therapy" })} className="dente-btn-primary">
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
				<h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-[var(--ink)] tracking-tight leading-[1.12] max-w-3xl">
					Переезд на DENTE со сверкой сумм до копейки
				</h1>
				<p className="text-base text-[var(--ink-2)] leading-relaxed max-w-3xl">
					Не просим выключать старую программу вслепую. Сначала запускаем пробный прогон на копии базы из IDENT, DentalPRO, 1С или Excel и выдаём акт сверки: пациенты, авансы, долги и будущие записи совпадают до рубля. Старую программу оставляем в режиме чтения на первую неделю.
				</p>
				<div className="flex flex-col sm:flex-row gap-3">
					<a href="#migration-matrix" className="dente-btn-primary">
						<span>Посмотреть матрицу переноса</span>
						<ArrowRight className="w-4 h-4" />
					</a>
					<a href={buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "therapy" })} className="dente-btn-secondary">
						<span>Открыть демо клиники</span>
					</a>
				</div>
				<div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[var(--ink-2)]">
					<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--accent-text)]" />Авансы не пробиваются второй раз</span>
					<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--accent-text)]" />Снимки догружаются в фоне</span>
					<span className="inline-flex items-center gap-1.5"><Check className="w-4 h-4 text-[var(--accent-text)]" />Старая база доступна для чтения</span>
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
							className="dente-hairline-box p-5 flex flex-col justify-between gap-4 hover:border-[var(--primary)] transition-colors no-underline"
						>
							<div className="space-y-2">
								<div className="font-bold text-base text-[var(--ink)]">Переезд с {item.vendorName}</div>
								<p className="text-xs text-[var(--ink-2)] leading-relaxed">{item.heroSubtitle}</p>
							</div>
							<div className="pt-3 border-t border-[var(--line)] flex items-center justify-between text-xs font-semibold text-[var(--accent-text)]">
								<span>{item.migrationDuration}</span>
								<ArrowRight className="w-4 h-4" />
							</div>
						</a>
					))}
				</div>
			</div>
		</section>

		<section className="px-4 sm:px-6" id="weekend-migration" data-testid="weekend-migration-timeline">
			<div className="max-w-6xl mx-auto dente-card p-5 sm:p-7 space-y-6">
				<div className="max-w-3xl space-y-1.5">
					<span className="dente-eyebrow">Пошаговый график без простоя</span>
					<h2 className="text-2xl font-bold text-[var(--ink)] tracking-tight">
						Переезд за 1 выходной без остановки приёма
					</h2>
					<p className="text-sm text-[var(--ink-2)] leading-relaxed">
						Работаем с копией базы, сверяем каждую сумму по акту и оставляем старую программу в режиме чтения на первую неделю.
					</p>
				</div>

				<ol className="grid grid-cols-1 md:grid-cols-3 gap-4 relative">
					<li className="dente-hairline-box p-5 flex flex-col justify-between gap-3 bg-[var(--paper-soft)]">
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="dente-badge">01 · Суббота утро</span>
								<span className="text-xs font-mono text-[var(--ink-muted)]">10:00</span>
							</div>
							<h3 className="text-base font-bold text-[var(--ink)]">
								Выгрузка базы и сверка авансов
							</h3>
							<p className="text-xs text-[var(--ink-2)] leading-relaxed">
								Снимаем копию базы из IDENT, DentalPRO, 1С или Excel в режиме чтения — запись пациентов не прерывается. Сверяем число карточек, авансы, долги и будущие визиты до копейки.
							</p>
						</div>
						<div className="pt-2.5 border-t border-[var(--line)] text-xs font-medium text-[var(--accent-text)]">
							Результат: акт сверки по пациентам и суммам
						</div>
					</li>

					<li className="dente-hairline-box p-5 flex flex-col justify-between gap-3 bg-[var(--paper-soft)]">
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="dente-badge">02 · Суббота вечер</span>
								<span className="text-xs font-mono text-[var(--ink-muted)]">18:00</span>
							</div>
							<h3 className="text-base font-bold text-[var(--ink)]">
								Проверка расписания и пробная печать чека
							</h3>
							<p className="text-xs text-[var(--ink-2)] leading-relaxed">
								Вместе с администратором проверяем сетку врачей на понедельник, прайс, права ролей, печать договора и тестовый чек на кассе. Тяжёлые архивы КТ догружаются в фоне.
							</p>
						</div>
						<div className="pt-2.5 border-t border-[var(--line)] text-xs font-medium text-[var(--accent-text)]">
							Результат: готовая сетка врачей и проверенная касса
						</div>
					</li>

					<li className="dente-hairline-box p-5 flex flex-col justify-between gap-3 border-[var(--primary-border)] bg-[var(--primary-surface)]">
						<div className="space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="dente-badge">03 · Понедельник 09:00</span>
								<span className="text-xs font-mono text-[var(--accent-text)]">09:00</span>
							</div>
							<h3 className="text-base font-bold text-[var(--ink)]">
								Обычный приём без повторных чеков и потерянных карт
							</h3>
							<p className="text-xs text-[var(--ink-2)] leading-relaxed">
								Команда открывает смену в привычном ритме: прежние авансы помечены как уже учтённые по кассе, повторного чека не будет. Старая программа остаётся в режиме чтения на первую неделю.
							</p>
						</div>
						<div className="pt-2.5 border-t border-[var(--primary-border)] text-xs font-semibold text-[var(--accent-text)]">
							Результат: смена без очередей и двойных чеков
						</div>
					</li>
				</ol>
			</div>
		</section>

		<section className="px-4 sm:px-6">
			<div className="max-w-7xl mx-auto">
				<TariffCardsGrid mode="compact" checkoutHref="/tariffs#checkout" />
			</div>
		</section>

		<FaqAccordion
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
					a: "При оформлении тарифа укажите текущую программу и номер договора или счёта — после подтверждения документа мы применим скидку 20% за переезд.",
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
					<h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold text-[var(--ink)] tracking-tight leading-[1.12]">
						2.5D-формула, 3D КЛКТ и голос в одном окне
					</h1>
					<p className="text-base text-[var(--ink-2)] leading-relaxed">
						Диктуйте статус приёма обычной речью — ассистент разложит черновик по полям карты и соберёт 3 варианта плана лечения. Открывайте томограммы прямо рядом с картой зуба без отдельного просмотрщика.
					</p>
					<div className="flex flex-col sm:flex-row gap-3">
						<a href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" })} className="dente-btn-primary">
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
			<div className="max-w-6xl mx-auto space-y-6">
				<div className="space-y-1.5">
					<span className="dente-eyebrow">Живой Darkroom без переключения окон</span>
					<h2 className="text-2xl font-bold text-[var(--ink)]">Три рабочих окна в одном интерфейсе</h2>
				</div>

				<div className="dente-darkroom-window">
					<div className="px-4 py-2.5 border-b border-[#1c3332] bg-[#0c181a] flex items-center justify-between gap-3 text-xs text-[#8eb0aa]">
						<span className="font-mono text-[11px] truncate min-w-0">clinic.dentecrm.ru/imaging/cbct-darkroom</span>
						<span className="text-[11px] font-medium text-[#5eead4] shrink-0 whitespace-nowrap">Срезы в трёх плоскостях · Встроено в базу</span>
					</div>
					<img
						src="/showcase/cbct-mpr-studio.webp"
						alt="Живой экран срезов 3D КЛКТ в тёмном окне DENTE CRM"
						width={1280}
						height={800}
						loading="eager"
						decoding="sync"
						className="w-full h-auto block"
					/>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
					<div className="dente-hairline-box p-5 space-y-2">
						<div className="dente-eyebrow">1. Голос в дневник приёма</div>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed">
							Диктуйте жалобы, осмотр и лечение — текст раскладывается по разделам карты для быстрой проверки врачом.
						</p>
					</div>
					<div className="dente-hairline-box p-5 space-y-2">
						<div className="dente-eyebrow">2. 3D КЛКТ Darkroom</div>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed">
							Срезы, панорамная дуга и зона имплантации открываются рядом с 2.5D-формулой без отдельных тяжёлых программ.
						</p>
					</div>
					<div className="dente-hairline-box p-5 space-y-2">
						<div className="dente-eyebrow">3. Смета в 3 вариантах</div>
						<p className="text-sm text-[var(--ink-2)] leading-relaxed">
							Сравнение материалов, сроков и стоимости по вариантам «Эконом / Оптимум / Премиум» на одном экране для пациента.
						</p>
					</div>
				</div>
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 text-xs text-[var(--ink-2)] flex items-start gap-2.5">
					<ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
					<span>
						Врач всегда проверяет и утверждает черновик — программа не ставит диагнозы вместо врача. В локальном режиме или на платном корпоративном тарифе данные пациентов не отправляются на обучение сторонних моделей.
					</span>
				</div>

				<IslandSlot
					name="VoiceDiaryDemoIsland"
					hydrate="visible"
					props={{ initialScenario: "implant_consult" }}
				>
					<VoiceDiaryDemoIsland initialScenario="implant_consult" />
				</IslandSlot>
			</div>
		</section>

		<section className="px-4 sm:px-6">
			<div className="max-w-7xl mx-auto">
				<TariffCardsGrid mode="compact" checkoutHref="/tariffs#checkout" />
			</div>
		</section>

		<FaqAccordion
			title="Вопросы про снимки и голосовой ввод"
			items={[
				{
					q: "Кто отвечает за итоговый текст карты?",
					a: "Всегда лечащий врач. Ассистент ускоряет набор черновика и раскладывает надиктованный текст по полям.",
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
				<a href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" })} className="dente-btn-primary">
					<span>Открыть формулу и ассистента</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>
		</section>
	</div>
);
