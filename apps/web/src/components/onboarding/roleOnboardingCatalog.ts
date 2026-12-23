/**
 * apps/web/src/components/onboarding/roleOnboardingCatalog.ts
 *
 * Единый SSOT ролевых треков онбординга DENTE CRM (Wave W81, 08T §2).
 * - Ровно 3–4 шага на каждую ключевую роль (0 перегруза, 0 чужих модулей).
 * - В solo_doctor — ноль упоминаний координаторов, зарплат, ассистентов и сетей.
 * - Каждый шаг написан по стандарту dente-editorial-copy (заголовок до 5 слов + 1–2 предложения пользы).
 * - Каждый шаг связан с валидным targetView (navigateClinicHash) и существующей статьёй Базы знаний (articleId).
 */

import type { AppView } from "../../utils/routeUtils";
import type { KnowledgeArticleId } from "../help/knowledgeArticlesData";

export type CanonicalOnboardingRoleKey =
	| "solo_doctor"
	| "doctor"
	| "admin"
	| "assistant"
	| "owner";

export interface RoleOnboardingStep {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly targetView: AppView;
	readonly targetSubTab?: string | undefined;
	readonly articleId: KnowledgeArticleId;
}

export interface RoleOnboardingTrack {
	readonly key: CanonicalOnboardingRoleKey;
	readonly roleLabel: string;
	readonly headline: string;
	readonly steps: readonly RoleOnboardingStep[];
}

export const ROLE_ONBOARDING_TRACKS: Readonly<
	Record<CanonicalOnboardingRoleKey, RoleOnboardingTrack>
> = {
	solo_doctor: {
		key: "solo_doctor",
		roleLabel: "Соло-врач",
		headline: "С чего начать в частном кабинете",
		steps: [
			{
				id: "solo_schedule",
				title: "Настройте график работы",
				description: "Укажите рабочие часы и длительность приёма, чтобы сразу открывать запись.",
				targetView: "schedule",
				articleId: "schedule",
			},
			{
				id: "solo_first_patient",
				title: "Запишите первого пациента",
				description: "Добавьте запись в свободное окно и откройте карту приёма без лишних полей.",
				targetView: "patients",
				articleId: "medical_record",
			},
			{
				id: "solo_formula_plan",
				title: "Заполните формулу и план",
				description: "Отметьте состояние зубов группой и соберите понятную смету для пациента.",
				targetView: "visit",
				articleId: "odontogram_plans",
			},
			{
				id: "solo_cashbox_print",
				title: "Проведите оплату и печать",
				description: "Примите оплату наличными, картой или СБП и распечатайте нужные документы.",
				targetView: "finance",
				articleId: "cashbox",
			},
		],
	},
	doctor: {
		key: "doctor",
		roleLabel: "Врач клиники",
		headline: "С чего начать смену врача",
		steps: [
			{
				id: "doctor_shift",
				title: "Откройте свою смену",
				description: "Посмотрите записи на сегодня, ближайших пациентов и открытые задачи.",
				targetView: "schedule",
				articleId: "schedule",
			},
			{
				id: "doctor_emr",
				title: "Ведите приём без рутины",
				description: "Включите норму по умолчанию и надиктуйте дневник голосом у кресла.",
				targetView: "visit",
				articleId: "medical_record",
			},
			{
				id: "doctor_plan",
				title: "Соберите план лечения",
				description: "Сравните три варианта сметы по этапам и покажите пациенту на экране или бумаге.",
				targetView: "visit",
				articleId: "odontogram_plans",
			},
			{
				id: "doctor_imaging",
				title: "Работайте со снимками и КЛКТ",
				description: "Откройте снимок зуба или панораму, сделайте замеры и отправьте пациента в кассу.",
				targetView: "imaging",
				articleId: "imaging_cbct",
			},
		],
	},
	admin: {
		key: "admin",
		roleLabel: "Администратор",
		headline: "С чего начать смену на стойке",
		steps: [
			{
				id: "admin_booking",
				title: "Запишите и подтвердите визит",
				description: "Найдите свободное окно врача в расписании и отправьте пациенту напоминание.",
				targetView: "schedule",
				articleId: "schedule",
			},
			{
				id: "admin_card_docs",
				title: "Оформите карту и согласия",
				description: "Заполните контакты пациента и распечатайте договор с согласием на лечение.",
				targetView: "documents",
				articleId: "medical_record",
			},
			{
				id: "admin_cashbox",
				title: "Примите оплату в кассе",
				description: "Проведите оплату наличными, картой, СБП или депозитом и при необходимости оформите возврат.",
				targetView: "finance",
				articleId: "cashbox",
			},
			{
				id: "admin_close_shift",
				title: "Закройте смену за минуту",
				description: "Сверьте итог по наличным и безналу в конце дня и сохраните кассовый отчёт.",
				targetView: "finance",
				articleId: "cashbox",
			},
		],
	},
	assistant: {
		key: "assistant",
		roleLabel: "Ассистент и старшая медсестра",
		headline: "С чего начать подготовку кабинета",
		steps: [
			{
				id: "assistant_chair_schedule",
				title: "Проверьте расписание кресла",
				description: "Посмотрите список процедур на смену, чтобы подготовить инструменты и материалы заранее.",
				targetView: "schedule",
				articleId: "schedule",
			},
			{
				id: "assistant_autoclave",
				title: "Проведите цикл автоклава пакетом",
				description: "Отметьте всю партию инструментов одной записью в журнале автоклавирования.",
				targetView: "scanner",
				articleId: "warehouse_sanpin",
			},
			{
				id: "assistant_inventory",
				title: "Проверьте остатки расходников",
				description: "Посмотрите материалы с низким остатком и внесите приход по свежей накладной.",
				targetView: "inventory",
				articleId: "warehouse_sanpin",
			},
		],
	},
	owner: {
		key: "owner",
		roleLabel: "Руководитель и главврач",
		headline: "С чего начать запуск клиники",
		steps: [
			{
				id: "owner_pricelist_team",
				title: "Загрузите прайс и команду",
				description: "Добавьте врачей, кабинеты и актуальные цены услуг. После этого можно сразу записывать пациентов.",
				targetView: "settings",
				targetSubTab: "pricelist",
				articleId: "quick_start",
			},
			{
				id: "owner_analytics",
				title: "Контролируйте выручку и загрузку",
				description: "Смотрите живую сводку по креслам, среднему чеку и возвратам на одном экране.",
				targetView: "analytics",
				articleId: "analytics_payroll",
			},
			{
				id: "owner_payroll",
				title: "Настройте расчёт зарплат",
				description: "Задайте проценты врачей, вычеты за лабораторию и правила учёта авансов.",
				targetView: "analytics",
				articleId: "analytics_payroll",
			},
			{
				id: "owner_lan_backup",
				title: "Настройте сеть и бэкапы",
				description: "Подключите второй компьютер по Wi-Fi и проверьте расписание резервных копий.",
				targetView: "settings",
				targetSubTab: "clinic",
				articleId: "lan_backup",
			},
		],
	},
};

