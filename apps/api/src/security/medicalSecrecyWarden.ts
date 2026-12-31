/**
 * 152-ФЗ / 323-ФЗ ст. 13: ВРАЧЕБНАЯ ТАЙНА И АППАРАТНОЕ УСЕЧЕНИЕ ПОЛЕЗНОЙ НАГРУЗКИ (PAYLOAD STRIPPING)
 *
 * ЗАКОНОДАТЕЛЬНОЕ ОСНОВАНИЕ:
 * Статья 13 Федерального закона № 323-ФЗ «Об основах охраны здоровья граждан в РФ»:
 * Сведения о факте обращения гражданина за оказанием медицинской помощи, состоянии его
 * здоровья и диагнозе, иные сведения, полученные при его медицинском обследовании и
 * лечении, составляют врачебную тайну.
 *
 * Федеральный закон № 152-ФЗ «О персональных данных» (специальные категории персональных данных, ст. 10):
 * Обработка специальных категорий персональных данных, касающихся состояния здоровья,
 * допускается исключительно медицинскими работниками, обязанными сохранять врачебную тайну.
 *
 * АРХИТЕКТУРНЫЙ ИНВАРИАНТ:
 * Если токен пользователя принадлежит роли маркетолога ("marketer") или администратора/
 * регистратора ресепшена ("receptionist", "administrator"), либо системного администратора ("admin")
 * БЕЗ подтвержденной клинической квалификации лечащего врача или ассистента:
 * Поля диагнозов (diagnosis, emr_records, odontogram, clinicalNotes, mkb10 и их производные)
 * ФИЗИЧЕСКИ вырезаются из JSON-ответов сервера ДО отправки на клиент.
 * Никаких скрытий на клиенте (CSS/JS) — данные не должны покидать защищенный периметр API!
 */

import type { FastifyInstance, FastifyRequest } from "fastify";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { isDemoShowcaseMode, isDevelopmentSyntheticAdminSecret } from "./bypass.js";
import { getRequestIdentity } from "./identity.js";
import { verifyTokenWithKeyRing } from "./keyRing.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const logger = createApiLogger("medicalSecrecyWarden");

/**
 * Запрещенные поля медицинской тайны (в нижнем регистре для регистронезависимого сопоставления).
 */
export const FORBIDDEN_CLINICAL_FIELD_NAMES: ReadonlySet<string> = new Set([
	// Диагнозы и МКБ-10
	"diagnosis",
	"diagnoses",
	"diagnosisicd10",
	"diagnosis_icd10",
	"diagnosis_icd_10",
	"diagnosistooth",
	"diagnosis_tooth",
	"diagnosiscode",
	"diagnosisname",
	"maindiagnosismkb",
	"maindiagnosisname",
	"diagnosismkb",
	"clinicaldiagnosismkb10",
	"clinicaldiagnosisdescription",
	"previousdiagnosisicd10",
	"previousdiagnosistooth",
	"approveddiagnosiscodes",
	"diagnosishints",
	"mkb10",
	"mkb_10",
	"mkb",
	"icd10",
	"icd_10",

	// Электронная медицинская карта (ЭМК / EMR)
	"emr_records",
	"emrrecords",
	"emr_record",
	"emrrecord",
	"emr",
	"emk",
	"emkrecords",
	"emk_records",

	// Зубная формула, номера зубов и одонтограмма
	"odontogram",
	"odontogramdata",
	"tooth_states",
	"toothstates",
	"teethstates",
	"teethstate",
	"toothformula",
	"tooth_formula",
	"tooth_number",
	"toothnumber",
	"toothnumbers",
	"teeth",
	"surfaces",
	"toothsurfaces",
	"tooth_surfaces",
	"clinicalformula",
	"clinical_formula",
	"dentalformula",
	"dental_formula",

	// Клинические заметки, дневники и данные
	"clinicalnotes",
	"clinical_notes",
	"clinicalnote",
	"clinical_note",
	"clinicaldata",
	"clinical_data",
	"clinicalsummary",
	"clinical_summary",
	"medicalnotes",
	"medical_notes",
	"doctorsummary",
	"doctor_summary",
	"transcript",
	"draftautosave",
	"draft_autosave",

	// Клинический анамнез, жалобы, объективный статус, статус локалис и план лечения (323-ФЗ ст. 13)
	"anamnesis",
	"complaint",
	"complaints",
	"objectivestatus",
	"objective_status",
	"treatmentplan",
	"treatment_plan",
	"treatmentdescription",
	"treatment_description",
	"statuslocalis",
	"status_localis",
]);

