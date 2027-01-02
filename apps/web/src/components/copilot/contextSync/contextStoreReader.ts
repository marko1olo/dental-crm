import { formatShortEntityCode } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import type { ActiveSurfaceSnapshot } from "../../../store/appStoreModules/types";
import { useCopilotStore } from "../../../store/copilotStore";
import {
	useModalOrchestratorStore,
	type OrchestratedModalSurface,
} from "../../../store/modalOrchestratorStore";
import { useActivePatientWorkspaceStore } from "../../../store/useActivePatientWorkspaceStore";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { loadStoredTeethData } from "../../odontogram/odontogramStorage";
import { type Clinical043Snapshot, type CopilotUiContext, getCanonicalViewName } from "./contextSyncTypes";
import { formatCopilotUiContextHeader } from "./contextHeaderFormatter";

declare global {
	interface Window {
		__denteCopilotContext?: CopilotUiContext;
		__denteSetCopilotContext?: (ctx: Partial<CopilotUiContext>) => void;
	}
}

export function syncCopilotContextToWindow(ctx: CopilotUiContext): void {
	if (typeof window !== "undefined") {
		window.__denteCopilotContext = ctx;
	}
}

export function enrichMessageWithUiContext(message: string, customCtx?: Partial<CopilotUiContext>): string {
	const trimmed = (message ?? "").trim();
	if (!trimmed) return "";
	if (trimmed.startsWith("[UI Context:")) return trimmed;
	const header = formatCopilotUiContextHeader(customCtx ?? getCurrentCopilotUiContext());
	return `${header}\n${trimmed}`;
}

interface CachedAppointmentLike {
	readonly id?: string | null | undefined;
	readonly startsAt?: string | null | undefined;
	readonly startAt?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly status?: string | null | undefined;
}

interface ClinicQueryCacheFallback {
	readonly appointments: CachedAppointmentLike[];
	readonly activeShiftId?: string | undefined;
	readonly treatmentPlansCount?: number | undefined;
	readonly openTasksCount?: number | undefined;
}

function extractRecordsArray(raw: unknown, nestedKeys: readonly string[]): Record<string, unknown>[] {
	if (Array.isArray(raw)) {
		return raw.filter(isPlainRecord);
	}
	if (!isPlainRecord(raw)) return [];
	for (const key of nestedKeys) {
		const candidate = raw[key];
		if (Array.isArray(candidate)) {
			return candidate.filter(isPlainRecord);
		}
	}
	return [];
}

