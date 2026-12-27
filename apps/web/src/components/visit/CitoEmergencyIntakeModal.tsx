/**
 * CitoEmergencyIntakeModal.tsx — Модалка экстренного приёма с острой болью (F4, <15 сек).
 *
 * Инварианты (8e, 8x, 8zg, 8am, 8bi, 8bm):
 * - 2 основных поля: ФИО + Телефон (DenteMaskedInput), оба с голосовой диктовкой;
 * - Опциональные быстрые чип-теги (Жалоба и Зуб) — только спокойный клинический язык без дев-жаргона;
 * - Поиск существующего пациента без переключения раскладки (smartClinicSearch);
 * - Кнопка «Начать приём» (Primary CTA) НИКОГДА не disabled — при пустых данных переводит
 *   фокус на нужное поле и показывает понятную подсказку;
 * - Реальный идемпотентный путь БД: POST /api/patients (с обработкой 409 дубля) ->
 *   POST /api/appointments (isCito + allowEmergencyOverride) -> POST /api/appointments/:id/visit.
 */

import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	generateUuidV7,
	type Appointment,
	type Dashboard,
	type Patient,
	type Visit,
} from "@dental/shared";
import { AlertCircle, Mic, MicOff, Phone, Search, UserPlus } from "lucide-react";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { useUnsavedGuard } from "../../hooks/useUnsavedGuard";
import { createPatientRecord, PatientConflictError } from "../../services/patientsApi";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { useHotkeyScope } from "../../lib/hotkeys/HotkeyScopeRegistry";
import { useClinicDomainInvalidation } from "../../lib/query/useClinicDomainInvalidation";
import { searchSmartClinicItems } from "../../lib/search/smartClinicSearch";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { fromDateTimeLocalValue } from "../../utils/dateTimeUtils";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import {
	DenteMaskedInput,
	extractRfPhoneNationalDigits,
	formatRfPhoneMask,
	toRfPhoneE164,
} from "../ui/DenteMaskedInput";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { showToast } from "../GlobalToast";

export interface CitoInitialSlotContext {
	readonly dateKey?: string | null | undefined;
	readonly startsAt?: string | null | undefined;
	readonly doctorUserId?: string | null | undefined;
	readonly chairId?: string | null | undefined;
}

export interface CitoIntakeSuccessResult {
	readonly patient: Patient;
	readonly appointment: Appointment;
	readonly visit: Visit | null;
}

export interface CitoEmergencyIntakeModalProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly dashboard?: Dashboard | null | undefined;
	readonly initialContext?: CitoInitialSlotContext | null | undefined;
	readonly onSuccess?: ((result: CitoIntakeSuccessResult) => void) | undefined;
}

const CITO_COMPLAINT_CHIPS = [
	"Острая боль",
	"Отёк / флюс",
	"Выпала пломба",
	"Травма зуба",
] as const;

const CITO_QUICK_TEETH = [16, 26, 36, 46, 11, 21, 37, 47] as const;

type ApiFetchFn = typeof fetch;

interface ParsedRecord {
	readonly [key: string]: unknown;
}

function asRecord(val: unknown): ParsedRecord | null {
	if (typeof val !== "object" || val === null || Array.isArray(val)) {
		return null;
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(val)) {
		out[k] = v;
	}
	return out;
}

