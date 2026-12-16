/**
 * demoPatientCatalog.ts
 *
 * Демо-слой: канонический демо-каталог пациентов клиники (Showcase SSOT)
 * и семейные пулы витрины. Живёт ВНЕ прод-модулей: прод-код обращается
 * к нему только когда isDemoShowcaseMode() === true (явный флаг).
 *
 * Перенесено из patientCatalogData.ts (R7 6Г, п.8-9): хардкод-пациенты
 * больше не живут в прод-модуле картотеки.
 */

import type { PatientCatalogItem, PatientFamilyGroup } from "../../components/patients/patientCatalogData.js";

/**
 * Канонический демо-каталог пациентов клиники (Showcase SSOT).
 */
export const DEMO_PATIENT_CATALOG: PatientCatalogItem[] = [
	{
		id: "pat-001",
		fullName: "Иванова Елена Николаевна",
		phone: "+7 (916) 123-45-67",
		birthDate: "1985-04-12",
		gender: "female",
		category: "regular",
		balanceKopecks: 1540000, // 15 400 руб аванс
		familyId: "fam-001",
		familyRole: "mother",
		allergies: [],
		isSomaticNorm: true,
		lastVisitDate: "24.10.2026",
		nextAppointmentDate: "02.11.2026 14:00",
		notes: "Плановое ортопедическое протезирование",
		doctorName: "Д-р Смирнов А.В.",
	},
	{
		id: "pat-002",
		fullName: "Иванов Артем Алексеевич",
		phone: "+7 (916) 123-45-67",
		birthDate: "2016-09-05",
		gender: "male",
		category: "regular",
		balanceKopecks: -320000, // -3 200 руб задолженность за прием
		familyId: "fam-001",
		familyRole: "child",
		allergies: ["Пенициллин"],
		isSomaticNorm: false,
		lastVisitDate: "28.10.2026",
		notes: "Детский приём, герметизация фиссур 16, 26",
		doctorName: "Д-р Кузнецова Е.П.",
	},
	{
		id: "pat-003",
		fullName: "Смирнов Виктор Михайлович",
		phone: "+7 (926) 789-01-23",
		birthDate: "1978-11-20",
		gender: "male",
		category: "vip",
		balanceKopecks: 4500000, // 45 000 руб
		familyId: "fam-002",
		familyRole: "father",
		allergies: [],
		isSomaticNorm: true,
		lastVisitDate: "15.10.2026",
		nextAppointmentDate: "05.11.2026 11:30",
		notes: "Имплантация Nobel Biocare 36, 37",
		doctorName: "Д-р Белов К.И.",
	},
	{
		id: "pat-004",
		fullName: "Ковалева Анна Сергеевна",
		phone: "+7 (903) 456-78-90",
		birthDate: "1994-02-17",
		gender: "female",
		category: "primary",
		balanceKopecks: 0,
		allergies: ["Лидокаин"],
		isSomaticNorm: false,
		notes: "Первичная консультация ортодонта",
		doctorName: "Д-р Орлова М.А.",
	},
];

/**
 * Семейные пулы клиники.
 */
export const DEMO_FAMILY_GROUPS: PatientFamilyGroup[] = [
	{
		familyId: "fam-001",
		familyName: "Семья Ивановых",
		familyBalanceKopecks: 1220000, // 15 400 - 3 200 = 12 200 руб
		members: [
			{
				id: "fm-001",
				patientId: "pat-001",
				fullName: "Иванова Елена Николаевна",
				phone: "+7 (916) 123-45-67",
				role: "mother",
				balanceKopecks: 1540000,
				canUseFamilyBalance: true,
			},
			{
				id: "fm-002",
				patientId: "pat-002",
				fullName: "Иванов Артем Алексеевич",
				phone: "+7 (916) 123-45-67",
				role: "child",
				balanceKopecks: -320000,
				canUseFamilyBalance: true,
			},
		],
	},
];
