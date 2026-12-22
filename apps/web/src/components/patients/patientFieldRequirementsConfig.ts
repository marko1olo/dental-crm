/**
 * patientFieldRequirementsConfig.ts — Single Source of Truth (SSOT) для валидации и требований к полям карты пациента.
 *
 * СНИЛС обязателен для электронной медкарты и Госуслуг (для оформления вычета и передачи данных).
 * МАНДАТЫ 8e (АВТОНОМИЯ ВРАЧА/РЕГИСТРАТОРА) & 8n (СУВЕРЕНИТЕТ СОЛО-ПРАКТИКИ):
 * - Быстрый интейк в 1 клик: создание пациента требует СТРОГО Имя и Телефон.
 * - Паспортные данные, адрес регистрации, СНИЛС и полис ОМС/ДМС — 100% опциональны
 *   и НИКОГДА не блокируют регистрацию, сохранение карты или запись в расписание.
 * - При отсутствии опциональных полей система формирует мягкое консультативное сообщение,
 *   а валидация возвращает isValid = true.
 */

import {
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	evaluatePatientFieldRequirements,
	PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY,
	type PatientFieldRequirements,
	patientFieldRequirementsSchema,
	validateStaffSnils,
} from "@dental/shared";
import {
	fetchPatientFieldRequirementsApi,
	updatePatientFieldRequirementsApi,
} from "../../services/patientsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";

export {
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY,
	type PatientFieldRequirements,
	patientFieldRequirementsSchema,
};

// ─── 1. ТИПЫ ─────────────────────────────────────────────────────────────────

export interface AdvertisingSourceOption {
	readonly key: string;
	readonly label: string;
	readonly category: string;
	readonly isOnlineSelfBooking: boolean;
	readonly description?: string;
}

export interface PatientDraftValidationInput {
	fullName: string;
	phone?: string | null | undefined;
	advertisingSource?: string | null | undefined;
	snils?: string | null | undefined;
	birthDate?: string | null | undefined;
	identityDocument?: string | null | undefined;
	isAnonymous?: boolean | null | undefined;
	isEmergencyOrPrimary?: boolean | null | undefined;
}

export interface PatientDraftValidationResult {
	isValid: boolean;
	errors: Record<string, string>;
	missingRequiredLabels: string[];
	guidanceMessage: string | null;
}

// ─── 2. КАТАЛОГ РЕКЛАМНЫХ ИСТОЧНИКОВ ─────────────────────────────────────────

export const DENTAL_ADVERTISING_SOURCES: readonly AdvertisingSourceOption[] = [
	{
		key: "website_online",
		label: "Официальный сайт клиники (Онлайн-запись)",
		category: "Онлайн-самозапись",
		isOnlineSelfBooking: true,
		description: "Прямая запись через виджет на лендинге или сайте",
	},
	{
		key: "yandex_maps",
		label: "Яндекс Карты (Кнопка «Записаться»)",
		category: "Гео-сервисы",
		isOnlineSelfBooking: true,
		description: "Виджет записи в гео-карточке Яндекс Бизнес",
	},
	{
		key: "gis_2",
		label: "2ГИС (Профиль клиники / Запись)",
		category: "Гео-сервисы",
		isOnlineSelfBooking: true,
		description: "Запись из справочника 2ГИС",
	},
	{
		key: "prodoctorov",
		label: "ПроДокторов / СберЗдоровье",
		category: "Мед-агрегаторы",
		isOnlineSelfBooking: true,
		description: "Запись через каталог врачей и агрегатор отзывов",
	},
	{
		key: "tg_bot",
		label: "Telegram-бот / Mini App",
		category: "Мессенджеры",
		isOnlineSelfBooking: true,
		description: "Автоматическая запись через бота в Telegram",
	},
	{
		key: "wa_bot",
		label: "WhatsApp-чатбот / WABA",
		category: "Мессенджеры",
		isOnlineSelfBooking: true,
		description: "Запись в диалоге через WhatsApp Business",
	},
	{
		key: "phone_call_admin",
		label: "Входящий телефонный звонок (Администратор)",
		category: "Телефония АТС",
		isOnlineSelfBooking: false,
		description: "Звонок в регистратуру, оформленный администратором",
	},
	{
		key: "recommendation",
		label: "Рекомендация родственников / друзей",
		category: "Сарафанное радио",
		isOnlineSelfBooking: false,
		description: "Пациент пришёл по совету знакомых",
	},
	{
		key: "walk_in",
		label: "Вывеска / Проходил мимо",
		category: "Офлайн-трафик",
		isOnlineSelfBooking: false,
		description: "Ориентация по фасадной вывеске и наружной рекламе",
	},
	{
		key: "social_media",
		label: "Социальные сети (ВКонтакте / Таргет)",
		category: "Таргетированная реклама",
		isOnlineSelfBooking: false,
		description: "Переход из таргетированной рекламы в соцсетях",
	},
	{
		key: "doctor_referral",
		label: "Направление от внешнего врача-коллеги",
		category: "Партнерская сеть",
		isOnlineSelfBooking: false,
		description: "Направление на КТ/имплантацию от смежного специалиста",
	},
	{
		key: "corporate",
		label: "Корпоративная программа / ДМС",
		category: "Корпоратив",
		isOnlineSelfBooking: false,
		description: "Прикрепление по страховому полису ДМС или договору предприятия",
	},
	{
		key: "other",
		label: "Другой источник",
		category: "Прочее",
		isOnlineSelfBooking: false,
		description: "Прочие каналы информации",
	},
];

