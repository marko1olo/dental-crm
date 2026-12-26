import React from "react";
import { ArrowRight } from "./Icons";
import { buildDemoPageUrl, buildLiveDemoUrl } from "../lib/demoLinks";

export interface ProofScreenSpec {
	readonly id: string;
	readonly tabLabel: string;
	readonly addressPath: string;
	readonly imageSrc: string;
	readonly darkImageSrc?: string | undefined;
	readonly imageAlt: string;
	readonly isDarkroom?: boolean | undefined;
	readonly headline: string;
	readonly benefit: string;
	readonly demoHref: string;
	readonly demoLabel: string;
}

export const PRODUCT_PROOF_SCREENS: readonly ProofScreenSpec[] = [
	{
		id: "odontogram",
		tabLabel: "Формула 2.5D",
		addressPath: "clinic.dentecrm.ru/patient/chart",
		imageSrc: "/showcase/chairside-odontogram.webp",
		darkImageSrc: "/showcase/chairside-odontogram-dark.webp",
		imageAlt: "Интерактивная 2.5D зубная формула Wheeler в рабочем экране врача DENTE CRM",
		headline: "Взрослый, сменный и молочный прикус с групповой отметкой статусов",
		benefit:
			"Поверхности MODBL, титановые имплантаты, мостовидные конструкции и быстрый ввод с клавиатуры работают прямо у кресла — отмечаете только изменения по факту осмотра.",
		demoHref: buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" }),
		demoLabel: "Открыть формулу в демо",
	},
	{
		id: "cbct",
		tabLabel: "3D КЛКТ",
		addressPath: "clinic.dentecrm.ru/imaging/cbct-darkroom",
		imageSrc: "/showcase/cbct-mpr-studio.webp",
		imageAlt: "Просмотр срезов 3D КЛКТ и реконструкции в тёмной студии DENTE CRM",
		isDarkroom: true,
		headline: "Томограмма и срезы открываются рядом с картой зуба",
		benefit:
			"Срезы КЛКТ в трёх проекциях, панорамная реконструкция и автоподхват снимков из папок томографов Vatech, Planmeca и Sirona без отдельного просмотрщика и доплат.",
		demoHref: buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" }),
		demoLabel: "Проверить КЛКТ в демо",
	},
	{
		id: "voice",
		tabLabel: "Голос и ассистент",
		addressPath: "clinic.dentecrm.ru/patient/voice-diary",
		imageSrc: "/showcase/chairside-odontogram-dark.webp",
		imageAlt: "Голосовая диктовка дневника и ассистент врача рядом с 2.5D зубной формулой DENTE CRM",
		isDarkroom: true,
		headline: "Диктовка у кресла: жалобы, статус и черновик сметы за 15 секунд",
		benefit:
			"Врач диктует осмотр обычной речью, ассистент раскладывает текст по разделам карты и подбирает позиции прайса. Программа не ставит диагнозы — врач всегда проверяет и утверждает запись вручную.",
		demoHref: "/#voice-diary",
		demoLabel: "Проверить диктовку ниже",
	},
	{
		id: "plans",
		tabLabel: "Планы (3 тарифа)",
		addressPath: "clinic.dentecrm.ru/patient/treatment-plans",
		imageSrc: "/showcase/treatment-plans.webp",
		imageAlt: "Сравнение трёх вариантов плана лечения Эконом, Оптимум и Премиум в DENTE CRM",
		headline: "Три варианта сметы на одном экране вместо сухого прайса",
		benefit:
			"Пациент спокойно сравнивает Эконом, Оптимум и Премиум по этапам, срокам и материалам. Несогласованные планы попадают в контрольный список администратора.",
		demoHref: buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "implant" }),
		demoLabel: "Открыть сметы в демо",
	},
	{
		id: "cashbox",
		tabLabel: "Касса и ЗП",
		addressPath: "clinic.dentecrm.ru/finance/cashbox",
		imageSrc: "/showcase/cashbox-checkout.webp",
		imageAlt: "Смешанная оплата в кассе DENTE CRM: наличные, карта, СБП и депозит",
		headline: "Смешанный чек и зарплата врачей без расхождений с кассой",
		benefit:
			"Наличные, карта, СБП и семейный депозит в одной оплате. При возврате оплаченные этапы снова становятся неоплаченными, а зарплата считает вычет материалов, лаборатории и перенос долга.",
		demoHref: buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "ortho" }),
		demoLabel: "Открыть кассу в демо",
	},
	{
		id: "schedule",
		tabLabel: "Расписание",
		addressPath: "clinic.dentecrm.ru/schedule",
		imageSrc: "/showcase/schedule-grid.webp",
		imageAlt: "Сетка расписания кресел и врачей в DENTE CRM",
		headline: "Сетка кресел без шума и лист ожидания на отменённые окна",
		benefit:
			"Сразу видно готовность коронки из лаборатории, подтверждение визита и список пациентов, которых можно пригласить на освободившееся время.",
		demoHref: buildLiveDemoUrl({ role: "admin", scale: "clinic", preset: "therapy" }),
		demoLabel: "Открыть расписание в демо",
	},
	{
		id: "portal",
		tabLabel: "Кабинет пациента",
		addressPath: "app.your-clinic.ru/patient",
		imageSrc: "/showcase/patient-portal-dark.webp",
		imageAlt: "Мобильный кабинет пациента клиники с визитами, снимками и справками 13%",
		isDarkroom: true,
		headline: "Мобильный кабинет под названием вашей клиники за 0 ₽",
		benefit:
			"Пациент открывает визиты, снимки, гарантии и справку на налоговый вычет с экрана телефона. Уведомления на экране блокировки не раскрывают диагноз.",
		demoHref: "/#whitelabel",
		demoLabel: "Примерить название клиники",
	},
];

