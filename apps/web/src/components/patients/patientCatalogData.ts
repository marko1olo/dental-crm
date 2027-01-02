/**
 * patientCatalogData.ts — Единый канонический SSOT картотеки пациентов,
 * экспресс-регистрации за стойкой ресепшн и семейного баланса родственников.
 *
 * МАНДАТЫ:
 * - Мандат 8e (Автономия врача и администратора): экспресс-регистрация за 10 секунд (ФИО + телефон).
 *   Кнопка сохранения НИКОГДА не блокируется (disabled={false}). Паспорт, СНИЛС и полис — строго опциональны.
 * - Мандат 8n (Семейный баланс в 1 клик): родственники объединяются в семейный пул,
 *   оплата за ребенка или супруга списывается с семейного аванса без бюрократического ада.
 * - Мандат 8x (Живой клинический язык без канцелярита и приказов).
 * - Мандат 8ap (Анти-вранье: нормализованные копейки amountKopecks, ноль regex-скоринга).
 * - Мандат 8b (Sweet Spot: 250–320 строк).
 */

import { normalizePhone, formatPhoneDisplay as sharedFormatPhoneDisplay, formatKopecksToRub } from "@dental/shared";
export { formatKopecksToRub };

export type PatientCategory = "primary" | "regular" | "vip" | "debtor" | "blacklist";

export interface PatientCategoryMeta {
	readonly id: PatientCategory;
	readonly labelRu: string;
	readonly badgeClass: string;
	readonly descriptionRu: string;
}

export const PATIENT_CATEGORIES_CATALOG: Record<PatientCategory, PatientCategoryMeta> = {
	primary: {
		id: "primary",
		labelRu: "Первичный",
		badgeClass: "badge-primary-patient",
		descriptionRu: "Пациент на этапе первичного обследования и составления плана",
	},
	regular: {
		id: "regular",
		labelRu: "Постоянный",
		badgeClass: "badge-regular-patient",
		descriptionRu: "Постоянный пациент клиники на плановом санационном обслуживании",
	},
	vip: {
		id: "vip",
		labelRu: "VIP",
		badgeClass: "badge-vip-patient",
		descriptionRu: "Пациент с приоритетным бронированием и повышенным сервисом",
	},
	debtor: {
		id: "debtor",
		labelRu: "Должник",
		badgeClass: "badge-debtor-patient",
		descriptionRu: "Имеется непогашенная задолженность за завершенные этапы лечения",
	},
	blacklist: {
		id: "blacklist",
		labelRu: "В стоп-листе",
		badgeClass: "badge-blacklist-patient",
		descriptionRu: "Систематические срывы приёмов или деструктивное поведение",
	},
};

export type FamilyRole = "mother" | "father" | "child" | "spouse" | "other";

export const FAMILY_ROLE_LABELS: Record<FamilyRole, string> = {
	mother: "Мать",
	father: "Отец",
	child: "Ребёнок",
	spouse: "Супруг / Супруга",
	other: "Родственник / Опекун",
};

export interface FamilyMember {
	readonly id: string;
	readonly patientId: string;
	readonly fullName: string;
	readonly phone: string;
	readonly role: FamilyRole;
	balanceKopecks: number;
	readonly canUseFamilyBalance: boolean;
}

export interface PatientFamilyGroup {
	readonly familyId: string;
	readonly familyName: string;
	members: FamilyMember[];
	familyBalanceKopecks: number;
}

export interface PatientCatalogItem {
	readonly id: string;
	fullName: string;
	phone: string;
	birthDate?: string;
	gender?: "male" | "female" | "unspecified";
	category: PatientCategory;
	balanceKopecks: number;
	familyId?: string;
	familyRole?: FamilyRole;
	allergies: string[];
	isSomaticNorm: boolean;
	lastVisitDate?: string;
	nextAppointmentDate?: string;
	notes?: string;
	doctorName?: string;

	// Опциональные бюрократические реквизиты (заполняются после приёма или по желанию)
	passport?: {
		series?: string;
		number?: string;
		issuedBy?: string;
		issueDate?: string;
	};
	snils?: string;
	omsPolicy?: string;
	dmsPolicy?: string;
	address?: string;
}

/**
 * Нормализация номера телефона к цифрам E.164 (без ведущего `+`).
 * Для национальных номеров без `+` требует явный `defaultCountryCode`
 * (без молчаливого приведения неоднозначных цифр к `+7`).
 * Делегирует в канонический SSOT @dental/shared.
 */
