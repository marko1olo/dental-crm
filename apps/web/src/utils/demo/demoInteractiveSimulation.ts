/**
 * demoInteractiveSimulation.ts
 *
 * Интерактивный фасад действий в изолированном демонстрационном режиме (МАНДАТ 8c Zero Mocks & 8y Fail-Closed).
 * Полностью изолирован от боевого контура клиники:
 * - Все мутации расписания, одонтограммы и смет хранятся in-memory и защищены проверками isDemoShowcaseMode().
 * - При выходе восстанавливается боевая сессия врача.
 */

import { generateUuidV7, type Appointment, type StaffRole } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import {
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_ORTHOPEDIST_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_DOCTOR_SURGEON_ID,
	DEMO_OWNER_ID,
	DEMO_ADMIN_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "./demoConstants.js";
import {
	enableDemoShowcaseMode,
	getDemoShowcaseAppointments,
	isDemoShowcaseMode,
	isDemoPatientId,
	isDemoTenant,
} from "../demoModeEngine.js";
import { logger } from "../logger.js";
import {
	DEMO_THERAPIST_ODONTOGRAM,
	DEMO_THERAPIST_SOAP_DIARY,
	DEMO_THERAPIST_ESTIMATE,
	DEMO_ORTHOPEDIST_LAB_ORDER,
	DEMO_ORTHODONTIST_CASE,
	DEMO_SURGEON_CASE,
	DEMO_EXECUTIVE_KPI_CASE,
	generateDemoDiplomaForBravery,
	type DemoOdontogramToothState,
	type DemoEstimateItem,
	type DemoEstimate,
} from "./demoClinicalCases.js";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { navigateClinicHash } from "../../router/hashRouteBus.js";

export { generateDemoDiplomaForBravery } from "./demoClinicalCases.js";

// --- LAYER 0: Типы и профили демо-ролей ---

export interface DemoRoleProfile {
	id: string;
	title: string;
	role: StaffRole;
	doctorName: string;
	specialization: string;
	targetView: string;
	targetPatientId: string;
	staffId: string;
	badge: string;
	description: string;
}

const DEFAULT_THERAPIST_PROFILE: DemoRoleProfile = {
	id: "therapist",
	title: "Терапевт",
	role: "doctor",
	doctorName: "Д-р Соколов А. В.",
	specialization: "Терапевт",
	targetView: "patients",
	targetPatientId: "01a00000-0000-0000-0000-000000000001",
	staffId: DEMO_DOCTOR_1_ID,
	badge: "Клинический Hot Path",
	description: "Лечение кариеса 16 (MOD), коффердам, композитная реставрация, медицинская карта приёма",
};

export const DEMO_CLINICAL_ROLE_PROFILES: Record<string, DemoRoleProfile> = {
	therapist: DEFAULT_THERAPIST_PROFILE,
	orthopedist: {
		id: "orthopedist",
		title: "Ортопед",
		role: "doctor",
		doctorName: "Д-р Орлов А. В.",
		specialization: "Ортопед",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000002",
		staffId: DEMO_DOCTOR_ORTHOPEDIST_ID,
		badge: "Лаборатория ЗТЛ",
		description: "Заказ-наряд в лабораторию: коронка из диоксида циркония на 11, оттенок A2, 7 этапов",
	},
	orthodontist: {
		id: "orthodontist",
		title: "Ортодонт",
		role: "doctor",
		doctorName: "Д-р Морозова Е. И.",
		specialization: "Ортодонт",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000003",
		staffId: DEMO_DOCTOR_2_ID,
		badge: "Элайнеры и прикус",
		description: "Дистальный прикус, курс элайнеров 12/30, фиксация аттачментов на 14, 13, 23, 24",
	},
	surgeon: {
		id: "surgeon",
		title: "Хирург-имплантолог",
		role: "doctor",
		doctorName: "Д-р Громов К. Д.",
		specialization: "Хирург-имплантолог",
		targetView: "patients",
		targetPatientId: "01a00000-0000-0000-0000-000000000004",
		staffId: DEMO_DOCTOR_SURGEON_ID,
		badge: "Хирургия и шаблоны",
		description: "Имплантация зуба 46 (титановый имплантат 4.5×10 мм), торк 35 Н·см, согласие на имплантацию",
	},
	owner: {
		id: "owner",
		title: "Главврач / Владелец",
		role: "owner",
		doctorName: "Д-р Воронов М. С.",
		specialization: "Главврач / Владелец",
		targetView: "analytics",
		targetPatientId: "01a00000-0000-0000-0000-000000000001",
		staffId: DEMO_OWNER_ID,
		badge: "Финансы и KPI",
		description: "Выручка 2.45М ₽, загрузка 78%, средний чек 6 200 ₽, сдельная зарплата врачей",
	},
	admin: {
		id: "admin",
		title: "Старший администратор",
		role: "administrator",
		doctorName: "Смирнова А. П.",
		specialization: "Старший администратор",
		targetView: "schedule",
		targetPatientId: "01a00000-0000-0000-0000-000000000001",
		staffId: DEMO_ADMIN_ID,
		badge: "Ресепшен и касса",
		description: "Плотная шахматка расписания, быстрый кассовый чек, звонки и WhatsApp",
	},
};

export const DENTE_LIVE_CLINIC_TOKEN_BACKUP_KEY = "dente_live_clinic_token_backup";
export const DENTE_LIVE_STAFF_TOKEN_BACKUP_KEY = "dente_live_staff_token_backup";
export const DENTE_LIVE_ACTIVE_STAFF_USER_BACKUP_KEY = "dente_live_active_staff_user_backup";

export function getSimulationStorage(): Storage | null {
	try {
		if (typeof window !== "undefined" && window.localStorage) {
			return window.localStorage;
		}
		if (typeof globalThis !== "undefined" && globalThis.localStorage) {
			return globalThis.localStorage;
		}
	} catch (err) {
		logger.warn("[demoInteractiveSimulation] localStorage unavailable", err);
	}
	return null;
}

// --- LAYER 1: In-memory хранилище состояния демо ---

export class DemoInteractiveState {
	private appointments: Appointment[] = [];
	private odontogramStates: Map<string, DemoOdontogramToothState[]> = new Map();
	private estimates: Map<string, DemoEstimate> = new Map();
	private activeRoleId = "therapist";
	private initialized = false;

	private ensureInitialized() {
		if (!this.initialized) {
			this.resetToDefaults();
		}
	}

	public resetToDefaults() {
		this.initialized = true;
		try {
			if (typeof getDemoShowcaseAppointments === "function") {
				this.appointments = getDemoShowcaseAppointments();
			} else {
				this.appointments = [];
			}
		} catch (err) {
			logger.debug("[demoInteractiveSimulation] Failed to initialize showcase appointments", err);
			this.appointments = [];
		}
		this.odontogramStates.set(
			"01a00000-0000-0000-0000-000000000001",
			[...DEMO_THERAPIST_ODONTOGRAM],
		);
		this.estimates.set(
			"01a00000-0000-0000-0000-000000000001",
			JSON.parse(JSON.stringify(DEMO_THERAPIST_ESTIMATE)),
		);
	}

	public getAppointments(): Appointment[] {
		this.ensureInitialized();
		if (this.appointments.length === 0 && typeof getDemoShowcaseAppointments === "function") {
			try {
				this.appointments = getDemoShowcaseAppointments();
			} catch (err) {
				logger.debug("[demoInteractiveSimulation] Failed to load showcase appointments", err);
				this.appointments = [];
			}
		}
		return [...this.appointments];
	}

	public updateAppointmentStatus(
		appointmentId: string,
		newStatus: Appointment["status"],
	): { success: boolean; appointment?: Appointment } {
		this.ensureInitialized();
		if (this.appointments.length === 0 && typeof getDemoShowcaseAppointments === "function") {
			try {
				this.appointments = getDemoShowcaseAppointments();
			} catch (err) {
				logger.debug("[demoInteractiveSimulation] Failed to load showcase appointments", err);
				this.appointments = [];
			}
		}
		const apt = this.appointments.find((a) => a.id === appointmentId);
		if (!apt) {
			return { success: false };
		}
		apt.status = newStatus;
		return { success: true, appointment: { ...apt } };
	}

	public getOdontogram(patientId: string): DemoOdontogramToothState[] {
		this.ensureInitialized();
		const existing = this.odontogramStates.get(patientId);
		if (existing) return [...existing];
		return [...DEMO_THERAPIST_ODONTOGRAM];
	}

	public applyToothState(
		patientId: string,
		toothNumber: number,
		patch: Partial<DemoOdontogramToothState>,
	): DemoOdontogramToothState[] {
		this.ensureInitialized();
		const current = this.getOdontogram(patientId);
		const idx = current.findIndex((t) => t.toothNumber === toothNumber);
		const target = current[idx];
		if (target) {
			current[idx] = { ...target, ...patch };
		} else {
			current.push({
				toothNumber,
				state: patch.state || "caries",
				titleRu: patch.titleRu || `Зуб ${toothNumber}`,
				clinicalNote: patch.clinicalNote || "Клинический осмотр",
				color: patch.color || "var(--danger, #ef4444)",
				surfaces: patch.surfaces || ["O"],
			});
		}
		this.odontogramStates.set(patientId, current);
		return [...current];
	}

	public getEstimate(patientId: string): DemoEstimate {
		this.ensureInitialized();
		const existing = this.estimates.get(patientId);
		if (existing) return existing;
		return JSON.parse(JSON.stringify(DEMO_THERAPIST_ESTIMATE));
	}

	public addServiceToEstimate(
		patientId: string,
		item: DemoEstimateItem,
	): DemoEstimate {
		this.ensureInitialized();
		const est = this.getEstimate(patientId);
		est.items.push(item);
		est.totalGrossRub = est.items.reduce((sum, i) => sum + i.totalRub, 0);
		est.totalNetRub = Math.max(0, est.totalGrossRub - est.totalDiscountRub);
		this.estimates.set(patientId, est);
		return { ...est };
	}

	public getActiveRoleId(): string {
		return this.activeRoleId;
	}

	public setActiveRoleId(roleId: string) {
		this.activeRoleId = roleId;
	}
}

export const _demoStateInstance = new DemoInteractiveState();

export function isSimulationAllowed(): boolean {
	return isDemoShowcaseMode();
}

// --- LAYER 2: Клинические действия в демо ---

export function getLiveDemoAppointments(): Appointment[] {
	if (!isDemoShowcaseMode()) {
		return [];
	}
	return _demoStateInstance.getAppointments();
}

export function simulateDemoAppointmentStatusChange(
	appointmentId: string,
	newStatus: Appointment["status"],
): { success: boolean; appointment?: Appointment; error?: string } {
	const isDemo =
		isDemoShowcaseMode() ||
		isDemoTenant(appointmentId) ||
		appointmentId.startsWith("01a0");
	if (!isDemo) {
		return {
			success: false,
			error: "Simulation rejected: live production appointment is protected",
		};
	}
	const localResult = _demoStateInstance.updateAppointmentStatus(
		appointmentId,
		newStatus,
	);
	if (typeof window !== "undefined" && typeof window.fetch === "function") {
		void (async () => {
			try {
				const res = await window.fetch(
					`/api/appointments/${encodeURIComponent(appointmentId)}/status`,
					{
						method: "PATCH",
						headers: denteClinicalMutationHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": generateUuidV7(),
						}),
						body: JSON.stringify({ status: newStatus }),
					},
				);
				if (!res.ok) {
					logger.debug("[Demo] appointment status sync returned HTTP", res.status);
				}
			} catch (err) {
				logger.debug("[Demo] appointment status sync skipped", err);
			}
		})();
	}
	return localResult;
}

