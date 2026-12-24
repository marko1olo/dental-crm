import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, readApiErrorPayload, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { normalizeClinicBrandingConfig } from "../../../providers/ClinicBrandingProvider";
import { clientLogger } from "../../../services/logging/clientLogger";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import type {
	PatientShowcaseGuarantee,
	PatientShowcasePhoto,
	PatientShowcaseTimelineVisit,
	ShowcaseTierKey,
} from "../../../features/treatment-plans/showcase/types";
import type {
	PublicBudgetItem,
	PublicBudgetPayload,
	PublicBudgetTierSummary,
} from "./types";

function readString(rec: Record<string, unknown>, key: string, fallback = ""): string {
	const val = rec[key];
	return typeof val === "string" ? val : fallback;
}

function readNullableString(rec: Record<string, unknown>, key: string): string | null {
	const val = rec[key];
	if (typeof val !== "string") return null;
	const trimmed = val.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function readNonNegativeInt(rec: Record<string, unknown>, key: string, fallback = 0): number {
	const val = rec[key];
	if (typeof val === "number" && Number.isFinite(val)) {
		return Math.max(0, Math.round(val));
	}
	if (typeof val === "bigint") {
		return Math.max(0, Number(val));
	}
	return fallback;
}

function normalizeTierKey(raw: unknown): ShowcaseTierKey {
	if (raw === "economy" || raw === "premium" || raw === "optimum") return raw;
	return "optimum";
}

function parseBudgetItems(raw: unknown): PublicBudgetItem[] {
	if (!Array.isArray(raw)) return [];
	const result: PublicBudgetItem[] = [];
	raw.forEach((entry, idx) => {
		if (!isPlainRecord(entry)) return;
		const qty = Math.max(1, readNonNegativeInt(entry, "quantity", 1));
		let priceKopecks: number;
		if (typeof entry.priceKopecks === "number" || typeof entry.priceKopecks === "bigint") {
			priceKopecks = readNonNegativeInt(entry, "priceKopecks");
		} else if (
			entry.price === undefined ||
			entry.price === null ||
			(typeof entry.price === "string" && entry.price.trim() === "")
		) {
			priceKopecks = 0;
		} else if (typeof entry.price === "number" || typeof entry.price === "string") {
			const parsedKop = parseStrictRublesToKopecks(entry.price);
			if (parsedKop === null) {
				clientLogger.warn("[publicBudgetClient] Invalid item price in public budget payload", {
					index: idx,
					rawValue: entry.price,
				});
				priceKopecks = 0;
			} else {
				priceKopecks = Math.max(0, parsedKop);
			}
		} else {
			clientLogger.warn("[publicBudgetClient] Non-numeric item price in public budget payload", {
				index: idx,
				rawValue: entry.price,
			});
			priceKopecks = 0;
		}
		const discountKopecks =
			typeof entry.discountKopecks === "number" || typeof entry.discountKopecks === "bigint"
				? readNonNegativeInt(entry, "discountKopecks")
				: 0;
		const totalKopecks =
			typeof entry.totalKopecks === "number" || typeof entry.totalKopecks === "bigint"
				? readNonNegativeInt(entry, "totalKopecks")
				: Math.max(0, priceKopecks * qty - discountKopecks);
		const rawTooth = entry.toothNumber ?? entry.fdiZone;
		const toothNumber =
			typeof rawTooth === "number" && Number.isFinite(rawTooth) ? Math.trunc(rawTooth) : null;
		const title =
			readString(entry, "title").trim() ||
			readString(entry, "name").trim() ||
			"Стоматологическая процедура";

		result.push({
			id: readString(entry, "id", `item-${idx + 1}`),
			title,
			toothNumber,
			quantity: qty,
			phase: Math.max(1, readNonNegativeInt(entry, "phase", 1)),
			priceKopecks,
			discountKopecks,
			totalKopecks,
		});
	});
	return result;
}

function parsePhotos(raw: unknown): PatientShowcasePhoto[] {
	if (!Array.isArray(raw)) return [];
	const out: PatientShowcasePhoto[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry)) continue;
		const imageUrl = readString(entry, "imageUrl").trim();
		if (!imageUrl || imageUrl.startsWith("blob:")) continue;
		const stageRaw = readString(entry, "stage", "before");
		const stage: "before" | "after" | "dsd" =
			stageRaw === "after" || stageRaw === "dsd" ? stageRaw : "before";
		const rawTeeth = Array.isArray(entry.toothNumbers)
			? entry.toothNumbers
			: Array.isArray(entry.fdiZones)
				? entry.fdiZones
				: [];
		const teeth = rawTeeth.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
		out.push({
			id: readString(entry, "id", imageUrl),
			slotId: readString(entry, "slotId", "slot"),
			label: readString(entry, "label", stage === "after" ? "После лечения" : "До лечения"),
			stage,
			imageUrl,
			toothNumbers: teeth,
		});
	}
	return out;
}

