import { create } from "zustand";
import { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { getDenteAuthHeaders } from "../lib/denteRequestHeaders";
import {
	fetchLeadPipelineMetricsApi,
	fetchLeadStageHistoryApi,
	transitionLeadStageApi,
} from "../services/marketingApi";
import { getDemoShowcaseLeads } from "../utils/demoModeEngine";
import { logger } from "../utils/logger";

export type LeadStatus =
	| "new"
	| "contacted"
	| "consult_booked"
	| "showed_up"
	| "no_answer"
	| "trash"
	| "converted";

export const LEAD_STATUS_VALUES: readonly LeadStatus[] = [
	"new",
	"contacted",
	"consult_booked",
	"showed_up",
	"no_answer",
	"trash",
	"converted",
] as const;

export interface Lead {
	id: string;
	organizationId?: string | undefined;
	name: string;
	patientName?: string | null | undefined;
	patientId?: string | null | undefined;
	phone?: string | undefined;
	source?: string | undefined;
	status: LeadStatus;
	assignedDoctorId?: string | null | undefined;
	notes?: string | null | undefined;
	expectedRevenue?: string | undefined;
	createdAt?: string | Date | null | undefined;
	stageEnteredAt?: string | Date | null | undefined;
	lastContactedAt?: string | Date | null | undefined;
	priority?: ("urgent" | "high" | "normal") | undefined;
	clinicalTags?: string[] | undefined;
	audioRecordUrl?: string | null | undefined;
	transcriptionSnippet?: string | null | undefined;
	audioDurationSeconds?: number | undefined;
	existingPatient?: {
		id: string;
		fullName: string;
	} | null | undefined;
	dropReason?: string | null | undefined;
	utmSource?: string | null | undefined;
	utmMedium?: string | null | undefined;
	utmCampaign?: string | null | undefined;
	utmContent?: string | null | undefined;
	utmTerm?: string | null | undefined;
	utm_source?: string | null | undefined;
	utm_medium?: string | null | undefined;
	utm_campaign?: string | null | undefined;
	utm_content?: string | null | undefined;
	utm_term?: string | null | undefined;
	metadata?: Record<string, unknown> | null | undefined;
}

export interface ConvertLeadToAppointmentPayload {
	appointmentStart?: string | null | undefined;
	appointmentEnd?: string | null | undefined;
	chairId?: string | null | undefined;
	doctorId?: string | null | undefined;
	organizationId?: string | undefined;
	reason?: string | null | undefined;
	comment?: string | null | undefined;
	consentMedical?: boolean | null | undefined;
	consentMarketing?: boolean | null | undefined;
}

export interface ConvertLeadResult {
	patient: unknown;
	appointment: unknown;
	hasAppointmentDates?: boolean;
}

interface LeadsState {
	leads: Lead[];
	isLoading: boolean;
	error: string | null;
	pipelineMetrics: Record<string, unknown> | null;
	stageHistoryByLeadId: Record<string, readonly Record<string, unknown>[]>;
	fetchLeads: () => Promise<void>;
	fetchPipelineMetrics: (signal?: AbortSignal) => Promise<Record<string, unknown> | null>;
	fetchLeadStageHistory: (
		leadId: string,
		signal?: AbortSignal,
	) => Promise<readonly Record<string, unknown>[]>;
	updateLeadStatus: (
		id: string,
		status: LeadStatus,
		options?: { reason?: string; dropReason?: string },
	) => Promise<void>;
	transitionLeadStage: (
		id: string,
		toStage: LeadStatus,
		options?: {
			reason?: string | null | undefined;
			dropReason?: string | null | undefined;
			notes?: string | null | undefined;
			priority?: Lead["priority"] | undefined;
		},
	) => Promise<void>;
	batchUpdateStage: (
		leadIds: string[],
		toStage: LeadStatus,
		options?: { reason?: string; assignedDoctorId?: string | null },
	) => Promise<void>;
	updateLeadDetails: (
		id: string,
		details: Partial<Omit<Lead, "id">>,
	) => Promise<void>;
	addLead: (lead: Omit<Lead, "id" | "status">) => Promise<void>;
	/** Permanent remove via DELETE /api/leads/:id — not the trash column. */
	deleteLead: (id: string) => Promise<void>;
	/** Converts lead into patient and appointment in <= 2 clicks without blocking */
	convertLeadToAppointment: (
		id: string,
		payload: ConvertLeadToAppointmentPayload,
	) => Promise<ConvertLeadResult>;
	/** Direct action: create patient from lead without appointment or bureaucratic barriers */
	createPatientFromLead: (
		id: string,
	) => Promise<{
		success: boolean;
		patient: unknown;
		alreadyExisted?: boolean;
		message?: string;
	}>;
	wsUpdate: (lead: Lead) => void;
}

const rawMetaEnv: Record<string, unknown> | undefined =
	typeof import.meta !== "undefined" ? import.meta.env : undefined;
const API_URL =
	rawMetaEnv && typeof rawMetaEnv.VITE_API_URL === "string"
		? rawMetaEnv.VITE_API_URL
		: "/api";

const leadStatusSchema = z.enum([
	"new",
	"contacted",
	"consult_booked",
	"showed_up",
	"no_answer",
	"trash",
	"converted",
]);

const convertLeadResultSchema = z.object({
	patient: z.unknown(),
	appointment: z.unknown(),
	hasAppointmentDates: z.boolean().optional(),
});

const createPatientFromLeadResultSchema = z.object({
	success: z.boolean(),
	patient: z.unknown(),
	alreadyExisted: z.boolean().optional(),
	message: z.string().optional(),
});

function isLeadRecord(value: unknown): value is Lead {
	if (typeof value !== "object" || value === null) return false;
	const id = Reflect.get(value, "id");
	const name = Reflect.get(value, "name");
	const status = Reflect.get(value, "status");
	return (
		typeof id === "string" &&
		typeof name === "string" &&
		leadStatusSchema.safeParse(status).success
	);
}

function extractPartialLeadPatch(value: unknown): Partial<Lead> {
	if (typeof value !== "object" || value === null) return {};
	const patch: Partial<Lead> = {};
	const name = Reflect.get(value, "name");
	if (typeof name === "string") patch.name = name;
	const status = Reflect.get(value, "status");
	const parsedStatus = leadStatusSchema.safeParse(status);
	if (parsedStatus.success) patch.status = parsedStatus.data;
	const phone = Reflect.get(value, "phone");
	if (typeof phone === "string") patch.phone = phone;
	const source = Reflect.get(value, "source");
	if (typeof source === "string") patch.source = source;
	const notes = Reflect.get(value, "notes");
	if (typeof notes === "string" || notes === null) patch.notes = notes;
	const expectedRevenue = Reflect.get(value, "expectedRevenue");
	if (typeof expectedRevenue === "string") patch.expectedRevenue = expectedRevenue;
	const assignedDoctorId = Reflect.get(value, "assignedDoctorId");
	if (typeof assignedDoctorId === "string" || assignedDoctorId === null) {
		patch.assignedDoctorId = assignedDoctorId;
	}
	const dropReason = Reflect.get(value, "dropReason");
	if (typeof dropReason === "string" || dropReason === null) patch.dropReason = dropReason;
	const priority = Reflect.get(value, "priority");
	if (priority === "urgent" || priority === "high" || priority === "normal") {
		patch.priority = priority;
	}
	return patch;
}

export function parseConvertLeadResult(raw: unknown): ConvertLeadResult {
	const data = unwrapApiEnvelope(raw);
	const parsed = convertLeadResultSchema.safeParse(data);
	if (!parsed.success) {
		throw new Error("Некорректный ответ сервера при записи лида на приём.");
	}
	return {
		patient: parsed.data.patient,
		appointment: parsed.data.appointment,
		...(parsed.data.hasAppointmentDates !== undefined
			? { hasAppointmentDates: parsed.data.hasAppointmentDates }
			: {}),
	};
}

export function parseCreatePatientFromLeadResult(raw: unknown): {
	success: boolean;
	patient: unknown;
	alreadyExisted?: boolean;
	message?: string;
} {
	const data = unwrapApiEnvelope(raw);
	const parsed = createPatientFromLeadResultSchema.safeParse(data);
	if (!parsed.success) {
		throw new Error("Некорректный ответ сервера при создании карты пациента из лида.");
	}
	return {
		success: parsed.data.success,
		patient: parsed.data.patient,
		...(parsed.data.alreadyExisted !== undefined
			? { alreadyExisted: parsed.data.alreadyExisted }
			: {}),
		...(parsed.data.message !== undefined ? { message: parsed.data.message } : {}),
	};
}

/**
 * MESSAGE-FIRST: prefer Cyrillic `payload.message` from API ValidationError
 * over hardcoded English ("Failed to …"). Same rule as convert's
 * bookingFailureMessage and workspace profile — API already returns RU:
 * «Проверьте поля лида: нужно непустое имя.» / «Проверьте статус лида.»
 *
 * Technical English error codes are not operator-facing; fall back to a
 * short RU status-based line so the board never shows "Failed to fetch leads".
 */
async function leadsFailureMessage(
	response: Response,
	fallbackRu: string,
): Promise<string> {
	let serverMessage = "";
	try {
		const rawPayload: unknown = await response.json();
		const unwrapped = unwrapApiEnvelope(rawPayload);
		const candidate = isPlainRecord(unwrapped) && typeof unwrapped.message === "string"
			? unwrapped
			: isPlainRecord(rawPayload)
				? rawPayload
				: null;
		if (candidate && typeof candidate.message === "string") {
			serverMessage = candidate.message.trim();
		}
	} catch (err: unknown) {
		logger.debug("[leadsStore] Failed to parse error response JSON:", err);
	}
	if (
		serverMessage &&
		serverMessage !== "Internal Server Error" &&
		/[А-Яа-яЁё]/.test(serverMessage)
	) {
		return serverMessage;
	}
	if (response.status === 401 || response.status === 403) {
		return "Нет доступа к обращениям. Войдите как сотрудник клиники и повторите.";
	}
	if (response.status === 404) {
		return "Обращение не найдено: его уже удалили или записали. Обновите доску.";
	}
	return fallbackRu;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
	return getDenteAuthHeaders(extra);
}

function generateIdempotencyKey(): string {
	return generateUuidV7();
}

export const useLeadsStore = create<LeadsState>((set, get) => ({
	leads: [],
	isLoading: false,
	error: null,
	pipelineMetrics: null,
	stageHistoryByLeadId: {},
	fetchPipelineMetrics: async (signal) => {
		try {
			const metrics = await fetchLeadPipelineMetricsApi(signal ? { signal } : undefined);
			set({ pipelineMetrics: metrics });
			return metrics;
		} catch (e: unknown) {
			if (signal?.aborted) return null;
			logger.warn("[leadsStore] fetchPipelineMetrics failed:", e);
			throw e;
		}
	},
	fetchLeadStageHistory: async (leadId, signal) => {
		const history = await fetchLeadStageHistoryApi(leadId, signal ? { signal } : undefined);
		set((state) => ({
			stageHistoryByLeadId: {
				...state.stageHistoryByLeadId,
				[leadId]: history,
			},
		}));
		return history;
	},
	fetchLeads: async () => {
		set({ isLoading: true, error: null });
		try {
			const res = await fetch(`${API_URL}/leads`, {
				headers: authHeaders(),
			});
			if (!res.ok) {
				throw new Error(
					await leadsFailureMessage(
						res,
						"Обращения не загружены: сервер не принял запрос. Проверьте связь и повторите.",
					),
				);
			}
			const raw: unknown = await res.json();
			const data = unwrapApiEnvelope(raw);
			const parsed = Array.isArray(data) ? data.filter(isLeadRecord) : [];
			set({
				leads:
					parsed.length === 0 && isDemoShowcaseMode()
						? getDemoShowcaseLeads()
						: parsed,
				isLoading: false,
			});
		} catch (e: unknown) {
			if (isDemoShowcaseMode()) {
				set({
					leads: getDemoShowcaseLeads(),
					error: null,
					isLoading: false,
				});
				return;
			}
			const message =
				e instanceof Error && e.message
					? e.message
					: "Обращения не загружены: нет связи с сервером.";
			// Network / English browser noise → RU operator line
			const operatorFacing =
				/[А-Яа-яЁё]/.test(message) &&
				!/\b(Failed to fetch|TypeError|NetworkError)\b/i.test(message)
					? message
					: "Обращения не загружены: нет связи с сервером. Проверьте, что кабинет открыт, и нажмите «Повторить».";
			set({ error: operatorFacing, isLoading: false });
		}
	},
	updateLeadStatus: async (id, status, options) => {
		// Optimistic update
		const previousLeads = get().leads;
		const dropReason = options?.dropReason || options?.reason;
		set({
			leads: previousLeads.map((l) =>
				l.id === id
					? {
							...l,
							status,
							...(dropReason
								? {
										dropReason,
								  }
								: {}),
					  }
					: l,
			),
		});

		try {
			const res = await fetch(`${API_URL}/leads/${id}/status`, {
				method: "PATCH",
				headers: authHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateIdempotencyKey(),
				}),
				body: JSON.stringify({ status, dropReason, reason: dropReason }),
			});
			if (!res.ok) {
				set({ leads: previousLeads });
				throw new Error(
					await leadsFailureMessage(
						res,
						"Статус обращения не изменён. Проверьте данные и повторите.",
					),
				);
			}
		} catch (e: unknown) {
			set({ leads: previousLeads });
			logger.error("updateLeadStatus Error:", e);
			// Rethrow so Kanban can toast the RU server message (gameplay).
			if (e instanceof Error) throw e;
			throw new Error("Статус обращения не изменён: нет связи с сервером.");
		}
	},
	transitionLeadStage: async (id, toStage, options) => {
		const previousLeads = get().leads;
		const dropReason = options?.dropReason ?? options?.reason ?? undefined;
		set({
			leads: previousLeads.map((l) =>
				l.id === id
					? {
							...l,
							status: toStage,
							...(dropReason !== undefined ? { dropReason } : {}),
							...(options?.notes !== undefined ? { notes: options.notes } : {}),
							...(options?.priority !== undefined ? { priority: options.priority } : {}),
						}
					: l,
			),
		});
		try {
			await transitionLeadStageApi(
				id,
				{
					toStage,
					...(dropReason !== undefined ? { dropReason, reason: dropReason } : {}),
					...(options?.notes !== undefined ? { notes: options.notes } : {}),
					...(options?.priority !== undefined ? { priority: options.priority } : {}),
				},
				{ idempotencyKey: generateIdempotencyKey() },
			);
		} catch (e: unknown) {
			set({ leads: previousLeads });
			logger.error("transitionLeadStage Error:", e);
			if (e instanceof Error) throw e;
			throw new Error("Этап обращения не изменён: нет связи с сервером.");
		}
	},
	batchUpdateStage: async (leadIds, toStage, options) => {
		if (leadIds.length === 0) return;
		const previousLeads = get().leads;
		const now = new Date();
		set({
			leads: previousLeads.map((l) =>
				leadIds.includes(l.id)
					? {
							...l,
							status: toStage,
							stageEnteredAt: now,
							...(options?.assignedDoctorId !== undefined
								? { assignedDoctorId: options.assignedDoctorId }
								: {}),
					  }
					: l,
			),
		});

		try {
			const res = await fetch(`${API_URL}/leads/batch-stage`, {
				method: "POST",
				headers: authHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateIdempotencyKey(),
				}),
				body: JSON.stringify({
					leadIds,
					toStage,
					reason: options?.reason,
					assignedDoctorId: options?.assignedDoctorId,
				}),
			});

			if (!res.ok) {
				set({ leads: previousLeads });
				throw new Error(
					await leadsFailureMessage(
						res,
						"Не удалось выполнить пакетный перенос обращений.",
					),
				);
			}

			const raw: unknown = await res.json();
			const data = unwrapApiEnvelope(raw);
			const rawLeads = isPlainRecord(data) ? data.leads : undefined;
			if (Array.isArray(rawLeads)) {
				const validLeads = rawLeads.filter(isLeadRecord);
				const updatedMap = new Map(validLeads.map((l) => [l.id, l]));
				set({
					leads: get().leads.map((l) => updatedMap.get(l.id) ?? l),
				});
			}
		} catch (e: unknown) {
			set({ leads: previousLeads });
			logger.error("batchUpdateStage Error:", e);
			if (e instanceof Error) throw e;
			throw new Error(
				"Пакетный перенос обращений не удался: нет связи с сервером.",
			);
		}
	},
	addLead: async (leadData) => {
		try {
			const res = await fetch(`${API_URL}/leads`, {
				method: "POST",
				headers: authHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateIdempotencyKey(),
				}),
				body: JSON.stringify(leadData),
			});
			if (!res.ok) {
				throw new Error(
					await leadsFailureMessage(
						res,
						"Лид не создан. Проверьте поля и повторите.",
					),
				);
			}
			const raw: unknown = await res.json();
			const leadCandidate = unwrapApiEnvelope(raw);
			if (!isLeadRecord(leadCandidate)) {
				throw new Error("Некорректный ответ сервера при создании лида.");
			}
			set({ leads: [...get().leads, leadCandidate] });
		} catch (e: unknown) {
			logger.error("addLead Error:", e);
			if (e instanceof Error) throw e;
			throw new Error("Лид не создан: нет связи с сервером.");
		}
	},
	updateLeadDetails: async (id, details) => {
		try {
			const res = await fetch(`${API_URL}/leads/${id}`, {
				method: "PATCH",
				headers: authHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateIdempotencyKey(),
				}),
				body: JSON.stringify(details),
			});
			if (!res.ok) {
				throw new Error(
					await leadsFailureMessage(
						res,
						"Лид не сохранён. Проверьте поля и повторите.",
					),
				);
			}
			const raw: unknown = await res.json();
			const updatedData = unwrapApiEnvelope(raw);
			const updatedLead = isLeadRecord(updatedData)
				? updatedData
				: extractPartialLeadPatch(updatedData);
			set({
				leads: get().leads.map((l) =>
					l.id === id ? { ...l, ...updatedLead } : l,
				),
			});
		} catch (e: unknown) {
			logger.error("updateLeadDetails Error:", e);
			if (e instanceof Error) throw e;
			throw new Error("Лид не сохранён: нет связи с сервером.");
		}
	},
	convertLeadToAppointment: async (id, payload) => {
		try {
			const res = await fetch(`${API_URL}/leads/${id}/convert`, {
				method: "POST",
				headers: authHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateIdempotencyKey(),
				}),
				body: JSON.stringify(payload),
			});
			if (!res.ok) {
				throw new Error(
					await leadsFailureMessage(
						res,
						"Запись не создана: сервер не принял запрос.",
					),
				);
			}
			const json: unknown = unwrapApiEnvelope(await res.json());
			const result = parseConvertLeadResult(json);
			const nextStatus: LeadStatus =
				(result.hasAppointmentDates ?? Boolean(payload.appointmentStart))
					? "consult_booked"
					: "converted";
			set({
				leads: get().leads.map((l) =>
					l.id === id ? { ...l, status: nextStatus } : l,
				),
			});
			return result;
		} catch (e: unknown) {
			logger.error("convertLeadToAppointment Error:", e);
			if (e instanceof Error) throw e;
			throw new Error("Не удалось записать лида: нет связи с сервером.");
		}
	},
	/*
	 * Permanent DELETE /api/leads/:id — distinct from drag-to-trash status.
	 * Trash column keeps the card for review; this removes the row from the DB.
	 * Optimistic remove + rollback so the board never lies about still-present leads.
	 */
	deleteLead: async (id) => {
		const previousLeads = get().leads;
		set({ leads: previousLeads.filter((l) => l.id !== id) });
		try {
			const res = await fetch(`${API_URL}/leads/${id}`, {
				method: "DELETE",
				headers: authHeaders({
					"Idempotency-Key": generateIdempotencyKey(),
				}),
			});
			if (!res.ok) {
				set({ leads: previousLeads });
				throw new Error(
					await leadsFailureMessage(
						res,
						"Обращение не удалено. Проверьте доступ и повторите.",
					),
				);
			}
		} catch (e: unknown) {
			set({ leads: previousLeads });
			logger.error("deleteLead Error:", e);
			if (e instanceof Error) throw e;
			throw new Error("Обращение не удалено: нет связи с сервером.");
		}
	},
	createPatientFromLead: async (id) => {
		try {
			const res = await fetch(`${API_URL}/leads/${id}/create-patient`, {
				method: "POST",
				headers: authHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateIdempotencyKey(),
				}),
				body: JSON.stringify({}),
			});
			if (!res.ok) {
				throw new Error(
					await leadsFailureMessage(
						res,
						"Не удалось создать карту пациента из лида.",
					),
				);
			}
			const raw: unknown = unwrapApiEnvelope(await res.json());
			const data = parseCreatePatientFromLeadResult(raw);
			set({
				leads: get().leads.map((l) =>
					l.id === id ? { ...l, status: "converted" } : l,
				),
			});
			return data;
		} catch (e: unknown) {
			logger.error("createPatientFromLead Error:", e);
			if (e instanceof Error) throw e;
			throw new Error(
				"Не удалось создать пациента из лида: нет связи с сервером.",
			);
		}
	},
	wsUpdate: (updatedLead) => {
		const leads = get().leads;
		const exists = leads.find((l) => l.id === updatedLead.id);
		if (exists) {
			set({
				leads: leads.map((l) => (l.id === updatedLead.id ? updatedLead : l)),
			});
		} else {
			set({ leads: [...leads, updatedLead] });
		}
	},
}));