/**
 * Роли, обладающие законным правом доступа к врачебной тайне (клинический персонал).
 */
export const CLINICAL_STAFF_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"chief_doctor",
	"chiefdoctor",
	"head_doctor",
	"assistant",
	"nurse",
	"senior_nurse",
	"head_nurse",
	"hygienist",
	"surgeon",
	"therapist",
	"orthopedist",
	"orthodontist",
	"periodontist",
	"implantologist",
	"radiologist",
]);

/**
 * Роли, которым категорически запрещен доступ к врачебной тайне без клинической роли врача/ассистента.
 */
export const EXPLICIT_NON_CLINICAL_ROLES: ReadonlySet<string> = new Set([
	"marketer",
	"marketing",
	"receptionist",
	"administrator",
	"admin",
	"manager",
	"accountant",
	"finance",
	"bookkeeper",
	"call_center",
	"network_callcenter",
	"curator",
]);

export interface ClinicalAccessEvaluation {
	readonly hasClinicalAccess: boolean;
	readonly normalizedRole: string | null;
	readonly reason: string;
}

export interface ClinicalAccessExtra {
	clinicalRole?: string | null | undefined;
	canSignMedicalRecords?: boolean | undefined;
	specialties?: string[] | null | undefined;
	isMedicalWorker?: boolean | undefined;
}

function hasAllowedClinicalSpecialty(
	specialties: readonly string[] | null | undefined,
): boolean {
	if (!Array.isArray(specialties)) return false;
	return specialties.some((raw) => {
		if (typeof raw !== "string") return false;
		const normalized = raw.trim().toLowerCase();
		return (
			normalized.length > 0 &&
			normalized !== "admin" &&
			normalized !== "owner" &&
			CLINICAL_STAFF_ROLES.has(normalized)
		);
	});
}

/**
 * Проверяет наличие клинического права доступа к врачебной тайне.
 */