export function resolveOnboardingRoleKey(
	role: string | null | undefined,
	clinicMode?: string | null | undefined,
): CanonicalOnboardingRoleKey {
	const normalizedRole = role?.trim().toLowerCase() ?? "doctor";
	const normalizedMode = clinicMode?.trim().toLowerCase() ?? "";

	if (normalizedRole === "solo_doctor") {
		return "solo_doctor";
	}
	if (
		(normalizedMode === "solo_doctor" || normalizedMode === "one_chair") &&
		(normalizedRole === "doctor" || normalizedRole === "owner")
	) {
		return "solo_doctor";
	}
	if (
		normalizedRole === "owner" ||
		normalizedRole === "head_doctor" ||
		normalizedRole === "chief_doctor" ||
		normalizedRole === "manager" ||
		normalizedRole === "system_admin"
	) {
		return "owner";
	}
	if (
		normalizedRole === "registrar" ||
		normalizedRole === "admin" ||
		normalizedRole === "administrator" ||
		normalizedRole === "senior_admin" ||
		normalizedRole === "call_center" ||
		normalizedRole === "call_center_operator" ||
		normalizedRole === "curator"
	) {
		return "admin";
	}
	if (normalizedRole === "assistant" || normalizedRole === "senior_nurse") {
		return "assistant";
	}
	return "doctor";
}

export function getRoleOnboardingTrack(
	role: string | null | undefined,
	clinicMode?: string | null | undefined,
): RoleOnboardingTrack {
	return ROLE_ONBOARDING_TRACKS[resolveOnboardingRoleKey(role, clinicMode)];
}

export function buildOnboardingStepTargetHash(step: RoleOnboardingStep): string {
	return step.targetView === "settings" && step.targetSubTab
		? `#settings/${step.targetSubTab}`
		: `#${step.targetView}`;
}
