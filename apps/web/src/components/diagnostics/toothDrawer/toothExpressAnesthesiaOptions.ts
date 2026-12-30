export interface ToothExpressAnesthesiaOption {
	readonly id: string;
	readonly title: string;
	readonly subtitle: string;
	readonly tag: string;
	readonly badgeClass: string;
	readonly buildDiaryText: (toothNumber: number) => string;
}

export const TOOTH_EXPRESS_ANESTHESIA_OPTIONS: readonly ToothExpressAnesthesiaOption[] = [
	{
		id: "articaine_1_200k",
		title: "Артикаин 4% с эпинефрином 1:200 000 (1 карп.)",
		subtitle: "Инфильтрационная, щадящий режим, 1,7 мл, аспирация (-)",
		tag: "Терапия",
		badgeClass: "text-[var(--teal-text)] bg-[var(--teal-surface)] border-[var(--line)]",
		buildDiaryText: (tooth) =>
			`Анестезия зуба ${tooth}: инфильтрационная — артикаин 4% с эпинефрином 1:200 000, 1,7 мл (1 карпула). Аспирационная проба отрицательная. Обезболивание глубокое.`,
	},
	{
		id: "articaine_1_100k",
		title: "Артикаин 4% с эпинефрином 1:100 000 (1 карп.)",
		subtitle: "Инфильтрационная или проводниковая, 1,7 мл, аспирация (-)",
		tag: "Стандарт",
		badgeClass: "text-blue-500 bg-blue-500/10 border-blue-500/30",
		buildDiaryText: (tooth) =>
			`Анестезия зуба ${tooth}: инфильтрационная/проводниковая — артикаин 4% с эпинефрином 1:100 000, 1,7 мл (1 карпула). Аспирационная проба отрицательная. Обезболивание глубокое.`,
	},
	{
		id: "mepivacaine_plain",
		title: "Мепивакаин 3% без адреналина (1 карп.)",
		subtitle: "Без вазоконстриктора, 1,7 мл, аспирация (-)",
		tag: "Без адреналина",
		badgeClass: "text-amber-500 bg-amber-500/10 border-amber-500/30",
		buildDiaryText: (tooth) =>
			`Анестезия зуба ${tooth}: мепивакаин 3% без вазоконстриктора, 1,7 мл (1 карпула). Аспирационная проба отрицательная. Гемодинамика стабильна.`,
	},
	{
		id: "lidocaine_topical",
		title: "Лидокаин гель аппликационный",
		subtitle: "Поверхностное обезболивание десны, экспозиция 2 мин",
		tag: "Гель",
		badgeClass: "text-emerald-500 bg-emerald-500/10 border-emerald-500/30",
		buildDiaryText: (tooth) =>
			`Анестезия зуба ${tooth}: аппликационная анестезия переходной складки гелем с лидокаином, экспозиция 2 мин. Обезболивание места вкола иглы достигнуто.`,
	},
	{
		id: "none",
		title: "Без анестезии",
		subtitle: "Процедура без инъекции по показаниям",
		tag: "Без инъекции",
		badgeClass: "text-[var(--muted)] bg-[var(--paper-soft)] border-[var(--line)]",
		buildDiaryText: (tooth) =>
			`Зуб ${tooth}: лечение проведено без анестезии по показаниям.`,
	},
];