export function evaluateClinicalAccess(
	rawRole: string | null | undefined,
	extra?: ClinicalAccessExtra | undefined,
): ClinicalAccessEvaluation {
	if (!rawRole || typeof rawRole !== "string") {
		return {
			hasClinicalAccess: false,
			normalizedRole: null,
			reason: "Не указана роль сотрудника (отказ по умолчанию согласно 152-ФЗ)",
		};
	}

	const role = rawRole.trim().toLowerCase();

	// Владелец клиники: соло-врач/владелец-стоматолог по умолчанию имеет доступ,
	// а владелец-инвестор с явным isMedicalWorker: false аппаратно ограничен по 152-ФЗ / 323-ФЗ ст. 13.
	if (role === "owner") {
		if (extra?.isMedicalWorker === false) {
			return {
				hasClinicalAccess: false,
				normalizedRole: "owner_non_medical",
				reason:
					"Владелец клиники без статуса медицинского работника (152-ФЗ / 323-ФЗ ст. 13)",
			};
		}
		return {
			hasClinicalAccess: true,
			normalizedRole: "owner",
			reason:
				extra?.isMedicalWorker === true
					? "Владелец клиники (медицинский работник) с полным доступом к документации"
					: "Владелец клиники с полным доступом к документации",
		};
	}

	// Клинические роли (врачи, ассистенты, медсестры)
	if (CLINICAL_STAFF_ROLES.has(role)) {
		return {
			hasClinicalAccess: true,
			normalizedRole: role,
			reason: `Медицинский работник: роль «${role}»`,
		};
	}

	// Fail-closed: явный признак isMedicalWorker: false закрывает доступ к врачебной тайне
	// для любых неклинических ролей (admin, curator, manager и др.) независимо от specialties/canSignMedicalRecords.
	if (extra?.isMedicalWorker === false) {
		return {
			hasClinicalAccess: false,
			normalizedRole: role,
			reason: `Сотрудник с ролью «${role}» без статуса медицинского работника (152-ФЗ / 323-ФЗ ст. 13)`,
		};
	}

	// Системный администратор (admin)
	if (role === "admin") {
		const clinicalRole = extra?.clinicalRole?.trim().toLowerCase();
		const isClinicalAdmin =
			(clinicalRole && CLINICAL_STAFF_ROLES.has(clinicalRole)) ||
			extra?.canSignMedicalRecords === true ||
			hasAllowedClinicalSpecialty(extra?.specialties);

		if (isClinicalAdmin) {
			return {
				hasClinicalAccess: true,
				normalizedRole: "admin_clinical",
				reason: "Администратор с подтвержденной квалификацией врача/ассистента",
			};
		}

		return {
			hasClinicalAccess: false,
			normalizedRole: "admin",
			reason:
				"Системный администратор без клинической роли (аппаратная блокировка врачебной тайны)",
		};
	}

	// Маркетолог
	if (role === "marketer" || role === "marketing") {
		return {
			hasClinicalAccess: false,
			normalizedRole: "marketer",
			reason: "Маркетолог не является медработником (152-ФЗ / 323-ФЗ)",
		};
	}

	// Администратор / Ресепшен
	if (role === "receptionist" || role === "administrator") {
		return {
			hasClinicalAccess: false,
			normalizedRole: role,
			reason:
				"Сотрудник регистратуры не является лечащим врачом (152-ФЗ / 323-ФЗ)",
		};
	}

	// Куратор лечения (curator)
	if (role === "curator") {
		const clinicalRole = extra?.clinicalRole?.trim().toLowerCase();
		const isClinicalCurator =
			(clinicalRole && CLINICAL_STAFF_ROLES.has(clinicalRole)) ||
			extra?.canSignMedicalRecords === true ||
			hasAllowedClinicalSpecialty(extra?.specialties);

		if (isClinicalCurator) {
			return {
				hasClinicalAccess: true,
				normalizedRole: "curator_clinical",
				reason:
					"Куратор лечения с подтвержденной квалификацией врача/ассистента",
			};
		}

		return {
			hasClinicalAccess: false,
			normalizedRole: "curator",
			reason:
				"Куратор лечения без подтвержденной клинической квалификации врача (152-ФЗ / 323-ФЗ)",
		};
	}

	// Управляющий (manager)
	if (role === "manager") {
		const clinicalRole = extra?.clinicalRole?.trim().toLowerCase();
		const isClinicalManager =
			(clinicalRole && CLINICAL_STAFF_ROLES.has(clinicalRole)) ||
			extra?.canSignMedicalRecords === true ||
			hasAllowedClinicalSpecialty(extra?.specialties);

		if (isClinicalManager) {
			return {
				hasClinicalAccess: true,
				normalizedRole: "manager_clinical",
				reason:
					"Управляющий с подтвержденной клинической квалификацией врача",
			};
		}

		return {
			hasClinicalAccess: false,
			normalizedRole: "manager",
			reason: "Управляющий без клинической роли (152-ФЗ / 323-ФЗ)",
		};
	}

	// Любая иная неклиническая роль
	return {
		hasClinicalAccess: false,
		normalizedRole: role,
		reason: `Роль «${role}» не имеет доступа к врачебной тайне (152-ФЗ)`,
	};
}

/**
 * Определяет, требуется ли усечение медицинской тайны для текущего HTTP-запроса.
 */
