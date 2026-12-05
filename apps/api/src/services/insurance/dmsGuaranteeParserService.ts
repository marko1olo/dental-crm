import {
	type DmsCoverageRuleInput,
	type ParseDmsGuaranteeDocumentInput,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	dmsCoverageRules,
	dmsGuaranteeLetters,
	patients,
} from "../../db/schema.js";

export interface ParsedDmsGuaranteeResult {
	letterNumber: string;
	policyNumber: string;
	insurerName: string;
	issueDate: string;
	validFrom: string;
	validUntil: string;
	maxCoverageKopecks: number;
	coPayBps: number;
	rules: DmsCoverageRuleInput[];
	extractedTextPreview: string;
}

function decodeDocumentPayload(input: ParseDmsGuaranteeDocumentInput): string {
	if (input.documentText && input.documentText.trim().length > 0) {
		return input.documentText;
	}
	if (!input.documentBase64) {
		return "";
	}
	const buf = Buffer.from(input.documentBase64, "base64");
	const rawUtf8 = buf.toString("utf8");
	if (rawUtf8.startsWith("%PDF-")) {
		// Извлекаем читаемые текстовые блоки из PDF-потока без внешних блокировок
		const chunks: string[] = [];
		const parenRegex = /\(([^()]{2,240})\)/g;
		for (const match of rawUtf8.matchAll(parenRegex)) {
			if (match[1]) chunks.push(match[1]);
		}
		if (chunks.length > 0) {
			return chunks.join("\n");
		}
	}
	return rawUtf8.replace(/<[^>]+>/g, " ");
}

function parseIntegerMoneyToKopecks(rawDigits: string): number {
	const cleaned = rawDigits.replace(/[\s\u00a0]+/g, "").replace(",", ".");
	const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
	if (!match || !match[1]) return 0;
	const whole = BigInt(match[1]);
	const frac = BigInt((match[2] ?? "").padEnd(2, "0"));
	const kopecks = whole * 100n + frac;
	return kopecks > BigInt(Number.MAX_SAFE_INTEGER)
		? Number.MAX_SAFE_INTEGER
		: Number(kopecks);
}

function addDaysIsoDate(baseIso: string, days: number): string {
	return shiftCalendarDay(baseIso, days);
}

function normalizeDateToken(raw: string): string | null {
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
	if (isoMatch) return raw.trim();
	const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim());
	if (ruMatch && ruMatch[1] && ruMatch[2] && ruMatch[3]) {
		return `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}`;
	}
	return null;
}

/**
 * Разбирает текст/XML/PDF гарантийного письма ДМС (строго вне транзакции БД).
 */
export function parseDmsGuaranteeDocumentContent(
	input: ParseDmsGuaranteeDocumentInput,
	timeZone?: string | null,
): ParsedDmsGuaranteeResult {
	const text = decodeDocumentPayload(input);
	const today = todayDateKeyInTimeZone(resolveValidIanaTimeZone(timeZone));

	const letterMatch =
		/(?:гарантийное\s+письмо|письмо|ГП|letter)\s*(?:№|N|#)?\s*([A-Za-zА-Яа-я0-9/_-]{3,40})/i.exec(
			text,
		);
	const policyMatch =
		/(?:полис|policy)\s*(?:№|N|#)?\s*([A-Za-zА-Яа-я0-9/_-]{4,48})/i.exec(text);
	const insurerMatch =
		/(?:СК|страховая\s+компания|страховщик|insurer)\s*[:№-]?\s*([^\n\r;]{3,120})/i.exec(
			text,
		);

	const limitMatch =
		/(?:лимит|сумма\s+покрытия|максимальн\w+\s+сумма|limit)\s*[:=-]?\s*([\d\s\u00a0]+(?:[.,]\d{1,2})?)/i.exec(
			text,
		);
	const copayMatch =
		/(?:сооплата|франшиза|co-?pay)\s*[:=-]?\s*(\d{1,3})\s*%/i.exec(text);

	const dateMatches = Array.from(
		text.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})\b/g),
	)
		.map((m) => (m[1] ? normalizeDateToken(m[1]) : null))
		.filter((d): d is string => d !== null);

	const validFrom = dateMatches[0] ?? today;
	const validUntil = dateMatches[1] ?? addDaysIsoDate(validFrom, 90);
	const maxCoverageKopecks = limitMatch?.[1]
		? parseIntegerMoneyToKopecks(limitMatch[1])
		: 5_000_000;
	const copayPct = copayMatch?.[1] ? Number.parseInt(copayMatch[1], 10) : 0;
	const coPayBps = Math.max(0, Math.min(10000, copayPct * 100));

	const rules: DmsCoverageRuleInput[] = [];
	const serviceCodeMatches = Array.from(
		text.matchAll(
			/(исключ\w+|не\s+покрыва\w+|exclude)?[^\n\r]{0,30}\b([AB]\d{2}\.\d{2}(?:\.\d{3}(?:\.\d{3})?)?)\b/gi,
		),
	);
	const seen804n = new Set<string>();
	for (const match of serviceCodeMatches) {
		const isExclude = Boolean(match[1]);
		const code = match[2]?.toUpperCase();
		if (!code) continue;
		const key = `${isExclude ? "ex" : "al"}:${code}`;
		if (seen804n.has(key)) continue;
		seen804n.add(key);
		rules.push({
			ruleKind: isExclude ? "exclude_804n_prefix" : "allow_804n_prefix",
			codePattern: code,
			coPayBps: null,
			maxQty: null,
		});
	}

	const icdMatches = Array.from(
		text.matchAll(
			/(исключ\w+|exclude)?[^\n\r]{0,24}\b([K]\d{2}(?:\.\d{1,2})?)\b/gi,
		),
	);
	const seenIcd = new Set<string>();
	for (const match of icdMatches) {
		const isExclude = Boolean(match[1]);
		const code = match[2]?.toUpperCase();
		if (!code) continue;
		const key = `${isExclude ? "ex" : "al"}:${code}`;
		if (seenIcd.has(key)) continue;
		seenIcd.add(key);
		rules.push({
			ruleKind: isExclude ? "exclude_icd10_prefix" : "allow_icd10_prefix",
			codePattern: code,
			coPayBps: null,
			maxQty: null,
		});
	}

	if (coPayBps > 0) {
		rules.push({
			ruleKind: "co_pay_bps",
			codePattern: "*",
			coPayBps,
			maxQty: null,
		});
	}

	return {
		letterNumber: letterMatch?.[1]?.trim() || `GP-${Date.now()}`,
		policyNumber: policyMatch?.[1]?.trim() || "DMS-UNSPECIFIED",
		insurerName: insurerMatch?.[1]?.trim() || "Страховая компания ДМС",
		issueDate: today,
		validFrom,
		validUntil,
		maxCoverageKopecks,
		coPayBps,
		rules,
		extractedTextPreview: text.slice(0, 500),
	};
}

export async function persistParsedDmsGuaranteeInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		patientId: string;
		insuranceContractId?: string | undefined;
		parsed: ParsedDmsGuaranteeResult;
	},
) {
	const [patient] = await tx
		.select({
			id: patients.id,
			fullName: patients.fullName,
			birthDate: patients.birthDate,
		})
		.from(patients)
		.where(
			and(
				eq(patients.id, params.patientId),
				eq(patients.organizationId, params.organizationId),
			),
		)
		.limit(1);

	if (!patient) {
		return null;
	}

	const allow804n = params.parsed.rules
		.filter((r) => r.ruleKind === "allow_804n_prefix" && r.codePattern)
		.map((r) => r.codePattern as string);
	const exclude804n = params.parsed.rules
		.filter((r) => r.ruleKind === "exclude_804n_prefix" && r.codePattern)
		.map((r) => r.codePattern as string);
	const allowIcd10 = params.parsed.rules
		.filter((r) => r.ruleKind === "allow_icd10_prefix" && r.codePattern)
		.map((r) => r.codePattern as string);

	const [letter] = await tx
		.insert(dmsGuaranteeLetters)
		.values({
			organizationId: params.organizationId,
			contractId: params.insuranceContractId ?? null,
			patientId: patient.id,
			patientFullName: patient.fullName,
			patientBirthDate: patient.birthDate,
			policyNumber: params.parsed.policyNumber,
			insurerKey: "custom",
			insurerName: params.parsed.insurerName,
			letterNumber: params.parsed.letterNumber,
			issueDate: params.parsed.issueDate,
			validFrom: params.parsed.validFrom,
			validUntil: params.parsed.validUntil,
			maxCoverageKopecks: params.parsed.maxCoverageKopecks,
			usedAmountKopecks: 0,
			franchisePct: Math.round(params.parsed.coPayBps / 100),
			franchiseType: "percent",
			franchiseFixedKopecks: 0,
			programExclusions: exclude804n,
			approvedServiceCodes: allow804n,
			approvedDiagnosisCodes: allowIcd10,
			notes: params.parsed.extractedTextPreview,
			status: "active",
		})
		.returning();

	if (!letter) {
		throw new Error("Не удалось сохранить гарантийное письмо ДМС");
	}

	const insertedRules =
		params.parsed.rules.length > 0
			? await tx
					.insert(dmsCoverageRules)
					.values(
						params.parsed.rules.map((r) => ({
							organizationId: params.organizationId,
							guaranteeLetterId: letter.id,
							ruleKind: r.ruleKind,
							codePattern: r.codePattern ?? null,
							coPayBps: r.coPayBps ?? null,
							maxQty: r.maxQty ?? null,
						})),
					)
					.returning()
			: [];

	return {
		letter,
		rules: insertedRules,
	};
}