// ─── 3. ХРАНИЛИЩЕ НАСТРОЕК КЛИНИКИ ───────────────────────────────────────────

export function loadPatientFieldRequirements(): PatientFieldRequirements {
	try {
		const raw = safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			const validated = patientFieldRequirementsSchema.safeParse(parsed);
			if (validated.success) return validated.data;
		}
	} catch (err) {
		clientLogger.warn("[patientFieldRequirementsConfig] Failed to load requirements from storage:", err);
	}
	return { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS };
}

export function savePatientFieldRequirements(requirements: PatientFieldRequirements): void {
	const validated = patientFieldRequirementsSchema.parse(requirements);
	safeLocalStorageSetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY, JSON.stringify(validated));
}

export async function fetchPatientFieldRequirementsFromServer(
	requestHeaders?: HeadersInit,
): Promise<PatientFieldRequirements> {
	try {
		const validated = await fetchPatientFieldRequirementsApi({
			headers: requestHeaders,
		});
		if (validated) {
			savePatientFieldRequirements(validated);
			return validated;
		}
	} catch (err) {
		clientLogger.warn("[patientFieldRequirementsConfig] Failed to fetch requirements from server:", err);
	}
	return loadPatientFieldRequirements();
}

export async function syncPatientFieldRequirementsToServer(
	requirements: PatientFieldRequirements,
	requestHeaders?: HeadersInit,
): Promise<PatientFieldRequirements> {
	savePatientFieldRequirements(requirements);
	try {
		const validated = await updatePatientFieldRequirementsApi(requirements, {
			headers: requestHeaders,
		});
		if (validated) {
			savePatientFieldRequirements(validated);
			return validated;
		}
	} catch (err) {
		clientLogger.warn("[patientFieldRequirementsConfig] Failed to sync requirements to server:", err);
	}
	return requirements;
}

/**
 * СЕРВЕР-ПЕРВОЕ сохранение (R34 FR-6): сервер — источник правды, localStorage —
 * только зеркало. При ошибке сервера throw: локальный кэш НЕ засоряется
 * расходящимся значением, а вызывающий код обязан показать оператору честную
 * ошибку вместо молчаливого «сохранилось локально».
 */
export async function persistPatientFieldRequirementsServerFirst(
	requirements: PatientFieldRequirements,
	requestHeaders?: HeadersInit,
): Promise<PatientFieldRequirements> {
	const validated = await updatePatientFieldRequirementsApi(requirements, {
		headers: requestHeaders,
	});
	const persisted = validated ?? requirements;
	savePatientFieldRequirements(persisted);
	return persisted;
}

// ─── 4. НЕБЛОКИРУЮЩАЯ ВАЛИДАЦИЯ ДЛЯ БЫСТРОГО ИНТЕЙКА (МАНДАТ 8e, 8n) ──────────