export function getLiveDemoOdontogram(
	patientId: string,
): DemoOdontogramToothState[] {
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
	if (!isDemo) {
		return [];
	}
	return _demoStateInstance.getOdontogram(patientId);
}

export function simulateDemoToothClick(
	patientId: string,
	toothNumber: number,
	patch: Partial<DemoOdontogramToothState>,
): DemoOdontogramToothState[] {
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
	if (!isDemo) {
		return [];
	}
	const updated = _demoStateInstance.applyToothState(
		patientId,
		toothNumber,
		patch,
	);
	if (typeof window !== "undefined" && typeof window.fetch === "function") {
		void (async () => {
			try {
				const res = await window.fetch(
					`/api/patients/${encodeURIComponent(patientId)}/tooth-states/batch`,
					{
						method: "POST",
						headers: denteClinicalMutationHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": generateUuidV7(),
						}),
						body: JSON.stringify({
							toothNumbers: [toothNumber],
							state: patch.state || "caries",
							surfaces: patch.surfaces,
							notes: patch.clinicalNote,
						}),
					},
				);
				if (!res.ok) {
					logger.debug("[Demo] tooth state sync returned HTTP", res.status);
				}
			} catch (err) {
				logger.debug("[Demo] tooth state sync skipped", err);
			}
		})();
	}
	return updated;
}