function readClinicQueryCacheFallback(): ClinicQueryCacheFallback {
	const appointmentsById = new Map<string, CachedAppointmentLike>();
	const appointmentsNoId: CachedAppointmentLike[] = [];
	let activeShiftId: string | undefined;
	let treatmentPlansCount: number | undefined;
	let openTasksCount: number | undefined;

	const queries = denteQueryClient.getQueriesData({ queryKey: ["clinic"] });
	for (const [queryKey, data] of queries) {
		if (!Array.isArray(queryKey) || data === undefined || data === null) continue;
		const domain = typeof queryKey[2] === "string" ? queryKey[2] : "";
		if (domain === "schedule") {
			const items = extractRecordsArray(data, ["appointments", "items", "data"]);
			for (const item of items) {
				const startsAt =
					readOptionalStringProp(item, "startsAt") ?? readOptionalStringProp(item, "startAt");
				if (!startsAt) continue;
				const appt: CachedAppointmentLike = {
					id: readOptionalStringProp(item, "id"),
					startsAt,
					patientId: readOptionalStringProp(item, "patientId"),
					patientName: readOptionalStringProp(item, "patientName"),
					status: readOptionalStringProp(item, "status"),
				};
				if (appt.id) {
					appointmentsById.set(appt.id, appt);
				} else {
					appointmentsNoId.push(appt);
				}
			}
		} else if (domain === "billing" && queryKey[3] === "shift" && !activeShiftId) {
			if (isPlainRecord(data)) {
				const nestedShift = isPlainRecord(data.shift)
					? data.shift
					: isPlainRecord(data.activeShift)
						? data.activeShift
						: isPlainRecord(data.data)
							? data.data
							: data;
				const shiftStatus = readOptionalStringProp(nestedShift, "status");
				const id =
					readOptionalStringProp(nestedShift, "id") ??
					readOptionalStringProp(nestedShift, "shiftId");
				if (id && shiftStatus !== "closed") {
					activeShiftId = id;
				}
			}
		} else if (domain === "treatmentPlans") {
			const items = extractRecordsArray(data, ["treatmentPlans", "plans", "items", "data"]);
			if (items.length > 0) {
				treatmentPlansCount = Math.max(treatmentPlansCount ?? 0, items.length);
			}
		} else if (domain === "tasks" || domain === "clinicalTasks") {
			const items = extractRecordsArray(data, ["tasks", "items", "data"]);
			const openCount = items.filter((t) => {
				const st = readOptionalStringProp(t, "status");
				return st !== "done" && st !== "completed" && st !== "resolved" && st !== "dismissed";
			}).length;
			if (openCount > 0) {
				openTasksCount = Math.max(openTasksCount ?? 0, openCount);
			}
		}
	}

	return {
		appointments: [...appointmentsById.values(), ...appointmentsNoId],
		...(activeShiftId ? { activeShiftId } : {}),
		...(treatmentPlansCount !== undefined ? { treatmentPlansCount } : {}),
		...(openTasksCount !== undefined ? { openTasksCount } : {}),
	};
}