function parseTimelineVisits(raw: unknown): PatientShowcaseTimelineVisit[] {
	if (!Array.isArray(raw)) return [];
	const out: PatientShowcaseTimelineVisit[] = [];
	raw.forEach((entry, idx) => {
		if (!isPlainRecord(entry)) return;
		const rawVisitTeeth = Array.isArray(entry.toothNumbers)
			? entry.toothNumbers
			: Array.isArray(entry.fdiZones)
				? entry.fdiZones
				: [];
		const toothNumbers = rawVisitTeeth.filter(
			(t): t is string => typeof t === "string" && t.trim().length > 0,
		);
		const itemsSummary = Array.isArray(entry.itemsSummary)
			? entry.itemsSummary.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
			: [];
		out.push({
			visitNumber: Math.max(1, readNonNegativeInt(entry, "visitNumber", idx + 1)),
			stageId: readString(entry, "stageId", `visit-${idx + 1}`),
			title: readString(entry, "title", `Визит ${idx + 1}`),
			durationLabel: readString(entry, "durationLabel", "45 мин"),
			estimatedMinutes: readNonNegativeInt(entry, "estimatedMinutes", 45),
			toothNumbers,
			proceduresCount: readNonNegativeInt(entry, "proceduresCount", itemsSummary.length),
			itemsSummary,
			totalKopecks: readNonNegativeInt(entry, "totalKopecks", 0),
		});
	});
	return out;
}

function parseTiersSummary(raw: unknown): PublicBudgetTierSummary[] {
	if (!Array.isArray(raw)) return [];
	const out: PublicBudgetTierSummary[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry)) continue;
		out.push({
			tierId: normalizeTierKey(entry.tierId),
			planId: readNullableString(entry, "planId") ?? undefined,
			title: readString(entry, "title", "Оптимум"),
			badgeText: readNullableString(entry, "badgeText") ?? undefined,
			description: readString(entry, "description"),
			isRecommended: entry.isRecommended === true,
			netTotalKopecks: readNonNegativeInt(entry, "netTotalKopecks", 0),
			discountKopecks: readNonNegativeInt(entry, "discountKopecks", 0),
			monthly12mKopecks: readNonNegativeInt(entry, "monthly12mKopecks", 0),
			taxDeduction13Kopecks: readNonNegativeInt(entry, "taxDeduction13Kopecks", 0),
		});
	}
	return out;
}

function parseGuarantees(raw: unknown): PatientShowcaseGuarantee[] {
	if (!Array.isArray(raw)) return [];
	const out: PatientShowcaseGuarantee[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry)) continue;
		const title = readString(entry, "title").trim();
		if (!title) continue;
		out.push({
			title,
			periodLabel: readString(entry, "periodLabel", "По стандарту клиники"),
			description: readString(entry, "description"),
		});
	}
	return out;
}

