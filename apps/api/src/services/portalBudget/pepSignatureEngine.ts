import { createHash } from "node:crypto";
import { todayDateKeyInTimeZone } from "@dental/shared";
import { buildOfficialPepAttestationSvg } from "../medlegal/signingEngine/signingEngine.js";
import type { PortalBudgetSignature } from "./types.js";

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
		dateKey: todayDateKeyInTimeZone(payload.timeZone ?? "Europe/Samara"),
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
	if (trimmedPng.startsWith("data:image/")) {
		effectiveSignatureDataUrl = trimmedPng;
	} else if (params.verifiedPepAttestation) {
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

	return {
		signaturePng: effectiveSignatureDataUrl,
		signatureSvg: params.signatureSvg,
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
	if (!trimmed || !trimmed.startsWith("data:image/")) {
		return {
			valid: false,
			error: "InvalidSignature",
			message: "Отсутствует графическая или электронная подпись пациента.",
		};
	}
	return { valid: true };
}
