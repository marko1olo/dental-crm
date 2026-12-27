import { randomUUID } from "node:crypto";
import {
	createOrder804nCodeRegex,
	type DmsCoverageRuleInput,
	normalize804nCode,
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
	insuranceContracts,
	patients,
} from "../../db/schema.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";

export class DmsGuaranteeParserError extends Error {
	constructor(
		public readonly statusCode: 400 | 404,
		public readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "DmsGuaranteeParserError";
	}
}

export interface ParsedDmsGuaranteeResult {
	letterNumber: string;
	policyNumber: string;
	insurerName: string;
	issueDate: string;
	validFrom: string;
	validUntil: string;
	maxCoverageKopecks: number;
	needsManualLimit: boolean;
	coPayBps: number;
	rules: DmsCoverageRuleInput[];
	warnings: string[];
	extractedTextPreview: string;
}

function decodeDocumentPayload(input: ParseDmsGuaranteeDocumentInput): {
	text: string;
	warnings: string[];
} {
	const warnings: string[] = [];
	if (input.documentText && input.documentText.trim().length > 0) {
		return { text: input.documentText, warnings };
	}
	if (!input.documentBase64) {
		return { text: "", warnings };
	}
	const buf = Buffer.from(input.documentBase64, "base64");
	const rawUtf8 = buf.toString("utf8");
	if (rawUtf8.startsWith("%PDF-")) {
		const hasFlateDecode = /\/FlateDecode\b/.test(rawUtf8);
		const chunks: string[] = [];
		const parenRegex = /\(([^()]{2,240})\)/g;
		for (const match of rawUtf8.matchAll(parenRegex)) {
			if (match[1]) chunks.push(match[1]);
		}
		if (chunks.length > 0) {
			if (hasFlateDecode) {
				warnings.push(
					"PDF содержит сжатые потоки (FlateDecode): часть текста могла не извлечься. Проверьте лимит и коды услуг вручную.",
				);
			}
			return { text: chunks.join("\n"), warnings };
		}
		if (hasFlateDecode) {
			warnings.push(
				"PDF-файл содержит сжатый поток (FlateDecode): текст не извлечён автоматически. Вставьте текст гарантийного письма или загрузите файл TXT/XML.",
			);
			return { text: "", warnings };
		}
	}
	return { text: rawUtf8.replace(/<[^>]+>/g, " "), warnings };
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

const CLAUSE_MARKER_REGEX =
	/(?<![\p{L}\p{N}_])(исключ[\p{L}\p{N}_]*|не\s+покрыва[\p{L}\p{N}_]*|кроме|exclude[\p{L}\p{N}_]*|разреш[\p{L}\p{N}_]*|покрыва[\p{L}\p{N}_]*|одобрен[\p{L}\p{N}_]*|согласован[\p{L}\p{N}_]*|allow[\p{L}\p{N}_]*|approved)(?![\p{L}\p{N}_])/giu;
const EXCLUDE_MARKER_REGEX =
	/^(?:исключ[\p{L}\p{N}_]*|не\s+покрыва[\p{L}\p{N}_]*|кроме|exclude[\p{L}\p{N}_]*)$/iu;

function splitIntoRuleClauses(text: string): Array<{ mode: "allow" | "exclude"; content: string }> {
	const clauses: Array<{ mode: "allow" | "exclude"; content: string }> = [];
	const segments = text.split(/[\r\n;]+/);

	for (const segment of segments) {
		const trimmed = segment.trim();
		if (!trimmed) continue;

		let mode: "allow" | "exclude" = "allow";
		let lastIndex = 0;
		for (const match of trimmed.matchAll(CLAUSE_MARKER_REGEX)) {
			const markerIndex = match.index ?? 0;
			const before = trimmed.slice(lastIndex, markerIndex).trim();
			if (before) {
				clauses.push({ mode, content: before });
			}
			const marker = match[0] ?? "";
			mode = EXCLUDE_MARKER_REGEX.test(marker.trim()) ? "exclude" : "allow";
			lastIndex = markerIndex + marker.length;
		}
		const tail = trimmed.slice(lastIndex).trim();
		if (tail) {
			clauses.push({ mode, content: tail });
		}
	}

	return clauses;
}

/**
 * Разбирает текст/XML/PDF гарантийного письма ДМС (строго вне транзакции БД).
 */
export function parseDmsGuaranteeDocumentContent(
	input: ParseDmsGuaranteeDocumentInput,
	timeZone?: string | null,
): ParsedDmsGuaranteeResult {
	const { text, warnings } = decodeDocumentPayload(input);
	const today = todayDateKeyInTimeZone(resolveValidIanaTimeZone(timeZone));

	const letterMatch =
		/(?:гарантийное\s+письмо|письмо|ГП|letter)\s*(?:№|N|#)?\s*([\p{L}\p{N}/_-]{3,40})/iu.exec(
			text,
		);
	const policyMatch =
		/(?:полис|policy)\s*(?:№|N|#)?\s*([\p{L}\p{N}/_-]{4,48})/iu.exec(text);
	const insurerMatch =
		/(?:СК|страховая\s+компания|страховщик|insurer)\s*[:№-]?\s*([^\n\r;]{3,120})/iu.exec(
			text,
		);

	const limitMatch =
		/(?:лимит|сумма\s+покрытия|максимальн[\p{L}\p{N}_]+\s+сумма|limit)\s*[:=-]?\s*([\d\s\u00a0]+(?:[.,]\d{1,2})?)/iu.exec(
			text,
		);
	const copayMatch =
		/(?:сооплата|франшиза|co-?pay)\s*[:=-]?\s*(\d{1,3})\s*%/iu.exec(text);

	const dateMatches = Array.from(
		text.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})\b/g),
	)
		.map((m) => (m[1] ? normalizeDateToken(m[1]) : null))
		.filter((d): d is string => d !== null);

	const validFrom = dateMatches[0] ?? today;
	const validUntil = dateMatches[1] ?? addDaysIsoDate(validFrom, 90);
	const parsedLimitKopecks = limitMatch?.[1]
		? parseIntegerMoneyToKopecks(limitMatch[1])
		: 0;
	const needsManualLimit = parsedLimitKopecks <= 0;
	const maxCoverageKopecks = needsManualLimit ? 0 : parsedLimitKopecks;
	if (needsManualLimit) {
		warnings.push(
			"Лимит покрытия не найден в документе: письмо сохранено как черновик. Укажите лимит вручную перед активацией.",
		);
	}

	const copayPct = copayMatch?.[1] ? Number.parseInt(copayMatch[1], 10) : 0;
	const coPayBps = Math.max(0, Math.min(10000, copayPct * 100));

	const rules: DmsCoverageRuleInput[] = [];
	const seen804n = new Set<string>();
	const seenIcd = new Set<string>();

	for (const clause of splitIntoRuleClauses(text)) {
		const isExclude = clause.mode === "exclude";

		for (const match of clause.content.matchAll(
			createOrder804nCodeRegex({ global: true }),
		)) {
			const code = match[1] ? normalize804nCode(match[1]) : "";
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

		for (const match of clause.content.matchAll(
			/\b([K]\d{2}(?:\.\d{1,2})?)\b/gi,
		)) {
			const code = match[1]?.toUpperCase();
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
		letterNumber: letterMatch?.[1]?.trim() || `GP-${randomUUID().slice(0, 8).toUpperCase()}`,
		policyNumber: policyMatch?.[1]?.trim() || "DMS-UNSPECIFIED",
		insurerName: insurerMatch?.[1]?.trim() || "Страховая компания ДМС",
		issueDate: today,
		validFrom,
		validUntil,
		maxCoverageKopecks,
		needsManualLimit,
		coPayBps,
		rules,
		warnings,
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

	if (params.insuranceContractId) {
		const [contract] = await tx
			.select({ id: insuranceContracts.id })
			.from(insuranceContracts)
			.where(
				and(
					eq(insuranceContracts.id, params.insuranceContractId),
					eq(insuranceContracts.organizationId, params.organizationId),
				),
			)
			.limit(1);
		if (!contract) {
			throw new DmsGuaranteeParserError(
				404,
				"ContractNotFound",
				"Договор ДМС не найден в вашей клинике.",
			);
		}
	}

	const allow804n = params.parsed.rules.flatMap((r) =>
		r.ruleKind === "allow_804n_prefix" && r.codePattern ? [r.codePattern] : [],
	);
	const exclude804n = params.parsed.rules.flatMap((r) =>
		r.ruleKind === "exclude_804n_prefix" && r.codePattern ? [r.codePattern] : [],
	);
	const allowIcd10 = params.parsed.rules.flatMap((r) =>
		r.ruleKind === "allow_icd10_prefix" && r.codePattern ? [r.codePattern] : [],
	);

	const notesParts = [
		params.parsed.extractedTextPreview,
		...params.parsed.warnings,
	].filter(Boolean);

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
			maxCoverageKopecks: toBigIntKopecks(params.parsed.maxCoverageKopecks),
			usedAmountKopecks: 0n,
			franchisePct: Math.round(params.parsed.coPayBps / 100),
			franchiseType: "percent",
			franchiseFixedKopecks: 0n,
			programExclusions: exclude804n,
			approvedServiceCodes: allow804n,
			approvedDiagnosisCodes: allowIcd10,
			notes: notesParts.join("\n"),
			status: params.parsed.needsManualLimit ? "draft" : "active",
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