export const ProductProofSwitcher: React.FC = () => (
	<section className="px-4 sm:px-6" id="product-proof" data-proof-switcher="">
		<div className="max-w-7xl mx-auto flex flex-col gap-6">
			<div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
				<div className="max-w-2xl space-y-1.5">
					<span className="dente-eyebrow">Реальный интерфейс без макетов</span>
					<h2 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">
						Семь рабочих экранов DENTE прямо в окне браузера
					</h2>
					<p className="text-sm text-[var(--ink-2)]">
						Настоящие скриншоты программы на вымышленных данных. Переключайте модули или откройте любую роль в живой песочнице.
					</p>
				</div>
				<a href={buildDemoPageUrl()} className="dente-btn-secondary w-fit">
					<span>Выбрать роль в демо</span>
					<ArrowRight className="w-4 h-4" />
				</a>
			</div>

			<div
				role="tablist"
				aria-label="Рабочие экраны DENTE CRM"
				className="dente-proof-tabs"
			>
				{PRODUCT_PROOF_SCREENS.map((screen, idx) => (
					<button
						key={screen.id}
						type="button"
						role="tab"
						id={`proof-tab-${screen.id}`}
						aria-controls={`proof-panel-${screen.id}`}
						aria-selected={idx === 0 ? "true" : "false"}
						tabIndex={idx === 0 ? 0 : -1}
						data-proof-tab={screen.id}
						data-active={idx === 0 ? "true" : "false"}
						className="dente-proof-tab"
					>
						{screen.tabLabel}
					</button>
				))}
			</div>

			<div className="relative">
				{PRODUCT_PROOF_SCREENS.map((screen, idx) => (
					<div
						key={screen.id}
						role="tabpanel"
						id={`proof-panel-${screen.id}`}
						aria-labelledby={`proof-tab-${screen.id}`}
						data-proof-panel={screen.id}
						hidden={idx !== 0}
						className={idx === 0 ? "flex flex-col gap-4" : "hidden flex flex-col gap-4"}
					>
						<div className={screen.isDarkroom ? "dente-darkroom-window" : "dente-app-window"}>
							<div
								className={`px-4 py-2.5 border-b flex items-center justify-between gap-3 text-xs ${
									screen.isDarkroom
										? "bg-[#0c181a] border-[#1c3332] text-[#8eb0aa]"
										: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"
								}`}
							>
								<div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
									<span className="w-2.5 h-2.5 rounded-full bg-current opacity-35" />
									<span className="w-2.5 h-2.5 rounded-full bg-current opacity-35" />
									<span className="w-2.5 h-2.5 rounded-full bg-current opacity-35" />
								</div>
								<span className="font-mono text-[11px] truncate">{screen.addressPath}</span>
								<span className="text-[11px] font-medium shrink-0 hidden sm:inline">
									{screen.isDarkroom ? "Darkroom" : "Живой экран"}
								</span>
							</div>

							<div className="w-full bg-[#091214]">
								{screen.darkImageSrc ? (
									<>
										<img
											src={screen.imageSrc}
											alt={screen.imageAlt}
											width={1280}
											height={800}
											loading={idx === 0 ? "eager" : "lazy"}
											decoding={idx === 0 ? "sync" : "async"}
											fetchPriority={idx === 0 ? "high" : undefined}
											className="w-full h-auto block [html[data-theme='dark']_&]:hidden"
										/>
										<img
											src={screen.darkImageSrc}
											alt={screen.imageAlt}
											width={1280}
											height={800}
											loading={idx === 0 ? "eager" : "lazy"}
											decoding={idx === 0 ? "sync" : "async"}
											fetchPriority={idx === 0 ? "high" : undefined}
											className="w-full h-auto hidden [html[data-theme='dark']_&]:block"
										/>
									</>
								) : (
									<img
										src={screen.imageSrc}
										alt={screen.imageAlt}
										width={1280}
										height={800}
										loading={idx === 0 ? "eager" : "lazy"}
										decoding={idx === 0 ? "sync" : "async"}
										fetchPriority={idx === 0 ? "high" : undefined}
										className="w-full h-auto block"
									/>
								)}
							</div>
						</div>

						<div className="dente-hairline-box p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
							<div className="space-y-1 max-w-3xl">
								<h3 className="text-base font-bold text-[var(--ink)]">{screen.headline}</h3>
								<p className="text-sm text-[var(--ink-2)] leading-relaxed">{screen.benefit}</p>
							</div>
							<a href={screen.demoHref} className="dente-btn-secondary w-fit shrink-0">
								<span>{screen.demoLabel}</span>
								<ArrowRight className="w-4 h-4" />
							</a>
						</div>
					</div>
				))}
			</div>
		</div>
	</section>
);