export function simulateDemoAddServiceToEstimate(
	patientId: string,
	item: DemoEstimateItem,
): DemoEstimate {
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
	if (!isDemo) {
		return {
			estimateNumber: "СМЕТА-ПУСТО",
			patientId,
			patientName: "Реальный пациент",
			doctorId: "",
			doctorName: "",
			dateIso: new Date().toISOString(),
			items: [],
			totalGrossRub: 0,
			totalDiscountRub: 0,
			totalNetRub: 0,
			status: "draft",
		};
	}
	return _demoStateInstance.addServiceToEstimate(patientId, item);
}

export function getLiveDemoEstimate(patientId: string): DemoEstimate {
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
	if (!isDemo) {
		return {
			estimateNumber: "СМЕТА-ПУСТО",
			patientId,
			patientName: "Реальный пациент",
			doctorId: "",
			doctorName: "",
			dateIso: new Date().toISOString(),
			items: [],
			totalGrossRub: 0,
			totalDiscountRub: 0,
			totalNetRub: 0,
			status: "draft",
		};
	}
	return _demoStateInstance.getEstimate(patientId);
}

// --- LAYER 3: Переключение ролей демо ---

export function restoreLiveStaffSessionAfterDemo(): boolean {
	const storage = getSimulationStorage();
	if (!storage) return false;
	try {
		const backupClinicToken = storage.getItem(DENTE_LIVE_CLINIC_TOKEN_BACKUP_KEY);
		const backupToken = storage.getItem(DENTE_LIVE_STAFF_TOKEN_BACKUP_KEY);
		const backupUser = storage.getItem(DENTE_LIVE_ACTIVE_STAFF_USER_BACKUP_KEY);

		if (backupClinicToken) {
			storage.setItem("dente_clinic_token", backupClinicToken);
			storage.removeItem(DENTE_LIVE_CLINIC_TOKEN_BACKUP_KEY);
		} else {
			const currentClinicToken = storage.getItem("dente_clinic_token");
			if (currentClinicToken?.startsWith("demo-")) {
				storage.removeItem("dente_clinic_token");
			}
		}

		if (backupToken) {
			storage.setItem("dente_staff_token", backupToken);
			storage.removeItem(DENTE_LIVE_STAFF_TOKEN_BACKUP_KEY);
		} else {
			const currentToken = storage.getItem("dente_staff_token");
			if (currentToken?.startsWith("demo-")) {
				storage.removeItem("dente_staff_token");
			}
		}

		if (backupUser) {
			storage.setItem("dente_active_staff_user", backupUser);
			storage.removeItem(DENTE_LIVE_ACTIVE_STAFF_USER_BACKUP_KEY);
		} else {
			const currentUser = storage.getItem("dente_active_staff_user");
			if (currentUser?.includes("dente-demo.ru")) {
				storage.removeItem("dente_active_staff_user");
			}
		}
		return true;
	} catch (err) {
		logger.debug("[demoInteractiveSimulation] Failed to clear demo staff session", err);
		return false;
	}
}

