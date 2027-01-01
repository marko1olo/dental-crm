/**
 * @file bindingOrchestrator.ts
 * @description Candidate lookup in PostgreSQL 18, confident (>=92%) auto-binding,
 * homonym disambiguation, and batch study scanning for DICOM/CBCT imaging.
 */

import {
	isGenericPlaceholderPatientName,
	isValidUuid,
	type ImagingFilenameHints,
} from "@dental/shared";
import { and, eq, gte, ilike, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { escapeLikePattern } from "../../../lib/sqlLike.js";
import { inferMimeTypeFromStoragePath } from "../imagingHelpers.js";
import {
	calculateMatchScore,
	evaluateBirthDateScore,
	FIO_AUTO_BIND_MIN_CONFIDENCE,
	FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
	normalizeBirthDate,
} from "./fioMatcher.js";
import { resolveUnmatchedImagingTaskInTx } from "../../../services/tasks/actionTaskMaterializer.js";
import {
	cleanDicomName,
	tokenizeName,
	transliterateEnToRu,
	transliterateRuToEn,
} from "./translitUtils.js";
import { recordStudySanpinDose } from "../../../services/dicom/ingest/metadataParser.js";
import type {
	AutoBindScanSummary,
	BindingStatus,
	PatientFioBindingResult,
	ScoredMatch,
} from "./types.js";

export interface PatientCandidateRecord {
	readonly id: string;
	readonly fullName: string;
	readonly birthDate: string | null;
	readonly phone?: string | null | undefined;
	readonly mergedIntoPatientId: string | null;
}

export interface PatientMatchLookupOptions {
	readonly activeChairId?: string | null | undefined;
	readonly capturedAt?: Date | undefined;
	readonly filenameHints?: ImagingFilenameHints | null | undefined;
}

export interface PatientCandidatesWithChairContext {
	readonly candidates: PatientCandidateRecord[];
	readonly activeChairPatientIds: ReadonlySet<string>;
}

export interface CandidateEvaluationContext {
	readonly activeChairPatientIds?: ReadonlySet<string> | undefined;
	readonly filenameHints?: ImagingFilenameHints | null | undefined;
	readonly defaultCountryCode?: string | null | undefined;
}

export const DICOM_CANDIDATE_NAME_LIMIT = 50;
export const DICOM_CANDIDATE_DOB_LIMIT = 20;
export const DICOM_CANDIDATE_PHONE_LIMIT = 10;
export const DICOM_CANDIDATE_CHAIR_LIMIT = 10;

const GENERIC_NAME_STOP_WORDS = new Set([
	"patient",
	"пациент",
	"пациентка",
	"anon",
	"anonymous",
	"unknown",
	"test",
	"новый",
	"безымянный",
	"неизвестный",
	"ребенок",
	"ребёнок",
]);

function transliterateEnToRuWithCAsTs(input: string): string {
	return transliterateEnToRu(input.toLowerCase().replace(/c(?!h)/g, "ц"));
}

/**
 * Generates SQL-searchable token variants covering raw text, GOST transliteration
 * (RU <-> EN, including `c` -> `ц` ambiguity for names like Kuznecov/Кузнецов),
 * and 4-char prefix stems for typo resilience (e.g. Petrof/Петроф -> петр).
 */
export function buildSearchTokenVariants(cleanedName: string): {
	readonly exactOrTranslit: string[];
	readonly prefixStems: string[];
	readonly similarityQueries: string[];
} {
	const rawTokens = tokenizeName(cleanedName)
		.filter(
			(tok) =>
				tok.length >= 2 &&
				!GENERIC_NAME_STOP_WORDS.has(tok) &&
				!/^\d+$/.test(tok),
		)
		.slice(0, 3);

	const exactSet = new Set<string>();
	const stemSet = new Set<string>();
	const simSet = new Set<string>();

	for (const tok of rawTokens) {
		const hasLatin = /[a-z]/i.test(tok);
		const hasCyrillic = /[а-яё]/i.test(tok);
		const tokenVariants = new Set<string>([tok]);

		if (hasLatin) {
			tokenVariants.add(transliterateEnToRu(tok));
			if (/c(?!h)/i.test(tok)) {
				tokenVariants.add(transliterateEnToRuWithCAsTs(tok));
			}
		}
		if (hasCyrillic) {
			tokenVariants.add(transliterateRuToEn(tok));
		}

		for (const v of tokenVariants) {
			const trimmed = v.trim();
			if (trimmed.length < 2) continue;
			exactSet.add(trimmed);
			if (trimmed.length >= 3) {
				simSet.add(trimmed);
			}
			if (trimmed.length >= 5) {
				stemSet.add(trimmed.slice(0, 4));
			}
		}
	}

	const joined = rawTokens.join(" ").trim();
	if (joined.length >= 3) {
		simSet.add(joined);
		if (/[a-z]/i.test(joined)) {
			simSet.add(transliterateEnToRu(joined));
			if (/c(?!h)/i.test(joined)) {
				simSet.add(transliterateEnToRuWithCAsTs(joined));
			}
		}
		if (/[а-яё]/i.test(joined)) {
			simSet.add(transliterateRuToEn(joined));
		}
	}

	return {
		exactOrTranslit: Array.from(exactSet),
		prefixStems: Array.from(stemSet),
		similarityQueries: Array.from(simSet),
	};
}

function mergeCandidates(
	target: Map<string, PatientCandidateRecord>,
	rows: readonly PatientCandidateRecord[],
): void {
	for (const row of rows) {
		if (!target.has(row.id)) {
			target.set(row.id, row);
		}
	}
}

/**
 * Bounded PG18 candidate lookup (pg_trgm + ILIKE translit/stems + birthDate + phone + activeChairId).
 * Tracks active chair patient IDs strictly for statuses `arrived` / `in_treatment` within [-10m, +5m].
 */
export async function selectPatientCandidatesWithChairContext(
	tx: TenantDb,
	organizationId: string,
	dicomData: {
		dicomPatientName?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	cleanedName: string,
	options?: PatientMatchLookupOptions | undefined,
): Promise<PatientCandidatesWithChairContext> {
	const candidateMap = new Map<string, PatientCandidateRecord>();
	const activeChairPatientIds = new Set<string>();
	const effectiveSearchName =
		!isGenericPlaceholderPatientName(cleanedName)
			? cleanedName
			: (options?.filenameHints?.parsedFullName ?? "");
	const effectiveBirthDate =
		dicomData.dicomBirthDate?.trim() ||
		options?.filenameHints?.birthDate?.trim() ||
		null;

	const { exactOrTranslit, prefixStems, similarityQueries } =
		buildSearchTokenVariants(effectiveSearchName);
	const normDob = normalizeBirthDate(effectiveBirthDate);

	const likeConditions: SQL[] = [];
	const seenTerms = new Set<string>();
	for (const term of [...exactOrTranslit, ...prefixStems]) {
		if (seenTerms.has(term)) continue;
		seenTerms.add(term);
		likeConditions.push(
			ilike(schema.patients.fullName, `%${escapeLikePattern(term)}%`),
		);
	}

	const trgmTerms = similarityQueries.filter((q) => !q.includes(" ")).slice(0, 6);
	const trgmConditions: SQL[] = trgmTerms.map(
		(term) => sql`word_similarity(${term}, ${schema.patients.fullName}) >= 0.45`,
	);

	const allNameConditions = [...likeConditions, ...trgmConditions];
	if (allNameConditions.length > 0) {
		const rankTerms = similarityQueries.slice(0, 4);
		const orderExpr =
			rankTerms.length > 1
				? sql`GREATEST(${sql.join(
						rankTerms.map((term) => sql`similarity(${schema.patients.fullName}, ${term})`),
						sql`, `,
					)}) DESC`
				: rankTerms[0]
					? sql`similarity(${schema.patients.fullName}, ${rankTerms[0]}) DESC`
					: sql`${schema.patients.fullName} ASC`;

		const nameMatches = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				phone: schema.patients.phone,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					or(...allNameConditions),
				),
			)
			.orderBy(orderExpr)
			.limit(DICOM_CANDIDATE_NAME_LIMIT);

		mergeCandidates(candidateMap, nameMatches);
	}

	if (normDob.fullIso) {
		const dobMatches = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				phone: schema.patients.phone,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.birthDate, normDob.fullIso),
				),
			)
			.limit(DICOM_CANDIDATE_DOB_LIMIT);

		mergeCandidates(candidateMap, dobMatches);
	} else if (normDob.year !== null) {
		const yearStart = `${normDob.year}-01-01`;
		const yearEnd = `${normDob.year}-12-31`;
		const yearMatches = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				phone: schema.patients.phone,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					gte(schema.patients.birthDate, yearStart),
					lte(schema.patients.birthDate, yearEnd),
				),
			)
			.limit(DICOM_CANDIDATE_DOB_LIMIT);

		mergeCandidates(candidateMap, yearMatches);
	}

	const phoneLast10 = options?.filenameHints?.phoneLast10 ?? null;
	if (phoneLast10 && /^\d{10}$/.test(phoneLast10)) {
		const phonePattern = `%${phoneLast10}`;
		const phoneMatches = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				phone: schema.patients.phone,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					sql`regexp_replace(coalesce(${schema.patients.phone}, ''), '[^0-9]', '', 'g') LIKE ${phonePattern}`,
				),
			)
			.limit(DICOM_CANDIDATE_PHONE_LIMIT);

		mergeCandidates(candidateMap, phoneMatches);
	}

	if (options?.activeChairId && isValidUuid(options.activeChairId)) {
		const referenceTime = options.capturedAt ?? new Date();
		const strictWindowStart = new Date(referenceTime.getTime() - 10 * 60_000);
		const strictWindowEnd = new Date(referenceTime.getTime() + 5 * 60_000);

		const activeChairMatches = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				phone: schema.patients.phone,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.appointments)
			.innerJoin(schema.patients, eq(schema.patients.id, schema.appointments.patientId))
			.where(
				and(
					eq(schema.appointments.organizationId, organizationId),
					eq(schema.patients.organizationId, organizationId),
					eq(schema.appointments.chairId, options.activeChairId),
					inArray(schema.appointments.status, ["arrived", "in_treatment"]),
					lte(schema.appointments.startsAt, strictWindowEnd),
					gte(schema.appointments.endsAt, strictWindowStart),
				),
			)
			.limit(DICOM_CANDIDATE_CHAIR_LIMIT);

		for (const row of activeChairMatches) {
			activeChairPatientIds.add(row.mergedIntoPatientId ?? row.id);
		}
		mergeCandidates(candidateMap, activeChairMatches);

		// Broader discovery window for manual review ranking without granting +94 active-chair auto-bind
		const broadWindowStart = new Date(referenceTime.getTime() - 90 * 60_000);
		const broadWindowEnd = new Date(referenceTime.getTime() + 30 * 60_000);
		const chairMatches = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				birthDate: schema.patients.birthDate,
				phone: schema.patients.phone,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.appointments)
			.innerJoin(schema.patients, eq(schema.patients.id, schema.appointments.patientId))
			.where(
				and(
					eq(schema.appointments.organizationId, organizationId),
					eq(schema.patients.organizationId, organizationId),
					eq(schema.appointments.chairId, options.activeChairId),
					inArray(schema.appointments.status, [
						"planned",
						"confirmed",
						"arrived",
						"in_treatment",
					]),
					lte(schema.appointments.startsAt, broadWindowEnd),
					gte(schema.appointments.endsAt, broadWindowStart),
				),
			)
			.limit(DICOM_CANDIDATE_CHAIR_LIMIT);

		mergeCandidates(candidateMap, chairMatches);
	}

	return {
		candidates: Array.from(candidateMap.values()),
		activeChairPatientIds,
	};
}

