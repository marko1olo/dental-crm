import type { TreatmentPlanTierId } from "../types";

export interface TierMeta {
	readonly title: string;
	readonly subtitle: string;
	readonly badge: string;
	readonly badgeClass: string;
	readonly borderClass: string;
	readonly isRecommended: boolean;
	readonly warrantyYears: string;
	readonly materialsHeadline: string;
	readonly materialsList: readonly string[];
	readonly keyAdvantages: readonly string[];
}

export const TIER_METAS: Record<TreatmentPlanTierId, TierMeta> = {
	economy: {
		title: "Эконом (Базовые проверенные решения)",
		subtitle: "Проверенные решения: сертифицированные имплантаты, металлокерамика Co-Cr и базовая санация",
		badge: "Эконом",
		badgeClass: "bg-muted/40 text-muted-foreground border-border",
		borderClass: "border-border hover:border-foreground/40",
		isRecommended: false,
		warrantyYears: "1 год",
		materialsHeadline: "Базовые имплантационные системы, металлокерамика Co-Cr, микрогибридные композиты",
		materialsList: [
			"Дентальная имплантация (базовая сертифицированная система)",
			"Металлокерамические коронки Co-Cr с керамической облицовкой",
			"Базовая терапевтическая санация и изоляция коффердамом",
			"Гарантия клиники 1 год",
		],
		keyAdvantages: [
			"Минимальная стоимость надежного восстановления зубов",
			"Проверенные временем протоколы и сплавы",
			"Поэтапная оплата по графику 30/40/30",
		],
	},
	standard: {
		title: "Оптимум (Рекомендуемый клинический стандарт)",
		subtitle: "Клинический стандарт: имплантаты с SLA-поверхностью и коронки из многослойного диоксида циркония",
		badge: "Оптимум — Выбор врачей",
		badgeClass: "bg-[var(--teal-soft,var(--paper-soft))] text-[var(--primary-text,var(--teal))] border border-[var(--teal,var(--brand-primary))]/30",
		borderClass: "border-[var(--teal,var(--brand-primary))]/50 hover:border-[var(--teal,var(--brand-primary))] shadow-md",
		isRecommended: true,
		warrantyYears: "3 года",
		materialsHeadline: "Имплантаты SLA-класса, многослойный диоксид циркония ZrO2, костная пластика",
		materialsList: [
			"Имплантаты с высокой первичной стабильностью и SLA-поверхностью",
			"Безметалловые коронки из многослойного диоксида циркония",
			"Прецизионный транскрестальный / открытый синус-лифтинг",
			"Анатомический билд-ап со стекловолоконным штифтом",
			"Гарантия клиники 3 года",
		],
		keyAdvantages: [
			"Идеальное сочетание прочности, биосовместимости и долговечности",
			"Отсутствие синюшности десны за счет безметаллового циркония",
			"Надежная остеоинтеграция по данным КЛКТ",
			"Возможность беспроцентной рассрочки 0% на 12 месяцев",
		],
	},
	optimum: {
		title: "Премиум (Топовые системы и эстетика высшего класса)",
		subtitle: "Премиальные имплантаты с гидрофильной поверхностью, индивидуальные абатменты и цельнокерамические коронки",
		badge: "Премиум — Превосходство",
		badgeClass: "bg-emerald-100 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200 border-emerald-400/60 font-bold",
		borderClass: "border-emerald-500 ring-2 ring-emerald-500/20 shadow-xl shadow-emerald-500/10",
		isRecommended: false,
		warrantyYears: "Пожизненная (5 лет клиника)",
		materialsHeadline: "Премиальные гидрофильные имплантаты, индивидуальный Ti-Base абатмент, цельнокерамическая пресс-керамика",
		materialsList: [
			"Премиальные имплантаты с ускоренной остеоинтеграцией",
			"Индивидуальный титано-циркониевый абатмент для естественного десневого края",
			"Высокоэстетичные цельнокерамические коронки и ультратонкие виниры",
			"Интраоральное цифровое 3D-сканирование без снятия слепков",
			"Расширенная гарантия производителя на имплантаты",
		],
		keyAdvantages: [
			"Бескомпромиссная надежность при минимальной толщине кости",
			"Естественная эстетика живого зуба со светопроницаемостью",
			"Индивидуальное сопровождение куратора лечения",
			"Максимальный налоговый вычет 13% со всей суммы без лимита (Код 02)",
		],
	},
	premium: {
		title: "Премиум (Топовые системы и эстетика высшего класса)",
		subtitle: "Премиальные имплантаты с гидрофильной поверхностью, индивидуальные абатменты и цельнокерамические коронки",
		badge: "Премиум — Превосходство",
		badgeClass: "bg-emerald-100 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200 border-emerald-400/60 font-bold",
		borderClass: "border-emerald-500 ring-2 ring-emerald-500/20 shadow-xl shadow-emerald-500/10",
		isRecommended: false,
		warrantyYears: "Пожизненная (5 лет клиника)",
		materialsHeadline: "Премиальные гидрофильные имплантаты, индивидуальный Ti-Base абатмент, цельнокерамическая пресс-керамика",
		materialsList: [
			"Премиальные имплантаты с ускоренной остеоинтеграцией",
			"Индивидуальный титано-циркониевый абатмент для естественного десневого края",
			"Высокоэстетичные цельнокерамические коронки и ультратонкие виниры",
			"Интраоральное цифровое 3D-сканирование без снятия слепков",
			"Расширенная гарантия производителя на имплантаты",
		],
		keyAdvantages: [
			"Бескомпромиссная надежность при минимальной толщине кости",
			"Естественная эстетика живого зуба со светопроницаемостью",
			"Индивидуальное сопровождение куратора лечения",
			"Максимальный налоговый вычет 13% со всей суммы без лимита (Код 02)",
		],
	},
};
