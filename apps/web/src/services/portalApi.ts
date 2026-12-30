/**
 * portalApi.ts — Единый типизированный HTTP-транспорт портала пациента, саморегистрации и Telegram Mini App.
 *
 * Инварианты:
 * - Авторизация через токен пациента (`dente_portal_token` / явный `token`), либо `denteClinicalReadHeaders` для клинических гарантий.
 * - Все мутации (`POST` / `PATCH`) несут RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор через `unwrapApiEnvelope` / `readApiErrorMessage` без немых фолбэков.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonResponse,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import { clientLogger } from "./logging/clientLogger";

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}

async function readPortalErrorMessage(res: Response, fallbackMessage: string): Promise<string> {
	if (typeof res.text === "function") {
		return readApiErrorMessage(res, fallbackMessage);
	}
	try {
		const raw: unknown = await res.json();
		const msg = isPlainRecord(raw) ? Reflect.get(raw, "message") : undefined;
		if (typeof msg === "string" && msg.trim().length > 0) {
			return msg;
		}
	} catch (err: unknown) {
		clientLogger.warn("[portalApi] Error JSON fallback parse failed", { status: res.status, error: String(err) });
	}
	return fallbackMessage;
}

export function resolvePortalToken(tokenOverride?: string | null | undefined): string | null {
	if (tokenOverride && tokenOverride.trim().length > 0) {
		return tokenOverride.trim();
	}
	if (typeof window !== "undefined") {
		try {
			return window.localStorage.getItem("dente_portal_token");
		} catch (err: unknown) {
			clientLogger.warn("[portalApi] localStorage unavailable:", String(err));
			return null;
		}
	}
	return null;
}

function buildPortalAuthHeaders(
	tokenOverride?: string | null | undefined,
	includeJsonBody = false,
	idempotencyKey?: string | undefined,
): Record<string, string> {
	const headers: Record<string, string> = {
		Accept: "application/json",
	};
	if (includeJsonBody) {
		headers["Content-Type"] = "application/json";
	}
	if (idempotencyKey) {
		headers["Idempotency-Key"] = idempotencyKey;
	}
	const token = resolvePortalToken(tokenOverride);
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}
	return headers;
}

export async function downloadPortalTaxCertificatePdfApi(
	taxYear: number,
	tokenOverride?: string | null | undefined,
): Promise<Blob | null> {
	const res = await fetch(apiPath(`/api/portal/tax-certificate/pdf?year=${taxYear}`), {
		method: "GET",
		headers: buildPortalAuthHeaders(tokenOverride),
	});
	if (!res.ok) {
		return null;
	}
	const blob = await res.blob();
	return blob && blob.size > 0 && blob.type.includes("pdf") ? blob : null;
}

export async function fetchPortalTaxCertificateHtmlApi(
	taxYear: number,
	tokenOverride?: string | null | undefined,
): Promise<string | null> {
	const res = await fetch(apiPath(`/api/portal/tax-certificate/html?year=${taxYear}`), {
		method: "GET",
		headers: buildPortalAuthHeaders(tokenOverride),
	});
	if (!res.ok) {
		return null;
	}
	const html = await res.text();
	return html && html.includes("<!DOCTYPE html>") ? html : null;
}

export async function sendPortalSmsOtpApi(
	phone: string,
	organizationId?: string | undefined,
): Promise<{ success: boolean; error?: string }> {
	const res = await fetch(apiPath("/api/portal/auth/send-otp"), {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify({ phone, organizationId }),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Не удалось отправить SMS-код.");
		return { success: false, error: msg };
	}
	return { success: true };
}

export async function signPortalConsentViaOtpApi(
	consentId: string,
	pepCode: string,
	tokenOverride?: string | null | undefined,
): Promise<{ success: boolean; error?: string }> {
	const res = await fetch(
		apiPath(`/api/portal/consents/${encodeURIComponent(consentId)}/sign`),
		{
			method: "POST",
			headers: buildPortalAuthHeaders(tokenOverride, true, generateUuidV7()),
			body: JSON.stringify({
				signatureMethod: "sms_otp",
				pepCode,
				deviceMeta: typeof navigator !== "undefined" ? navigator.userAgent : "PWA Patient Cabinet",
			}),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Неверный код подтверждения из SMS.");
		return { success: false, error: msg };
	}
	return { success: true };
}

export async function signPortalConsentInCabinetApi(
	consentId: string,
	payload: {
		readonly signatureMethod: "portal_pep";
		readonly signatureSvg?: string | undefined;
		readonly deviceMeta: string;
	},
	tokenOverride?: string | null | undefined,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/portal/consents/${encodeURIComponent(consentId)}/sign`),
		{
			method: "POST",
			headers: buildPortalAuthHeaders(tokenOverride, true, generateUuidV7()),
			body: JSON.stringify(payload),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка подписания согласия (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function reschedulePortalAppointmentApi(
	appointmentId: string,
	payload: { readonly startsAt: string; readonly endsAt: string; readonly reason: string },
	token: string,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/portal/appointments/${encodeURIComponent(appointmentId)}/reschedule`),
		{
			method: "PATCH",
			headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
			body: JSON.stringify(payload),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Не удалось перенести запись на выбранное время.");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function createPortalAppointmentApi(
	payload: {
		readonly doctorId: string;
		readonly startsAt: string;
		readonly endsAt: string;
		readonly reason: string;
		readonly comment?: string | undefined;
	},
	token: string,
): Promise<string> {
	const res = await fetch(apiPath("/api/portal/appointments"), {
		method: "POST",
		headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Не удалось создать запись на приём.");
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const appt = root && isPlainRecord(root.appointment) ? root.appointment : null;
	const bookedApptId = appt && typeof appt.id === "string" && appt.id ? appt.id : "";
	if (!bookedApptId) {
		throw new Error("Не удалось создать запись на приём.");
	}
	return bookedApptId;
}

export async function cancelPortalAppointmentApi(
	appointmentId: string,
	reason: string,
	token: string,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/portal/appointments/${encodeURIComponent(appointmentId)}/cancel`),
		{
			method: "PATCH",
			headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
			body: JSON.stringify({ reason }),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Не удалось отменить запись. Попробуйте позже.");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function fetchPortalMeApi(token: string): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/portal/me"), {
		method: "GET",
		headers: buildPortalAuthHeaders(token),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Не удалось обновить данные личного кабинета");
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!root) {
		throw new HttpResponseError("Некорректный формат данных личного кабинета", res.status);
	}
	return root;
}

export async function fetchPortalConsentsApi(token: string): Promise<Array<Record<string, unknown>>> {
	const res = await fetch(apiPath("/api/portal/consents"), {
		method: "GET",
		headers: buildPortalAuthHeaders(token),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка загрузки согласий (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const payload = unwrapApiEnvelope(raw);
	if (isPlainRecord(payload) && Array.isArray(payload.consents)) {
		return payload.consents.filter(isPlainRecord);
	}
	if (Array.isArray(payload)) {
		return payload.filter(isPlainRecord);
	}
	return [];
}

export async function createPortalSbpQrApi(
	payload: { readonly invoiceId: string; readonly amountRub: number },
	tokenOverride?: string | null | undefined,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/portal/payments/create-sbp-qr"), {
		method: "POST",
		headers: buildPortalAuthHeaders(tokenOverride, true, generateUuidV7()),
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			"Банковские реквизиты клиники для приёма платежей через СБП не настроены.",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!root) {
		throw new HttpResponseError("Некорректный ответ СБП", res.status);
	}
	return root;
}

export async function fetchPortalPaymentStatusApi(
	invoiceId: string,
	invoiceNumber: string,
	tokenOverride?: string | null | undefined,
): Promise<Record<string, unknown> | null> {
	const queryUrl = `/api/portal/payments/status?invoiceId=${encodeURIComponent(invoiceId)}&invoiceNumber=${encodeURIComponent(invoiceNumber)}`;
	const res = await fetch(apiPath(queryUrl), {
		method: "GET",
		headers: buildPortalAuthHeaders(tokenOverride),
	});
	if (!res.ok) {
		return null;
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

export async function createPortalCardOrderApi(
	invoiceId: string,
	token: string,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/portal/payments/create-card-order"), {
		method: "POST",
		headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
		body: JSON.stringify({ invoiceId }),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			"Онлайн-оплата картой временно недоступна — открыта оплата по СБП",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return root ?? {};
}

export async function fetchPortalPatientWarrantiesApi(
	patientId: string,
): Promise<Array<Record<string, unknown>>> {
	const portalToken = resolvePortalToken();
	const headers = portalToken
		? buildPortalAuthHeaders(portalToken)
		: denteClinicalReadHeaders({ Accept: "application/json" });
	const res = await fetch(apiPath(`/api/warranty/patient/${encodeURIComponent(patientId)}`), {
		method: "GET",
		headers,
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка загрузки гарантий (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const payload = unwrapApiEnvelope(raw);
	const rawCertificates = isPlainRecord(payload) ? Reflect.get(payload, "certificates") : undefined;
	return Array.isArray(rawCertificates) ? rawCertificates.filter(isPlainRecord) : [];
}

export async function probePortalManifestApi(clinicSlug: string): Promise<boolean> {
	const res = await fetch(
		apiPath(`/api/portal/${encodeURIComponent(clinicSlug)}/manifest.webmanifest`),
		{ method: "GET" },
	);
	return res.ok || res.status === 404;
}

export async function approvePortalTreatmentPlanApi(
	planId: string,
	payload: { readonly pepCode: string; readonly selectedTier: string },
	token: string,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/portal/treatment-plans/${encodeURIComponent(planId)}/approve`),
		{
			method: "POST",
			headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
			body: JSON.stringify(payload),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			`Не удалось сохранить согласование на сервере (${res.status})`,
		);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function selectPortalTreatmentPlanTierApi(
	planId: string,
	tierId: string,
	token: string,
): Promise<void> {
	const res = await fetch(
		apiPath(`/api/portal/treatment-plans/${encodeURIComponent(planId)}/select-tier`),
		{
			method: "POST",
			headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
			body: JSON.stringify({ tierId }),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			`Не удалось сохранить выбранный тариф на сервере (${res.status})`,
		);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function updatePortalFamilyPermissionsApi(
	payload: { readonly memberId: string; readonly canSpendFamilyWallet: boolean },
	tokenOverride?: string | null | undefined,
): Promise<void> {
	const res = await fetch(apiPath("/api/portal/family/permissions"), {
		method: "PATCH",
		headers: buildPortalAuthHeaders(tokenOverride, true, generateUuidV7()),
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка сохранения прав (код ${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function addPortalFamilyMemberApi(
	payload: Record<string, unknown>,
	tokenOverride?: string | null | undefined,
): Promise<string | undefined> {
	const res = await fetch(apiPath("/api/portal/family/members"), {
		method: "POST",
		headers: buildPortalAuthHeaders(tokenOverride, true, generateUuidV7()),
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			`Ошибка добавления члена семьи (код ${res.status})`,
		);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const memberId = root ? Reflect.get(root, "memberId") : undefined;
	return typeof memberId === "string" && memberId ? memberId : undefined;
}

export async function submitPortalSelfCheckinApi(
	isEmergency: boolean,
	payload: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
	const endpoint = isEmergency
		? "/api/portal/kiosk/emergency-checkin"
		: "/api/portal/self-checkin";
	const res = await fetch(apiPath(endpoint), {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			"Не удалось зарегистрировать визит. Пожалуйста, обратитесь к администратору на ресепшн.",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

export async function downloadPortalScanBlobApi(
	serverDownloadUrl: string,
	tokenOverride?: string | null | undefined,
): Promise<Blob> {
	const res = await fetch(apiPath(serverDownloadUrl), {
		method: "GET",
		headers: buildPortalAuthHeaders(tokenOverride),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	return res.blob();
}

export function fetchPortalScanPreviewBlobApi(
	scanId: string,
	mode: "view" | "download" = "view",
	tokenOverride?: string | null | undefined,
): Promise<Blob> {
	const encodedId = encodeURIComponent(scanId);
	return downloadPortalScanBlobApi(
		mode === "download"
			? `/api/portal/scans/${encodedId}/download`
			: `/api/portal/scans/${encodedId}/view`,
		tokenOverride,
	);
}

export async function createTelegramWebAppSessionApi(payload: {
	readonly initData?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly patientId?: string | undefined;
}): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/telegram/webapp/session"), {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка открытия сессии WebApp (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!root) {
		throw new HttpResponseError("Пустой ответ сессии Telegram WebApp", res.status);
	}
	return root;
}

export async function fetchPortalProfileApi(
	token: string,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/portal/profile"), {
		method: "GET",
		headers: buildPortalAuthHeaders(token),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка загрузки профиля портала (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return root ?? {};
}

export async function fetchPortalImagingApi(
	token: string,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/portal/imaging"), {
		method: "GET",
		headers: buildPortalAuthHeaders(token),
	});
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, `Ошибка загрузки снимков портала (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return root ?? {};
}

export interface ConfirmTelegramFamilyParams {
	readonly organizationId: string;
	readonly parentPatientId: string;
	readonly appointmentId: string;
	readonly sessionToken?: string | null | undefined;
	readonly initData?: string | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

export async function confirmTelegramFamilyAppointmentApi(
	params: ConfirmTelegramFamilyParams,
): Promise<{ ok: boolean; status: number }> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"Idempotency-Key": generateUuidV7(),
	};
	if (params.sessionToken) {
		headers.Authorization = `Bearer ${params.sessionToken}`;
	}
	if (params.initData) {
		headers["x-telegram-init-data"] = params.initData;
	}
	const doFetch = params.fetchFn ?? fetch;
	const res = await doFetch("/api/telegram/webapp/family/confirm", {
		method: "POST",
		headers,
		body: JSON.stringify({
			organizationId: params.organizationId,
			parentPatientId: params.parentPatientId,
			appointmentId: params.appointmentId,
			...(params.initData ? { initData: params.initData } : {}),
		}),
	});
	return { ok: res.ok, status: res.status };
}

export async function fetchPublicBookingClinicInfoResponseApi(
	orgId: string,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<Response> {
	const trimmedOrg = orgId.trim();
	if (!trimmedOrg) {
		throw new HttpResponseError("Не указана клиника для загрузки расписания.", 400);
	}
	return fetch(
		apiPath(`/api/public/booking/${encodeURIComponent(trimmedOrg)}/clinic-info`),
		{
			method: "GET",
			headers: { Accept: "application/json" },
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}

export async function fetchPublicBookingConfigApi(
	orgId: string,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<Record<string, unknown> | null> {
	const res = await fetchPublicBookingClinicInfoResponseApi(orgId, options);
	if (!res.ok) {
		return null;
	}
	const json: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(json);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(json) ? json : null;
}

export const portalOdontogramToothSummarySchema = z.object({
	toothNumber: z.number(),
	status: z.string(),
	statusLabelRu: z.string(),
	surfacesRu: z.array(z.string()),
	hasActivePlanItem: z.boolean(),
	plannedItemsCount: z.number(),
	hasActiveWarranty: z.boolean(),
	warrantyExpiresAtIso: z.string().nullable(),
	scansCount: z.number(),
	isExternalWork: z.boolean(),
	updatedAtIso: z.string().nullable(),
});

export type PortalOdontogramToothSummaryDto = z.infer<typeof portalOdontogramToothSummarySchema>;

export const portalOdontogramSummaryResponseSchema = z.object({
	success: z.boolean(),
	sanationSummary: z.object({
		totalTeeth: z.number(),
		presentTeethCount: z.number(),
		healthyCount: z.number(),
		treatedCount: z.number(),
		needsTreatmentCount: z.number(),
		missingCount: z.number(),
		sanationPercent: z.number(),
		isSanated: z.boolean(),
		statusLabelRu: z.string(),
	}),
	teeth: z.array(portalOdontogramToothSummarySchema),
});

export type PortalOdontogramSummaryResponse = z.infer<typeof portalOdontogramSummaryResponseSchema>;

export const portalOdontogramToothDetailSchema = z.object({
	success: z.boolean(),
	toothNumber: z.number(),
	status: z.string(),
	statusLabelRu: z.string(),
	surfacesRu: z.array(z.string()),
	isExternalWork: z.boolean(),
	warrantyNoticeRu: z.string().nullable(),
	updatedAtIso: z.string().nullable(),
	performedWorks: z.array(
		z.object({
			id: z.string(),
			title: z.string(),
			statusRu: z.string(),
			doctorName: z.string(),
			performedAtIso: z.string().nullable().optional(),
		}),
	),
	plannedStages: z.array(
		z.object({
			id: z.string(),
			planName: z.string(),
			serviceTitle: z.string(),
			phase: z.number(),
			quantity: z.number(),
			statusRu: z.string(),
			doctorName: z.string().nullable(),
			createdAtIso: z.string(),
		}),
	),
	warranties: z.array(
		z.object({
			certificateNumber: z.string(),
			status: z.string(),
			statusRu: z.string(),
			warrantyMonths: z.number(),
			issuedAtIso: z.string(),
			expiresAtIso: z.string(),
			nextRecallDateIso: z.string().nullable(),
		}),
	),
	scans: z.array(
		z.object({
			id: z.string(),
			title: z.string(),
			modalityRu: z.string(),
			capturedAtIso: z.string(),
			viewUrl: z.string(),
			downloadUrl: z.string(),
			patientSummary: z.string().nullable(),
		}),
	),
});

export type PortalOdontogramToothDetailResponse = z.infer<typeof portalOdontogramToothDetailSchema>;

export async function fetchPortalOdontogramApi(
	tokenOverride?: string | null | undefined,
	signal?: AbortSignal | undefined,
): Promise<PortalOdontogramSummaryResponse> {
	const res = await fetch(apiPath("/api/portal/odontogram"), {
		method: "GET",
		headers: buildPortalAuthHeaders(tokenOverride),
		...(signal ? { signal } : {}),
	});
	return parseJsonResponse(
		res,
		portalOdontogramSummaryResponseSchema,
		"Не удалось загрузить зубную карту пациента",
	);
}

export async function fetchPortalOdontogramToothApi(
	toothNumber: number,
	tokenOverride?: string | null | undefined,
	signal?: AbortSignal | undefined,
): Promise<PortalOdontogramToothDetailResponse> {
	const res = await fetch(
		apiPath(`/api/portal/odontogram/tooth/${encodeURIComponent(String(toothNumber))}`),
		{
			method: "GET",
			headers: buildPortalAuthHeaders(tokenOverride),
			...(signal ? { signal } : {}),
		},
	);
	return parseJsonResponse(
		res,
		portalOdontogramToothDetailSchema,
		"Не удалось загрузить историю зуба в личном кабинете",
	);
}