export function shouldStripMedicalData(request: FastifyRequest): boolean {
	const identity = getRequestIdentity(request);
	const reqUser = request.user;

	// Роль сотрудника определяется ИСКЛЮЧИТЕЛЬНО из проверенного токена identity.role или request.user.
	// Чтение недоверенных заголовков x-user-role / x-staff-role / x-forwarded-role категорически ЗАПРЕЩЕНО!
	const rawRole = identity.role ?? reqUser?.role ?? null;
	const normalizedRole = rawRole ? rawRole.trim().toLowerCase() : null;

	// 1. Если запрос явно несёт токен неклинической роли (маркетолог, регистратор, бухгалтер, оператор),
	// доступ к врачебной тайне аппаратного уровня категорически блокируется (152-ФЗ / 323-ФЗ ст. 13)
	if (
		normalizedRole &&
		(normalizedRole === "marketer" ||
			normalizedRole === "marketing" ||
			normalizedRole === "receptionist" ||
			normalizedRole === "accountant" ||
			normalizedRole === "finance" ||
			normalizedRole === "call_center" ||
			normalizedRole === "network_callcenter")
	) {
		return true;
	}

	// 2. В production заголовок x-dente-admin-secret / x-admin-secret НИКОГДА не отключает
	// вырезание врачебной тайны (152-ФЗ / 323-ФЗ ст. 13). В dev/test допускается только
	// синтетический тестовый секрет и только при отсутствии явной роли сотрудника.
	const adminSecretHeader =
		request.headers["x-dente-admin-secret"] ??
		request.headers["x-admin-secret"];
	const normalizedAdminSecret = Array.isArray(adminSecretHeader)
		? adminSecretHeader[0] ?? null
		: adminSecretHeader ?? null;

	if (
		normalizedAdminSecret &&
		!normalizedRole &&
		isDevelopmentSyntheticAdminSecret(normalizedAdminSecret)
	) {
		return false;
	}

	// 3. В демонстрационном контуре (DEMO_SHOWCASE_ORG_ID):
	// Администратор клиники, владелец (медработник) и сессия клиники расписания имеют легитимный доступ
	// для демонстрации клинического расписания и ЭМК
	if (isDemoShowcaseMode() && identity.organizationId === DEMO_SHOWCASE_ORG_ID) {
		if (
			!normalizedRole ||
			(normalizedRole === "owner" && identity.isMedicalWorker !== false) ||
			normalizedRole === "admin" ||
			normalizedRole === "administrator"
		) {
			return false;
		}
	}

	// 3б. 323-ФЗ ст. 22: сам пациент в своём Личном Кабинете (/api/portal/*) с криптографически
	// проверенным токеном kind="portal" имеет законное право видеть собственный план лечения и визиты
	// (внутренние заметки врачей, кураторов и комиссии вырезаются явно в роутах портала).
	if (!rawRole) {
		const urlPath = (request.url || "").split("?")[0] ?? "";
		if (urlPath.startsWith("/api/portal/")) {
			const rawAuth = request.headers.authorization;
			const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
			if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
				const bearer = authHeader.slice(7).trim();
				if (bearer) {
					try {
						const portalPayload = verifyTokenWithKeyRing(bearer);
						if (
							portalPayload &&
							portalPayload.kind === "portal" &&
							typeof portalPayload.sub === "string" &&
							portalPayload.sub.length > 0 &&
							typeof portalPayload.organizationId === "string" &&
							portalPayload.organizationId.length > 0
						) {
							return false;
						}
					} catch (err) {
						logger.debug(
							{ err: safeLogError(err) },
							"[medicalSecrecyWarden] Portal bearer verification failed; falling back to fail-closed stripping",
						);
					}
				}
			}
		}
	}

	// 4. Fail-closed защита врачебной тайны (152-ФЗ / 323-ФЗ ст. 13):
	// Если токен сотрудника отсутствует вовсе вне демо-контура и без секрета администратора,
	// доступ к диагнозам категорически ЗАПРЕЩЕН -> усекаем полезную нагрузку (fail-closed = true)!
	if (!rawRole) {
		return true;
	}

	// Полномочия и клиническая роль берутся ТОЛЬКО из проверенного токена или БД.
	const reqUserClinicalRole =
		typeof reqUser?.clinicalRole === "string" ? reqUser.clinicalRole : null;
	const reqUserCanSign =
		typeof reqUser?.canSignMedicalRecords === "boolean"
			? reqUser.canSignMedicalRecords
			: false;
	const reqUserSpecialties = Array.isArray(reqUser?.specialties)
		? reqUser.specialties.filter(
				(item): item is string => typeof item === "string",
			)
		: null;
	const reqUserIsMedicalWorker =
		typeof reqUser?.isMedicalWorker === "boolean"
			? reqUser.isMedicalWorker
			: undefined;

	const clinicalRoleClaim = identity.clinicalRole ?? reqUserClinicalRole;
	const canSignMedicalRecords =
		identity.canSignMedicalRecords ?? reqUserCanSign;
	const specialtiesClaim = identity.specialties ?? reqUserSpecialties;
	const isMedicalWorkerClaim =
		identity.isMedicalWorker ?? reqUserIsMedicalWorker;

	const evalResult = evaluateClinicalAccess(rawRole, {
		clinicalRole: clinicalRoleClaim,
		canSignMedicalRecords,
		specialties: specialtiesClaim,
		isMedicalWorker: isMedicalWorkerClaim,
	});

	// Если нет клинического доступа — требуется аппаратное усечение
	return !evalResult.hasClinicalAccess;
}