function clampSnapshotString(raw: string | undefined, maxLen: number): string | undefined {
	if (!raw) return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function readSurfaceStringProp(surface: OrchestratedModalSurface, key: string): string | undefined {
	if (!isPlainRecord(surface)) return undefined;
	return readOptionalStringProp(surface, key);
}

function readNestedSurfaceString(
	surface: OrchestratedModalSurface,
	containerKey: string,
	fieldKey: string,
): string | undefined {
	if (!isPlainRecord(surface)) return undefined;
	const nested = surface[containerKey];
	if (!isPlainRecord(nested)) return undefined;
	return readOptionalStringProp(nested, fieldKey);
}

function extractModalSurfaceSnapshot(
	surface: OrchestratedModalSurface | null,
	boundPatientId: string | null,
): ActiveSurfaceSnapshot | null {
	if (!surface) return null;
	const studioKind = clampSnapshotString(surface.kind, 80);
	if (!studioKind) return null;

	const subTab = clampSnapshotString(
		readSurfaceStringProp(surface, "initialTab") ??
			readSurfaceStringProp(surface, "section") ??
			readSurfaceStringProp(surface, "mode") ??
			readSurfaceStringProp(surface, "initialDocType"),
		80,
	);
	const activeStudyUid = clampSnapshotString(
		readSurfaceStringProp(surface, "studyId") ??
			readNestedSurfaceString(surface, "payload", "studyId"),
		160,
	);

	const invoiceId = clampSnapshotString(readSurfaceStringProp(surface, "invoiceId"), 120);
	const planId = clampSnapshotString(readSurfaceStringProp(surface, "planId"), 120);
	const orderId = clampSnapshotString(
		readNestedSurfaceString(surface, "payload", "orderId") ??
			readSurfaceStringProp(surface, "orderId"),
		120,
	);
	const rawToothNumber = isPlainRecord(surface) ? surface.toothNumber : undefined;
	const toothNumber =
		typeof rawToothNumber === "number" &&
		Number.isInteger(rawToothNumber) &&
		((rawToothNumber >= 11 && rawToothNumber <= 48) || (rawToothNumber >= 51 && rawToothNumber <= 85))
			? String(rawToothNumber)
			: undefined;
	const doctorId = clampSnapshotString(
		readNestedSurfaceString(surface, "detail", "doctorId") ??
			readSurfaceStringProp(surface, "doctorId"),
		120,
	);
	const modalPatientId = clampSnapshotString(
		readSurfaceStringProp(surface, "patientId") ??
			readNestedSurfaceString(surface, "payload", "patientId") ??
			(boundPatientId ?? undefined),
		120,
	);

	let entityId: string | undefined;
	let entityType: string | undefined;
	if (invoiceId) {
		entityId = invoiceId;
		entityType = "invoice";
	} else if (planId) {
		entityId = planId;
		entityType = "treatment_plan";
	} else if (orderId) {
		entityId = orderId;
		entityType = "lab_order";
	} else if (toothNumber) {
		entityId = toothNumber;
		entityType = "tooth";
	} else if (doctorId) {
		entityId = doctorId;
		entityType = "doctor_payroll";
	} else if (modalPatientId) {
		entityId = modalPatientId;
		entityType = "patient";
	}

	return {
		studioKind,
		...(subTab ? { subTab } : {}),
		...(entityId ? { entityId } : {}),
		...(entityType ? { entityType } : {}),
		...(activeStudyUid ? { activeStudyUid } : {}),
	};
}

export function getCurrentCopilotUiContext(): CopilotUiContext {
	const appStore = useAppStore.getState();
	const patientStore = usePatientStore.getState();
	const visitStore = useVisitStore.getState();

	const rawView = String(appStore.currentView ?? "shift");
	const canonical = getCanonicalViewName(rawView);
	const patientId = patientStore.selectedPatientId ?? appStore.activePatientId ?? appStore.dashboard?.activeVisit?.patientId ?? null;
	const activeVisitId = appStore.dashboard?.activeVisit?.id ?? null;

	const rawSettings = appStore.dashboard?.clinicSettings;
	const rawSettingsRec = isPlainRecord(rawSettings) ? rawSettings : undefined;
	const rawClinicMode =
		rawSettings?.profile?.mode ??
		(rawSettingsRec ? readOptionalStringProp(rawSettingsRec, "clinicMode") : undefined);
	const clinicMode = typeof rawClinicMode === "string" && rawClinicMode.trim().length > 0 ? rawClinicMode.trim() : undefined;
	const isSoloDoctor = clinicMode === "solo_doctor";
	const userRole = typeof appStore.selectedWorkspaceRole === "string" && appStore.selectedWorkspaceRole.trim().length > 0
		? appStore.selectedWorkspaceRole.trim()
		: undefined;

	const rawTz =
		rawSettings?.profile?.timezone ??
		(rawSettingsRec ? readOptionalStringProp(rawSettingsRec, "timezone") : undefined);
	const clinicTimezone =
		typeof rawTz === "string" && isValidIanaTimeZone(rawTz)
			? rawTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	const todayDateKey = getClinicTodayYmd(clinicTimezone);

	let patientName: string | null = null;
	let patientBirthDate: string | undefined = undefined;
	let allergies: string[] | undefined = undefined;

	if (patientId) {
		const dashPatient = appStore.dashboard?.patients?.find((p) => p.id === patientId);
		if (dashPatient?.fullName) patientName = dashPatient.fullName;
		if (typeof dashPatient?.birthDate === "string" && dashPatient.birthDate.trim().length > 0) {
			patientBirthDate = dashPatient.birthDate.trim().slice(0, 10);
		}
		if (dashPatient?.allergies) {
			allergies = Array.isArray(dashPatient.allergies)
				? dashPatient.allergies.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
				: [String(dashPatient.allergies)];
		}
		// Fallback for paginated / deep-linked patients outside dashboard.patients page 1.
		if (!patientName || !patientBirthDate || !allergies) {
			const patientQueries = denteQueryClient.getQueriesData({ queryKey: ["clinic"] });
			for (const [qKey, qData] of patientQueries) {
				if (!Array.isArray(qKey) || qKey[2] !== "patients" || !qData) continue;
				const direct = isPlainRecord(qData) && readOptionalStringProp(qData, "id") === patientId
					? qData
					: isPlainRecord(qData) && isPlainRecord(qData.patient) && readOptionalStringProp(qData.patient, "id") === patientId
						? qData.patient
						: extractRecordsArray(qData, ["items", "patients", "data"]).find(
								(item) => readOptionalStringProp(item, "id") === patientId,
							);
				if (!direct) continue;
				if (!patientName) {
					const fn = readOptionalStringProp(direct, "fullName") ?? readOptionalStringProp(direct, "full_name");
					if (fn?.trim()) patientName = fn.trim();
				}
				if (!patientBirthDate) {
					const bd = readOptionalStringProp(direct, "birthDate") ?? readOptionalStringProp(direct, "birth_date");
					if (bd?.trim()) patientBirthDate = bd.trim().slice(0, 10);
				}
				if (!allergies && direct.allergies !== undefined && direct.allergies !== null) {
					if (Array.isArray(direct.allergies)) {
						allergies = direct.allergies.filter(
							(item): item is string => typeof item === "string" && item.trim().length > 0,
						);
					} else if (typeof direct.allergies === "string" && direct.allergies.trim()) {
						allergies = [direct.allergies.trim()];
					}
				}
				if (patientName && patientBirthDate) break;
			}
		}
		const draft = patientStore.patientCoreDraft;
		if (!patientName && draft?.fullName?.trim() && patientStore.selectedPatientId === patientId) {
			patientName = draft.fullName.trim();
		}
		if (!patientBirthDate && draft?.birthDate?.trim() && patientStore.selectedPatientId === patientId) {
			patientBirthDate = draft.birthDate.trim().slice(0, 10);
		}
		if (
			!patientName &&
			useActivePatientWorkspaceStore.getState().activePatientId === patientId &&
			appStore.dashboard?.activeVisit?.patientId === patientId &&
			typeof appStore.dashboard.activeVisit.patientName === "string" &&
			appStore.dashboard.activeVisit.patientName.trim()
		) {
			patientName = appStore.dashboard.activeVisit.patientName.trim();
		}
	}

	let todayScheduleSummary: string | undefined = undefined;
	const rqFallback = readClinicQueryCacheFallback();
	const legacyAppointments = appStore.dashboard?.appointments;
	const appointments: readonly CachedAppointmentLike[] =
		Array.isArray(legacyAppointments) && legacyAppointments.length > 0
			? legacyAppointments
			: rqFallback.appointments;
	const patientsById = new Map<string, string>();
	if (Array.isArray(appStore.dashboard?.patients)) {
		for (const patient of appStore.dashboard.patients) {
			if (patient?.id && patient.fullName) {
				patientsById.set(patient.id, patient.fullName);
			}
		}
	}
	if (appointments.length > 0) {
		const readApptStart = (appt: CachedAppointmentLike): string | undefined => {
			if (!appt) return undefined;
			if (typeof appt.startsAt === "string" && appt.startsAt) return appt.startsAt;
			if (typeof appt.startAt === "string" && appt.startAt) return appt.startAt;
			return isPlainRecord(appt) ? readOptionalStringProp(appt, "startAt") : undefined;
		};
		const todayItems = appointments.filter((appt) => {
			const startIso = readApptStart(appt);
			if (!startIso) return false;
			const parsedMs = new Date(startIso).getTime();
			if (Number.isNaN(parsedMs)) return false;
			return formatInClinicTz(parsedMs, clinicTimezone, "YYYY-MM-DD") === todayDateKey;
		});
		if (todayItems.length > 0) {
			const sample = todayItems.slice(0, 5).map((appt) => {
				const startIso = readApptStart(appt) ?? "";
				const hhmm = formatInClinicTz(startIso, clinicTimezone, "HH:mm");
				const lookedUpName = appt.patientId ? patientsById.get(appt.patientId) : undefined;
				const legacyApptName =
					appt.patientName ||
					(isPlainRecord(appt) ? readOptionalStringProp(appt, "patientName") : undefined);
				const shortApptPatientCode = formatShortEntityCode(appt.patientId, 8);
				const pLabel = lookedUpName || legacyApptName || (shortApptPatientCode ? `#${shortApptPatientCode}` : "");
				return `${hhmm}${pLabel ? ` ${pLabel}` : ""} (${appt.status || "planned"})`;
			});
			todayScheduleSummary = `Сегодня (${todayDateKey}): ${todayItems.length} записей. Ближайшие: ${sample.join("; ")}`;
		}
	}

	const activeTooth = patientId ? (appStore.activeTooth ?? visitStore.activeToothNumber ?? null) : null;
	const rawSelectedTeeth = patientId
		? useActivePatientWorkspaceStore.getState().selectedTeethFdi
		: [];
	const selectedTeeth = rawSelectedTeeth
		.map((code) => Number.parseInt(String(code).trim(), 10))
		.filter((n) => Number.isInteger(n) && ((n >= 11 && n <= 48) || (n >= 51 && n <= 85)));
	const activeDoctor: string | null =
		appStore.activeDoctorName && appStore.activeDoctorName.trim().length > 0
			? appStore.activeDoctorName.trim()
			: null;

	const toothFormula: Record<string, string> = {};
	if (visitStore.visitToothStateByCode) {
		for (const [code, state] of Object.entries(visitStore.visitToothStateByCode)) {
			if (state && state !== "idle") toothFormula[code] = state;
		}
	}
	if (patientId) {
		const stored = loadStoredTeethData(patientId);
		if (stored && Array.isArray(stored)) {
			for (const t of stored) {
				if (!t || !t.toothNumber) continue;
				const st = String(t.state || "");
				if (st && st !== "Healthy" && st !== "idle" && st !== "0" && !toothFormula[String(t.toothNumber)]) {
					toothFormula[String(t.toothNumber)] = st;
				}
			}
		}
	}

	const diagnosesByTooth: Record<string, string> = {};
	if (visitStore.visitAiDiagnosesByCode) {
		for (const [code, diag] of Object.entries(visitStore.visitAiDiagnosesByCode)) {
			if (diag && diag.trim()) diagnosesByTooth[code] = diag.trim();
		}
	}

	const vForm = visitStore.visitNoteForm;
	let clinical043Context: Clinical043Snapshot | undefined = undefined;
	if (vForm) {
		const hasContent = Boolean(vForm.complaint?.trim()) || Boolean(vForm.anamnesis?.trim()) ||
			Boolean(vForm.objectiveStatus?.trim()) || Boolean(vForm.diagnosis?.trim()) || Boolean(vForm.treatmentPlan?.trim());
		if (hasContent) {
			clinical043Context = {
				complaints: vForm.complaint?.trim() || undefined,
				anamnesis: vForm.anamnesis?.trim() || undefined,
				objectiveStatus: vForm.objectiveStatus?.trim() || undefined,
				diagnosis: vForm.diagnosis?.trim() || undefined,
				treatmentPlan: vForm.treatmentPlan?.trim() || undefined,
			};
		}
	}

	const baseSurfaceSnapshot = appStore.activeSurfaceSnapshot ?? undefined;
	const modalState = useModalOrchestratorStore.getState();
	const modalSurfaceSnapshot = extractModalSurfaceSnapshot(
		modalState.active,
		modalState.boundPatientId,
	);
	const sameStudioKind =
		!baseSurfaceSnapshot?.studioKind ||
		!modalSurfaceSnapshot?.studioKind ||
		baseSurfaceSnapshot.studioKind === modalSurfaceSnapshot.studioKind;
	const resolvedShiftId = rqFallback.activeShiftId && !baseSurfaceSnapshot?.activeShiftId
		? rqFallback.activeShiftId
		: baseSurfaceSnapshot?.activeShiftId;
	const activeSurfaceSnapshot: ActiveSurfaceSnapshot | undefined = modalSurfaceSnapshot
		? {
				...(sameStudioKind ? (baseSurfaceSnapshot ?? {}) : {}),
				...(baseSurfaceSnapshot?.periodFilter ? { periodFilter: baseSurfaceSnapshot.periodFilter } : {}),
				...(baseSurfaceSnapshot?.lastUiError ? { lastUiError: baseSurfaceSnapshot.lastUiError } : {}),
				...modalSurfaceSnapshot,
				...(resolvedShiftId ? { activeShiftId: resolvedShiftId } : {}),
			}
		: baseSurfaceSnapshot || rqFallback.activeShiftId
			? {
					...(baseSurfaceSnapshot ?? {}),
					...(resolvedShiftId ? { activeShiftId: resolvedShiftId } : {}),
				}
			: undefined;

	const rawFocusedEntity = useCopilotStore.getState().focusedEntity;
	const isViewFresh =
		!rawFocusedEntity?.sourceView ||
		getCanonicalViewName(rawFocusedEntity.sourceView).canonicalKey === canonical.canonicalKey;
	const isPatientFresh =
		!rawFocusedEntity ||
		rawFocusedEntity.kind !== "patient" ||
		!rawFocusedEntity.id ||
		!patientId ||
		rawFocusedEntity.id === patientId;
	const focusedEntity =
		rawFocusedEntity && isViewFresh && isPatientFresh
			? {
					kind: rawFocusedEntity.kind,
					label: rawFocusedEntity.label,
					...(rawFocusedEntity.id !== undefined ? { id: rawFocusedEntity.id } : {}),
					...(rawFocusedEntity.summary !== undefined
						? { summary: rawFocusedEntity.summary }
						: {}),
				}
			: undefined;

	const additionalContext: Record<string, unknown> = {
		...(activeVisitId ? { activeVisitId } : {}),
		...(rqFallback.activeShiftId ? { activeShiftId: rqFallback.activeShiftId } : {}),
		...(rqFallback.treatmentPlansCount !== undefined
			? { treatmentPlansCount: rqFallback.treatmentPlansCount }
			: {}),
		...(rqFallback.openTasksCount !== undefined
			? { openTasksCount: rqFallback.openTasksCount }
			: {}),
		...(modalSurfaceSnapshot?.studioKind ? { openModalKind: modalSurfaceSnapshot.studioKind } : {}),
		...(modalSurfaceSnapshot?.subTab ? { openModalSubTab: modalSurfaceSnapshot.subTab } : {}),
		...(modalState.backStack.length > 0 ? { modalStackDepth: modalState.backStack.length } : {}),
		...(focusedEntity ? { focusedEntity } : {}),
	};

	return {
		view: canonical.canonicalKey,
		viewLabel: canonical.labelRu,
		patientId,
		patientName,
		...(patientBirthDate ? { patientBirthDate } : {}),
		activeVisitId,
		allergies,
		activeTooth,
		...(selectedTeeth.length > 0 ? { selectedTeeth } : {}),
		activeDoctor,
		...(userRole ? { userRole } : {}),
		...(clinicMode ? { clinicMode } : {}),
		isSoloDoctor,
		clinicTimezone,
		todayDateKey,
		...(todayScheduleSummary ? { todayScheduleSummary } : {}),
		...(activeSurfaceSnapshot ? { activeSurfaceSnapshot } : {}),
		...(focusedEntity ? { focusedEntity } : {}),
		toothFormula: Object.keys(toothFormula).length > 0 ? toothFormula : undefined,
		diagnosesByTooth: Object.keys(diagnosesByTooth).length > 0 ? diagnosesByTooth : undefined,
		clinicalEmkContext: clinical043Context,
		clinical043Context,
		...(Object.keys(additionalContext).length > 0 ? { additionalContext } : {}),
	};
}