export function normalizePhoneNumber(
	raw: string | null | undefined,
	defaultCountryCode?: string | null,
): string {
	const norm = normalizePhone(raw, defaultCountryCode);
	return norm ? norm.replace(/^\+/, "") : "";
}

/**
 * Человекочитаемое форматирование телефона для отображения в интерфейсе.
 */
export function formatPhoneDisplay(raw: string | null | undefined): string {
	return sharedFormatPhoneDisplay(raw).replace(/\s{2,}/g, " ");
}


/**
 * Расчет суммарного семейного баланса родственников.
 */
export function calculateFamilyBalanceKopecks(members: readonly FamilyMember[]): number {
	return members.reduce((sum, member) => sum + member.balanceKopecks, 0);
}

/**
 * Списание с семейного баланса родственника в 1 клик (Мандат 8n).
 */
export function transferFamilyBalance(params: {
	fromMemberId: string;
	toMemberId: string;
	amountKopecks: number;
	members: readonly FamilyMember[];
}): { success: boolean; message: string; updatedMembers: FamilyMember[] } {
	const { fromMemberId, toMemberId, amountKopecks, members } = params;

	if (amountKopecks <= 0) {
		return { success: false, message: "Сумма для списания должна быть больше 0", updatedMembers: [...members] };
	}

	const payer = members.find((m) => m.id === fromMemberId || m.patientId === fromMemberId);
	const target = members.find((m) => m.id === toMemberId || m.patientId === toMemberId);

	if (!payer || !target) {
		return { success: false, message: "Участники семейной группы не найдены", updatedMembers: [...members] };
	}

	if (!payer.canUseFamilyBalance) {
		return {
			success: false,
			message: `Пациент ${payer.fullName} не имеет разрешения на семейные списания`,
			updatedMembers: [...members],
		};
	}

	const updated = members.map((m) => {
		if (m.id === payer.id) {
			return { ...m, balanceKopecks: m.balanceKopecks - amountKopecks };
		}
		if (m.id === target.id) {
			return { ...m, balanceKopecks: m.balanceKopecks + amountKopecks };
		}
		return m;
	});

	return {
		success: true,
		message: `Оплата ${formatKopecksToRub(amountKopecks)} списана с баланса: ${payer.fullName}`,
		updatedMembers: updated,
	};
}

/**
 * Поиск дубликатов пациентов по телефону и/или фамилии.
 */
export function findPatientDuplicates(
	patients: readonly PatientCatalogItem[],
	query: { phone?: string; fullName?: string },
	defaultCountryCode?: string | null,
): PatientCatalogItem[] {
	const targetNormPhone = normalizePhoneNumber(query.phone, defaultCountryCode);
	const targetName = query.fullName?.trim().toLowerCase() || "";

	if (!targetNormPhone && !targetName) return [];

	return patients.filter((p) => {
		const matchPhone =
			targetNormPhone && normalizePhoneNumber(p.phone, defaultCountryCode) === targetNormPhone;
		const matchName = targetName && p.fullName.trim().toLowerCase() === targetName;
		return matchPhone || matchName;
	});
}

/**
 * Валидация экспресс-регистрации по Мандату 8e.
 * Требуются ТОЛЬКО ФИО и Телефон. Паспорт и СНИЛС не требуются!
 */
export function validateExpressPatientRegistration(
	draft: {
		fullName: string;
		phone: string;
	},
	defaultCountryCode?: string | null,
): { isValid: boolean; errorField?: "fullName" | "phone"; guidanceMessage?: string } {
	const trimmedName = draft.fullName?.trim() || "";
	if (trimmedName.length < 2) {
		return {
			isValid: false,
			errorField: "fullName",
			guidanceMessage: "Укажите фамилию и имя пациента (не менее 2 символов)",
		};
	}

	const normPhone = normalizePhoneNumber(draft.phone, defaultCountryCode);
	if (normPhone.length < 10) {
		return {
			isValid: false,
			errorField: "phone",
			guidanceMessage: "Укажите корректный номер телефона (не менее 10 цифр)",
		};
	}

	return { isValid: true };
}

/**
 * Демо-каталог вынесен в демо-слой (R7 6Г, п.8-9): хардкод-пациенты больше
 * не живут в прод-модуле картотеки. Реэкспорт сохранён для обратной
 * совместимости потребителей и тестов.
 */
export { DEMO_PATIENT_CATALOG, DEMO_FAMILY_GROUPS } from "../../utils/demo/demoPatientCatalog.js";

