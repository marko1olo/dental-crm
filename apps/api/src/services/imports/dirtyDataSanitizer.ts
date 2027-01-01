/**
 * dirtyDataSanitizer.ts — Orchestrator for 12-hazard sanitization of legacy MIS exports
 * (IDENT, Dental4Windows, Infodent, 1C, Excel CSV/XML/JSON) with BIGINT kopeck accuracy
 * and duplicate merging without money loss.
 */

import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import {
	decodeSourceBuffer,
	hasEncodingDamage,
	normalizeDecodedText,
} from "../../migration/encoding.js";
import { repairMojibakeText } from "../../text/repairMojibake.js";
import { parseCsv } from "./csvParser.js";
import { Dental4WindowsXmlParser } from "./d4wParser.js";
import {
	type DirtyDataHazardKind,
	type ParsedDirtyMoneyResult,
	type SanitizationWarning,
	parseDirtyMoneyToKopecks,
	sanitizeDateValue,
	sanitizeEmailValue,
	sanitizeFullNameValue,
	sanitizePhoneValue,
	sanitizeToothCode,
	stripRtfAndHtml,
} from "./dirtyDataFieldSanitizers.js";
import { IdentJsonParser } from "./identParser.js";
import { InfodentCsvParser } from "./infodentParser.js";

export * from "./dirtyDataFieldSanitizers.js";

export interface DirtyMisRawPatient {
	externalId?: string | null | undefined;
	cardNumber?: string | null | undefined;
	fullName?: string | null | undefined;
	lastName?: string | null | undefined;
	firstName?: string | null | undefined;
	middleName?: string | null | undefined;
	phone?: string | null | undefined;
	secondaryPhone?: string | null | undefined;
	birthDate?: string | number | null | undefined;
	email?: string | null | undefined;
	balance?: string | number | bigint | null | undefined;
	balanceKopecks?: bigint | number | null | undefined;
	advance?: string | number | bigint | null | undefined;
	advanceKopecks?: bigint | number | null | undefined;
	debt?: string | number | bigint | null | undefined;
	debtKopecks?: bigint | number | null | undefined;
	alreadyFiscalized?: boolean | string | null | undefined;
	fiscalDocNumber?: string | null | undefined;
	notes?: string | null | undefined;
	allergies?: string | null | undefined;
}

export interface DirtyMisRawVisit {
	externalId?: string | null | undefined;
	patientRef?: string | null | undefined;
	doctorRef?: string | null | undefined;
	doctorName?: string | null | undefined;
	date?: string | number | null | undefined;
	status?: string | null | undefined;
	tooth?: string | null | undefined;
	amount?: string | number | bigint | null | undefined;
	amountKopecks?: bigint | number | null | undefined;
	paid?: string | number | bigint | null | undefined;
	paidKopecks?: bigint | number | null | undefined;
	notes?: string | null | undefined;
}

export interface DirtyMisRawTreatmentPlan {
	externalId?: string | null | undefined;
	patientRef?: string | null | undefined;
	doctorRef?: string | null | undefined;
	title?: string | null | undefined;
	status?: string | null | undefined;
	tooth?: string | null | undefined;
	planned?: string | number | bigint | null | undefined;
	plannedKopecks?: bigint | number | null | undefined;
	paid?: string | number | bigint | null | undefined;
	paidKopecks?: bigint | number | null | undefined;
	createdAt?: string | number | null | undefined;
}

export interface DirtyMisRawPriceItem {
	code?: string | null | undefined;
	title?: string | null | undefined;
	category?: string | null | undefined;
	price?: string | number | bigint | null | undefined;
	priceKopecks?: bigint | number | null | undefined;
}

export interface DirtyMisRawDataset {
	sourceName?: string | undefined;
	sourceSystem?: "ident" | "d4w" | "infodent" | "1c" | "excel" | "auto" | undefined;
	clinicTimezone?: string | undefined;
	knownDoctors?: readonly string[] | undefined;
	maxNotesLength?: number | undefined;
	patients?: readonly DirtyMisRawPatient[] | undefined;
	visits?: readonly DirtyMisRawVisit[] | undefined;
	treatmentPlans?: readonly DirtyMisRawTreatmentPlan[] | undefined;
	priceList?: readonly DirtyMisRawPriceItem[] | undefined;
	imagingCount?: number | undefined;
	emptySlotsEstimate?: number | undefined;
}

export interface SanitizedPatient {
	externalId: string;
	mergedExternalIds: string[];
	cardNumber: string | null;
	fullName: string;
	phone: string | null;
	secondaryPhone: string | null;
	phoneExtension: string | null;
	birthDate: string | null;
	email: string | null;
	advanceKopecks: bigint;
	debtKopecks: bigint;
	migrated_advance_already_fiscalized: boolean;
	fiscalDocNumber: string | null;
	notes: string | null;
	allergies: string | null;
	tags: string[];
	sourceRows: number[];
	truncatedNotes: boolean;
	quarantined: boolean;
	needsReview?: boolean | undefined;
}

export interface SanitizedVisit {
	externalId: string;
	patientRef: string;
	doctorName: string;
	rawDoctorRef: string | null;
	danglingDoctor: boolean;
	date: string | null;
	status: "scheduled" | "completed" | "cancelled" | "no_show";
	toothCode: string | null;
	amountKopecks: bigint;
	paidKopecks: bigint;
	notes: string | null;
}

export interface SanitizedTreatmentPlan {
	externalId: string;
	patientRef: string;
	doctorName: string;
	title: string;
	status: "active" | "completed" | "cancelled" | "draft";
	toothCode: string | null;
	plannedKopecks: bigint;
	paidKopecks: bigint;
	remainingKopecks: bigint;
	createdAt: string | null;
}

