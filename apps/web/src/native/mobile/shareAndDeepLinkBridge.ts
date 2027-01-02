/**
 * DENTE CRM — Deep Linking & Web Share Bridge (Layer 2)
 *
 * dente:// deep link parser and WhatsApp / Telegram / Web Share API dispatcher.
 */

import { normalizePhoneToE164 } from "@dental/shared";
import type {
	DenteDeepLinkAction,
	DenteDeepLinkPayload,
	MobileDocShareResult,
} from "./types";
import { getMobileNativeApi } from "./platform";
import { triggerHaptic } from "./hapticsAndAudio";
import { logger } from "../../utils/logger";
import { copyToClinicClipboard } from "../../components/ui/CopyableValue";

const DEEP_LINK_SEGMENT_ACTIONS: Readonly<Record<string, DenteDeepLinkAction>> = {
	"open-visit": "open-visit",
	visit: "open-visit",
	visits: "open-visit",
	"open-patient": "open-patient",
	patient: "open-patient",
	patients: "open-patient",
	"open-invoice": "open-invoice",
	invoice: "open-invoice",
	invoices: "open-invoice",
	"open-tax-cert": "open-tax-cert",
	"tax-cert": "open-tax-cert",
	tax: "open-tax-cert",
	knd: "open-tax-cert",
	"open-sanpin": "open-sanpin",
	sanpin: "open-sanpin",
};

function resolveDeepLinkActionFromPath(actionPath: string): DenteDeepLinkAction {
	const segments = actionPath
		.split("/")
		.map((segment) => segment.trim().toLowerCase())
		.filter((segment) => segment.length > 0);
	const firstSegment = segments[0];
	if (!firstSegment) return "unknown";
	return DEEP_LINK_SEGMENT_ACTIONS[firstSegment] ?? "unknown";
}

function normalizeSharePhoneDigits(phone: string, countryCode?: string | null): string {
	const trimmed = (phone || "").trim();
	if (!trimmed) return "";
	const rawDigits = trimmed.replace(/\D/g, "");
	if (!rawDigits) return "";
	const hasExplicitInternational =
		trimmed.startsWith("+") || (rawDigits.startsWith("00") && rawDigits.length >= 9);
	const trimmedCountry = countryCode?.trim().toUpperCase() || "";
	if (hasExplicitInternational) {
		const normalized = normalizePhoneToE164(trimmed);
		return normalized ? normalized.replace(/\D/g, "") : rawDigits;
	}
	if (trimmedCountry.length > 0) {
		const normalized = normalizePhoneToE164(trimmed, trimmedCountry);
		return normalized ? normalized.replace(/\D/g, "") : rawDigits;
	}
	// Never coerce ambiguous national digits (e.g. 11-digit leading '8') to RU +7 without explicit countryCode.
	return rawDigits;
}

/**
 * Parses and normalizes incoming mobile deep link URL (e.g. `dente://open-visit?patientId=pat-100&visitId=vis-200`).
 */
export function parseDenteDeepLink(rawUrl: string): DenteDeepLinkPayload | null {
	if (!rawUrl || typeof rawUrl !== "string") return null;

	const trimmed = rawUrl.trim();
	let protocol: "dente" | "https" | "http" = "dente";
	let actionPath = "";
	let queryString = "";

	if (trimmed.startsWith("dente://")) {
		protocol = "dente";
		const withoutScheme = trimmed.slice(8);
		const qIdx = withoutScheme.indexOf("?");
		if (qIdx !== -1) {
			actionPath = withoutScheme.slice(0, qIdx);
			queryString = withoutScheme.slice(qIdx + 1);
		} else {
			actionPath = withoutScheme;
		}
	} else if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
		try {
			const u = new URL(trimmed);
			protocol = u.protocol === "https:" ? "https" : "http";
			actionPath = u.pathname.replace(/^\//, "");
			queryString = u.search.replace(/^\?/, "");
		} catch (err: unknown) {
			logger.warn("[mobileBridge] parseDenteDeepLink URL constructor failed:", err);
			return null;
		}
	} else {
		return null;
	}

	// Parse query params safely (malformed percent-encoding must not crash listener)
	const safeDecode = (part: string): string => {
		if (!part.includes("%")) return part;
		try {
			return decodeURIComponent(part);
		} catch (err: unknown) {
			logger.warn("[mobileBridge] parseDenteDeepLink failed to decode query component:", err);
			return "";
		}
	};
	const params: Record<string, string> = {};
	if (queryString) {
		const pairs = queryString.split("&");
		for (const p of pairs) {
			const eqIdx = p.indexOf("=");
			const rawKey = eqIdx === -1 ? p : p.slice(0, eqIdx);
			const rawVal = eqIdx === -1 ? "" : p.slice(eqIdx + 1);
			const k = safeDecode(rawKey);
			if (k) {
				params[k] = rawVal ? safeDecode(rawVal) : "";
			}
		}
	}

	// Normalize action strictly by path segment (never loose substring .includes())
	const action = resolveDeepLinkActionFromPath(actionPath);

	return {
		protocol,
		action,
		patientId: params.patientId || params.patient_id || params.pid || undefined,
		visitId: params.visitId || params.visit_id || params.vid || undefined,
		invoiceId: params.invoiceId || params.invoice_id || params.iid || undefined,
		rawUrl: trimmed,
		params,
	};
}

