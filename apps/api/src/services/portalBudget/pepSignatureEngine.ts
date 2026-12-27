import { createHash } from "node:crypto";
import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { buildOfficialPepAttestationSvg } from "../medlegal/signingEngine/signingEngine.js";
import { sanitizeConsentSignatureSvg } from "../../utils/signatureSvgSanitize.js";
import type { PortalBudgetSignature } from "./types.js";

const MAX_SIGNATURE_DATA_URL_LENGTH = 512 * 1024;
const RASTER_SIGNATURE_DATA_URL_RE =
	/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const SVG_BASE64_SIGNATURE_DATA_URL_RE =
	/^data:image\/svg\+xml;base64,([A-Za-z0-9+/]+={0,2})$/;

function isSafeSignatureDataUrl(trimmed: string): boolean {
	if (!trimmed || trimmed.length > MAX_SIGNATURE_DATA_URL_LENGTH) {
		return false;
	}
	if (RASTER_SIGNATURE_DATA_URL_RE.test(trimmed)) {
		return true;
	}
	const svgMatch = trimmed.match(SVG_BASE64_SIGNATURE_DATA_URL_RE);
	if (!svgMatch?.[1]) {
		return false;
	}
	const decodedSvg = Buffer.from(svgMatch[1], "base64").toString("utf-8");
	return sanitizeConsentSignatureSvg(decodedSvg, {
		allowRasterDataUri: false,
		allowImageTag: false,
	}).ok;
}

export function computeDocumentHash(payload: {
	readonly token: string;
	readonly planId?: string | undefined;
	readonly totalPriceKopecks: number | bigint;
	readonly items: readonly {
		readonly id: string;
		readonly toothNumber?: number | null | undefined;
		readonly totalKopecks: number | bigint;
	}[];
	readonly signedByName: string;
	readonly signedAt: string;
	readonly ipHash: string;
	readonly timeZone?: string | undefined;
}): string {
	const docData = JSON.stringify({
		token: payload.token,
		planId: payload.planId,
		totalPriceKopecks: String(payload.totalPriceKopecks),
		items: payload.items.map((i) => ({
			id: i.id,
			tooth: i.toothNumber,
			totalKopecks: String(i.totalKopecks),
		})),
		signedByName: payload.signedByName,
		signedAt: payload.signedAt,
		ipHash: payload.ipHash,
		dateKey: todayDateKeyInTimeZone(resolveValidIanaTimeZone(payload.timeZone)),
	});
	return createHash("sha256").update(docData).digest("hex");
}

export function createSignatureRecord(params: {
	readonly signaturePng: string;
	readonly signatureSvg?: string | undefined;
	readonly signedByName: string;
	readonly relationshipToPatient?: string | undefined;
	readonly clientIp: string;
	readonly ipHash: string;
	readonly userAgent?: string | undefined;
	readonly signedAtIso: string;
	readonly documentHash: string;
	readonly phoneMasked?: string | undefined;
	readonly verifiedPepAttestation?: boolean | undefined;
}): PortalBudgetSignature {
	const trimmedPng = params.signaturePng.trim();
	let effectiveSignatureDataUrl: string;
	if (isSafeSignatureDataUrl(trimmedPng)) {
		effectiveSignatureDataUrl = trimmedPng;
	} else if (params.verifiedPepAttestation && !trimmedPng) {
		const attestationSvg = buildOfficialPepAttestationSvg({
			signerName: params.signedByName,
			signedAtLabel: params.signedAtIso,
			phoneMasked: params.phoneMasked ?? "подтверждён ПЭП",
			legalSignatureClass: "pep_63fz_portal",
			frozenPdfSha256: params.documentHash,
		});
		effectiveSignatureDataUrl = `data:image/svg+xml;base64,${Buffer.from(attestationSvg, "utf-8").toString("base64")}`;
	} else {
		throw new Error(
			"InvalidSignature: отсутствует подпись пациента или подтверждение ПЭП.",
		);
	}

	let sanitizedSvg: string | undefined;
	if (params.signatureSvg !== undefined) {
		const svgRes = sanitizeConsentSignatureSvg(params.signatureSvg);
		if (!svgRes.ok) {
			throw new Error(`InvalidSignatureSvg: ${svgRes.message}`);
		}
		sanitizedSvg = svgRes.value;
	}

	return {
		signaturePng: effectiveSignatureDataUrl,
		signatureSvg: sanitizedSvg,
		signedByName: params.signedByName,
		relationshipToPatient: params.relationshipToPatient || "patient",
		ipAddress: params.clientIp,
		ipHash: params.ipHash,
		userAgent: params.userAgent,
		signedAtIso: params.signedAtIso,
		documentHash: params.documentHash,
	};
}

export function validateSignaturePng(signaturePng?: string | null): {
	readonly valid: boolean;
	readonly error?: string;
	readonly message?: string;
} {
	const trimmed = typeof signaturePng === "string" ? signaturePng.trim() : "";
	if (!isSafeSignatureDataUrl(trimmed)) {
		return {
			valid: false,
			error: "InvalidSignature",
			message: "Отсутствует корректная графическая или электронная подпись пациента.",
		};
	}
	return { valid: true };
}