export interface SanitizedPriceItem {
	code: string;
	title: string;
	category: string | null;
	priceKopecks: bigint;
}

export interface SanitizedDuplicateGroup {
	masterExternalId: string;
	masterFullName: string;
	mergedExternalIds: string[];
	mergedReason: "external_id" | "phone_and_name" | "name_and_birthdate";
	mergedAdvancesKopecks: bigint;
	mergedDebtsKopecks: bigint;
}

export interface SanitizationReport {
	sourceName: string;
	detectedEncoding: string;
	encodingConfidence: number;
	totalInputPatients: number;
	sanitizedPatientsCount: number;
	quarantinedPatientsCount: number;
	duplicatesMergedCount: number;
	duplicateGroups: SanitizedDuplicateGroup[];
	countsByHazard: Record<DirtyDataHazardKind, number>;
	warnings: SanitizationWarning[];
	sourceTotals: {
		advancesKopecks: bigint;
		debtsKopecks: bigint;
		unparseableMoneyCount: number;
	};
	sanitizedTotals: {
		advancesKopecks: bigint;
		debtsKopecks: bigint;
		fiscalizedAdvancesKopecks: bigint;
		unfiscalizedAdvancesKopecks: bigint;
	};
}

export interface SanitizedMisDataset {
	patients: SanitizedPatient[];
	visits: SanitizedVisit[];
	treatmentPlans: SanitizedTreatmentPlan[];
	priceList: SanitizedPriceItem[];
	imagingCount: number;
	emptySlotsEstimate: number;
	report: SanitizationReport;
}

export type DirtySanitizerInput =
	| {
			kind: "buffer";
			buffer: Buffer;
			sourceName?: string | undefined;
			clinicTimezone?: string | undefined;
			knownDoctors?: readonly string[] | undefined;
			maxNotesLength?: number | undefined;
	  }
	| {
			kind: "text";
			text: string;
			sourceName?: string | undefined;
			clinicTimezone?: string | undefined;
			knownDoctors?: readonly string[] | undefined;
			maxNotesLength?: number | undefined;
	  }
	| {
			kind: "stream";
			stream: AsyncIterable<Buffer | string>;
			sourceName?: string | undefined;
			clinicTimezone?: string | undefined;
			knownDoctors?: readonly string[] | undefined;
			maxNotesLength?: number | undefined;
	  }
	| {
			kind: "dataset";
			dataset: DirtyMisRawDataset;
	  };

const DEFAULT_MAX_NOTES_LENGTH = 4000;
const FALLBACK_DOCTOR_LABEL = "Архивный специалист (из переноса)";
const MAX_WARNINGS_IN_REPORT = 500;

function createEmptyHazardCounts(): Record<DirtyDataHazardKind, number> {
	return {
		encoding_corrupted: 0,
		invalid_phone: 0,
		secondary_phone_extracted: 0,
		invalid_birth_date: 0,
		duplicate_patient_merged: 0,
		potential_duplicate_review: 0,
		invalid_money_amount: 0,
		migrated_advance_tagged: 0,
		invalid_email: 0,
		dirty_full_name: 0,
		dangling_doctor_ref: 0,
		negative_price: 0,
		duplicate_price_item: 0,
		invalid_tooth_number: 0,
		truncated_notes: 0,
	};
}

function addWarning(
	warnings: SanitizationWarning[],
	counts: Record<DirtyDataHazardKind, number>,
	warning: SanitizationWarning,
): void {
	counts[warning.kind] += 1;
	if (warnings.length < MAX_WARNINGS_IN_REPORT) {
		warnings.push(warning);
	}
}

function normalizeNameSurnameKey(fullName: string): {
	fullNorm: string;
	surname: string;
	firstName: string;
	middleName: string;
	firstInitial: string;
} {
	const clean = fullName
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^a-zа-я0-9\s]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const parts = clean.split(" ").filter(Boolean);
	const firstName = parts[1] ?? "";
	return {
		fullNorm: clean,
		surname: parts[0] ?? "",
		firstName,
		middleName: parts[2] ?? "",
		firstInitial: firstName.slice(0, 1),
	};
}

function parseFiscalizedFlag(
	rawFlag: boolean | string | null | undefined,
	fiscalDocNumber: string | null,
	advanceKopecks: bigint,
): boolean {
	if (advanceKopecks <= 0n) return false;
	if (typeof rawFlag === "boolean") return rawFlag;
	if (typeof rawFlag === "string") {
		const lower = rawFlag.trim().toLowerCase();
		if (/^(false|0|no|нет)$/.test(lower) || lower.includes("не фискал") || lower.includes("unfiscalized")) {
			return false;
		}
		if (/^(true|1|yes|да)$/.test(lower) || lower.includes("фискал") || lower.includes("1215")) {
			return true;
		}
	}
	return Boolean(fiscalDocNumber);
}

function resolveRowField(row: Record<string, string>, candidates: readonly string[]): string | undefined {
	for (const candidate of candidates) {
		for (const [k, v] of Object.entries(row)) {
			if (k.toLowerCase().replace(/[\s_.-]+/g, "") === candidate && v.trim().length > 0) {
				return v;
			}
		}
	}
	return undefined;
}