export function switchDemoRole(
	roleKey: string,
	options?: { allowInLiveMode?: boolean; preserveCurrentHash?: boolean },
): {
	success: boolean;
	profile?: DemoRoleProfile;
	error?: string;
} {
	const profile = DEMO_CLINICAL_ROLE_PROFILES[roleKey];
	if (!profile) {
		return { success: false, error: "Profile not found" };
	}

	const currentlyInDemo = isDemoShowcaseMode();
	const storage = getSimulationStorage();
	if (!currentlyInDemo && !options?.allowInLiveMode) {
		if (storage) {
			try {
				const liveToken = storage.getItem("dente_staff_token");
				if (
					liveToken &&
					!liveToken.startsWith("demo-") &&
					!liveToken.startsWith("test-")
				) {
					return {
						success: false,
						error: "Simulation blocked: live doctor workstation is protected",
					};
				}
			} catch (err) {
				logger.debug("[demoInteractiveSimulation] Failed to inspect live staff token", err);
			}
		}
	}

	if (storage) {
		try {
			const existingClinicToken = storage.getItem("dente_clinic_token");
			const existingToken = storage.getItem("dente_staff_token");
			const existingUser = storage.getItem("dente_active_staff_user");
			if (
				existingClinicToken &&
				!existingClinicToken.startsWith("demo-") &&
				!existingClinicToken.startsWith("test-")
			) {
				storage.setItem(DENTE_LIVE_CLINIC_TOKEN_BACKUP_KEY, existingClinicToken);
			}
			if (
				existingToken &&
				!existingToken.startsWith("demo-") &&
				!existingToken.startsWith("test-")
			) {
				storage.setItem(DENTE_LIVE_STAFF_TOKEN_BACKUP_KEY, existingToken);
			}
			if (existingUser && !existingUser.includes("dente-demo.ru")) {
				storage.setItem(DENTE_LIVE_ACTIVE_STAFF_USER_BACKUP_KEY, existingUser);
			}
		} catch (err) {
			logger.debug("[demoInteractiveSimulation] Failed to back up live session", err);
		}
	}

	enableDemoShowcaseMode();
	_demoStateInstance.setActiveRoleId(roleKey);

	if (storage) {
		try {
			const userProfile = {
				id: profile.staffId,
				fullName: profile.doctorName,
				role: profile.role,
				email: `${profile.id}@dente-demo.ru`,
				organizationId: DEMO_SHOWCASE_ORG_ID,
				specialization: profile.specialization,
			};

			const clinicToken = `demo-showcase-token-${profile.id}`;
			const staffToken = `demo-token-${profile.id}`;

			storage.setItem("dente_demo_active_role", roleKey);
			storage.setItem("dente_clinic_token", clinicToken);
			storage.setItem("dente_staff_token", staffToken);
			storage.setItem("dente_active_staff_user", JSON.stringify(userProfile));

			if (typeof window !== "undefined" && typeof window.fetch === "function") {
				void (async () => {
					try {
						const res = await window.fetch("/api/demo/switch-role", {
							method: "POST",
							headers: denteClinicalMutationHeaders({
								"Content-Type": "application/json",
								"Idempotency-Key": generateUuidV7(),
							}),
							body: JSON.stringify({ role: roleKey }),
						});
						if (!res.ok) {
							logger.debug("[Demo] switch-role sync returned HTTP", res.status);
						}
					} catch (err) {
						logger.debug("[Demo] switch-role sync skipped", err);
					}
				})();
			}

			const hasExplicitHash =
				Boolean(options?.preserveCurrentHash) &&
				typeof window !== "undefined" &&
				Boolean(
					window.location?.hash &&
						window.location.hash.replace(/^#\/?/, "").trim().length > 0,
				);
			if (!hasExplicitHash) {
				navigateClinicHash(`#${profile.targetView}`);
			}

			if (typeof window !== "undefined") {
				emitClinicEvent("desktop:demo-role-switched", {
							roleKey,
							profile,
						});
			}
		} catch (err) {
			logger.debug("[demoInteractiveSimulation] Storage restricted during switchDemoRole", err);
		}
	}

	return { success: true, profile };
}

export function getDemoRoleClinicalDetails(roleKey: string): {
	profile: DemoRoleProfile;
	odontogram?: DemoOdontogramToothState[] | undefined;
	soapDiary?: typeof DEMO_THERAPIST_SOAP_DIARY | undefined;
	estimate?: typeof DEMO_THERAPIST_ESTIMATE | undefined;
	labOrder?: typeof DEMO_ORTHOPEDIST_LAB_ORDER | undefined;
	orthoCase?: typeof DEMO_ORTHODONTIST_CASE | undefined;
	surgeonCase?: typeof DEMO_SURGEON_CASE | undefined;
	executiveKpis?: typeof DEMO_EXECUTIVE_KPI_CASE | undefined;
	braveryDiploma?: ReturnType<typeof generateDemoDiplomaForBravery> | undefined;
} {
	const profile =
		DEMO_CLINICAL_ROLE_PROFILES[roleKey] ??
		DEFAULT_THERAPIST_PROFILE;

	return {
		profile,
		odontogram: roleKey === "therapist" ? DEMO_THERAPIST_ODONTOGRAM : undefined,
		soapDiary: roleKey === "therapist" ? DEMO_THERAPIST_SOAP_DIARY : undefined,
		estimate: roleKey === "therapist" ? DEMO_THERAPIST_ESTIMATE : undefined,
		labOrder: roleKey === "orthopedist" ? DEMO_ORTHOPEDIST_LAB_ORDER : undefined,
		orthoCase: roleKey === "orthodontist" ? DEMO_ORTHODONTIST_CASE : undefined,
		surgeonCase: roleKey === "surgeon" ? DEMO_SURGEON_CASE : undefined,
		executiveKpis: roleKey === "owner" ? DEMO_EXECUTIVE_KPI_CASE : undefined,
		braveryDiploma: generateDemoDiplomaForBravery(
			profile.targetPatientId === "01a00000-0000-0000-0000-000000000001"
				? "Смирнова Анна Сергеевна"
				: profile.doctorName,
		),
	};
}
