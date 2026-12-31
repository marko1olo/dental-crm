import type { RadiationSafetyZone, RadiationZoneDefinition } from "./types.js";

export const RADIATION_SAFETY_LIMITS_MSV = {
	ANNUAL_PREVENTIVE_LIMIT_MSV: 1.0,
	WARNING_THRESHOLD_MSV: 0.5,
	CRITICAL_EXCEEDED_THRESHOLD_MSV: 1.0,
	MAX_SINGLE_SCREENING_DOSE_MSV: 0.1,
	RECOMMENDED_CBCT_INTERVAL_DAYS: 90,
} as const;

export const RADIATION_ZONE_DEFINITIONS: Record<
	RadiationSafetyZone,
	RadiationZoneDefinition
> = {
	green: {
		zone: "green",
		minMsv: 0,
		maxMsv: 0.5,
		labelRu: "Зелёная зона (< 0,5 мЗв/год)",
		statusBadgeRu: "Безопасный уровень (Оптимум)",
		descriptionRu:
			"Суммарная лучевая нагрузка находится в пределах оптимальных фоновых нормативных значений.",
		recommendationRu:
			"Ограничений на проведение плановых исследований нет. Соблюдать стандартный принцип ALARA.",
		badgeClass:
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		borderClass: "border-[var(--ok-border)]",
		textClass: "text-[var(--ok-fg)]",
		bgClass: "bg-[var(--ok-bg)]",
	},
	yellow: {
		zone: "yellow",
		minMsv: 0.5,
		maxMsv: 1.0,
		labelRu: "Желтая зона (0.5 – 1.0 мЗв/год)",
		statusBadgeRu: "Умеренная нагрузка (Внимание)",
		descriptionRu:
			"Накопленная лучевая нагрузка достигла 50–99% годового профилактического предела.",
		recommendationRu:
			"Рекомендуется оптимизация рентген-назначений: отдавать приоритет прицельной радиовизиографии с коллимацией.",
		badgeClass:
			"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		borderClass: "border-[var(--warn-border)]",
		textClass: "text-[var(--warn-fg)]",
		bgClass: "bg-[var(--warn-bg)]",
	},
	red: {
		zone: "red",
		minMsv: 1.0,
		maxMsv: Number.POSITIVE_INFINITY,
		labelRu: "Красная зона (≥ 1.0 мЗв/год)",
		statusBadgeRu: "Превышение лимита (Обоснование врача)",
		descriptionRu:
			"Достигнут или превышен рекомендуемый годовой диагностический лимит (1.0 мЗв, НРБ-99/2009).",
		recommendationRu:
			"Все последующие исследования проводятся по обоснованным клиническим показаниям с записью в карте.",
		badgeClass:
			"bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
		borderClass: "border-[var(--bad-line)]",
		textClass: "text-[var(--bad-fg)]",
		bgClass: "bg-[var(--bad-bg)]",
	},
};