function convertTextToRawDataset(text: string, sourceName: string): DirtyMisRawDataset {
	if (IdentJsonParser.isIdentJson(text)) {
		const parsed = IdentJsonParser.parse(text);
		return {
			sourceName,
			sourceSystem: "ident",
			patients: parsed.patients.map((p) => ({
				externalId: p.id,
				cardNumber: p.cardNumber,
				fullName: p.fullName,
				lastName: p.lastName,
				firstName: p.firstName,
				middleName: p.middleName,
				phone: typeof p.rawObject["phone"] === "string" ? p.rawObject["phone"] : p.phone,
				secondaryPhone: p.secondaryPhone,
				birthDate:
					typeof p.rawObject["birthDate"] === "string" || typeof p.rawObject["birthDate"] === "number"
						? p.rawObject["birthDate"]
						: p.birthDate,
				email: p.email,
				balance:
					typeof p.rawObject["balance"] === "string" || typeof p.rawObject["balance"] === "number"
						? p.rawObject["balance"]
						: p.balanceRub,
				notes: p.notes ?? p.comment,
			})),
			visits: parsed.visits.map((v) => ({
				externalId: v.id,
				patientRef: v.patientId,
				doctorRef: v.doctorId,
				doctorName: v.doctorName,
				date: v.date,
				status: v.status,
				notes: v.notes ?? v.comment,
			})),
			priceList: parsed.priceList.map((pr) => ({
				code: pr.code ?? pr.id,
				title: pr.title,
				category: pr.category,
				price: pr.priceRub,
			})),
		};
	}

	if (Dental4WindowsXmlParser.isD4wXml(text)) {
		const parsed = Dental4WindowsXmlParser.parse(text);
		return {
			sourceName,
			sourceSystem: "d4w",
			patients: parsed.patients.map((p) => ({
				externalId: p.externalId,
				cardNumber: p.cardNumber,
				fullName: p.fullName,
				phone: p.rawValues["phone"] ?? p.rawValues["mobilephone"] ?? p.phone,
				secondaryPhone: p.secondaryPhone,
				birthDate: p.rawValues["dob"] ?? p.rawValues["birthdate"] ?? p.birthDate,
				email: p.email,
				balance: p.rawValues["balance"] ?? p.balanceRub,
				notes: p.notes,
				allergies: p.medicalAlerts,
			})),
			visits: parsed.appointments.map((a) => ({
				externalId: a.externalId,
				patientRef: a.patientRef,
				doctorRef: a.providerRef,
				doctorName: a.doctorName,
				date: a.date,
				status: a.status,
				notes: a.notes ?? a.description,
			})),
			priceList: parsed.priceList.map((pr) => ({
				code: pr.itemCode,
				title: pr.description,
				category: pr.category,
				price: pr.feeRub,
			})),
		};
	}

	const infodent = InfodentCsvParser.parse(text);
	if (infodent.detectedEntity === "visit" && infodent.visits.length > 0) {
		return {
			sourceName,
			sourceSystem: "infodent",
			visits: infodent.visits.map((v) => ({
				externalId: v.externalId,
				patientRef: v.patientRef,
				doctorRef: v.doctorRef,
				doctorName: v.doctorName,
				date: v.date,
				status: v.status,
				notes: v.notes,
			})),
		};
	}
	if (infodent.detectedEntity === "pricelist" && infodent.priceList.length > 0) {
		return {
			sourceName,
			sourceSystem: "infodent",
			priceList: infodent.priceList.map((pr) => ({
				code: pr.code,
				title: pr.name,
				category: pr.category,
				priceKopecks: pr.priceKopecks,
			})),
		};
	}
	// Patient/unknown CSVs additionally need parseCsv rows for advance/debt/fiscal columns
	// not extracted by InfodentCsvParser; payment CSVs are handled by the full streaming importer.
	const table = parseCsv(text, { skipEmptyLines: true, trimValues: true });
	const rawPatients: DirtyMisRawPatient[] = table.rows.map((row, idx) => {
		const infP = infodent.patients[idx];
		return {
			externalId: resolveRowField(row, ["id", "externalid", "pcode", "kod", "код"]) ?? infP?.externalId,
			cardNumber: resolveRowField(row, ["cardnumber", "карта", "номеркарты", "nkart"]),
			fullName: resolveRowField(row, ["fio", "fullname", "фио", "пациент", "клиент", "name"]) ?? infP?.fullName,
			phone: resolveRowField(row, ["phone", "телефон", "тел", "mobile", "контакт"]) ?? infP?.phone,
			birthDate: resolveRowField(row, ["birthdate", "dob", "датарождения", "др"]) ?? infP?.birthDate,
			email: resolveRowField(row, ["email", "почта", "mail"]) ?? infP?.email,
			balance: resolveRowField(row, ["balance", "баланс", "остаток"]) ?? infP?.balanceRub,
			advance: resolveRowField(row, ["advance", "аванс", "депозит", "deposit"]),
			debt: resolveRowField(row, ["debt", "долг", "задолженность"]),
			alreadyFiscalized: resolveRowField(row, ["alreadyfiscalized", "фискализирован", "тег1215", "tag1215"]),
			fiscalDocNumber: resolveRowField(row, ["fiscaldoc", "чек", "фд"]),
			notes: resolveRowField(row, ["notes", "note", "примечание", "комментарий"]) ?? infP?.notes,
		};
	});
	return { sourceName, sourceSystem: "infodent", patients: rawPatients };
}

const MAX_IN_MEMORY_IMPORT_BYTES = 32 * 1024 * 1024;