export async function selectPatientCandidatesForDicom(
	tx: TenantDb,
	organizationId: string,
	dicomData: {
		dicomPatientName?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	cleanedName: string,
	options?: PatientMatchLookupOptions | undefined,
): Promise<PatientCandidateRecord[]> {
	const res = await selectPatientCandidatesWithChairContext(
		tx,
		organizationId,
		dicomData,
		cleanedName,
		options,
	);
	return res.candidates;
}

export function evaluatePatientMatchCandidates(
	dicomData: {
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	allPatients: readonly PatientCandidateRecord[],
	cleanedName: string,
	evalContext?: CandidateEvaluationContext | undefined,
): PatientFioBindingResult {
	if (allPatients.length === 0) {
		return {
			patientId: null,
			patientFullName: null,
			confidence: 0,
			status: "unassigned",
			matchMethod: "empty_patient_directory",
			matchDetails: "В клинике нет зарегистрированных пациентов",
		};
	}

	const activeChairPatientIds = evalContext?.activeChairPatientIds;
	const activeChairPatientCount = activeChairPatientIds?.size ?? 0;
	const filenameHints = evalContext?.filenameHints ?? null;
	const candidates: ScoredMatch[] = [];

	for (const p of allPatients) {
		const targetId = p.mergedIntoPatientId ?? p.id;
		const isPatientInActiveChair = activeChairPatientIds?.has(targetId) ?? false;
		const scored = calculateMatchScore(
			dicomData,
			{
				id: targetId,
				fullName: p.fullName,
				birthDate: p.birthDate,
				phone: p.phone,
			},
			{
				activeChairPatientCount,
				isPatientInActiveChair,
				filenamePatientName: filenameHints?.parsedFullName,
				filenameBirthDate: filenameHints?.birthDate,
				filenamePhoneE164: filenameHints?.phoneE164,
				filenamePhoneLast10: filenameHints?.phoneLast10,
				patientPhone: p.phone,
				defaultCountryCode: evalContext?.defaultCountryCode,
			},
		);

		const keepChairConflict =
			isPatientInActiveChair &&
			scored.status === "pending_review" &&
			(scored.matchMethod === "chair_birth_year_conflict_pending_review" ||
				scored.matchMethod === "chair_fio_conflict_pending_review");
		if (scored.confidence >= 50 || keepChairConflict) {
			candidates.push(scored);
		}
	}

	candidates.sort((a, b) => {
		const aChairPending =
			a.matchMethod === "chair_birth_year_conflict_pending_review" ||
			a.matchMethod === "chair_fio_conflict_pending_review";
		const bChairPending =
			b.matchMethod === "chair_birth_year_conflict_pending_review" ||
			b.matchMethod === "chair_fio_conflict_pending_review";
		if (aChairPending !== bChairPending) {
			return aChairPending ? -1 : 1;
		}
		if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
		if (b.exactBirthDateMatch !== a.exactBirthDateMatch) {
			return b.exactBirthDateMatch ? 1 : -1;
		}
		return b.confidence - a.confidence;
	});

	const [bestCandidate, secondCandidate] = candidates;
	if (!bestCandidate) {
		return {
			patientId: null,
			patientFullName: null,
			confidence: 0,
			status: "unassigned",
			matchMethod: "no_matching_candidate",
			matchDetails: `Пациент с именем "${cleanedName}" не найден среди пациентов клиники`,
		};
	}

	// Never let a chairside conflict auto-bind to a different candidate accidentally
	const bestIsChairConflict =
		bestCandidate.matchMethod === "chair_birth_year_conflict_pending_review" ||
		bestCandidate.matchMethod === "chair_fio_conflict_pending_review";
	if (bestIsChairConflict) {
		return {
			patientId: bestCandidate.patientId,
			patientFullName: bestCandidate.patientFullName,
			confidence: bestCandidate.confidence,
			status: "pending_review",
			matchMethod: bestCandidate.matchMethod,
			matchDetails: bestCandidate.matchDetails,
			candidates: candidates.slice(0, 5),
		};
	}

	if (secondCandidate) {
		const isDisambiguatedByBirthDate =
			bestCandidate.exactBirthDateMatch &&
			!secondCandidate.exactBirthDateMatch &&
			bestCandidate.confidence >= FIO_AUTO_BIND_MIN_CONFIDENCE;
		const isHighConfidenceCandidate =
			bestCandidate.confidence >= FIO_AUTO_BIND_MIN_CONFIDENCE ||
			(bestCandidate.rawScore >= FIO_AUTO_BIND_MIN_CONFIDENCE &&
				bestCandidate.confidence >= 85);

		if (
			!isDisambiguatedByBirthDate &&
			isHighConfidenceCandidate &&
			bestCandidate.confidence - secondCandidate.confidence < 8
		) {
			return {
				patientId: bestCandidate.patientId,
				patientFullName: bestCandidate.patientFullName,
				confidence: bestCandidate.confidence,
				status: "pending_review",
				matchMethod: "homonym_collision_pending_review",
				matchDetails: `Найдено несколько похожих пациентов (${bestCandidate.patientFullName} и ${secondCandidate.patientFullName}). Требуется подтверждение врача.`,
				candidates: candidates.slice(0, 5),
			};
		}
	}

	return {
		patientId:
			bestCandidate.status === "unassigned" ? null : bestCandidate.patientId,
		patientFullName: bestCandidate.patientFullName,
		confidence: bestCandidate.confidence,
		status: bestCandidate.status,
		matchMethod: bestCandidate.matchMethod,
		matchDetails: bestCandidate.matchDetails,
		candidates: candidates.slice(0, 5),
	};
}

/**
 * Поиск наиболее подходящего пациента для исследования DICOM в рамках организации
 */
export async function matchPatientForDicom(
	organizationId: string,
	dicomData: {
		dicomPatientName?: string | null | undefined;
		dicomPatientId?: string | null | undefined;
		dicomBirthDate?: string | null | undefined;
	},
	targetDb?: TenantDb | undefined,
	preloadedPatients?: readonly PatientCandidateRecord[] | undefined,
	options?: PatientMatchLookupOptions | undefined,
): Promise<PatientFioBindingResult> {
	const runLookup = async (tx: TenantDb): Promise<PatientFioBindingResult> => {
		const effectiveDicomBirthDate =
			dicomData.dicomBirthDate?.trim() ||
			options?.filenameHints?.birthDate?.trim() ||
			null;

		// 1. Поиск по прямому PatientID (DICOM тег или подсказка UUID / chartNumber из имени файла)
		const effectiveIdCandidate =
			dicomData.dicomPatientId?.trim() ||
			options?.filenameHints?.uuid?.trim() ||
			options?.filenameHints?.chartNumber?.trim() ||
			"";
		if (effectiveIdCandidate.length > 0) {
			const trimmedId = effectiveIdCandidate;
			const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedId);
			if (isUuid) {
				const [patientById] = await tx
					.select({
						id: schema.patients.id,
						fullName: schema.patients.fullName,
						birthDate: schema.patients.birthDate,
						mergedIntoPatientId: schema.patients.mergedIntoPatientId,
					})
					.from(schema.patients)
					.where(
						and(
							eq(schema.patients.organizationId, organizationId),
							eq(schema.patients.id, trimmedId),
						),
					)
					.limit(1);

				if (patientById) {
					const targetId = patientById.mergedIntoPatientId ?? patientById.id;
					const birthDateEval = evaluateBirthDateScore(
						effectiveDicomBirthDate,
						patientById.birthDate,
					);
					if (birthDateEval.conflict) {
						return {
							patientId: targetId,
							patientFullName: patientById.fullName,
							confidence: FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
							status: "pending_review",
							matchMethod: "dicom_patient_id_birth_year_conflict_pending_review",
							matchDetails: `UUID карты совпал с ${patientById.fullName}, но обнаружен конфликт даты рождения. ${birthDateEval.explanation}. Требуется проверка.`,
						};
					}
					return {
						patientId: targetId,
						patientFullName: patientById.fullName,
						confidence: 100,
						status: "auto_bound",
						matchMethod: "dicom_patient_id",
						matchDetails: "Прямое совпадение по номеру/ID карты пациента",
					};
				}
			}

			// 1b. Поиск по номеру карты / ID аппарата (не-UUID безопасный поиск с детектом дублей)
			if (!isUuid && trimmedId.length > 0) {
				const chartMatches = await tx
					.select({
						id: schema.patients.id,
						fullName: schema.patients.fullName,
						birthDate: schema.patients.birthDate,
						mergedIntoPatientId: schema.patients.mergedIntoPatientId,
					})
					.from(schema.patients)
					.where(
						and(
							eq(schema.patients.organizationId, organizationId),
							sql`(${schema.patients.administrativeProfile}->>'chartNumber' = ${trimmedId} 
								OR ${schema.patients.administrativeProfile}->>'vatechPatId' = ${trimmedId}
								OR ${schema.patients.administrativeProfile}->>'medicalCardNumber' = ${trimmedId})`,
						),
					)
					.limit(2);

				if (chartMatches.length > 1) {
					return {
						patientId: null,
						patientFullName: null,
						confidence: 70,
						status: "pending_review",
						matchMethod: "ambiguous_chart_number",
						matchDetails: `Найдено несколько пациентов с номером карты/ID аппарата (${trimmedId}). Требуется ручная привязка.`,
					};
				}

				const patientByChart = chartMatches[0];
				if (patientByChart) {
					const targetId = patientByChart.mergedIntoPatientId ?? patientByChart.id;
					const birthDateEval = evaluateBirthDateScore(
						effectiveDicomBirthDate,
						patientByChart.birthDate,
					);
					if (birthDateEval.conflict) {
						return {
							patientId: targetId,
							patientFullName: patientByChart.fullName,
							confidence: FIO_BIRTH_YEAR_CONFLICT_MAX_SCORE,
							status: "pending_review",
							matchMethod: "dicom_chart_number_birth_year_conflict_pending_review",
							matchDetails: `Номер карты/ID аппарата (${trimmedId}) совпал с ${patientByChart.fullName}, но обнаружен конфликт даты рождения. ${birthDateEval.explanation}. Требуется проверка.`,
						};
					}
					return {
						patientId: targetId,
						patientFullName: patientByChart.fullName,
						confidence: 100,
						status: "auto_bound",
						matchMethod: "dicom_chart_number",
						matchDetails: `Точное совпадение по номеру карты/ID аппарата (${trimmedId}): ${patientByChart.fullName}`,
					};
				}
			}
		}

		const cleanedName = cleanDicomName(dicomData.dicomPatientName);
		const hasFilenameSignal = Boolean(
			options?.filenameHints?.parsedFullName ||
				options?.filenameHints?.phoneLast10 ||
				options?.filenameHints?.birthDate,
		);
		const hasChairSignal = Boolean(
			options?.activeChairId && isValidUuid(options.activeChairId),
		);
		if (!cleanedName && !hasFilenameSignal && !hasChairSignal) {
			return {
				patientId: null,
				patientFullName: null,
				confidence: 0,
				status: "unassigned",
				matchMethod: "no_dicom_identity",
				matchDetails: "В заголовке DICOM отсутствует PatientName и PatientID",
			};
		}

		// 2. Ограниченная SQL-выборка кандидатов (pg_trgm + транслит/префиксы + дата рождения + телефон + кресло)
		const lookupResult = preloadedPatients
			? { candidates: [...preloadedPatients], activeChairPatientIds: new Set<string>() }
			: await selectPatientCandidatesWithChairContext(
					tx,
					organizationId,
					dicomData,
					cleanedName,
					options,
				);

		const [orgRow] = await tx
			.select({ countryCode: schema.organizations.countryCode })
			.from(schema.organizations)
			.where(eq(schema.organizations.id, organizationId))
			.limit(1);
		const orgCountryCode = orgRow?.countryCode?.trim() || "RU";

		const effectiveDisplayName =
			cleanedName || options?.filenameHints?.parsedFullName || "";
		return evaluatePatientMatchCandidates(
			dicomData,
			lookupResult.candidates,
			effectiveDisplayName,
			{
				activeChairPatientIds: lookupResult.activeChairPatientIds,
				filenameHints: options?.filenameHints ?? null,
				defaultCountryCode: orgCountryCode,
			},
		);
	};

	if (targetDb) {
		return runLookup(targetDb);
	}
	return withTenantReadCtx(organizationId, async (tx) => runLookup(tx));
}

/**
 * Пакетное сканирование и автопривязка неразобранных КТ по базе пациентов клиники
 */
export async function autoBindUnassignedStudies(
	organizationId: string,
): Promise<AutoBindScanSummary> {
	return withTenantWriteCtx(organizationId, async (tx) => {
		const studies = await tx
			.select({
				id: schema.imagingStudies.id,
				kind: schema.imagingStudies.kind,
				title: schema.imagingStudies.title,
				patientId: schema.imagingStudies.patientId,
				storagePath: schema.imagingStudies.storagePath,
				toothCode: schema.imagingStudies.toothCode,
				capturedAt: schema.imagingStudies.capturedAt,
				dicomPatientName: schema.imagingStudies.dicomPatientName,
				dicomPatientId: schema.imagingStudies.dicomPatientId,
				dicomBirthDate: schema.imagingStudies.dicomBirthDate,
				bindingStatus: schema.imagingStudies.bindingStatus,
			})
			.from(schema.imagingStudies)
			.where(
				and(
					eq(schema.imagingStudies.organizationId, organizationId),
					ne(schema.imagingStudies.status, "failed"),
					or(
						isNull(schema.imagingStudies.patientId),
						inArray(schema.imagingStudies.bindingStatus, [
							"unassigned",
							"pending_review",
						]),
					),
				),
			)
			.limit(200);

		const summary: AutoBindScanSummary = {
			scanned: studies.length,
			autoBound: 0,
			pendingReview: 0,
			unassigned: 0,
			results: [],
		};

		// Без full-table scan: каждый уникальный (ФИО, ДР) запрашивает ограниченный SQL-срез кандидатов с кэшем внутри батча.
		const candidateCache = new Map<string, readonly PatientCandidateRecord[]>();

		for (const study of studies) {
			const cleanedStudyName = cleanDicomName(study.dicomPatientName);
			const cacheKey = `${cleanedStudyName.toLowerCase()}|${study.dicomBirthDate ?? ""}`;
			let studyCandidates: readonly PatientCandidateRecord[] | undefined;
			if (cleanedStudyName) {
				studyCandidates = candidateCache.get(cacheKey);
				if (!studyCandidates) {
					studyCandidates = await selectPatientCandidatesForDicom(
						tx,
						organizationId,
						{
							dicomPatientName: study.dicomPatientName,
							dicomBirthDate: study.dicomBirthDate,
						},
						cleanedStudyName,
					);
					candidateCache.set(cacheKey, studyCandidates);
				}
			}

			const matchResult = await matchPatientForDicom(
				organizationId,
				{
					dicomPatientName: study.dicomPatientName,
					dicomPatientId: study.dicomPatientId,
					dicomBirthDate: study.dicomBirthDate,
				},
				tx,
				studyCandidates,
			);

			let newStatus: BindingStatus = matchResult.status;
			let assignedPatientId = matchResult.patientId;

			if (matchResult.status === "auto_bound" && assignedPatientId) {
				summary.autoBound++;
				await tx
					.update(schema.imagingStudies)
					.set({
						patientId: assignedPatientId,
						status: "available",
						bindingStatus: "auto_bound",
						bindingConfidence: matchResult.confidence,
						aiSummary: `Автопривязано к пациенту: ${matchResult.patientFullName} (${matchResult.matchMethod}). ${matchResult.matchDetails}`,
					})
					.where(
						and(
							eq(schema.imagingStudies.id, study.id),
							eq(schema.imagingStudies.organizationId, organizationId),
						),
					);

				const [existingXray] = await tx
					.select({ id: schema.xrayScans.id })
					.from(schema.xrayScans)
					.where(
						and(
							eq(schema.xrayScans.id, study.id),
							eq(schema.xrayScans.organizationId, organizationId),
						),
					)
					.limit(1);

				if (existingXray) {
					await tx
						.update(schema.xrayScans)
						.set({ patientId: assignedPatientId, updatedAt: new Date() })
						.where(
							and(
								eq(schema.xrayScans.id, study.id),
								eq(schema.xrayScans.organizationId, organizationId),
							),
						);
				} else if (["periapical", "bitewing", "opg", "other"].includes(study.kind)) {
					await tx
						.insert(schema.xrayScans)
						.values({
							id: study.id,
							organizationId,
							patientId: assignedPatientId,
							storagePath: study.storagePath ?? null,
							fileUrl: `/api/imaging/studies/${study.id}/file`,
							originalFilename: study.title,
							mimeType: inferMimeTypeFromStoragePath(study.storagePath),
							kind: study.kind,
							toothCode: study.toothCode ?? null,
							notes: study.title,
							status: "done",
							capturedAt: study.capturedAt ? new Date(study.capturedAt) : new Date(),
						})
						.onConflictDoNothing();
				}

				await recordStudySanpinDose(
					organizationId,
					assignedPatientId,
					{
						id: study.id,
						kind: study.kind,
						title: study.title || (study.dicomPatientName ? `Исследование DICOM: ${study.dicomPatientName}` : "Исследование DICOM"),
					},
					null,
					tx,
				);

				await resolveUnmatchedImagingTaskInTx(tx, organizationId, study.id, "bound");
			} else if (matchResult.status === "pending_review") {
				summary.pendingReview++;
				const isHomonymCollision =
					matchResult.matchMethod === "homonym_collision_pending_review";
				const pendingPatientId = isHomonymCollision
					? study.patientId
					: (assignedPatientId ?? study.patientId);
				if (isHomonymCollision) {
					assignedPatientId = study.patientId;
				}
				await tx
					.update(schema.imagingStudies)
					.set({
						patientId: pendingPatientId,
						bindingStatus: "pending_review",
						bindingConfidence: matchResult.confidence,
						aiSummary: `Требует подтверждения врача: кандидат ${matchResult.patientFullName ?? "не определен"} (${matchResult.confidence}%). ${matchResult.matchDetails}`,
					})
					.where(
						and(
							eq(schema.imagingStudies.id, study.id),
							eq(schema.imagingStudies.organizationId, organizationId),
						),
					);
			} else {
				summary.unassigned++;
				newStatus = "unassigned";
				assignedPatientId = null;
			}

			summary.results.push({
				studyId: study.id,
				patientId: assignedPatientId,
				patientFullName: matchResult.patientFullName,
				status: newStatus,
				confidence: matchResult.confidence,
				matchMethod: matchResult.matchMethod,
			});
		}

		return summary;
	});
}