/**
 * Creates formatted `dente://` deep link URL.
 */
export function createDenteDeepLink(
	action: DenteDeepLinkAction,
	params: Record<string, string | number | undefined> = {},
): string {
	const queryEntries = Object.entries(params)
		.filter(([_, v]) => v !== undefined && v !== "")
		.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
	const qs = queryEntries.length > 0 ? `?${queryEntries.join("&")}` : "";
	return `dente://${action}${qs}`;
}

/**
 * Generates WhatsApp SOS direct messaging link for clinical document delivery.
 */
export function generateWhatsAppDocShareLink(
	phone: string,
	text: string,
	countryCode?: string | null,
): string {
	const normalizedPhone = normalizeSharePhoneDigits(phone, countryCode);
	const encodedText = encodeURIComponent(text || "");
	return `https://api.whatsapp.com/send?phone=${normalizedPhone}&text=${encodedText}`;
}

/**
 * Generates Telegram share link for clinical documents & certificates.
 */
export function generateTelegramDocShareLink(text: string, url?: string): string {
	const encodedText = encodeURIComponent(text || "");
	const encodedUrl = url ? encodeURIComponent(url) : "";
	return `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`;
}

/**
 * Universal Mobile Document Sharing Dispatcher (Web Share API, Capacitor, WhatsApp SOS, Telegram).
 * Used for 1-click sharing of 54-FZ Fiscal Receipts, Tax Certificates (KND 1151156) and treatment plans.
 */
export async function shareClinicalDocumentMobile(params: {
	title: string;
	text?: string | undefined;
	url?: string | undefined;
	phone?: string | undefined;
	countryCode?: string | null | undefined;
	fallbackMessenger?: "whatsapp" | "telegram" | "clipboard" | undefined;
}): Promise<MobileDocShareResult> {
	const textContent = params.text || params.title;
	const shareTitle = params.title;
	const shareUrl = params.url || (typeof window !== "undefined" ? window.location.href : "");

	// 1. Native Capacitor App bridge if available
	const nativeApi = getMobileNativeApi();
	if (nativeApi?.shareFile && params.url) {
		try {
			const res = await nativeApi.shareFile(params.url, shareTitle);
			if (res.success) {
				triggerHaptic("success");
				return { success: true, sharedVia: "capacitor", urlOrPayload: params.url };
			}
		} catch (err: unknown) {
			logger.warn("[mobileBridge] native shareFile failed, falling back to Web Share API:", err);
			// Fall through to Web Share API
		}
	}

	// 2. Modern Web Share API (navigator.share)
	if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
		try {
			await navigator.share({
				title: shareTitle,
				text: textContent,
				url: shareUrl,
			});
			triggerHaptic("success");
			return { success: true, sharedVia: "native_share", urlOrPayload: shareUrl };
		} catch (err: unknown) {
			const errName =
				err instanceof Error
					? err.name
					: typeof err === "object" && err !== null && "name" in err && typeof err.name === "string"
						? err.name
						: undefined;
			if (errName === "AbortError") {
				logger.debug("[mobileBridge] Web Share cancelled by user");
				return { success: false, sharedVia: "native_share", error: "Отправка документа отменена пользователем" };
			}
			logger.warn("[mobileBridge] navigator.share failed, falling back to messenger:", err);
			// Fall through to Messenger fallback
		}
	}

	// 3. WhatsApp Direct Messenger Fallback
	if (params.phone || params.fallbackMessenger === "whatsapp") {
		const waLink = generateWhatsAppDocShareLink(
			params.phone || "",
			`${shareTitle}\n\n${textContent}\n${shareUrl}`,
			params.countryCode,
		);
		if (typeof window !== "undefined") {
			window.open(waLink, "_blank", "noopener,noreferrer");
		}
		triggerHaptic("light");
		return { success: true, sharedVia: "whatsapp_sos", urlOrPayload: waLink };
	}

	// 4. Telegram Direct Messenger Fallback
	if (params.fallbackMessenger === "telegram") {
		const tgLink = generateTelegramDocShareLink(`${shareTitle}\n\n${textContent}`, shareUrl);
		if (typeof window !== "undefined") {
			window.open(tgLink, "_blank", "noopener,noreferrer");
		}
		triggerHaptic("light");
		return { success: true, sharedVia: "telegram", urlOrPayload: tgLink };
	}

	// 5. Clipboard Fallback
	const copied = await copyToClinicClipboard(`${shareTitle}\n\n${textContent}\n${shareUrl}`);
	if (copied) {
		triggerHaptic("light");
		return { success: true, sharedVia: "clipboard", urlOrPayload: shareUrl };
	}
	logger.warn("[mobileBridge] clipboard copy failed");

	return {
		success: false,
		sharedVia: "error",
		error: "Не удалось отправить документ: функции общего доступа недоступны на этом устройстве.",
	};
}