/**
 * Паттерны клинических диагнозов, кодов МКБ-10, номеров зубов и чувствительных
 * соматических/инфекционных заболеваний (152-ФЗ / 323-ФЗ ст. 13), подлежащие
 * санитизации в ответах для неклинических ролей (маркетолог, регистратор, экспорт).
 *
 * Примечание: в явном операционном контексте чеков/прайса/расписания
 * (`preserveRoutineServiceTitle: true` в `sanitizeClinicalText`) наименования
 * рутинных стоматологических процедур сохраняются без маскирования, при сохранении
 * жёсткой цензуры кодов МКБ-10, диагнозов, препаратов и тяжёлых соматических патологий.
 */
export const CLINICAL_DIAGNOSTIC_PATTERNS: readonly RegExp[] = [
	// Чувствительные соматические и инфекционные заболевания (323-ФЗ ст. 13)
	/(?<![\p{L}\p{N}_])(?:ВИЧ|СПИД|HIV|AIDS)(?![\p{L}\p{N}_])/giu,
	/гепатит\S*/gi,
	/сифилис\S*/gi,
	/туберкулез\S*/gi,
	/онкологи\S*/gi,
	/новообразовани\S*/gi,
	/карцином\S*/gi,
	/остеомиелит\S*/gi,
	/флегмон\S*/gi,
	/ночные\s+боли\S*/gi,
	// Коды МКБ-10 и упоминания номеров зубов
	/\b(?:K0[0-9]|B1[5-9]|B2[0-4]|C\d{2}|D[0-4]\d)(?:\.\d{1,2})?\b/gi,
	/(?:зуб[а-я]*|tooth)\s*#?\s*(?:[1-4][1-8]|[5-8][1-5]|\d{1,2})/gi,
	// Клинические стоматологические диагнозы и вмешательства
	/пульпит\S*/gi,
	/кариес\S*/gi,
	/экстирпац\S*/gi,
	/препарирован\S*/gi,
	/депульп\S*/gi,
	/периодонтит\S*/gi,
	/пародонтит\S*/gi,
	/гингивит\S*/gi,
	/периостит\S*/gi,
	/альвеолит\S*/gi,
	/стоматит\S*/gi,
	/кист[аеыу]\S*/gi,
	/гранул[её]м\S*/gi,
	/перикоронит\S*/gi,
	/периимплантит\S*/gi,
	/резекц\S*/gi,
	/синус[_-]?лифтинг\S*/gi,
	/абсцесс\S*/gi,
	/ультракаин\S*/gi,
	/артикаин\S*/gi,
	/лидокаин\S*/gi,
	/острая\s+боль\S*/gi,
];

const STRICT_EXTRA_CLINICAL_PATTERNS: readonly RegExp[] = [
	/анестези\S*/gi,
	/имплантат\S*/gi,
	/имплантаци\S*/gi,
	/диагноз\S*/gi,
];

