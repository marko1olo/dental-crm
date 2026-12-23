import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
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

	if (patientId && appStore.dashboard?.patients) {
		const found = appStore.dashboard.patients.find((p) => p.id === patientId);
		if (found?.fullName) patientName = found.fullName;
		if (typeof found?.birthDate === "string" && found.birthDate.trim().length > 0) {
			patientBirthDate = found.birthDate.trim().slice(0, 10);
		}
		if (found?.allergies) {
			allergies = Array.isArray(found.allergies)
				? found.allergies.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
				: [String(found.allergies)];
		}
	}

	let todayScheduleSummary: string | undefined = undefined;
	const appointments = appStore.dashboard?.appointments;
	const patientsById = new Map<string, string>();
	if (Array.isArray(appStore.dashboard?.patients)) {
		for (const patient of appStore.dashboard.patients) {
			if (patient?.id && patient.fullName) {
				patientsById.set(patient.id, patient.fullName);
			}
		}
	}
	if (Array.isArray(appointments) && appointments.length > 0) {
		const readApptStart = (appt: (typeof appointments)[number]): string | undefined => {
			if (!appt) return undefined;
			if (typeof appt.startsAt === "string" && appt.startsAt) return appt.startsAt;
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
				const legacyApptName = isPlainRecord(appt)
					? readOptionalStringProp(appt, "patientName")
					: undefined;
				const pLabel = lookedUpName || legacyApptName || (appt.patientId ? `#${appt.patientId.slice(0, 8)}` : "пациент");
				return `${hhmm} ${pLabel} (${appt.status || "planned"})`;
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
	let activeDoctor: string | null = appStore.activeDoctorName ?? null;
	if (!activeDoctor && appStore.dashboard?.clinicSettings?.staff) {
		const staff = appStore.dashboard.clinicSettings.staff;
		const doc = staff.find((m: { role?: string; active?: boolean; fullName?: string }) => m.role === "doctor" && m.active);
		if (doc?.fullName) activeDoctor = doc.fullName;
	}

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

	const activeSurfaceSnapshot = appStore.activeSurfaceSnapshot ?? undefined;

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
		toothFormula: Object.keys(toothFormula).length > 0 ? toothFormula : undefined,
		diagnosesByTooth: Object.keys(diagnosesByTooth).length > 0 ? diagnosesByTooth : undefined,
		clinicalEmkContext: clinical043Context,
		clinical043Context,
		...(activeVisitId ? { additionalContext: { activeVisitId } } : {}),
	};
}
