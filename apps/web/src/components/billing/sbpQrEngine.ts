/**
 * apps/web/src/components/billing/sbpQrEngine.ts
 *
 * SBP dynamic QR: the cashier requests the payment QR from the clinic server.
 *
 * Division of truth: the NSPK payload (operation id, bank member id, amount,
 * CRC16) is built ONLY by the backend (`POST /api/sbp/generate-qr`) and is
 * stored against the operation id, so the status route can find the payment.
 * This module only visualizes the payload the server returned and copies its
 * link. A client-invented NSPK link would render a QR that no bank app
 * can actually pay, and the polling route would never find the operation —
 * exactly the kind of Potemkin village this module used to be.
 *
 * Mandate 8e (zero cashier friction), Mandate 8i (exact kopecks), Mandate 8n.
 */

import { z } from "zod";
import {
	generateQrCodeSvg,
	generateUuidV7,
	majorToMinorUnits,
	MAX_SAFE_RUB_ABS,
	sanitizeSignatureSvg,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../i18n/formatDisplayMoney.js";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { copyToClinicClipboard } from "../ui/CopyableValue.js";

const sbpQrRawResponseSchema = z.object({
	success: z.boolean().optional(),
	payloadUrl: z.string().optional(),
	operationId: z.string().optional(),
	crc16: z.string().optional(),
	qrSvg: z.string().nullable().optional(),
	expiresAt: z.string().optional(),
	ttlSeconds: z.number().optional(),
	message: z.string().optional(),
});

const SBP_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SbpDynamicQrConfig {
	readonly sumRub: number;
	readonly orderId?: string | undefined;
	readonly invoiceId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly clinicLegalName?: string | undefined;
	readonly ttlSeconds?: number | undefined;
	readonly purpose?: string | undefined;
	/** Идемпотентный идентификатор операции; генерируется вызывающей стороной (UUIDv7). */
	readonly operationId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export interface SbpDynamicQrPayloadData {
	readonly operationId: string;
	readonly sumRub: number;
	readonly sumKopecks: number;
	readonly sumFormattedRu: string;
	readonly nspkUrl: string;
	readonly crc16Hex: string;
	readonly expiresAtIso: string;
	readonly ttlSeconds: number;
	readonly svg: string;
}

export interface SbpDynamicQrRequestResult {
	readonly qr: SbpDynamicQrPayloadData | null;
	readonly errorRu: string | null;
}

/**
 * Requests a dynamic SBP QR from the backend. The backend builds the real NSPK
 * payload and returns its vector SVG. On failure the caller receives an honest
 * error text and renders no QR at all — there is no fabricated fallback link.
 */
export async function fetchSbpDynamicQr(config: SbpDynamicQrConfig): Promise<SbpDynamicQrRequestResult> {
	const resolvedCurrency: WorldCurrencyCode = config.currencyCode ?? "RUB";
	const moneyOpts = {
		currencyCode: resolvedCurrency,
		...(config.locale !== undefined ? { locale: config.locale } : {}),
	};
	const zeroLabel = formatMajorDisplayMoney(0, {
		...moneyOpts,
		trimWholeFraction: true,
	});
	if (
		typeof config.sumRub !== "number" ||
		!Number.isFinite(config.sumRub) ||
		config.sumRub <= 0 ||
		config.sumRub > MAX_SAFE_RUB_ABS
	) {
		return { qr: null, errorRu: `Сумма оплаты по СБП должна быть больше ${zeroLabel}.` };
	}
	const sumRub = config.sumRub;
	let sumKopecksBig: bigint;
	try {
		sumKopecksBig = majorToMinorUnits(sumRub, resolvedCurrency);
	} catch {
		return { qr: null, errorRu: `Сумма оплаты по СБП должна быть больше ${zeroLabel}.` };
	}
	if (sumKopecksBig <= 0n || sumKopecksBig > BigInt(Number.MAX_SAFE_INTEGER)) {
		return { qr: null, errorRu: `Сумма оплаты по СБП должна быть больше ${zeroLabel}.` };
	}
	const sumKopecks = Number(sumKopecksBig);
	if (!config.operationId) {
		return { qr: null, errorRu: "Не создан идентификатор операции — обновите QR." };
	}
	// Схема сервера принимает TTL от 60 секунд.
	const ttlSeconds = Math.max(60, config.ttlSeconds ?? 300);

	const idempotencyKey = SBP_UUID_PATTERN.test(config.operationId)
		? config.operationId
		: generateUuidV7();
	const rawInvoiceId = config.invoiceId?.trim() || null;
	// Never copy `orderId` UUID into `invoiceId` — order ids are not invoice ids and fail with 404 InvoiceNotFound.
	const invoiceIdForBody =
		rawInvoiceId && SBP_UUID_PATTERN.test(rawInvoiceId) ? rawInvoiceId : null;
	const rawPatientId = config.patientId?.trim() || null;
	const patientIdForBody =
		rawPatientId && SBP_UUID_PATTERN.test(rawPatientId) ? rawPatientId : null;
	if (!invoiceIdForBody && !patientIdForBody) {
		return { qr: null, errorRu: "Выберите пациента или счёт для оплаты по СБП." };
	}

	try {
		const res = await fetch("/api/sbp/generate-qr", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			}),
			body: JSON.stringify({
				operationId: config.operationId,
				amountKopecks: sumKopecks,
				ttlSeconds,
				invoiceId: invoiceIdForBody,
				...(patientIdForBody ? { patientId: patientIdForBody } : {}),
				description:
					config.purpose ||
					(config.patientName
						? `Оплата стоматологических услуг: ${config.patientName}`
						: "Оплата стоматологических услуг"),
			}),
			...(config.signal ? { signal: config.signal } : {}),
		});
		let data: z.infer<typeof sbpQrRawResponseSchema> | null = null;
		try {
			const raw: unknown = await res.json();
			const parsed = sbpQrRawResponseSchema.safeParse(unwrapApiEnvelope(raw));
			if (parsed.success) {
				data = parsed.data;
			} else {
				clientLogger.warn("[sbpQrEngine] Unexpected SBP QR response shape", parsed.error, {
					module: "Billing",
				});
			}
		} catch (parseErr) {
			clientLogger.warn("[sbpQrEngine] Non-JSON SBP QR response", parseErr, { module: "Billing" });
		}

		if (!res.ok || !data?.success || !data.payloadUrl) {
			return {
				qr: null,
				errorRu:
					data?.message ||
					"Банк временно недоступен. Обновите QR-код или выберите другой способ оплаты.",
			};
		}

		// Сервер присылает готовый SVG — обязательно санитизируем перед вставкой в DOM.
		// Если он не собрался или отклонён санитайзером — честно отрисовываем
		// возвращённую сервером ссылку локальным рендером (только визуализация payload).
		const sanitizedServerSvg = data.qrSvg ? sanitizeSignatureSvg(data.qrSvg) : "";
		const rawSvg = sanitizedServerSvg || generateQrCodeSvg(data.payloadUrl, { size: 160, margin: 2 });
		const svg = injectSbpCenterLogo(rawSvg, 160);

		return {
			qr: {
				operationId: data.operationId || config.operationId,
				sumRub,
				sumKopecks,
				sumFormattedRu: formatMinorDisplayMoney(sumKopecksBig, moneyOpts),
				nspkUrl: data.payloadUrl,
				crc16Hex: data.crc16 || "",
				expiresAtIso: data.expiresAt || new Date(Date.now() + ttlSeconds * 1000).toISOString(),
				ttlSeconds: data.ttlSeconds || ttlSeconds,
				svg,
			},
			errorRu: null,
		};
	} catch (err: unknown) {
		clientLogger.warn("[sbpQrEngine] Не удалось получить динамический СБП QR", err, { module: "Billing" });
		return {
			qr: null,
			errorRu: "Нет связи с сервером кассы. Проверьте сеть и обновите QR-код.",
		};
	}
}

