import type { PatientThreeTierTreatmentPlan } from "../patientCabinetEngine";

export const ALEXEY_THREE_TIER_PLAN: PatientThreeTierTreatmentPlan = {
	selectedTier: "standard",
	tiers: [
		{
			tierId: "basic",
			tierNameRu: "Базовый (Эконом)",
			subtitleRu: "Восстановление жевательной функции металлокерамикой",
			totalCostRub: 195000,
			warrantyMonths: 12,
			durationWeeks: 4,
			benefits: ["Функциональное восстановление жевания", "Доступная стоимость", "Гарантия 1 год"],
			stages: [
				{ id: "st-e1", orderIndex: 1, titleRu: "Санация и гигиена", categoryRu: "Гигиена", teethFdi: ["1.1-4.8"], costRub: 15000, status: "completed", procedures: ["Ультразвуковая чистка", "Бережное удаление налёта"] },
				{ id: "st-e2", orderIndex: 2, titleRu: "Имплантация", categoryRu: "Хирургия", teethFdi: ["1.6", "2.6"], costRub: 90000, status: "completed", procedures: ["Установка имплантатов"] },
				{ id: "st-e3", orderIndex: 3, titleRu: "Металлокерамические коронки", categoryRu: "Ортопедия", teethFdi: ["1.6", "2.6"], costRub: 90000, status: "planned", procedures: ["Металлокерамические коронки"] },
			],
		},
		{
			tierId: "standard",
			tierNameRu: "Оптимальный (Стандарт)",
			subtitleRu: "Имплантация, коронки из диоксида циркония и керамические виниры",
			totalCostRub: 340000,
			warrantyMonths: 24,
			durationWeeks: 6,
			isRecommended: true,
			benefits: ["Надёжные титановые имплантаты", "Коронки из диоксида циркония", "Керамические виниры", "Гарантия 2 года"],
			stages: [
				{ id: "st-s1", orderIndex: 1, titleRu: "Гигиена и лечение кариеса", categoryRu: "Гигиена", teethFdi: ["1.1-4.8", "1.4"], costRub: 16000, status: "completed", procedures: ["Профессиональная чистка", "Лечение кариеса зуба 1.4"] },
				{ id: "st-s2", orderIndex: 2, titleRu: "Навигационная имплантация", categoryRu: "Хирургия", teethFdi: ["1.6", "2.6"], costRub: 110000, status: "completed", procedures: ["Имплантация зуба 1.6", "Имплантация зуба 2.6"] },
				{ id: "st-s3", orderIndex: 3, titleRu: "Лечение каналов под микроскопом", categoryRu: "Терапия", teethFdi: ["3.6"], costRub: 28000, status: "completed", procedures: ["Лечение каналов под микроскопом"] },
				{ id: "st-s4", orderIndex: 4, titleRu: "Виниры и коронка зуба 1.6", categoryRu: "Ортопедия", teethFdi: ["1.1-2.2", "1.6"], costRub: 89000, status: "completed", procedures: ["4 керамических винира", "Циркониевая коронка зуба 1.6"] },
				{ id: "st-s5", orderIndex: 5, titleRu: "Постоянное протезирование импланта 2.6", categoryRu: "Ортопедия", teethFdi: ["2.6"], costRub: 35000, status: "in_progress", procedures: ["Индивидуальный титановый абатмент", "Циркониевая коронка"] },
			],
		},
		{
			tierId: "premium",
			tierNameRu: "Премиум (Всё включено)",
			subtitleRu: "Премиальные имплантаты, ультратонкие виниры и персональное сопровождение",
			totalCostRub: 580000,
			warrantyMonths: 60,
			durationWeeks: 8,
			benefits: ["Премиальные швейцарские имплантаты", "Ультратонкая ручная керамика", "Персональный врач-куратор", "Расширенная гарантия 5 лет"],
			stages: [
				{ id: "st-p1", orderIndex: 1, titleRu: "Цифровое моделирование улыбки и гигиена", categoryRu: "Диагностика", teethFdi: ["1.1-4.8"], costRub: 40000, status: "completed", procedures: ["3D-моделирование", "Профессиональная гигиена"] },
				{ id: "st-p2", orderIndex: 2, titleRu: "Навигационная имплантация премиум-класса", categoryRu: "Хирургия", teethFdi: ["1.6", "2.6"], costRub: 240000, status: "completed", procedures: ["Установка имплантатов", "Хирургический 3D-шаблон"] },
				{ id: "st-p3", orderIndex: 3, titleRu: "Полная керамическая реабилитация", categoryRu: "Ортопедия", teethFdi: ["1.1-2.2", "1.6", "2.6"], costRub: 300000, status: "in_progress", procedures: ["Ультратонкие виниры", "Коронки из диоксида циркония"] },
			],
		},
	],
};