export function validatePatientDraftWithRequirements(
	draft: PatientDraftValidationInput,
	requirements: PatientFieldRequirements = DEFAULT_PATIENT_FIELD_REQUIREMENTS,
): PatientDraftValidationResult {
	const errors: Record<string, string> = {};
	const missingRequiredLabels: string[] = [];

	// 1. ФИО: обязательно только при отсутствии флага острой боли / экстренного приёма
	const nameTrimmed = (draft.fullName || "").trim();
	if (!nameTrimmed && !draft.isEmergencyOrPrimary) {
		errors.fullName = "Укажите ФИО пациента";
		missingRequiredLabels.push("ФИО");
	}

	// 2. Телефон: проверка формата и обязательности
	const phoneRaw = (draft.phone || "").trim();
	const phoneDigits = phoneRaw.replace(/\D/g, "");
	if (requirements.requirePhone && !draft.isAnonymous) {
		if (!phoneRaw) {
			errors.phone = "Телефон обязателен для регистрации карты";
			missingRequiredLabels.push("Телефон");
		} else if (phoneDigits.length < 10) {
			if (!(draft.isEmergencyOrPrimary && phoneDigits.length >= 5)) {
				errors.phone = "Номер телефона слишком короткий (минимум 10 цифр)";
				missingRequiredLabels.push("Корректный телефон");
			}
		}
	} else if (phoneRaw && phoneDigits.length > 0 && phoneDigits.length < 5) {
		errors.phone = "Номер телефона слишком короткий. Исправьте или очистите поле.";
	}

	// 3. Рекламный источник: обязателен при включённом тумблере (R34 FR-2: код приведён к подписи UI)
	const sourceTrimmed = (draft.advertisingSource || "").trim();
	if (requirements.requireAdvertisingSource && !draft.isEmergencyOrPrimary && !sourceTrimmed) {
		missingRequiredLabels.push("Рекламный источник");
	}

	// 4. СНИЛС: формат проверяется при введённом значении; пустота при включённом
	// тумблере — блокирующая ошибка (R34 FR-2: код приведён к подписи UI)
	const snilsRaw = (draft.snils || "").trim();
	if (snilsRaw) {
		const snilsVal = validateStaffSnils(snilsRaw);
		if (!snilsVal.isValid) {
			errors.snils = snilsVal.error || "Некорректный СНИЛС (ошибка контрольной суммы)";
			missingRequiredLabels.push("СНИЛС (контрольная сумма)");
		}
	} else if (requirements.requireSnils && !draft.isAnonymous && !draft.isEmergencyOrPrimary) {
		errors.snils = "СНИЛС обязателен по настройкам клиники";
		missingRequiredLabels.push("СНИЛС");
	}

	// 5. Дата рождения: обязательна при включённом тумблере (R34 FR-2)
	const birthDateTrimmed = (draft.birthDate || "").trim();
	if (requirements.requireBirthDate && !draft.isEmergencyOrPrimary && !birthDateTrimmed) {
		errors.birthDate = "Дата рождения обязательна по настройкам клиники";
		missingRequiredLabels.push("Дата рождения");
	}

	// 6. Паспорт РФ: обязателен при включённом тумблере (R34 FR-2)
	const docTrimmed = (draft.identityDocument || "").trim();
	if (requirements.requireIdentityDocument && !draft.isAnonymous && !draft.isEmergencyOrPrimary && !docTrimmed) {
		errors.identityDocument = "Паспортные данные обязательны по настройкам клиники";
		missingRequiredLabels.push("Паспорт");
	}

	// Валидность карты: синтаксические ошибки + незаполненные обязательные поля.
	// SSOT-сверка с сервером: evaluatePatientFieldRequirements (@dental/shared)
	// применяется сервером при POST /api/patients (422) с теми же исключениями
	// anon/emergency — клиентские blocking-поля не могут расходиться с серверными.
	const ssotEvaluation = evaluatePatientFieldRequirements(
		{
			fullName: draft.fullName,
			phone: draft.phone,
			advertisingSource: draft.advertisingSource,
			snils: draft.snils,
			birthDate: draft.birthDate,
			identityDocument: draft.identityDocument,
			isAnonymous: draft.isAnonymous,
			isEmergencyOrPrimary: draft.isEmergencyOrPrimary,
		},
		requirements,
	);
	if (!ssotEvaluation.satisfied) {
		for (const violation of ssotEvaluation.violations) {
			if (violation.requirementKey === "requirePhone") continue; // уже проверено выше с форматом
			const key =
				violation.requirementKey === "requireSnils" ? "snils"
				: violation.requirementKey === "requireBirthDate" ? "birthDate"
				: violation.requirementKey === "requireIdentityDocument" ? "identityDocument"
				: "advertisingSource";
			if (!errors[key]) {
				errors[key] = violation.message;
			}
		}
	}
	const isValid = Object.keys(errors).length === 0;
	const blockingLabels = missingRequiredLabels.filter((l) => {
		if (l === "ФИО") return true;
		if (l.includes("телефон")) return true;
		if (l === "Рекламный источник") return requirements.requireAdvertisingSource;
		if (l === "СНИЛС") return requirements.requireSnils;
		if (l === "Дата рождения") return requirements.requireBirthDate;
		if (l === "Паспорт") return requirements.requireIdentityDocument;
		return false;
	});
	const advisoryLabels = missingRequiredLabels.filter((l) => !blockingLabels.includes(l));

	let guidanceMessage: string | null = null;
	if (blockingLabels.length > 0) {
		guidanceMessage = `Заполните обязательное поле для записи: «${blockingLabels.join(", ")}» (или включите режим «⚡ Срочный приём (Острая боль)»).`;
	} else if (advisoryLabels.length > 0) {
		guidanceMessage = `Рекомендуемые поля клиники: ${advisoryLabels.map((l) => `«${l}»`).join(", ")} (не блокируют регистрацию — можно внести позже в карте или при печати договора).`;
	}

	return { isValid, errors, missingRequiredLabels, guidanceMessage };
}