export const STRICT_NON_OPERATIONAL_PATTERNS: readonly RegExp[] = [
	...CLINICAL_DIAGNOSTIC_PATTERNS,
	...STRICT_EXTRA_CLINICAL_PATTERNS,
];

const CLINICAL_SEARCH_NOSOLOGY_PATTERNS: readonly RegExp[] = [
	...STRICT_NON_OPERATIONAL_PATTERNS,
	/(?<![\p{L}\p{N}_])(?:МКБ|ICD)(?![\p{L}\p{N}_])/giu,
	/анамнез\S*/gi,
	/одонтограмм\S*/gi,
];

const OPERATIONAL_SERVICE_LABEL_KEYS: ReadonlySet<string> = new Set([
	"title",
	"servicename",
	"service_name",
	"itemname",
	"item_name",
	"procedurename",
	"procedure_name",
	"categoryname",
	"category_name",
	"reason",
]);

const ROUTINE_CARIES_PATTERN_SOURCE = "кариес\\S*";
const TOOTH_NUMBER_PATTERN_SOURCE = "(?:зуб[а-я]*|tooth)";

export interface ClinicalSanitizeOptions {
	strict?: boolean | undefined;
	operationalContext?: boolean | undefined;
	preserveRoutineServiceTitle?: boolean | undefined;
}

function isStrictSecrecyRequest(request: FastifyRequest): boolean {
	const identity = getRequestIdentity(request);
	const rawRole = identity.role ?? request.user?.role ?? null;
	const normalizedRole = rawRole ? rawRole.trim().toLowerCase() : null;
	if (!normalizedRole || normalizedRole === "marketer" || normalizedRole === "marketing") {
		return true;
	}
	const urlPath = (request.url || "").split("?")[0] ?? "";
	return urlPath.startsWith("/api/export/patients") || urlPath.startsWith("/api/export/leads");
}

function isOperationalBillingOrScheduleRequest(request: FastifyRequest): boolean {
	const urlPath = (request.url || "").split("?")[0] ?? "";
	return (
		urlPath.startsWith("/api/pricelist") ||
		urlPath.startsWith("/api/services") ||
		urlPath.startsWith("/api/invoices") ||
		urlPath.startsWith("/api/payments") ||
		urlPath.startsWith("/api/fiscal") ||
		urlPath.startsWith("/api/contracts") ||
		urlPath.startsWith("/api/appointments") ||
		urlPath.startsWith("/api/schedule") ||
		urlPath.startsWith("/api/network/schedule") ||
		urlPath.startsWith("/api/network/pricelist")
	);
}

export function sanitizeClinicalString(str: string, options?: ClinicalSanitizeOptions): string {
	let result = str;
	const patterns = options?.strict
		? STRICT_NON_OPERATIONAL_PATTERNS
		: CLINICAL_DIAGNOSTIC_PATTERNS;

	for (const pattern of patterns) {
		if (
			options?.preserveRoutineServiceTitle &&
			!options.strict &&
			(pattern.source === ROUTINE_CARIES_PATTERN_SOURCE ||
				pattern.source.includes(TOOTH_NUMBER_PATTERN_SOURCE))
		) {
			continue;
		}
		result = result.replace(pattern, "[Сведения защищены 152-ФЗ]");
	}
	// Схлопываем подряд идущие или разделенные пунктуацией/союзами маркеры в единый чистый маркер,
	// не затрагивая внешние разделители (например запятые CSV).
	result = result.replace(
		/\[Сведения защищены 152-ФЗ\](?:(?:\s*[,;–—\-]\s*|\s+(?:и|в|на|от|под|с|со)\s+|\s+)\[Сведения защищены 152-ФЗ\])+/gi,
		"[Сведения защищены 152-ФЗ]",
	);
	return result;
}

/**
 * Проверяет, является ли поисковый запрос клиническим термином или кодом диагноза МКБ-10.
 * Используется для предотвращения inference-атак (выявления больных неклиническим персоналом через поиск).
 */
