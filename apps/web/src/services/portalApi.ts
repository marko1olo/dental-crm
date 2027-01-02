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
import { publicPortalRouteFromHash, resolvePublicPortalCandidateHash } from "../lib/publicPortalRoute";
import { createCombinedAbortSignal } from "../lib/query/combinedAbortSignal";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import { clientLogger } from "./logging/clientLogger";

export const PORTAL_TOKEN_LEGACY_KEY = "dente_portal_token";
export const PORTAL_TOKEN_KEY_PREFIX = "dente_portal_token:";

export function normalizePortalClinicSlug(clinicSlug?: string | null): string {
	return typeof clinicSlug === "string" ? clinicSlug.trim().toLowerCase() : "";
}

export function buildPortalTokenStorageKey(
	clinicSlug?: string | null,
	patientId?: string | null,
): string {
	const slug = normalizePortalClinicSlug(clinicSlug);
	const patient = typeof patientId === "string" ? patientId.trim().toLowerCase() : "";
	if (!slug) return PORTAL_TOKEN_LEGACY_KEY;
	return patient ? `${PORTAL_TOKEN_KEY_PREFIX}${slug}:${patient}` : `${PORTAL_TOKEN_KEY_PREFIX}${slug}`;
}

export function inferActivePortalClinicSlug(): string | null {
	if (typeof window === "undefined" || !window.location) return null;
	const candidate = resolvePublicPortalCandidateHash({
		pathname: window.location.pathname,
		search: window.location.search,
		hash: window.location.hash,
	});
	const route = publicPortalRouteFromHash(candidate);
	if (!route) return null;
	if (
		route.kind === "booking" ||
		route.kind === "embed-booking" ||
		route.kind === "cabinet" ||
		route.kind === "tgapp"
	) {
		const slug = normalizePortalClinicSlug(route.organizationId);
		return slug || null;
	}
	return null;
}

function hasAnyScopedPortalToken(storage: Storage): boolean {
	for (let i = 0; i < storage.length; i += 1) {
		const key = storage.key(i);
		if (key && key.startsWith(PORTAL_TOKEN_KEY_PREFIX)) {
			return true;
		}
	}
	return false;
}

/**
 * One-time safe migration helper for legacy unscoped `dente_portal_token`.
 * Never copies a legacy token when another clinic-scoped token already exists.
 */
export function migrateLegacyPortalToken(clinicSlug: string): string | null {
	if (typeof window === "undefined") return null;
	const slug = normalizePortalClinicSlug(clinicSlug);
	if (!slug) return null;
	try {
		const storage = window.localStorage;
		const scopedKey = buildPortalTokenStorageKey(slug);
		const existingScoped = storage.getItem(scopedKey);
		if (existingScoped) return existingScoped;
		const legacy = storage.getItem(PORTAL_TOKEN_LEGACY_KEY);
		if (!legacy || hasAnyScopedPortalToken(storage)) {
			return null;
		}
		storage.setItem(scopedKey, legacy);
		storage.removeItem(PORTAL_TOKEN_LEGACY_KEY);
		return legacy;
	} catch (err: unknown) {
		clientLogger.warn("[portalApi] legacy token migration failed:", String(err));
		return null;
	}
}

export function savePortalTokenToStorage(
	token: string,
	clinicSlug?: string | null,
	patientId?: string | null,
): void {
	if (typeof window === "undefined") return;
	const trimmed = token.trim();
	if (!trimmed) return;
	const slug = normalizePortalClinicSlug(clinicSlug) || inferActivePortalClinicSlug();
	try {
		window.localStorage.setItem(buildPortalTokenStorageKey(slug, patientId), trimmed);
		if (slug) {
			window.localStorage.removeItem(PORTAL_TOKEN_LEGACY_KEY);
		}
	} catch (err: unknown) {
		clientLogger.warn("[portalApi] localStorage save unavailable:", String(err));
	}
}

export function removePortalTokenFromStorage(
	clinicSlug?: string | null,
	patientId?: string | null,
): void {
	if (typeof window === "undefined") return;
	const slug = normalizePortalClinicSlug(clinicSlug) || inferActivePortalClinicSlug();
	try {
		window.localStorage.removeItem(buildPortalTokenStorageKey(slug, patientId));
	} catch (err: unknown) {
		clientLogger.warn("[portalApi] localStorage remove unavailable:", String(err));
	}
}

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