/**
 * Injects a crisp vector SBP triangle logo at the center of the QR SVG.
 * Center position: (size/2, size/2), badge size ~22% of the QR side.
 */
export function injectSbpCenterLogo(svg: string, size = 160): string {
	if (!svg.includes("</svg>")) return svg;

	const center = Math.round(size / 2);
	const badgeSize = Math.round(size * 0.22); // ~35px on 160px
	const halfBadge = Math.round(badgeSize / 2);
	const x = center - halfBadge;
	const y = center - halfBadge;

	// Authentic SBP Emblem (Tri-color geometric motif)
	const sbpOverlay = `
  <g class="sbp-center-badge" aria-label="СБП">
    <rect x="${x}" y="${y}" width="${badgeSize}" height="${badgeSize}" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" />
    <path d="M ${x + 6} ${y + 10} L ${x + 17} ${y + 5} L ${x + 13} ${y + 17} Z" fill="#0047bb" />
    <path d="M ${x + 17} ${y + 5} L ${x + 28} ${y + 10} L ${x + 22} ${y + 17} Z" fill="#ffb81c" />
    <path d="M ${x + 13} ${y + 17} L ${x + 22} ${y + 17} L ${x + 17.5} ${y + 27} Z" fill="#e40046" />
    <text x="${center}" y="${y + badgeSize - 3.5}" font-family="system-ui, -apple-system, sans-serif" font-size="5.5" font-weight="900" text-anchor="middle" fill="#0f172a" letter-spacing="0.4">СБП</text>
  </g>
</svg>`;

	return svg.replace("</svg>", sbpOverlay);
}

/**
 * Copies the SBP link to clipboard with a legacy-browser fallback.
 */
export async function copySbpUrlToClipboard(url: string): Promise<boolean> {
	return copyToClinicClipboard(url);
}