export function isClinicalSearchQuery(query: string): boolean {
	const normalized = query.trim();
	if (!normalized) return false;
	// Проверка на коды МКБ-10 (например K02, K04.0, B20, C00-D48) как изолированно, так и в составе строки
	if (/\b[A-Z][0-9]{2}(?:\.[0-9]{1,2})?\b/i.test(normalized)) {
		return true;
	}
	for (const pattern of CLINICAL_SEARCH_NOSOLOGY_PATTERNS) {
		pattern.lastIndex = 0;
		if (pattern.test(normalized)) {
			pattern.lastIndex = 0;
			return true;
		}
		pattern.lastIndex = 0;
	}
	return false;
}

/**
 * Рекурсивно вырезает все поля медицинской тайны из объекта, массива или полезной нагрузки.
 */
export function stripDiagnosisPayload<T>(payload: T, options?: ClinicalSanitizeOptions): T;
export function stripDiagnosisPayload(
	payload: unknown,
	options?: ClinicalSanitizeOptions,
): unknown {
	return stripDiagnosisValue(payload, options);
}

function stripDiagnosisValue(
	payload: unknown,
	options?: ClinicalSanitizeOptions,
	currentKey?: string,
): unknown {
	if (payload === null || payload === undefined) {
		return payload;
	}

	if (Array.isArray(payload)) {
		return payload.map((item) => stripDiagnosisValue(item, options, currentKey));
	}

	if (typeof payload === "string") {
		const preserveRoutineServiceTitle =
			Boolean(options?.operationalContext) &&
			!options?.strict &&
			currentKey !== undefined &&
			OPERATIONAL_SERVICE_LABEL_KEYS.has(currentKey);
		return sanitizeClinicalString(payload, {
			...options,
			preserveRoutineServiceTitle,
		});
	}

	if (typeof payload === "object") {
		// Не трогаем специальные системные объекты
		if (
			payload instanceof Date ||
			payload instanceof RegExp ||
			Buffer.isBuffer(payload)
		) {
			return payload;
		}

		const result: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(payload)) {
			const lowerKey = key.toLowerCase();
			if (FORBIDDEN_CLINICAL_FIELD_NAMES.has(lowerKey)) {
				// ФИЗИЧЕСКОЕ ИСКЛЮЧЕНИЕ: ключ просто не попадает в итоговый объект
				continue;
			}
			result[key] = stripDiagnosisValue(value, options, lowerKey);
		}
		return result;
	}

	return payload;
}

/**
 * Проверяет, содержит ли сериализованная JSON-строка хотя бы один запрещенный ключ.
 */
export function hasForbiddenClinicalKeyInJson(jsonStr: string): boolean {
	return /"(?:diagnosis|diagnoses|diagnosisicd10|diagnosistooth|mkb10|mkb_10|emr_records|emrrecords|emk|odontogram|clinicalnotes|clinical_notes|clinicaldata|clinical_data|tooth_states|toothstates|toothformula|tooth_formula|tooth_number|toothnumber|toothnumbers|teeth|surfaces|toothsurfaces|clinicalsummary|clinical_summary|medicalnotes|medical_notes|doctorsummary|doctor_summary|transcript|draftautosave|draft_autosave|anamnesis|complaint|complaints|objectivestatus|objective_status|treatmentplan|treatment_plan|treatmentdescription|treatment_description|statuslocalis|status_localis)"\s*:/i.test(
		jsonStr,
	);
}

/**
 * Безопасно усекает поля из JSON-строки.
 */
export function stripDiagnosisJsonString(
	jsonStr: string,
	options?: ClinicalSanitizeOptions,
): string {
	try {
		const parsed: unknown = JSON.parse(jsonStr);
		const stripped = stripDiagnosisPayload(parsed, options);
		return JSON.stringify(stripped);
	} catch (err) {
		logger.debug(
			{ err: safeLogError(err) },
			"[medicalSecrecyWarden] Non-JSON string skipped during diagnosis stripping",
		);
		return jsonStr;
	}
}

export interface MedicalSecrecyStrippingDeps {
	stripDiagnosisPayload?: typeof stripDiagnosisPayload | undefined;
}