export function normalizePublicBudgetPayload(rawInput: unknown): PublicBudgetPayload | null {
	const rec = unwrapApiEnvelope(rawInput);
	if (!isPlainRecord(rec)) return null;

	const clinicName = readString(rec, "clinicName", "Стоматологическая клиника");
	const authRaw = readString(rec, "authMethod", "phone_last4");
	const authMethod: PublicBudgetPayload["authMethod"] =
		authRaw === "verbal_pin" || authRaw === "none" ? authRaw : "phone_last4";
	const timelineSummaryRec = isPlainRecord(rec.timelineSummary) ? rec.timelineSummary : null;
	const branding = isPlainRecord(rec.branding)
		? normalizeClinicBrandingConfig(rec.branding, clinicName)
		: normalizeClinicBrandingConfig({ clinicName }, clinicName);

	return {
		token: readString(rec, "token"),
		planId: readNullableString(rec, "planId"),
		status: readString(rec, "status", "sent"),
		clinicName,
		clinicPhone: readNullableString(rec, "clinicPhone"),
		clinicAddress: readNullableString(rec, "clinicAddress"),
		branding,
		requiresVerification: rec.requiresVerification === true,
		isVerified: rec.isVerified === true,
		maskedPhone: readNullableString(rec, "maskedPhone"),
		authMethod,
		failedAttempts: readNonNegativeInt(rec, "failedAttempts", 0),
		isLocked: rec.isLocked === true,
		lockedUntil: readNullableString(rec, "lockedUntil"),
		doctorName: readNullableString(rec, "doctorName") ?? undefined,
		patientFirstName: readNullableString(rec, "patientFirstName") ?? undefined,
		items: parseBudgetItems(rec.items),
		beforeAfterPhotos: parsePhotos(rec.beforeAfterPhotos),
		timelineVisits: parseTimelineVisits(rec.timelineVisits),
		timelineSummaryText:
			(timelineSummaryRec ? readNullableString(timelineSummaryRec, "summaryText") : null) ??
			"Последовательный график визитов",
		guarantees: parseGuarantees(rec.guarantees),
		priceFrozenUntil: readNullableString(rec, "priceFrozenUntil"),
		totalPriceKopecks: readNonNegativeInt(rec, "totalPriceKopecks", 0),
		discountKopecks: readNonNegativeInt(rec, "discountKopecks", 0),
		netTotalKopecks: readNonNegativeInt(rec, "netTotalKopecks", 0),
		tiersSummary: parseTiersSummary(rec.tiersSummary),
		selectedTierId: normalizeTierKey(rec.selectedTierId),
		currency: readString(rec, "currency", "RUB"),
		signedAt: readNullableString(rec, "signedAt"),
		signerName: readNullableString(rec, "signerName"),
		documentHash: readNullableString(rec, "documentHash"),
		validUntil: readNullableString(rec, "validUntil"),
	};
}

export async function fetchPublicBudget(
	token: string,
	sessionToken: string | null,
	signal?: AbortSignal,
): Promise<PublicBudgetPayload> {
	const headers: Record<string, string> = {};
	if (sessionToken) {
		headers.Authorization = `Bearer ${sessionToken}`;
	}
	const res = await fetch(`/api/v1/public/budgets/${encodeURIComponent(token)}`, {
		method: "GET",
		headers,
		...(signal ? { signal } : {}),
	});
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const msg =
			isPlainRecord(errPayload) && typeof errPayload.message === "string"
				? errPayload.message
				: "План лечения не найден или ссылка устарела.";
		throw new Error(msg);
	}
	const rawJson: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawJson);
	const parsed = normalizePublicBudgetPayload(unwrapped);
	if (!parsed) {
		throw new Error("Не удалось прочитать данные плана лечения.");
	}
	return parsed;
}

export async function verifyPublicBudgetAccess(params: {
	readonly token: string;
	readonly authMethod: "phone_last4" | "verbal_pin";
	readonly codeValue: string;
}): Promise<{ readonly ok: true; readonly sessionToken: string | null } | { readonly ok: false; readonly message: string; readonly isLocked: boolean }> {
	const endpoint =
		params.authMethod === "verbal_pin"
			? `/api/v1/public/budgets/${encodeURIComponent(params.token)}/verify-pin`
			: `/api/v1/public/budgets/${encodeURIComponent(params.token)}/verify`;
	const body =
		params.authMethod === "verbal_pin"
			? { pinCode: params.codeValue }
			: { phoneDigits: params.codeValue };

	const res = await fetch(endpoint, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		},
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const msg =
			isPlainRecord(errPayload) && typeof errPayload.message === "string"
				? errPayload.message
				: "Неверный код подтверждения.";
		const isLocked = isPlainRecord(errPayload) && errPayload.isLocked === true;
		return { ok: false, message: msg, isLocked };
	}
	const rawJson: unknown = await res.json();
	const payload = unwrapApiEnvelope(rawJson);
	const sessionToken =
		isPlainRecord(payload) && typeof payload.sessionToken === "string"
			? payload.sessionToken
			: null;
	return { ok: true, sessionToken };
}

export async function signPublicBudgetPlan(params: {
	readonly token: string;
	readonly sessionToken: string | null;
	readonly signaturePng: string;
	readonly signerName: string;
	readonly selectedTierId: ShowcaseTierKey;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"Idempotency-Key": generateUuidV7(),
	};
	if (params.sessionToken) {
		headers.Authorization = `Bearer ${params.sessionToken}`;
	}
	const res = await fetch(`/api/v1/public/budgets/${encodeURIComponent(params.token)}/sign`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			signaturePng: params.signaturePng,
			signerName: params.signerName,
			consentAccepted: true,
			selectedTierId: params.selectedTierId,
		}),
	});
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const msg =
			isPlainRecord(errPayload) && typeof errPayload.message === "string"
				? errPayload.message
				: "Не удалось сохранить подпись.";
		return { ok: false, message: msg };
	}
	return { ok: true };
}