function readStr(rec: ParsedRecord | null, key: string): string | undefined {
	if (!rec) return undefined;
	const v = rec[key];
	return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function unwrapDataEnvelope(json: unknown): unknown {
	const rec = asRecord(json);
	if (rec && "data" in rec && rec.data !== undefined) {
		return rec.data;
	}
	return json;
}

function extractEntityId(val: unknown): string | null {
	const rec = asRecord(val);
	return readStr(rec, "id") ?? null;
}

function parsePatientCandidate(val: unknown): Patient | null {
	const rec = asRecord(val);
	const id = readStr(rec, "id");
	if (!rec || !id) return null;
	const nowIso = new Date().toISOString();
	return {
		id,
		organizationId: readStr(rec, "organizationId") ?? "",
		status: readStr(rec, "status") === "archived" ? "archived" : "active",
		fullName: readStr(rec, "fullName") ?? "Срочный пациент",
		birthDate: typeof rec.birthDate === "string" ? rec.birthDate : null,
		gender: null,
		phone: typeof rec.phone === "string" ? rec.phone : null,
		email: typeof rec.email === "string" ? rec.email : null,
		notes: typeof rec.notes === "string" ? rec.notes : null,
		administrativeProfile: null,
		balanceRub: typeof rec.balanceRub === "number" ? rec.balanceRub : 0,
		balanceKopecks: typeof rec.balanceKopecks === "number" ? rec.balanceKopecks : 0,
		createdAt: readStr(rec, "createdAt") ?? nowIso,
		updatedAt: readStr(rec, "updatedAt") ?? nowIso,
	};
}

function parseAppointmentCandidate(
	val: unknown,
	fallback: {
		patientId: string;
		startsAt: string;
		endsAt: string;
		reason: string;
		doctorUserId?: string | null;
		chairId?: string | null;
	},
): Appointment | null {
	const rec = asRecord(val);
	const id = readStr(rec, "id");
	if (!rec || !id) return null;
	const nowIso = new Date().toISOString();
	return {
		id,
		organizationId: readStr(rec, "organizationId") ?? "",
		patientId: readStr(rec, "patientId") ?? fallback.patientId,
		doctorUserId: readStr(rec, "doctorUserId") ?? fallback.doctorUserId ?? null,
		chairId: readStr(rec, "chairId") ?? fallback.chairId ?? null,
		status: "in_treatment",
		startsAt: readStr(rec, "startsAt") ?? fallback.startsAt,
		endsAt: readStr(rec, "endsAt") ?? fallback.endsAt,
		reason: readStr(rec, "reason") ?? fallback.reason,
		comment: typeof rec.comment === "string" ? rec.comment : null,
		isCito: true,
		createdAt: readStr(rec, "createdAt") ?? nowIso,
	};
}

function parseVisitCandidate(
	val: unknown,
	fallback: { patientId: string; appointmentId: string },
): Visit | null {
	const rec = asRecord(val);
	const id = readStr(rec, "id");
	if (!rec || !id) return null;
	const nowIso = new Date().toISOString();
	const rawStatus = readStr(rec, "status");
	const status: Visit["status"] =
		rawStatus === "signed" || rawStatus === "voided" ? rawStatus : "draft";
	return {
		id,
		organizationId: readStr(rec, "organizationId") ?? "",
		patientId: readStr(rec, "patientId") ?? fallback.patientId,
		appointmentId: readStr(rec, "appointmentId") ?? fallback.appointmentId,
		status,
		revision: typeof rec.revision === "number" ? rec.revision : 1,
		complaint: typeof rec.complaint === "string" ? rec.complaint : null,
		anamnesis: typeof rec.anamnesis === "string" ? rec.anamnesis : null,
		objectiveStatus: typeof rec.objectiveStatus === "string" ? rec.objectiveStatus : null,
		diagnosis: typeof rec.diagnosis === "string" ? rec.diagnosis : null,
		treatmentPlan: typeof rec.treatmentPlan === "string" ? rec.treatmentPlan : null,
		doctorSummary: typeof rec.doctorSummary === "string" ? rec.doctorSummary : null,
		createdAt: readStr(rec, "createdAt") ?? nowIso,
		updatedAt: readStr(rec, "updatedAt") ?? nowIso,
	};
}

function resolveDutyDoctorAndChair(
	dashboard: Dashboard | null | undefined,
	initialContext?: CitoInitialSlotContext | null,
): { doctorUserId: string | null; chairId: string | null; timezone?: string | undefined } {
	const staff = dashboard?.clinicSettings?.staff ?? [];
	const activeDoctors = staff.filter(
		(m) => m.active && (m.role === "doctor" || m.role === "owner"),
	);
	const dutyDoctor =
		(initialContext?.doctorUserId
			? activeDoctors.find((d) => d.id === initialContext.doctorUserId)
			: null) ||
		activeDoctors.find(
			(d) =>
				d.specialties?.includes("therapist") ||
				d.specialties?.includes("surgeon") ||
				d.specialties?.includes("universal"),
		) ||
		activeDoctors[0] ||
		null;

	const chairs = (dashboard?.clinicSettings?.chairs ?? []).filter((c) => c.active);
	const chair =
		(initialContext?.chairId
			? chairs.find((c) => c.id === initialContext.chairId)
			: null) ||
		chairs[0] ||
		null;

	const clinicSettingsRec = asRecord(asRecord(dashboard)?.clinicSettings);
	const profileRec = asRecord(clinicSettingsRec?.profile);

	return {
		doctorUserId: dutyDoctor?.id ?? initialContext?.doctorUserId ?? null,
		chairId: chair?.id ?? initialContext?.chairId ?? null,
		timezone: readStr(profileRec, "timezone"),
	};
}

function buildCitoTimeWindow(
	initialContext?: CitoInitialSlotContext | null,
	timezone?: string,
): { startsAt: string; endsAt: string } {
	let startMs = Date.now();
	if (initialContext?.startsAt) {
		const parsed = Date.parse(initialContext.startsAt);
		if (Number.isFinite(parsed)) {
			startMs = parsed;
		}
	} else if (initialContext?.dateKey) {
		const tzCandidate = timezone?.trim();
		const tz = tzCandidate && isValidIanaTimeZone(tzCandidate) ? tzCandidate : DEFAULT_CLINIC_TIMEZONE;
		const hhmm = formatInClinicTz(new Date(), tz, "HH:mm");
		const iso = fromDateTimeLocalValue(`${initialContext.dateKey}T${hhmm}`, timezone);
		const parsed = Date.parse(iso);
		if (Number.isFinite(parsed)) {
			startMs = parsed;
		}
	}
	const endMs = startMs + 20 * 60_000;
	return {
		startsAt: new Date(startMs).toISOString(),
		endsAt: new Date(endMs).toISOString(),
	};
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
	const rec = asRecord(payload);
	if (!rec) return fallback;
	if (typeof rec.message === "string" && rec.message.trim().length > 0) {
		return rec.message.trim();
	}
	if (typeof rec.error === "string" && rec.error.trim().length > 0) {
		return rec.error.trim();
	}
	return fallback;
}

export interface CitoIntakeIdempotencyKeys {
	readonly patient: string;
	readonly patientAllowDuplicate: string;
	readonly appointment: string;
	readonly visit: string;
}

const RFC9562_UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createCitoIntakeIdempotencyKeys(): CitoIntakeIdempotencyKeys {
	return {
		patient: generateUuidV7(),
		patientAllowDuplicate: generateUuidV7(),
		appointment: generateUuidV7(),
		visit: generateUuidV7(),
	};
}

function resolveValidUuidKey(candidate?: string): string {
	const trimmed = candidate?.trim();
	return trimmed && RFC9562_UUID_REGEX.test(trimmed) ? trimmed : generateUuidV7();
}

export interface ExecuteCitoIntakeParams {
	readonly fullName: string;
	readonly phone: string;
	readonly selectedPatient?: Patient | null | undefined;
	readonly complaint: string;
	readonly toothNumber?: number | null | undefined;
	readonly dashboard?: Dashboard | null | undefined;
	readonly initialContext?: CitoInitialSlotContext | null | undefined;
	readonly fetchImpl?: ApiFetchFn | undefined;
	readonly idempotencyKeys?: Partial<CitoIntakeIdempotencyKeys> | undefined;
}

/**
 * Выполняет реальный идемпотентный цикл экстренного приёма в API:
 * 1) Подбор или создание карточки пациента (с честным разбором 409 дубля);
 * 2) Создание CITO-записи в статусе "in_treatment" (allowEmergencyOverride: true);
 * 3) Открытие клинического визита POST /api/appointments/:id/visit.
 */
export async function executeCitoEmergencyIntake({
	fullName,
	phone,
	selectedPatient,
	complaint,
	toothNumber,
	dashboard,
	initialContext,
	fetchImpl = fetch,
	idempotencyKeys,
}: ExecuteCitoIntakeParams): Promise<CitoIntakeSuccessResult> {
	const cleanName = fullName.trim();
	const e164Phone = toRfPhoneE164(phone);
	const patientIdempotencyKey = resolveValidUuidKey(idempotencyKeys?.patient);
	const patientAllowDupIdempotencyKey = resolveValidUuidKey(
		idempotencyKeys?.patientAllowDuplicate,
	);
	const appointmentIdempotencyKey = resolveValidUuidKey(idempotencyKeys?.appointment);
	const visitIdempotencyKey = resolveValidUuidKey(idempotencyKeys?.visit);
	const cleanReason =
		toothNumber !== null && toothNumber !== undefined
			? `${complaint} (зуб ${toothNumber})`
			: complaint;

	let patient: Patient | null = selectedPatient ?? null;

	// 1. Поиск локального совпадения по полному телефону (чтобы не плодить дубли при 10 цифрах)
	if (!patient && e164Phone && dashboard?.patients) {
		const nat = extractRfPhoneNationalDigits(e164Phone);
		const existingByPhone = dashboard.patients.find(
			(p) => extractRfPhoneNationalDigits(p.phone ?? "") === nat,
		);
		if (existingByPhone) {
			patient = existingByPhone;
		}
	}

	// 2. Создание пациента, если не найден
	if (!patient) {
		const createPatientBody: Record<string, unknown> = {
			fullName: cleanName,
			notes: `Экстренный приём: ${cleanReason}`,
			isEmergencyOrPrimary: true,
		};
		if (e164Phone) {
			createPatientBody.phone = e164Phone;
		}

		if (fetchImpl === fetch) {
			try {
				const rawCreated = await createPatientRecord(createPatientBody, {
					idempotencyKey: patientIdempotencyKey,
				});
				const parsed = parsePatientCandidate(rawCreated);
				if (!parsed) {
					throw new Error("Сервер не вернул идентификатор карточки пациента.");
				}
				patient = parsed;
			} catch (err: unknown) {
				if (err instanceof PatientConflictError && err.status === 409) {
					const conflictRec = asRecord(unwrapDataEnvelope(err.duplicateData));
					const candidateObj =
						parsePatientCandidate(conflictRec?.candidate) ??
						parsePatientCandidate(conflictRec?.existingPatient) ??
						parsePatientCandidate(conflictRec?.duplicate);
					if (candidateObj) {
						patient = candidateObj;
					} else {
						const retryRaw = await createPatientRecord(
							{ ...createPatientBody, allowDuplicate: true },
							{ idempotencyKey: patientAllowDupIdempotencyKey },
						);
						const retryPatient = parsePatientCandidate(retryRaw);
						if (!retryPatient) {
							throw new Error("Сервер вернул некорректный ответ при создании пациента.");
						}
						patient = retryPatient;
					}
				} else {
					throw err;
				}
			}
		} else {
			const createPatientRes = await fetchImpl("/api/patients", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": patientIdempotencyKey,
				}),
				body: JSON.stringify(createPatientBody),
			});

			if (createPatientRes.ok) {
				const json = await createPatientRes.json();
				const parsed = parsePatientCandidate(unwrapDataEnvelope(json));
				if (!parsed) {
					throw new Error("Сервер не вернул идентификатор карточки пациента.");
				}
				patient = parsed;
			} else if (createPatientRes.status === 409) {
				let conflictPayload: unknown = null;
				try {
					conflictPayload = await createPatientRes.json();
				} catch (err: unknown) {
					clientLogger.warn("[CITO] failed to parse 409 payload", err);
				}
				const conflictRec = asRecord(unwrapDataEnvelope(conflictPayload));
				const candidateObj =
					parsePatientCandidate(conflictRec?.candidate) ??
					parsePatientCandidate(conflictRec?.existingPatient) ??
					parsePatientCandidate(conflictRec?.duplicate);

				if (candidateObj) {
					patient = candidateObj;
				} else {
					const retryRes = await fetchImpl("/api/patients", {
						method: "POST",
						headers: denteClinicalMutationHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": patientAllowDupIdempotencyKey,
						}),
						body: JSON.stringify({
							...createPatientBody,
							allowDuplicate: true,
						}),
					});
					if (!retryRes.ok) {
						let errJson: unknown = null;
						try {
							errJson = await retryRes.json();
						} catch (err: unknown) {
							clientLogger.warn("[CITO] failed to parse retry patient error", err);
						}
						throw new Error(
							extractApiErrorMessage(errJson, "Не удалось оформить карточку пациента."),
						);
					}
					const retryPatient = parsePatientCandidate(
						unwrapDataEnvelope(await retryRes.json()),
					);
					if (!retryPatient) {
						throw new Error("Сервер вернул некорректный ответ при создании пациента.");
					}
					patient = retryPatient;
				}
			} else {
				let errJson: unknown = null;
				try {
					errJson = await createPatientRes.json();
				} catch (err: unknown) {
					clientLogger.warn("[CITO] failed to parse patient error", err);
				}
				throw new Error(
					extractApiErrorMessage(errJson, `Ошибка создания пациента (${createPatientRes.status}).`),
				);
			}
		}
	}

	// 3. Создание экстренного CITO-слота сразу в кресле
	const { doctorUserId, chairId, timezone } = resolveDutyDoctorAndChair(
		dashboard,
		initialContext,
	);
	const { startsAt, endsAt } = buildCitoTimeWindow(initialContext, timezone);

	const appointmentBody: Record<string, unknown> = {
		patientId: patient.id,
		status: "in_treatment",
		startsAt,
		endsAt,
		reason: cleanReason,
		isCito: true,
		allowEmergencyOverride: true,
	};
	if (doctorUserId) appointmentBody.doctorUserId = doctorUserId;
	if (chairId) appointmentBody.chairId = chairId;
	if (toothNumber !== null && toothNumber !== undefined) {
		appointmentBody.toothNumber = toothNumber;
	}

	const createApptRes = await fetchImpl("/api/appointments", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": appointmentIdempotencyKey,
		}),
		body: JSON.stringify(appointmentBody),
	});

	if (!createApptRes.ok) {
		let errJson: unknown = null;
		try {
			errJson = await createApptRes.json();
		} catch (err: unknown) {
			clientLogger.warn("[CITO] failed to parse appointment error", err);
		}
		throw new Error(
			extractApiErrorMessage(errJson, `Не удалось создать срочную запись (${createApptRes.status}).`),
		);
	}

	const apptJson = unwrapDataEnvelope(await createApptRes.json());
	const apptRec = asRecord(apptJson);
	const appointment = parseAppointmentCandidate(apptRec?.appointment ?? apptRec, {
		patientId: patient.id,
		startsAt,
		endsAt,
		reason: cleanReason,
		doctorUserId,
		chairId,
	});
	if (!appointment) {
		throw new Error("Сервер не вернул запись расписания для открытия приёма.");
	}

	// 4. Немедленное открытие клинического визита
	const openVisitRes = await fetchImpl(
		`/api/appointments/${encodeURIComponent(appointment.id)}/visit`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": visitIdempotencyKey,
			}),
			body: JSON.stringify({}),
		},
	);

	if (!openVisitRes.ok) {
		let errJson: unknown = null;
		try {
			errJson = await openVisitRes.json();
		} catch (err: unknown) {
			clientLogger.warn("[CITO] failed to parse visit open error", err);
		}
		throw new Error(
			extractApiErrorMessage(errJson, `Запись создана, но не удалось открыть карту приёма (${openVisitRes.status}).`),
		);
	}

	const visitPayload = asRecord(unwrapDataEnvelope(await openVisitRes.json()));
	const visit = parseVisitCandidate(visitPayload?.visit, {
		patientId: patient.id,
		appointmentId: appointment.id,
	});

	return {
		patient,
		appointment,
		visit,
	};
}

