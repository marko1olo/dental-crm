import {
	type Chair,
	type ClinicMode,
	type Dashboard,
	type StaffMember,
	canSignMedicalRecords,
	staffRoleSchema,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { DEMO_CHIEF_DOCTOR } from "../../../components/auth/staffUnlockState";
import { logger } from "../../../utils/logger";
import {
	DEMO_CHAIR_1_ID,
	DEMO_CHAIR_2_ID,
	DEMO_SHOWCASE_ORG_ID,
	getDemoShowcaseAppointments,
	getDemoShowcasePatients,
	getDemoShowcaseStaff,
	isDemoShowcaseMode,
	isDemoTenant,
} from "../../../lib/demoMode";
import {
	safeLocalStorageGetItem,
	safeLocalStorageGetJson,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
	safeLocalStorageSetJson,
} from "./idbLocalStorageFallback";

// ============================================================================
// CLINIC PROFILE, STAFF & DASHBOARD CACHING LAYER (MANDATES 8e, 8n, 8s)
// Single Source of Truth for unified offline caching across all subsystems
// ============================================================================
import {
	DENTE_CACHED_ACTIVE_STAFF_USER_KEY,
	DENTE_CACHED_CLINIC_PROFILE_KEY,
	DENTE_CACHED_DASHBOARD_KEY,
	DENTE_CACHED_STAFF_LIST_KEY,
	DENTE_OFFLINE_AUTONOMY_MODE_KEY,
	LOCAL_STORAGE_CLINICAL_CACHE_PREFIX,
	LOCAL_STORAGE_DRAFTS_PREFIX,
	LOCAL_STORAGE_ODONTOGRAM_PREFIX,
	LOCAL_STORAGE_PATIENTS_PREFIX,
	LOCAL_STORAGE_SCHEDULES_PREFIX,
	isNonPiiClinicalCacheKey,
} from "./constants";
import { inMemoryClinicalCacheMap, inMemoryDraftsMap } from "./idbMemory";
import { getUnderlyingLocalStorage } from "../../../lib/safeStorageModules/memoryFallbackStore";
import { storageState } from "../../../lib/safeStorageModules/types";

/**
 * Кэширует полный снимок Dashboard, профиль клиники и список сотрудников при успешном ответе API.
 */
export function cacheClinicDashboard(dashboard: Dashboard | null | undefined): void {
	if (!dashboard || typeof dashboard !== "object") return;
	try {
		safeLocalStorageSetJson(DENTE_CACHED_DASHBOARD_KEY, dashboard, true);

		if (dashboard.clinicSettings?.profile) {
			safeLocalStorageSetJson(
				DENTE_CACHED_CLINIC_PROFILE_KEY,
				dashboard.clinicSettings.profile,
				true,
			);
		}

		if (Array.isArray(dashboard.clinicSettings?.staff)) {
			safeLocalStorageSetJson(
				DENTE_CACHED_STAFF_LIST_KEY,
				dashboard.clinicSettings.staff,
				true,
			);
		}
	} catch (err) {
		logger.warn("[OfflineStorage] Failed to cache clinic dashboard", err);
	}
}

export function isDemoIdString(raw: unknown): boolean {
	if (typeof raw !== "string") return false;
	const trimmed = raw.trim();
	if (!trimmed) return false;
	return (
		trimmed === DEMO_SHOWCASE_ORG_ID ||
		trimmed === DEMO_CHIEF_DOCTOR.id ||
		isDemoTenant(trimmed) ||
		trimmed.toLowerCase().startsWith("01a00000-0000-0003-")
	);
}

function isDemoDashboardSnapshot(raw: Dashboard | null): boolean {
	if (!raw || typeof raw !== "object") return false;
	const profileOrgId = raw.clinicSettings?.profile?.organizationId;
	if (isDemoIdString(profileOrgId)) return true;
	const staff = raw.clinicSettings?.staff;
	if (Array.isArray(staff) && staff.length > 0 && staff.every((m) => m && isDemoIdString(m.id))) {
		return true;
	}
	return false;
}

/**
 * Читает закэшированный снимок Dashboard для автономной работы.
 * В боевом режиме (!isDemoShowcaseMode()) отбрасывает любой старый снимок демо-витрины
 * (защита от утечки после посещения /demo или перелогина в реальную клинику).
 */
export function getCachedClinicDashboard(): Dashboard | null {
	const cached = safeLocalStorageGetJson<Dashboard | null>(DENTE_CACHED_DASHBOARD_KEY, null);
	if (!cached) return null;
	if (!isDemoShowcaseMode() && isDemoDashboardSnapshot(cached)) {
		return null;
	}
	return cached;
}

/**
 * Читает закэшированный профиль клиники.
 * Вне демо-режима никогда не возвращает сохранённый профиль DEMO_SHOWCASE_ORG_ID.
 */
export function getCachedClinicProfile(): unknown | null {
	const cached = safeLocalStorageGetJson<unknown | null>(DENTE_CACHED_CLINIC_PROFILE_KEY, null);
	if (!cached || isDemoShowcaseMode()) return cached;
	if (typeof cached === "object") {
		const orgId = Reflect.get(cached, "organizationId");
		const id = Reflect.get(cached, "id");
		if (isDemoIdString(orgId) || isDemoIdString(id)) {
			return null;
		}
	}
	return cached;
}

/**
 * Читает закэшированный список сотрудников.
 * Вне демо-режима фильтрует старые записи demo-doctor-chief / demo-* / 01a00000-0000-0003-*.
 */
export function getCachedStaffList(): unknown[] | null {
	const cached = safeLocalStorageGetJson<unknown[] | null>(DENTE_CACHED_STAFF_LIST_KEY, null);
	if (!Array.isArray(cached) || isDemoShowcaseMode()) return cached;
	const filtered = cached.filter((item) => {
		if (!item || typeof item !== "object") return false;
		const id = Reflect.get(item, "id");
		const orgId = Reflect.get(item, "organizationId");
		return !isDemoIdString(id) && !isDemoIdString(orgId);
	});
	return filtered.length > 0 ? filtered : null;
}

/**
 * Кэширует данные авторизованного активного сотрудника.
 */
export function cacheActiveStaffUser(user: unknown): void {
	if (!user || typeof user !== "object") return;
	try {
		safeLocalStorageSetJson(DENTE_CACHED_ACTIVE_STAFF_USER_KEY, user, true);
	} catch (err) {
		logger.warn("[OfflineStorage] Failed to cache active staff user", err);
	}
}

/**
 * Читает данные закэшированного сотрудника для мгновенного восстановления сессии после перезагрузки.
 * Вне демо-режима никогда не возвращает старого демо-пользователя.
 */
export function getCachedActiveStaffUser(): unknown | null {
	const cached = safeLocalStorageGetJson<unknown | null>(DENTE_CACHED_ACTIVE_STAFF_USER_KEY, null);
	if (!cached || isDemoShowcaseMode()) return cached;
	if (typeof cached === "object") {
		const id = Reflect.get(cached, "id");
		const orgId = Reflect.get(cached, "organizationId");
		if (isDemoIdString(id) || isDemoIdString(orgId)) {
			return null;
		}
	}
	return cached;
}

/**
 * Устанавливает статус автономного / локального режима.
 */
export function setOfflineAutonomyMode(isOffline: boolean): void {
	if (isOffline) {
		safeLocalStorageSetItem(DENTE_OFFLINE_AUTONOMY_MODE_KEY, "true", true);
	} else {
		safeLocalStorageRemoveItem(DENTE_OFFLINE_AUTONOMY_MODE_KEY);
	}
}

/**
 * Проверяет, находится ли приложение в автономном режиме работы.
 */
export function isOfflineAutonomyMode(): boolean {
	return safeLocalStorageGetItem(DENTE_OFFLINE_AUTONOMY_MODE_KEY) === "true";
}

/**
 * Создаёт гарантированный минимальный автономный Dashboard (Zero Dead-Ends / Mandate 8n),
 * если клиника ещё ни разу не синхронизировалась с сервером, но пользователь должен работать.
 */
export interface CreateOfflineFallbackDashboardOptions {
	withDemoData?: boolean | undefined;
	activeStaffUser?: Partial<StaffMember> | null | undefined;
}

export function createOfflineFallbackDashboard(
	existingProfile?: unknown,
	options?: CreateOfflineFallbackDashboardOptions,
): Dashboard {
	const profile = (existingProfile && typeof existingProfile === "object" ? existingProfile : null) as {
		id?: string;
		organizationId?: string;
		name?: string;
		clinicName?: string;
		mode?: string;
		scale?: string;
		timezone?: string;
		hasDemoData?: boolean;
		withDemoData?: boolean;
	} | null;

	const candidateTz = profile?.timezone?.trim();
	const clinicTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	const explicitOrgId =
		(typeof profile?.organizationId === "string" && profile.organizationId.trim()) ||
		(typeof profile?.id === "string" && profile.id.trim()) ||
		"";
	const hasRealNonDemoOrgId = Boolean(explicitOrgId && !isDemoIdString(explicitOrgId));
	const explicitlyDisabledDemo =
		options?.withDemoData === false ||
		profile?.withDemoData === false ||
		profile?.hasDemoData === false;
	// Категорический запрет на инъекцию DEMO_SHOWCASE_ORG_ID, демо-кресел и demo-doctor-chief
	// в реальные клиники (!isDemoShowcaseMode()).
	const allowDemoFixtures =
		!hasRealNonDemoOrgId &&
		!explicitlyDisabledDemo &&
		(isDemoShowcaseMode() ||
			options?.withDemoData === true ||
			profile?.withDemoData === true ||
			profile?.hasDemoData === true);
	const orgId = hasRealNonDemoOrgId
		? explicitOrgId
		: allowDemoFixtures
			? DEMO_SHOWCASE_ORG_ID
			: "";
	const rawProfileName =
		(typeof profile?.name === "string" && profile.name.trim()) ||
		(typeof profile?.clinicName === "string" && profile.clinicName.trim()) ||
		"";
	const clinicName =
		rawProfileName || (allowDemoFixtures ? "Демо-кабинет" : "Рабочий кабинет (без связи)");
	const isOneChair = profile?.mode === "one_chair";
	const isSolo =
		!isOneChair &&
		(profile?.scale === "solo" ||
			profile?.mode === "solo_doctor" ||
			profile?.mode === "single_doctor" ||
			profile?.mode === "solo");
	const resolvedMode: ClinicMode = isSolo
		? "solo_doctor"
		: isOneChair
			? "one_chair"
			: profile?.mode === "network_clinic"
				? "network_clinic"
				: "small_clinic";

	const chairsList: Chair[] = allowDemoFixtures
		? isSolo || isOneChair
			? [
					{
						id: DEMO_CHAIR_1_ID,
						organizationId: orgId,
						name: "Кресло 1 (Основное)",
						color: "var(--teal, #0d9488)",
						active: true,
						room: null,
						notes: null,
						specialization: null,
						hasXraySensor: false,
						hasMicroscope: false,
						hasSurgeryKit: false,
					},
				]
			: [
					{
						id: DEMO_CHAIR_1_ID,
						organizationId: orgId,
						name: "Кресло 1 (Основное)",
						color: "var(--teal, #0d9488)",
						active: true,
						room: null,
						notes: null,
						specialization: null,
						hasXraySensor: false,
						hasMicroscope: false,
						hasSurgeryKit: false,
					},
					{
						id: DEMO_CHAIR_2_ID,
						organizationId: orgId,
						name: "Кресло 2 (Ортопедия / Терапия)",
						color: "var(--accent, #6366f1)",
						active: true,
						room: null,
						notes: null,
						specialization: null,
						hasXraySensor: false,
						hasMicroscope: false,
						hasSurgeryKit: false,
					},
				]
		: [];

	const shouldSeedDemo = allowDemoFixtures && orgId === DEMO_SHOWCASE_ORG_ID;

	const today = getClinicTodayYmd(clinicTz);

	const starterPatients = shouldSeedDemo
		? getDemoShowcasePatients().map((p) => ({ ...p, organizationId: DEMO_SHOWCASE_ORG_ID }))
		: [];

	const starterAppointments = shouldSeedDemo
		? getDemoShowcaseAppointments().map((a) => ({ ...a, organizationId: DEMO_SHOWCASE_ORG_ID }))
		: [];

	const candidateStaff = options?.activeStaffUser;
	const candidateStaffId =
		typeof candidateStaff?.id === "string" ? candidateStaff.id.trim() : "";

	let fallbackStaff: StaffMember[] = [];
	if (shouldSeedDemo) {
		fallbackStaff = getDemoShowcaseStaff().map((s) => ({
			id: s.id,
			organizationId: DEMO_SHOWCASE_ORG_ID,
			fullName: s.fullName,
			role: s.role,
			specialties: [],
			phone: s.phone || null,
			email: s.email || null,
			active: s.active,
			canSignMedicalRecords: canSignMedicalRecords(s.role),
			canManageMoney: s.role === "owner" || s.role === "administrator" || s.role === "accountant",
			canManageImports: false,
			color: s.color,
			createdAt: today,
			updatedAt: today,
		}));
	} else if (candidateStaff && candidateStaffId && !isDemoIdString(candidateStaffId)) {
		const candidateRoleParsed = staffRoleSchema.safeParse(candidateStaff.role);
		if (!candidateRoleParsed.success) {
			logger.warn(
				"[OfflineStorage] Ignoring offline activeStaffUser with missing or invalid role",
				{
					staffId: candidateStaffId,
					issues: candidateRoleParsed.error.issues,
				},
			);
		} else {
			fallbackStaff = [
				{
					id: candidateStaffId,
					organizationId: orgId,
					fullName:
						typeof candidateStaff.fullName === "string" && candidateStaff.fullName.trim()
							? candidateStaff.fullName.trim()
							: "Сотрудник",
					role: candidateRoleParsed.data,
					specialties: Array.isArray(candidateStaff.specialties)
						? candidateStaff.specialties
						: [],
					phone: typeof candidateStaff.phone === "string" ? candidateStaff.phone : null,
					email: typeof candidateStaff.email === "string" ? candidateStaff.email : null,
					active: candidateStaff.active !== false,
					canSignMedicalRecords: candidateStaff.canSignMedicalRecords === true,
					canManageMoney: candidateStaff.canManageMoney === true,
					canManageImports: candidateStaff.canManageImports === true,
					color:
						typeof candidateStaff.color === "string" && candidateStaff.color.trim()
							? candidateStaff.color
							: "var(--teal, #0d9488)",
					createdAt:
						typeof candidateStaff.createdAt === "string" ? candidateStaff.createdAt : today,
					updatedAt:
						typeof candidateStaff.updatedAt === "string" ? candidateStaff.updatedAt : today,
				},
			];
		}
	}

	const fallbackDashboard: Dashboard = {
		clinicName,
		todayIso: today,
		clinicSettings: {
			profile: {
				organizationId: orgId,
				clinicName: clinicName,
				legalName: null,
				inn: null,
				address: null,
				phone: null,
				mode: resolvedMode,
				timezone: clinicTz,
				defaultVisitMinutes: 30,
				scheduleDefaults: {
					workdayStart: "09:00",
					workdayEnd: "20:00",
					workingDays: [1, 2, 3, 4, 5],
					appointmentBufferMinutes: 5,
				},
				networkEnabled: false,
				egiszEnabled: false,
				updatedAt: today,
			},
			chairs: chairsList,
			staff: fallbackStaff,
			integrationPresets: [],
			workspaceProfiles: [],
			roleAccessPolicies: [],
			modeHints: [],
		},
		appointments: starterAppointments,
		patients: starterPatients,
		shiftIntelligence: {
			modeFit: {
				title: isSolo ? "Личная практика" : isOneChair ? "Один кабинет" : "Клиника",
				mode: resolvedMode,
				fitScore: shouldSeedDemo ? 100 : 0,
				blockers: [],
				upgrades: [],
				lowFrictionNextStep: shouldSeedDemo
					? "Готово к работе"
					: "Нет связи с сервером — показатели смены обновятся после подключения",
			},
			doctorLoads: [],
			assistantLoads: [],
			chairLoads: [],
			roleQueues: [],
			scheduleWarnings: [],
		},
		activeVisit: null,
		documents: [],
		imagingStudies: [],
		protocolTemplates: [],
		serviceCatalog: [],
		treatmentPlanItems: [],
		treatmentPlanScenarios: [],
		clinicalRules: [],
		clinicalRuleEvaluations: [],
		clinicalRuleSummary: {
			blockers: 0,
			warnings: 0,
			activeRules: 0,
			evaluatedRules: 0,
			unresolved: 0,
			requiredServices: 0,
			coveredRules: 0,
		},
		payments: [],
		billingSummary: {
			totalPaidRub: 0,
			totalPlannedRub: 0,
			totalDiscountRub: 0,
			totalDueRub: 0,
			taxDeductionEligibleRub: 0,
			draftDocumentAmountRub: 0,
			openTreatmentItems: 0,
			unpaidDocuments: 0,
		},
		communicationTemplates: [],
		communicationTasks: [],
		communicationEvents: [],
		communicationSummary: {
			openTasks: 0,
			overdue: 0,
			urgentTasks: 0,
			dueToday: 0,
			completedToday: 0,
			appointmentConfirmations: 0,
			paymentReminders: 0,
			postVisitInstructions: 0,
		},
		importBatches: [],
		speechProviders: [],
		auditEvents: [],
		complianceWarnings: [],
		patientInsights: [],
		recommendedActions: [],
		appointmentReadiness: [],
		scheduleSuggestions: [],
		visitCloseChecklist: {
			visitId: allowDemoFixtures ? "00000000-0000-7000-8000-000000000001" : "",
			readyToSign: shouldSeedDemo,
			score: shouldSeedDemo ? 100 : 0,
			nextAction: "none",
			blockingItems: 0,
			items: [],
		},
	};

	return fallbackDashboard;
}

const CHUNK_MANIFEST_PREFIX = "__chunk_manifest__";
const OFFLINE_LOGOUT_FULL_PURGE_PREFIXES: readonly string[] = [
	LOCAL_STORAGE_DRAFTS_PREFIX,
	`${CHUNK_MANIFEST_PREFIX}${LOCAL_STORAGE_DRAFTS_PREFIX}`,
	LOCAL_STORAGE_SCHEDULES_PREFIX,
	`${CHUNK_MANIFEST_PREFIX}${LOCAL_STORAGE_SCHEDULES_PREFIX}`,
	LOCAL_STORAGE_PATIENTS_PREFIX,
	`${CHUNK_MANIFEST_PREFIX}${LOCAL_STORAGE_PATIENTS_PREFIX}`,
	LOCAL_STORAGE_ODONTOGRAM_PREFIX,
	`${CHUNK_MANIFEST_PREFIX}${LOCAL_STORAGE_ODONTOGRAM_PREFIX}`,
];
const CLINICAL_CACHE_CHUNK_MANIFEST_PREFIX = `${CHUNK_MANIFEST_PREFIX}${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}`;

function isOfflineLogoutPurgeKey(key: string): boolean {
	if (OFFLINE_LOGOUT_FULL_PURGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
		return true;
	}
	if (key.startsWith(LOCAL_STORAGE_CLINICAL_CACHE_PREFIX)) {
		const cacheKey = key.slice(LOCAL_STORAGE_CLINICAL_CACHE_PREFIX.length);
		return !isNonPiiClinicalCacheKey(cacheKey);
	}
	if (key.startsWith(CLINICAL_CACHE_CHUNK_MANIFEST_PREFIX)) {
		const cacheKey = key.slice(CLINICAL_CACHE_CHUNK_MANIFEST_PREFIX.length);
		return !isNonPiiClinicalCacheKey(cacheKey);
	}
	return false;
}

/**
 * Полная очистка локальных PHI-кэшей клиники при выходе (Logout) или смене организации (152-ФЗ).
 * Работает по строгому whitelist не-PII справочников (`pricelist*`, `service_catalog*`, `icd10*`):
 * удаляет черновики `dente_offline_draft_v1:*`, кэши расписаний/пациентов/одонтограмм и ВСЕ
 * ключи `dente_clinical_cache_v1:*` вне whitelist (`patient_*`, `visit_*`, `visit_diary_*`,
 * `payment_*`, `appointment_*`, `tooth_state_*`, `invoice_*`, `treatment_plan_*`,
 * `treatment_item_*`, `clinical_task_*`, `vault_snap_*`, `conflict_audit_trail:*`, а также будущие
 * неизвестные ключи, включая `__chunk_manifest__`, чанки, `pendingDiskWrites` и
 * `inMemoryClinicalCacheMap`). НЕ затрагивает outbox `dente_clinic_outbox_v1` /
 * `dente_offline_mutations_v1` и не-PII справочники.
 */
export function clearOfflineClinicCaches(): void {
	safeLocalStorageRemoveItem(DENTE_CACHED_DASHBOARD_KEY);
	safeLocalStorageRemoveItem(DENTE_CACHED_CLINIC_PROFILE_KEY);
	safeLocalStorageRemoveItem(DENTE_CACHED_STAFF_LIST_KEY);
	safeLocalStorageRemoveItem(DENTE_CACHED_ACTIVE_STAFF_USER_KEY);
	safeLocalStorageRemoveItem(DENTE_OFFLINE_AUTONOMY_MODE_KEY);

	const keysToRemove = new Set<string>();
	const storage = getUnderlyingLocalStorage();
	if (storage) {
		try {
			const len = storage.length;
			for (let i = 0; i < len; i++) {
				const key = storage.key(i);
				if (key && isOfflineLogoutPurgeKey(key)) {
					keysToRemove.add(key);
				}
			}
		} catch (err) {
			logger.warn("[OfflineStorage] Failed to scan offline draft/audit keys during logout", err);
		}
	}

	for (const key of storageState.inMemoryStorageCache.keys()) {
		if (isOfflineLogoutPurgeKey(key)) {
			keysToRemove.add(key);
		}
	}
	for (const key of storageState.pendingDiskWrites.keys()) {
		if (isOfflineLogoutPurgeKey(key)) {
			keysToRemove.add(key);
		}
	}

	for (const key of keysToRemove) {
		safeLocalStorageRemoveItem(key);
	}
	for (const memKey of Array.from(inMemoryClinicalCacheMap.keys())) {
		if (!isNonPiiClinicalCacheKey(memKey)) {
			inMemoryClinicalCacheMap.delete(memKey);
		}
	}
	inMemoryDraftsMap.clear();
}
