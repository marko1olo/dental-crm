import crypto from "node:crypto";
import {
	BOOKING_CHANNEL_CODES,
	type BookingChannelCode,
	type BookingWebhookPayload,
	bookingWebhookPayloadSchema,
	normalizePhone,
} from "@dental/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { patients } from "../../db/schema.js";
import {
	combineAbortSignals,
	outboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { explicitProductionModeActive } from "../../security/bypass.js";
import {
	assertSafeOutboundWebhookUrl,
	type DnsLookupFn,
	WebhookSsrfError,
} from "../openPlatform/ssrfGuard.js";

const logger = createApiLogger("bookingChannelAdapter");

export interface BookingChannelPushSlotsInput {
	externalClinicId: string;
	webhookUrl: string;
	secret: string | null;
	horizonDays: number;
	slots: Array<{
		doctorUserId: string;
		chairId: string | null;
		startsAt: string;
		endsAt: string;
		status: "free" | "busy";
	}>;
}

export interface BookingChannelPushDeltaInput {
	externalClinicId: string;
	webhookUrl: string;
	secret: string | null;
	appointmentId: string;
	doctorUserId: string | null;
	chairId: string | null;
	startsAt: string;
	endsAt: string;
	event: "booked" | "cancelled" | "rescheduled";
}

export interface BookingChannelPushResult {
	ok: boolean;
	statusCode: number;
	errorMessage: string | null;
}

export interface BookingChannelAdapter {
	readonly channelCode: BookingChannelCode;
	readonly displayName: string;
	readonly signatureHeaderNames: readonly string[];
	verifyWebhookSignature(
		rawBody: string,
		headers: Record<string, string | string[] | undefined>,
		secret: string,
	): boolean;
	parseWebhookPayload(rawBody: unknown): BookingWebhookPayload | null;
	pushSlotsSnapshot(
		input: BookingChannelPushSlotsInput,
	): Promise<BookingChannelPushResult>;
	pushSlotDelta(
		input: BookingChannelPushDeltaInput,
	): Promise<BookingChannelPushResult>;
}

function normalizeHeaderValue(
	headers: Record<string, string | string[] | undefined>,
	candidateNames: readonly string[],
): string | null {
	for (const name of candidateNames) {
		const raw = headers[name] ?? headers[name.toLowerCase()];
		if (typeof raw === "string" && raw.trim().length > 0) {
			return raw.trim();
		}
		if (Array.isArray(raw) && raw[0] && raw[0].trim().length > 0) {
			return raw[0].trim();
		}
	}
	return null;
}

export function verifyHmacSha256Signature(
	rawBody: string,
	headers: Record<string, string | string[] | undefined>,
	headerCandidates: readonly string[],
	secret: string,
): boolean {
	if (!secret) return false;
	const provided = normalizeHeaderValue(headers, headerCandidates);
	if (!provided) return false;
	const clean = provided.replace(/^sha256=/i, "").trim();

	const expectedHex = crypto
		.createHmac("sha256", secret)
		.update(rawBody, "utf8")
		.digest("hex");
	const expectedBase64 = crypto
		.createHmac("sha256", secret)
		.update(rawBody, "utf8")
		.digest("base64");

	const cleanBuf = Buffer.from(clean, "utf8");
	const hexBuf = Buffer.from(expectedHex, "utf8");
	const b64Buf = Buffer.from(expectedBase64, "utf8");

	if (cleanBuf.length === hexBuf.length && crypto.timingSafeEqual(cleanBuf, hexBuf)) {
		return true;
	}
	if (cleanBuf.length === b64Buf.length && crypto.timingSafeEqual(cleanBuf, b64Buf)) {
		return true;
	}
	return false;
}

export interface OutboundDispatchDeps {
	readonly requireHttps?: boolean | undefined;
	readonly resolveDns?: DnsLookupFn | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

export async function dispatchSignedOutbound(
	channelCode: BookingChannelCode,
	webhookUrl: string,
	secret: string | null,
	payload: unknown,
	deps?: OutboundDispatchDeps,
): Promise<BookingChannelPushResult> {
	let safeUrl: string;
	try {
		const checked = await assertSafeOutboundWebhookUrl(webhookUrl, {
			requireHttps: deps?.requireHttps ?? explicitProductionModeActive(),
			resolveDns: deps?.resolveDns,
		});
		safeUrl = checked.url.href;
	} catch (error) {
		if (error instanceof WebhookSsrfError) {
			logger.warn(
				{ err: safeLogError(error), channelCode },
				"[bookingHub] Outbound webhook URL blocked by SSRF policy",
			);
			return {
				ok: false,
				statusCode: error.statusCode,
				errorMessage: error.message,
			};
		}
		throw error;
	}

	const bodyText = JSON.stringify(payload);
	const headers: Record<string, string> = {
		"Content-Type": "application/json; charset=utf-8",
		"X-Dente-Channel": channelCode,
	};
	if (secret) {
		const sig = crypto
			.createHmac("sha256", secret)
			.update(bodyText, "utf8")
			.digest("hex");
		headers["X-Dente-Signature"] = `sha256=${sig}`;
	}

	try {
		const response = await outboundCircuitBreakerRegistry.execute<Response>(
			`booking_hub:${channelCode}`,
			async (breakerSignal) => {
				const { signal: combinedSignal, cleanup: cleanupAbort } = combineAbortSignals(
					5000,
					breakerSignal,
				);
				try {
					const fetchImpl = deps?.fetchFn ?? globalThis.fetch;
					return await fetchImpl(safeUrl, {
						method: "POST",
						headers,
						body: bodyText,
						redirect: "error",
						signal: combinedSignal,
					});
				} finally {
					cleanupAbort();
				}
			},
			{ requestTimeoutMs: 5000 },
		);
		await response.body?.cancel?.().catch((cancelErr: unknown) => {
			logger.debug(
				{ err: safeLogError(cancelErr), channelCode },
				"[bookingHub] Failed to cancel outbound response stream",
			);
		});
		if (!response.ok) {
			return {
				ok: false,
				statusCode: response.status,
				errorMessage: `Агрегатор ${channelCode} вернул статус HTTP ${response.status}`,
			};
		}
		return { ok: true, statusCode: response.status, errorMessage: null };
	} catch (error) {
		logger.warn(
			{ err: safeLogError(error), channelCode },
			"[bookingHub] Outbound push error",
		);
		return {
			ok: false,
			statusCode: 503,
			errorMessage:
				error instanceof Error
					? error.message
					: "Ошибка внешнего вызова агрегатора",
		};
	}
}

function createChannelAdapter(
	channelCode: BookingChannelCode,
	displayName: string,
	signatureHeaderNames: readonly string[],
): BookingChannelAdapter {
	return {
		channelCode,
		displayName,
		signatureHeaderNames,
		verifyWebhookSignature(rawBody, headers, secret) {
			return verifyHmacSha256Signature(
				rawBody,
				headers,
				signatureHeaderNames,
				secret,
			);
		},
		parseWebhookPayload(rawBody) {
			const parsed = bookingWebhookPayloadSchema.safeParse(rawBody);
			return parsed.success ? parsed.data : null;
		},
		async pushSlotsSnapshot(input) {
			return dispatchSignedOutbound(channelCode, input.webhookUrl, input.secret, {
				event: "slots.snapshot",
				channelCode,
				externalClinicId: input.externalClinicId,
				horizonDays: input.horizonDays,
				slots: input.slots,
			});
		},
		async pushSlotDelta(input) {
			return dispatchSignedOutbound(channelCode, input.webhookUrl, input.secret, {
				event: `slot.${input.event}`,
				channelCode,
				externalClinicId: input.externalClinicId,
				appointmentId: input.appointmentId,
				doctorUserId: input.doctorUserId,
				chairId: input.chairId,
				startsAt: input.startsAt,
				endsAt: input.endsAt,
			});
		},
	};
}

const ADAPTERS_BY_CHANNEL: Readonly<Record<BookingChannelCode, BookingChannelAdapter>> = {
	prodoctorov_medflex: createChannelAdapter(
		"prodoctorov_medflex",
		"ПроДокторов / МедФлекс",
		["x-medflex-signature", "x-prodoctorov-signature", "x-dente-signature", "x-hub-signature-256"],
	),
	sberhealth: createChannelAdapter(
		"sberhealth",
		"СберЗдоровье",
		["x-sberhealth-signature", "x-dente-signature", "x-hub-signature-256"],
	),
	napopravku: createChannelAdapter(
		"napopravku",
		"НаПоправку",
		["x-napopravku-signature", "x-dente-signature", "x-hub-signature-256"],
	),
	yandex_maps: createChannelAdapter(
		"yandex_maps",
		"Яндекс Карты / Услуги",
		["x-yandex-signature", "x-dente-signature", "x-hub-signature-256"],
	),
	"2gis": createChannelAdapter(
		"2gis",
		"2ГИС",
		["x-2gis-signature", "x-dente-signature", "x-hub-signature-256"],
	),
	dente_widget: createChannelAdapter(
		"dente_widget",
		"Виджет сайта клиники",
		["x-dente-signature", "x-widget-signature", "x-hub-signature-256"],
	),
};

export function getBookingChannelAdapter(
	channelCode: BookingChannelCode,
): BookingChannelAdapter {
	return ADAPTERS_BY_CHANNEL[channelCode];
}

export function listBookingChannelAdapters(): readonly BookingChannelAdapter[] {
	return BOOKING_CHANNEL_CODES.map((code) => ADAPTERS_BY_CHANNEL[code]);
}

export function normalizeCisPhoneE164(rawPhone: string): string {
	const normalized = normalizePhone(rawPhone);
	if (normalized && normalized.startsWith("+") && normalized.length >= 10) {
		return normalized;
	}
	const digits = rawPhone.replace(/\D/g, "");
	if (digits.length === 11 && digits.startsWith("8")) {
		return `+7${digits.slice(1)}`;
	}
	if (digits.length === 10) {
		return `+7${digits}`;
	}
	return digits ? `+${digits}` : rawPhone.trim();
}

function phoneComparableTail(phone: string): string {
	const digits = phone.replace(/\D/g, "");
	return digits.length >= 10 ? digits.slice(-10) : digits;
}

export interface ResolvePatientLinkResult {
	patientId: string;
	isNewPatient: boolean;
	needsProfileCompletion: boolean;
	normalizedPhone: string;
}

/**
 * Находит существующую карточку пациента по E.164/хвосту номера (без плодения дублей)
 * либо создаёт аккуратную минимальную карточку с флагом `needsProfileCompletion`
 * в `administrativeProfile`, если агрегатор прислал только «Имя + телефон».
 */
export async function resolvePatientLinkInTx(
	tx: TenantDb,
	organizationId: string,
	patientInput: BookingWebhookPayload["patient"],
): Promise<ResolvePatientLinkResult> {
	const normalizedPhone = normalizeCisPhoneE164(patientInput.phone);
	const incomingTail = phoneComparableTail(normalizedPhone);

	const candidates = await tx
		.select({
			id: patients.id,
			fullName: patients.fullName,
			phone: patients.phone,
			birthDate: patients.birthDate,
			administrativeProfile: patients.administrativeProfile,
		})
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				isNull(patients.mergedIntoPatientId),
			),
		)
		.orderBy(asc(patients.createdAt));

	const matched = candidates.find((row) => {
		if (!row.phone) return false;
		const candidateE164 = normalizeCisPhoneE164(row.phone);
		if (candidateE164 === normalizedPhone) return true;
		return (
			incomingTail.length >= 9 &&
			phoneComparableTail(row.phone) === incomingTail
		);
	});

	if (matched) {
		const hasFullSurnameAndName = matched.fullName.trim().split(/\s+/).length >= 2;
		const needsProfileCompletion = !matched.birthDate || !hasFullSurnameAndName;
		if (
			needsProfileCompletion &&
			!matched.administrativeProfile?.needsProfileCompletion
		) {
			await tx
				.update(patients)
				.set({
					administrativeProfile: {
						...(matched.administrativeProfile ?? {}),
						needsProfileCompletion: true,
					},
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patients.id, matched.id),
						eq(patients.organizationId, organizationId),
					),
				);
		}
		return {
			patientId: matched.id,
			isNewPatient: false,
			needsProfileCompletion,
			normalizedPhone,
		};
	}

	const nameParts = patientInput.fullName.trim().split(/\s+/);
	const needsProfileCompletion =
		!patientInput.birthDate || nameParts.length < 2;

	const [created] = await tx
		.insert(patients)
		.values({
			organizationId,
			fullName: patientInput.fullName.trim(),
			phone: normalizedPhone,
			birthDate: patientInput.birthDate ?? null,
			email: patientInput.email ?? null,
			status: "active",
			administrativeProfile: needsProfileCompletion
				? { needsProfileCompletion: true }
				: null,
		})
		.returning({ id: patients.id });

	if (!created) {
		throw new Error("Не удалось создать карточку пациента для записи агрегатора");
	}

	return {
		patientId: created.id,
		isNewPatient: true,
		needsProfileCompletion,
		normalizedPhone,
	};
}