function isReadableStreamLike(value: unknown): boolean {
	return (
		typeof value === "object" &&
		value !== null &&
		"pipe" in value &&
		typeof value.pipe === "function"
	);
}

/**
 * Регистрация глобальных Fastify-хуков для гарантированного усечения данных врачебной тайны (152-ФЗ / 323-ФЗ).
 * Использует WeakSet<FastifyRequest>, чтобы ответы, уже очищенные в `preSerialization`,
 * не парсились повторно через JSON.parse в `onSend` (оптимизация CPU/RAM для 4 ГБ ОЗУ / HDD).
 */
export function registerMedicalSecrecyPayloadStripping(
	app: FastifyInstance,
	deps?: MedicalSecrecyStrippingDeps,
) {
	const stripPayloadFn = deps?.stripDiagnosisPayload ?? stripDiagnosisPayload;
	const preSerializedRequests = new WeakSet<FastifyRequest>();

	// Хук 1: preSerialization — перехватывает JS-объект до его сериализации
	app.addHook("preSerialization", async (request, _reply, payload) => {
		if (shouldStripMedicalData(request)) {
			const options: ClinicalSanitizeOptions = {
				strict: isStrictSecrecyRequest(request),
				operationalContext: isOperationalBillingOrScheduleRequest(request),
			};
			const stripped = stripPayloadFn(payload, options);
			if (
				payload !== null &&
				payload !== undefined &&
				!Buffer.isBuffer(payload) &&
				!isReadableStreamLike(payload)
			) {
				preSerializedRequests.add(request);
			}
			return stripped;
		}
		return payload;
	});

	// Хук 2: onSend — аппаратная защита на случай прямого вызова reply.send(rawJsonString/csv/xml/buffer)
	app.addHook("onSend", async (request, reply, payload) => {
		if (preSerializedRequests.delete(request)) {
			return payload;
		}
		if (!shouldStripMedicalData(request)) {
			return payload;
		}

		const options: ClinicalSanitizeOptions = {
			strict: isStrictSecrecyRequest(request),
			operationalContext: isOperationalBillingOrScheduleRequest(request),
		};

		// 1. Обработка строковых полезных нагрузок (JSON, CSV, XML, plain text)
		if (typeof payload === "string") {
			const rawContentType = reply.getHeader("content-type");
			const contentType =
				typeof rawContentType === "string" ? rawContentType.toLowerCase() : "";

			if (contentType.includes("application/json")) {
				try {
					const parsed: unknown = JSON.parse(payload);
					return JSON.stringify(stripPayloadFn(parsed, options));
				} catch (parseErr: unknown) {
					logger.debug(
						{ err: safeLogError(parseErr) },
						"[medicalSecrecyWarden] JSON payload parse failed during onSend sanitization; falling back to string sanitizer",
					);
					if (hasForbiddenClinicalKeyInJson(payload)) {
						const stripped = stripDiagnosisJsonString(payload, options);
						return sanitizeClinicalString(stripped, options);
					}
					return sanitizeClinicalString(payload, options);
				}
			}

			// Экспорты CSV, XML, текстовые выгрузки
			const isTextOrExport =
				!contentType ||
				contentType.includes("text/") ||
				contentType.includes("csv") ||
				contentType.includes("xml") ||
				contentType.includes("plain");

			if (isTextOrExport) {
				return sanitizeClinicalString(payload, options);
			}
		}

		// 2. Обработка Buffer полезных нагрузок (бинарные буферы выгрузок CSV/XML)
		if (Buffer.isBuffer(payload)) {
			const rawContentType = reply.getHeader("content-type");
			const contentType =
				typeof rawContentType === "string" ? rawContentType.toLowerCase() : "";

			const isTextOrExport =
				contentType.includes("text/") ||
				contentType.includes("csv") ||
				contentType.includes("xml") ||
				contentType.includes("json") ||
				contentType.includes("plain");

			if (isTextOrExport) {
				const decoded = payload.toString("utf-8");
				const sanitized = sanitizeClinicalString(decoded, options);
				return Buffer.from(sanitized, "utf-8");
			}
		}

		return payload;
	});
}