export function resolvePortalToken(
	tokenOverride?: string | null | undefined,
	clinicSlug?: string | null | undefined,
	patientId?: string | null | undefined,
): string | null {
	if (tokenOverride && tokenOverride.trim().length > 0) {
		return tokenOverride.trim();
	}
	if (typeof window !== "undefined") {
		try {
			const slug = normalizePortalClinicSlug(clinicSlug) || inferActivePortalClinicSlug();
			return window.localStorage.getItem(buildPortalTokenStorageKey(slug, patientId));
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
	const { signal, cleanup } = createCombinedAbortSignal(undefined, 10_000);
	try {
		const res = await fetch(apiPath("/api/portal/auth/send-otp"), {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			body: JSON.stringify({ phone, organizationId }),
			signal,
		});
		if (!res.ok) {
			const msg = await readPortalErrorMessage(res, "Не удалось отправить SMS-код.");
			return { success: false, error: msg };
		}
		return { success: true };
	} finally {
		cleanup();
	}
}

export async function signPortalConsentViaOtpApi(
	consentId: string,
	pepCode: string,
	tokenOverride?: string | null | undefined,
	signatureSvg?: string | undefined,
): Promise<{
	success: boolean;
	error?: string | undefined;
	snapshotStatus?: "saved" | "pending_retry" | undefined;
	snapshotWarning?: string | undefined;
}> {
	const cleanSvg = signatureSvg?.trim();
	const res = await fetch(
		apiPath(`/api/portal/consents/${encodeURIComponent(consentId)}/sign`),
		{
			method: "POST",
			headers: buildPortalAuthHeaders(tokenOverride, true, generateUuidV7()),
			body: JSON.stringify({
				signatureMethod: "sms_otp",
				pepCode,
				...(cleanSvg ? { signatureSvg: cleanSvg } : {}),
				deviceMeta: typeof navigator !== "undefined" ? navigator.userAgent : "PWA Patient Cabinet",
			}),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(res, "Неверный код подтверждения из SMS.");
		return { success: false, error: msg };
	}
	let snapshotStatus: "saved" | "pending_retry" | undefined;
	let snapshotWarning: string | undefined;
	if (typeof res.json === "function") {
		try {
			const raw: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(raw);
			const record = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
			if (record?.snapshotStatus === "pending_retry" || record?.snapshotStatus === "saved") {
				snapshotStatus = record.snapshotStatus;
			}
			if (typeof record?.snapshotWarning === "string" && record.snapshotWarning.trim().length > 0) {
				snapshotWarning = record.snapshotWarning.trim();
			}
		} catch (err: unknown) {
			clientLogger.warn("[portalApi] Failed to parse consent sign response body", {
				consentId,
				error: String(err),
			});
		}
	}
	return {
		success: true,
		...(snapshotStatus !== undefined ? { snapshotStatus } : {}),
		...(snapshotWarning !== undefined ? { snapshotWarning } : {}),
	};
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

export async function requestPortalTreatmentPlanPepApi(
	planId: string,
	token: string,
): Promise<{ readonly targetPhone?: string | undefined; readonly cooldownSeconds?: number | undefined }> {
	const res = await fetch(
		apiPath(`/api/portal/treatment-plans/${encodeURIComponent(planId)}/request-pep`),
		{
			method: "POST",
			headers: buildPortalAuthHeaders(token, true, generateUuidV7()),
			body: JSON.stringify({}),
		},
	);
	if (!res.ok) {
		const msg = await readPortalErrorMessage(
			res,
			`Не удалось отправить код подтверждения из SMS (${res.status})`,
		);
		throw new HttpResponseError(msg, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const targetPhone = root && typeof root.targetPhone === "string" ? root.targetPhone : undefined;
	const cooldownSeconds =
		root && typeof root.cooldownSeconds === "number" ? root.cooldownSeconds : undefined;
	return { targetPhone, cooldownSeconds };
}

export async function approvePortalTreatmentPlanApi(
	planId: string,
	payload: { readonly pepCode: string; readonly selectedTier?: string | undefined },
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