async function decodeStreamingInput(stream: AsyncIterable<Buffer | string>) {
	const chunks: Buffer[] = [];
	let totalBytes = 0;
	for await (const chunk of stream) {
		const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
		totalBytes += buf.length;
		if (totalBytes > MAX_IN_MEMORY_IMPORT_BYTES) {
			throw new Error(
				"Размер файла превышает безопасный предел разбора в памяти (32 МБ). Используйте потоковый импорт для больших выгрузок.",
			);
		}
		chunks.push(buf);
	}
	if (chunks.length === 0) {
		return { text: "", encoding: "utf-8", confidence: 1, warnings: [], replacementCharCount: 0 };
	}
	const firstChunk = chunks[0];
	const combined =
		chunks.length === 1 && firstChunk !== undefined
			? firstChunk
			: Buffer.concat(chunks, totalBytes);
	// Release chunk array references before decoding to reduce peak RAM on up to 32 MB files.
	chunks.length = 0;
	return decodeSourceBuffer(combined);
}

function readRawKopecksOrParse(
	kopecksVal: bigint | number | null | undefined,
	moneyVal: string | number | bigint | null | undefined,
): ParsedDirtyMoneyResult {
	if (kopecksVal !== null && kopecksVal !== undefined) {
		if (typeof kopecksVal === "bigint") return { ok: true, kopecks: kopecksVal };
		if (typeof kopecksVal === "number" && Number.isFinite(kopecksVal)) {
			return { ok: true, kopecks: BigInt(Math.round(kopecksVal)) };
		}
		return { ok: false, kopecks: 0n };
	}
	return parseDirtyMoneyToKopecks(moneyVal);
}

/**
 * Санирует грязную выгрузку старой МИС по всем 12 классам аномалий с точностью до копейки (BIGINT).
 */