export const CitoEmergencyIntakeModal: React.FC<CitoEmergencyIntakeModalProps> = ({
	open,
	onClose,
	dashboard,
	initialContext,
	onSuccess,
}) => {
	const invalidateClinicDomains = useClinicDomainInvalidation();
	const [fullName, setFullName] = useState("");
	const [phone, setPhone] = useState("");
	const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
	const [complaint, setComplaint] = useState<string>(CITO_COMPLAINT_CHIPS[0]);
	const [toothNumber, setToothNumber] = useState<number | null>(null);
	const [validationError, setValidationError] = useState<string | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const fullNameInputRef = useRef<HTMLInputElement | null>(null);
	const phoneInputRef = useRef<HTMLInputElement | null>(null);
	const submitIdempotencyKeysRef = useRef<CitoIntakeIdempotencyKeys | null>(null);

	useHotkeyScope("modal", open, "cito-emergency-intake");

	const resetDraft = useCallback(() => {
		setFullName("");
		setPhone("");
		setSelectedPatient(null);
		setComplaint(CITO_COMPLAINT_CHIPS[0]);
		setToothNumber(null);
		setValidationError(null);
		setSubmitError(null);
		setIsSubmitting(false);
		submitIdempotencyKeysRef.current = null;
	}, []);

	const isDirty = Boolean(
		open && (fullName.trim().length > 0 || extractRfPhoneNationalDigits(phone).length > 0),
	);

	useUnsavedGuard({
		isDirty: isDirty && !isSubmitting,
		enabled: open,
		beforeUnloadMessage: "Данные экстренного приёма не сохранены. Закрыть окно?",
	});

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	useEffect(() => {
		if (!open) {
			resetDraft();
			return;
		}
		const timer = setTimeout(() => {
			fullNameInputRef.current?.focus();
		}, 60);
		return () => clearTimeout(timer);
	}, [open, resetDraft]);

	const nameDictation = useUnifiedDictation({
		context: "patient",
		onResult: (text) => {
			const clean = text.trim();
			if (!clean) return;
			setSelectedPatient(null);
			setFullName((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
			setValidationError(null);
		},
	});

	const phoneDictation = useUnifiedDictation({
		context: "patient",
		onResult: (text) => {
			const formatted = formatRfPhoneMask(text);
			if (!formatted) return;
			setSelectedPatient(null);
			setPhone(formatted);
			setValidationError(null);
		},
	});

	const matchedPatients = useMemo(() => {
		const patients = dashboard?.patients ?? [];
		const q = `${fullName} ${extractRfPhoneNationalDigits(phone)}`.trim();
		if (q.length < 2 || selectedPatient || patients.length === 0) return [];
		return searchSmartClinicItems(
			patients,
			q,
			(p) => ({
				text: [p.fullName, p.notes],
				phones: [p.phone],
			}),
			4,
		).map((r) => r.item);
	}, [dashboard?.patients, fullName, phone, selectedPatient]);

	const handlePickExistingPatient = (patient: Patient) => {
		submitIdempotencyKeysRef.current = null;
		setSelectedPatient(patient);
		setFullName(patient.fullName || "");
		setPhone(patient.phone ? formatRfPhoneMask(patient.phone) : "");
		setValidationError(null);
		setSubmitError(null);
	};

	const handleSubmit = async () => {
		if (isSubmitting) return;
		setSubmitError(null);

		const cleanName = fullName.trim();
		const phoneDigits = extractRfPhoneNationalDigits(phone);

		if (!selectedPatient && cleanName.length < 2) {
			setValidationError("Укажите ФИО пациента или выберите карточку из подсказки.");
			fullNameInputRef.current?.focus();
			return;
		}

		if (phoneDigits.length > 0 && phoneDigits.length < 10) {
			setValidationError("Введите 10 цифр телефона либо очистите поле.");
			phoneInputRef.current?.focus();
			return;
		}

		setValidationError(null);
		setIsSubmitting(true);

		try {
			if (!submitIdempotencyKeysRef.current) {
				submitIdempotencyKeysRef.current = createCitoIntakeIdempotencyKeys();
			}
			const result = await executeCitoEmergencyIntake({
				fullName: cleanName || selectedPatient?.fullName || "Срочный пациент",
				phone,
				selectedPatient,
				complaint,
				toothNumber,
				dashboard,
				initialContext,
				idempotencyKeys: submitIdempotencyKeysRef.current,
			});

			usePatientStore.getState().setSelectedPatientId(result.patient.id);
			useAppStore.setState((state) => {
				if (!state.dashboard) return state;
				const prevPatients = state.dashboard.patients ?? [];
				const hasPatient = prevPatients.some((p) => p.id === result.patient.id);
				const prevAppts = state.dashboard.appointments ?? [];
				const hasAppt = prevAppts.some((a) => a.id === result.appointment.id);
				return {
					dashboard: {
						...state.dashboard,
						patients: hasPatient ? prevPatients : [result.patient, ...prevPatients],
						appointments: hasAppt ? prevAppts : [result.appointment, ...prevAppts],
						...(result.visit ? { activeVisit: result.visit } : {}),
					},
				};
			});

			void invalidateClinicDomains(["dashboard", "patients", "schedule", "visit"]);
			useAppStore.getState().setCurrentView("visit");
			navigateClinicHash({
				view: "visit",
				patientId: result.patient.id,
				...(result.visit?.id ? { visitId: result.visit.id } : {}),
				preserveParams: true,
			});
			showToast(`Экстренный приём открыт: ${result.patient.fullName}`, "success");
			onSuccess?.(result);
			resetDraft();
			onClose();
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message
					? err.message
					: "Не удалось начать экстренный приём. Проверьте связь и повторите.";
			setSubmitError(msg);
			clientLogger.warn("[CitoEmergencyIntakeModal] submit failed", err);
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleClose}
			title="Острая боль (срочный приём)"
			mobileTitle="Острая боль (срочно)"
			subtitle="Оформление за пару секунд и мгновенный переход в кресло"
			size="sm"
			dirty={isDirty && !isSubmitting}
			testId="cito-emergency-intake-modal"
			footer={
				<div className="w-full flex items-center justify-end gap-3">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={handleClose}
						data-testid="cito-cancel-btn"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						loading={isSubmitting}
						onClick={() => void handleSubmit()}
						data-testid="cito-start-visit-btn"
					>
						Начать приём
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4">
				{submitError && (
					<div
						role="alert"
						data-testid="cito-submit-error"
						className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] text-[var(--bad-fg)] text-xs flex items-start gap-2"
					>
						<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
						<div className="flex-1 min-w-0 space-y-1">
							<p className="m-0 font-medium">{submitError}</p>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => void handleSubmit()}
								className="!h-auto !min-h-0 !px-0 underline font-semibold text-current"
							>
								Повторить попытку
							</DenteButton>
						</div>
					</div>
				)}

				<div className="space-y-3">
					<DenteInput
						ref={fullNameInputRef}
						label="ФИО пациента"
						placeholder="Например: Соколов Алексей"
						value={fullName}
						onChange={(e) => {
							submitIdempotencyKeysRef.current = null;
							setSelectedPatient(null);
							setFullName(e.target.value);
							if (validationError) setValidationError(null);
						}}
						onClear={() => {
							setSelectedPatient(null);
							setFullName("");
						}}
						leftIcon={<UserPlus />}
						error={validationError && !phone ? validationError : undefined}
						voiceContext="patient"
						onVoiceTrigger={() => {
							if (nameDictation.isRecording) {
								void nameDictation.stopDictation();
							} else {
								void nameDictation.startDictation();
							}
						}}
						isVoiceListening={nameDictation.isRecording}
						data-testid="cito-patient-name-input"
					/>

					<DenteMaskedInput
						ref={phoneInputRef}
						mask="phone"
						label="Телефон"
						value={phone}
						onValueChange={(formatted) => {
							submitIdempotencyKeysRef.current = null;
							setSelectedPatient(null);
							setPhone(formatted);
							if (validationError) setValidationError(null);
						}}
						leftIcon={<Phone />}
						error={validationError && (phone.length > 0 || fullName.trim().length >= 2) ? validationError : undefined}
						rightSlot={
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => {
									if (phoneDictation.isRecording) {
										void phoneDictation.stopDictation();
									} else {
										void phoneDictation.startDictation();
									}
								}}
								aria-label={phoneDictation.isRecording ? "Остановить диктовку телефона" : "Продиктовать телефон"}
								title={phoneDictation.isRecording ? "Остановить диктовку" : "Продиктовать телефон"}
								className={`!w-7 !h-7 max-md:!w-10 max-md:!h-10 !px-0 rounded-md ${
									phoneDictation.isRecording
										? "bg-rose-500/15 text-[var(--bad-fg)] animate-pulse"
										: "text-[var(--ink-muted)] hover:text-[var(--primary)]"
								}`}
							>
								{phoneDictation.isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
							</DenteButton>
						}
						data-testid="cito-patient-phone-input"
					/>
				</div>

				{/* Живые совпадения существующих пациентов */}
				{matchedPatients.length > 0 && (
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2 space-y-1">
						<div className="px-2 py-0.5 text-xs font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
							<Search className="w-3.5 h-3.5 shrink-0" />
							<span>Найдены в картотеке — нажмите, чтобы выбрать:</span>
						</div>
						{matchedPatients.map((candidate) => (
							<DenteButton
								key={candidate.id}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => handlePickExistingPatient(candidate)}
								data-testid={`cito-match-patient-${candidate.id}`}
								className="w-full justify-between px-2.5 py-2 max-md:min-h-[44px] hover:bg-[var(--paper)]"
							>
								<span className="font-semibold truncate">{candidate.fullName}</span>
								<span className="font-mono text-[var(--ink-muted)] shrink-0">
									{candidate.phone || "без телефона"}
								</span>
							</DenteButton>
						))}
					</div>
				)}

				{selectedPatient && (
					<div className="px-3 py-2 rounded-xl border border-[var(--primary)]/30 bg-[var(--teal-soft)]/50 text-xs flex items-center justify-between gap-2">
						<span className="text-[var(--ink)] font-medium truncate">
							Выбрана карта: {selectedPatient.fullName}
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setSelectedPatient(null)}
							className="!h-auto !min-h-0 !px-0 text-xs font-semibold text-[var(--primary)] hover:underline shrink-0"
						>
							Новый пациент
						</DenteButton>
					</div>
				)}

				{/* Быстрые чипы жалобы */}
				<div className="space-y-1.5">
					<span className="block text-xs font-medium text-[var(--ink-muted)]">
						Причина обращения
					</span>
					<div className="flex flex-wrap gap-1.5">
						{CITO_COMPLAINT_CHIPS.map((chip) => {
							const active = complaint === chip;
							return (
								<DenteButton
									key={chip}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setComplaint(chip)}
									data-testid={`cito-complaint-chip-${chip}`}
									className={`h-8 max-md:min-h-[44px] px-3 text-xs font-medium ${
										active
											? "!bg-[var(--teal-surface,rgba(13,148,136,0.12))] !border-[var(--primary)] !text-[var(--primary-hover,#0f766e)] dark:!bg-teal-500/20 dark:!border-teal-400 dark:!text-teal-200"
											: ""
									}`}
								>
									{chip}
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* Опциональный выбор беспокоящего зуба */}
				<div className="space-y-1.5">
					<span className="block text-xs font-medium text-[var(--ink-muted)]">
						Беспокоящий зуб (необязательно)
					</span>
					<div className="grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap">
						{CITO_QUICK_TEETH.map((num) => {
							const active = toothNumber === num;
							return (
								<DenteButton
									key={num}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setToothNumber((prev) => (prev === num ? null : num))}
									data-testid={`cito-tooth-chip-${num}`}
									className={`h-8 min-w-[38px] max-md:w-full max-md:min-h-[44px] max-md:min-w-[44px] px-2.5 text-xs font-mono font-semibold ${
										active
											? "!bg-[var(--teal-surface,rgba(13,148,136,0.12))] !border-[var(--primary)] !text-[var(--primary-hover,#0f766e)] dark:!bg-teal-500/20 dark:!border-teal-400 dark:!text-teal-200"
											: ""
									}`}
								>
									{num}
								</DenteButton>
							);
						})}
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