export async function sanitizeDirtyMisExport(
	input: DirtySanitizerInput,
): Promise<SanitizedMisDataset> {
	const warnings: SanitizationWarning[] = [];
	const countsByHazard = createEmptyHazardCounts();
	let detectedEncoding = "utf-8";
	let encodingConfidence = 1;
	let dataset: DirtyMisRawDataset;

	if (input.kind === "buffer" || input.kind === "stream") {
		if (input.kind === "buffer" && input.buffer.byteLength > MAX_IN_MEMORY_IMPORT_BYTES) {
			throw new Error(
				"Размер файла превышает безопасный предел разбора в памяти (32 МБ). Используйте потоковый импорт для больших выгрузок.",
			);
		}
		const decoded =
			input.kind === "buffer"
				? decodeSourceBuffer(input.buffer)
				: await decodeStreamingInput(input.stream);
		detectedEncoding = decoded.encoding;
		encodingConfidence = decoded.confidence;
		for (const msg of decoded.warnings) {
			addWarning(warnings, countsByHazard, {
				rowNumber: 0,
				entityKind: "file",
				field: "encoding",
				kind: "encoding_corrupted",
				originalValue: detectedEncoding,
				message: msg,
			});
		}
		if (decoded.replacementCharCount > 0 && decoded.warnings.length === 0) {
			addWarning(warnings, countsByHazard, {
				rowNumber: 0,
				entityKind: "file",
				field: "encoding",
				kind: "encoding_corrupted",
				originalValue: detectedEncoding,
				message: `Обнаружены повреждённые символы кодировки (${decoded.replacementCharCount}).`,
			});
		}
		dataset = convertTextToRawDataset(decoded.text, input.sourceName ?? `${input.kind}_import`);
		dataset.clinicTimezone = input.clinicTimezone ?? dataset.clinicTimezone;
		dataset.knownDoctors = input.knownDoctors ?? dataset.knownDoctors;
		dataset.maxNotesLength = input.maxNotesLength ?? dataset.maxNotesLength;
	} else if (input.kind === "text") {
		if (Buffer.byteLength(input.text, "utf8") > MAX_IN_MEMORY_IMPORT_BYTES) {
			throw new Error(
				"Размер текста превышает безопасный предел разбора в памяти (32 МБ). Используйте потоковый импорт для больших выгрузок.",
			);
		}
		const normalized = normalizeDecodedText(repairMojibakeText(input.text));
		dataset = convertTextToRawDataset(normalized, input.sourceName ?? "text_import");
		dataset.clinicTimezone = input.clinicTimezone ?? dataset.clinicTimezone;
		dataset.knownDoctors = input.knownDoctors ?? dataset.knownDoctors;
		dataset.maxNotesLength = input.maxNotesLength ?? dataset.maxNotesLength;
	} else {
		dataset = input.dataset;
	}

	const sourceName = dataset.sourceName ?? "mis_export";
	const clinicTimezone = dataset.clinicTimezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const maxNotesLength = dataset.maxNotesLength ?? DEFAULT_MAX_NOTES_LENGTH;
	const knownDoctorsSet = new Set(
		(dataset.knownDoctors ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean),
	);

	const rawPatients = dataset.patients ?? [];
	const rawVisits = dataset.visits ?? [];
	const rawPlans = dataset.treatmentPlans ?? [];
	const rawPrices = dataset.priceList ?? [];

	let totalSourceAdvancesKopecks = 0n;
	let totalSourceDebtsKopecks = 0n;
	let unparseableMoneyCount = 0;

	const sanitizedPatients: SanitizedPatient[] = [];
	const duplicateGroupsMap = new Map<string, SanitizedDuplicateGroup>();
	const byExternalId = new Map<string, number>();
	const byPhoneSurname = new Map<string, number[]>();
	const byPhoneSurnameInitial = new Map<string, number[]>();
	const byFullNameBirth = new Map<string, number>();

	for (let i = 0; i < rawPatients.length; i++) {
		const raw = rawPatients[i];
		if (!raw) continue;
		const rowNumber = i + 1;
		const externalId = raw.externalId?.trim() || `mis-pat-${rowNumber}`;

		const rawCombinedName =
			raw.fullName?.trim() ||
			[raw.lastName, raw.firstName, raw.middleName].filter(Boolean).join(" ").trim();
		const nameRes = sanitizeFullNameValue(rawCombinedName);
		if (hasEncodingDamage(nameRes.fullName)) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "fullName", kind: "encoding_corrupted",
				originalValue: rawCombinedName, message: "ФИО содержит повреждённые байты кодировки.",
			});
		}
		if (nameRes.wasDirty || nameRes.isMissing) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "fullName", kind: "dirty_full_name",
				originalValue: rawCombinedName,
				message: nameRes.isMissing ? "Отсутствует ФИО пациента — присвоено резервное значение." : "ФИО очищено от лишних символов.",
			});
		}

		const phoneRes = sanitizePhoneValue(raw.phone);
		const extraSecondary = raw.secondaryPhone ? sanitizePhoneValue(raw.secondaryPhone).primaryPhone : null;
		const finalSecondaryPhone = phoneRes.secondaryPhone ?? extraSecondary;
		if (phoneRes.hadInvalidPhone) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "phone", kind: "invalid_phone",
				originalValue: phoneRes.rawOriginal ?? "",
				message: `Некорректный формат телефона "${phoneRes.rawOriginal ?? ""}".`,
			});
		} else if (finalSecondaryPhone) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "secondaryPhone", kind: "secondary_phone_extracted",
				originalValue: phoneRes.rawOriginal ?? finalSecondaryPhone,
				message: `Второй номер (${finalSecondaryPhone}) сохранён в дополнительный контакт.`,
			});
		}

		const dateRes = sanitizeDateValue(raw.birthDate, { clinicTimezone, rejectFuture: true });
		if (dateRes.warningReason) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "birthDate", kind: "invalid_birth_date",
				originalValue: String(raw.birthDate ?? ""), message: dateRes.warningReason,
			});
		}

		const emailRes = sanitizeEmailValue(raw.email);
		if (emailRes.invalid) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "email", kind: "invalid_email",
				originalValue: String(raw.email ?? ""), message: `Некорректный email "${String(raw.email ?? "")}" очищен.`,
			});
		}

		let rowAdvanceKopecks = 0n;
		let rowDebtKopecks = 0n;
		const hasExplicitAdvance =
			(raw.advanceKopecks !== undefined && raw.advanceKopecks !== null) ||
			(raw.advance !== undefined && raw.advance !== null && String(raw.advance).trim() !== "");
		const hasExplicitDebt =
			(raw.debtKopecks !== undefined && raw.debtKopecks !== null) ||
			(raw.debt !== undefined && raw.debt !== null && String(raw.debt).trim() !== "");

		if (hasExplicitAdvance) {
			const advParsed = readRawKopecksOrParse(raw.advanceKopecks, raw.advance);
			if (!advParsed.ok) {
				unparseableMoneyCount += 1;
				addWarning(warnings, countsByHazard, {
					rowNumber, entityKind: "patient", field: "advance", kind: "invalid_money_amount",
					originalValue: String(raw.advance ?? ""), message: `Нераспознанная сумма аванса "${String(raw.advance ?? "")}".`,
				});
			} else if (advParsed.kopecks >= 0n) {
				rowAdvanceKopecks += advParsed.kopecks;
			} else {
				rowDebtKopecks += -advParsed.kopecks;
			}
		}
		if (hasExplicitDebt) {
			const debtParsed = readRawKopecksOrParse(raw.debtKopecks, raw.debt);
			if (!debtParsed.ok) {
				unparseableMoneyCount += 1;
				addWarning(warnings, countsByHazard, {
					rowNumber, entityKind: "patient", field: "debt", kind: "invalid_money_amount",
					originalValue: String(raw.debt ?? ""), message: `Нераспознанная сумма долга "${String(raw.debt ?? "")}".`,
				});
			} else {
				rowDebtKopecks += debtParsed.kopecks < 0n ? -debtParsed.kopecks : debtParsed.kopecks;
			}
		}
		if (!hasExplicitAdvance && !hasExplicitDebt) {
			const balParsed = readRawKopecksOrParse(raw.balanceKopecks, raw.balance);
			if (!balParsed.ok) {
				unparseableMoneyCount += 1;
				addWarning(warnings, countsByHazard, {
					rowNumber, entityKind: "patient", field: "balance", kind: "invalid_money_amount",
					originalValue: String(raw.balance ?? ""), message: `Нераспознанный баланс "${String(raw.balance ?? "")}".`,
				});
			} else if (balParsed.kopecks > 0n) {
				rowAdvanceKopecks = balParsed.kopecks;
			} else if (balParsed.kopecks < 0n) {
				rowDebtKopecks = -balParsed.kopecks;
			}
		}

		totalSourceAdvancesKopecks += rowAdvanceKopecks;
		totalSourceDebtsKopecks += rowDebtKopecks;

		const fiscalDocNumber = raw.fiscalDocNumber?.trim() || null;
		const isFiscalizedAdvance = parseFiscalizedFlag(raw.alreadyFiscalized, fiscalDocNumber, rowAdvanceKopecks);
		if (rowAdvanceKopecks > 0n && isFiscalizedAdvance) {
			countsByHazard.migrated_advance_tagged += 1;
		}

		let cleanNotes = raw.notes ? stripRtfAndHtml(String(raw.notes)) : null;
		let truncatedNotes = false;
		if (cleanNotes && cleanNotes.length > maxNotesLength) {
			cleanNotes = `${cleanNotes.slice(0, maxNotesLength - 3)}...`;
			truncatedNotes = true;
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "patient", field: "notes", kind: "truncated_notes",
				originalValue: `length=${String(raw.notes ?? "").length}`,
				message: `Примечание усечено до ${maxNotesLength} символов.`,
			});
		}

		const cleanAllergies = raw.allergies ? stripRtfAndHtml(String(raw.allergies)) || null : null;
		const nameKeys = normalizeNameSurnameKey(nameRes.fullName);
		let duplicateIdx: number | undefined;
		let mergeReason: SanitizedDuplicateGroup["mergedReason"] | null = null;
		let needsReview = false;
		const psFullKey =
			phoneRes.primaryPhone && nameKeys.surname.length >= 2 && nameKeys.firstName.length >= 2
				? `${phoneRes.primaryPhone}|${nameKeys.surname}|${nameKeys.firstName}`
				: null;
		const psInitialKey =
			phoneRes.primaryPhone && nameKeys.surname.length >= 2 && nameKeys.firstInitial.length >= 1
				? `${phoneRes.primaryPhone}|${nameKeys.surname}|${nameKeys.firstInitial}`
				: null;

		if (byExternalId.has(externalId)) {
			duplicateIdx = byExternalId.get(externalId);
			mergeReason = "external_id";
		} else if (psFullKey) {
			const exactNameCandidates = byPhoneSurname.get(psFullKey);
			if (exactNameCandidates) {
				for (const candIdx of exactNameCandidates) {
					const cand = sanitizedPatients[candIdx];
					if (!cand) continue;
					const birthConflicts =
						Boolean(cand.birthDate) &&
						Boolean(dateRes.dateIso) &&
						cand.birthDate !== dateRes.dateIso;
					const candNameKeys = normalizeNameSurnameKey(cand.fullName);
					const middleConflicts =
						candNameKeys.middleName.length >= 2 &&
						nameKeys.middleName.length >= 2 &&
						candNameKeys.middleName !== nameKeys.middleName;
					if (!birthConflicts && !middleConflicts) {
						duplicateIdx = candIdx;
						mergeReason = "phone_and_name";
						break;
					}
				}
			}
		}
		if (duplicateIdx === undefined && dateRes.dateIso && !nameRes.isMissing) {
			const nbKey = `${nameKeys.fullNorm}|${dateRes.dateIso}`;
			if (byFullNameBirth.has(nbKey)) {
				duplicateIdx = byFullNameBirth.get(nbKey);
				mergeReason = "name_and_birthdate";
			}
		}

		if (duplicateIdx === undefined && psInitialKey) {
			const relativeCandidates = byPhoneSurnameInitial.get(psInitialKey);
			if (relativeCandidates && relativeCandidates.length > 0) {
				needsReview = true;
				const firstCandidate = sanitizedPatients[relativeCandidates[0] ?? -1];
				if (firstCandidate) {
					firstCandidate.needsReview = true;
					if (!firstCandidate.tags.includes("needs_review")) {
						firstCandidate.tags.push("needs_review");
					}
				}
				addWarning(warnings, countsByHazard, {
					rowNumber,
					entityKind: "patient",
					field: "duplicate",
					kind: "potential_duplicate_review",
					originalValue: `${externalId} (${nameRes.fullName})`,
					message: `Возможный родственник или тёзка по общему телефону с карточкой ${firstCandidate?.externalId ?? ""} («${firstCandidate?.fullName ?? ""}»). Карточки оставлены раздельно для ручной проверки.`,
				});
			}
		}

		if (duplicateIdx !== undefined && mergeReason !== null) {
			const existing = sanitizedPatients[duplicateIdx];
			if (existing) {
				if (nameRes.fullName.length > existing.fullName.length && !nameRes.isMissing) {
					existing.fullName = nameRes.fullName;
				}
				if (!existing.phone && phoneRes.primaryPhone) existing.phone = phoneRes.primaryPhone;
				if (!existing.secondaryPhone && finalSecondaryPhone) existing.secondaryPhone = finalSecondaryPhone;
				if (!existing.birthDate && dateRes.dateIso) existing.birthDate = dateRes.dateIso;
				if (!existing.email && emailRes.email) existing.email = emailRes.email;
				if (cleanNotes && !existing.notes) existing.notes = cleanNotes;
				const hadExistingAdvance = existing.advanceKopecks > 0n;
				const hasIncomingAdvance = rowAdvanceKopecks > 0n;
				existing.advanceKopecks += rowAdvanceKopecks;
				existing.debtKopecks += rowDebtKopecks;
				existing.migrated_advance_already_fiscalized =
					hadExistingAdvance && hasIncomingAdvance
						? existing.migrated_advance_already_fiscalized && isFiscalizedAdvance
						: hasIncomingAdvance
							? isFiscalizedAdvance
							: existing.migrated_advance_already_fiscalized;
				existing.mergedExternalIds.push(externalId);
				existing.sourceRows.push(rowNumber);
				for (const tag of nameRes.tags) {
					if (!existing.tags.includes(tag)) existing.tags.push(tag);
				}

				const grp = duplicateGroupsMap.get(existing.externalId) ?? {
					masterExternalId: existing.externalId,
					masterFullName: existing.fullName,
					mergedExternalIds: [],
					mergedReason: mergeReason,
					mergedAdvancesKopecks: 0n,
					mergedDebtsKopecks: 0n,
				};
				grp.masterFullName = existing.fullName;
				grp.mergedExternalIds.push(externalId);
				grp.mergedAdvancesKopecks += rowAdvanceKopecks;
				grp.mergedDebtsKopecks += rowDebtKopecks;
				duplicateGroupsMap.set(existing.externalId, grp);

				addWarning(warnings, countsByHazard, {
					rowNumber, entityKind: "patient", field: "duplicate", kind: "duplicate_patient_merged",
					originalValue: `${externalId} (${nameRes.fullName})`,
					message: `Дубль объединён с карточкой ${existing.externalId} с сохранением 100% авансов и долгов.`,
				});
				continue;
			}
		}

		const nextTags = needsReview && !nameRes.tags.includes("needs_review")
			? [...nameRes.tags, "needs_review"]
			: nameRes.tags;
		const nextIdx = sanitizedPatients.length;
		sanitizedPatients.push({
			externalId,
			mergedExternalIds: [],
			cardNumber: raw.cardNumber?.trim() || null,
			fullName: nameRes.fullName,
			phone: phoneRes.primaryPhone,
			secondaryPhone: finalSecondaryPhone,
			phoneExtension: phoneRes.extension,
			birthDate: dateRes.dateIso,
			email: emailRes.email,
			advanceKopecks: rowAdvanceKopecks,
			debtKopecks: rowDebtKopecks,
			migrated_advance_already_fiscalized: isFiscalizedAdvance,
			fiscalDocNumber,
			notes: cleanNotes,
			allergies: cleanAllergies,
			tags: nextTags,
			sourceRows: [rowNumber],
			truncatedNotes,
			quarantined: nameRes.isMissing && !phoneRes.primaryPhone,
			...(needsReview ? { needsReview: true } : {}),
		});
		byExternalId.set(externalId, nextIdx);
		if (psFullKey) {
			const bucket = byPhoneSurname.get(psFullKey) ?? [];
			bucket.push(nextIdx);
			byPhoneSurname.set(psFullKey, bucket);
		}
		if (psInitialKey) {
			const initBucket = byPhoneSurnameInitial.get(psInitialKey) ?? [];
			initBucket.push(nextIdx);
			byPhoneSurnameInitial.set(psInitialKey, initBucket);
		}
		if (dateRes.dateIso && !nameRes.isMissing) {
			byFullNameBirth.set(`${nameKeys.fullNorm}|${dateRes.dateIso}`, nextIdx);
		}
	}

	const sanitizedVisits: SanitizedVisit[] = [];
	for (let i = 0; i < rawVisits.length; i++) {
		const v = rawVisits[i];
		if (!v) continue;
		const rowNumber = i + 1;
		const rawDoc = (v.doctorName ?? v.doctorRef ?? "").trim();
		const isExplicitDeleted = /удален|deleted|архив|неизвест|unknown/i.test(rawDoc);
		const isMissingFromDict =
			knownDoctorsSet.size > 0 && rawDoc.length > 0 && !knownDoctorsSet.has(rawDoc.toLowerCase());
		const danglingDoctor = !rawDoc || isExplicitDeleted || isMissingFromDict;
		if (danglingDoctor) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "visit", field: "doctorRef", kind: "dangling_doctor_ref",
				originalValue: rawDoc || "(пусто)",
				message: `Висячая ссылка на врача "${rawDoc || "не указан"}" заменена на архивного специалиста.`,
			});
		}
		const toothRes = sanitizeToothCode(v.tooth);
		if (toothRes.invalid) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "visit", field: "tooth", kind: "invalid_tooth_number",
				originalValue: String(v.tooth ?? ""), message: `Некорректный номер зуба "${String(v.tooth ?? "")}".`,
			});
		}
		const amtRes = readRawKopecksOrParse(v.amountKopecks, v.amount);
		if (!amtRes.ok) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "visit", field: "amount", kind: "invalid_money_amount",
				originalValue: String(v.amount ?? ""), message: `Нераспознанная сумма визита "${String(v.amount ?? "")}".`,
			});
		}
		const paidRes = readRawKopecksOrParse(v.paidKopecks, v.paid);
		const visitDate = sanitizeDateValue(v.date, { clinicTimezone, rejectFuture: false }).dateIso;
		const rawStatus = (v.status ?? "completed").toLowerCase();
		let status: SanitizedVisit["status"] = "completed";
		if (/sched|plan|запис|предвар/i.test(rawStatus)) status = "scheduled";
		else if (/cancel|отмен/i.test(rawStatus)) status = "cancelled";
		else if (/no_?show|неявк/i.test(rawStatus)) status = "no_show";

		sanitizedVisits.push({
			externalId: v.externalId?.trim() || `mis-visit-${rowNumber}`,
			patientRef: v.patientRef?.trim() || "",
			doctorName: danglingDoctor ? FALLBACK_DOCTOR_LABEL : rawDoc,
			rawDoctorRef: rawDoc || null,
			danglingDoctor,
			date: visitDate,
			status,
			toothCode: toothRes.toothCode,
			amountKopecks: amtRes.kopecks > 0n ? amtRes.kopecks : 0n,
			paidKopecks: paidRes.kopecks > 0n ? paidRes.kopecks : 0n,
			notes: v.notes ? stripRtfAndHtml(String(v.notes)).slice(0, maxNotesLength) : null,
		});
	}

	const sanitizedPlans: SanitizedTreatmentPlan[] = [];
	for (let i = 0; i < rawPlans.length; i++) {
		const pl = rawPlans[i];
		if (!pl) continue;
		const rowNumber = i + 1;
		const toothRes = sanitizeToothCode(pl.tooth);
		if (toothRes.invalid) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "treatment_plan", field: "tooth", kind: "invalid_tooth_number",
				originalValue: String(pl.tooth ?? ""), message: `Некорректный номер зуба в плане "${String(pl.tooth ?? "")}".`,
			});
		}
		const plannedRes = readRawKopecksOrParse(pl.plannedKopecks, pl.planned);
		const paidRes = readRawKopecksOrParse(pl.paidKopecks, pl.paid);
		const plannedKopecks = plannedRes.kopecks > 0n ? plannedRes.kopecks : 0n;
		const paidKopecks = paidRes.kopecks > 0n ? paidRes.kopecks : 0n;
		const remainingKopecks = plannedKopecks > paidKopecks ? plannedKopecks - paidKopecks : 0n;
		const rawStatus = (pl.status ?? "active").toLowerCase();
		let status: SanitizedTreatmentPlan["status"] = "active";
		if (/complet|closed|done|заверш|выполн/i.test(rawStatus)) status = "completed";
		else if (/cancel|reject|отмен|отказ/i.test(rawStatus)) status = "cancelled";
		else if (/draft|чернов/i.test(rawStatus)) status = "draft";

		sanitizedPlans.push({
			externalId: pl.externalId?.trim() || `mis-plan-${rowNumber}`,
			patientRef: pl.patientRef?.trim() || "",
			doctorName: (pl.doctorRef ?? "").trim() || FALLBACK_DOCTOR_LABEL,
			title: (pl.title ? stripRtfAndHtml(pl.title) : "") || "Комплексный план лечения",
			status,
			toothCode: toothRes.toothCode,
			plannedKopecks,
			paidKopecks,
			remainingKopecks,
			createdAt: sanitizeDateValue(pl.createdAt, { clinicTimezone, rejectFuture: false }).dateIso,
		});
	}

	const sanitizedPrices: SanitizedPriceItem[] = [];
	const seenPriceKeys = new Set<string>();
	for (let i = 0; i < rawPrices.length; i++) {
		const pr = rawPrices[i];
		if (!pr) continue;
		const rowNumber = i + 1;
		const title = (pr.title ? stripRtfAndHtml(pr.title) : "") || `Услуга ${rowNumber}`;
		const code = pr.code?.trim() || `SRV-${rowNumber}`;
		const dedupKey = `${code.toLowerCase()}|${title.toLowerCase()}`;
		const titleKey = title.toLowerCase();
		if (seenPriceKeys.has(dedupKey) || seenPriceKeys.has(titleKey)) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "price_item", field: "title", kind: "duplicate_price_item",
				originalValue: `${code}: ${title}`, message: `Дубликат услуги прайс-листа "${title}" отфильтрован.`,
			});
			continue;
		}
		seenPriceKeys.add(dedupKey);
		seenPriceKeys.add(titleKey);

		const priceRes = readRawKopecksOrParse(pr.priceKopecks, pr.price);
		let finalPrice = priceRes.kopecks;
		if (!priceRes.ok) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "price_item", field: "price", kind: "invalid_money_amount",
				originalValue: String(pr.price ?? ""), message: `Некорректная цена услуги "${title}".`,
			});
			finalPrice = 0n;
		} else if (finalPrice < 0n) {
			addWarning(warnings, countsByHazard, {
				rowNumber, entityKind: "price_item", field: "price", kind: "negative_price",
				originalValue: finalPrice.toString(), message: `Отрицательная цена услуги "${title}" сброшена в 0.`,
			});
			finalPrice = 0n;
		}
		sanitizedPrices.push({ code, title, category: pr.category?.trim() || null, priceKopecks: finalPrice });
	}

	let sanitizedAdvancesKopecks = 0n;
	let sanitizedDebtsKopecks = 0n;
	let fiscalizedAdvancesKopecks = 0n;
	let unfiscalizedAdvancesKopecks = 0n;
	let quarantinedPatientsCount = 0;

	for (const p of sanitizedPatients) {
		sanitizedAdvancesKopecks += p.advanceKopecks;
		sanitizedDebtsKopecks += p.debtKopecks;
		if (p.advanceKopecks > 0n) {
			if (p.migrated_advance_already_fiscalized) fiscalizedAdvancesKopecks += p.advanceKopecks;
			else unfiscalizedAdvancesKopecks += p.advanceKopecks;
		}
		if (p.quarantined) quarantinedPatientsCount += 1;
	}

	const duplicateGroups = [...duplicateGroupsMap.values()];
	const duplicatesMergedCount = duplicateGroups.reduce((acc, g) => acc + g.mergedExternalIds.length, 0);

	return {
		patients: sanitizedPatients,
		visits: sanitizedVisits,
		treatmentPlans: sanitizedPlans,
		priceList: sanitizedPrices,
		imagingCount: dataset.imagingCount ?? 0,
		emptySlotsEstimate: dataset.emptySlotsEstimate ?? 0,
		report: {
			sourceName,
			detectedEncoding,
			encodingConfidence,
			totalInputPatients: rawPatients.length,
			sanitizedPatientsCount: sanitizedPatients.length,
			quarantinedPatientsCount,
			duplicatesMergedCount,
			duplicateGroups,
			countsByHazard,
			warnings,
			sourceTotals: {
				advancesKopecks: totalSourceAdvancesKopecks,
				debtsKopecks: totalSourceDebtsKopecks,
				unparseableMoneyCount,
			},
			sanitizedTotals: {
				advancesKopecks: sanitizedAdvancesKopecks,
				debtsKopecks: sanitizedDebtsKopecks,
				fiscalizedAdvancesKopecks,
				unfiscalizedAdvancesKopecks,
			},
		},
	};
}
