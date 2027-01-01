import crypto from "node:crypto";
import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import {
	normalizeInternationalPhoneToE164,
	type MigrationDualSourceMergeInput,
	type MigrationSourceMergeSummary,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	clinics,
	familyGroups,
	migrationBundles,
	migrationBundleSources,
	migrationSourceMerges,
	migrationStagingRecords,
	organizations,
	patientDuplicateMergeQueues,
	patientRelationships,
	patients,
} from "../../../db/schema/index.js";
import { M7DomainError } from "./errors.js";

const MERGE_BATCH_SIZE = 250;

export function normalizeRuPhoneE164(
	raw: string,
	defaultCountryCode?: string | null | undefined,
): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("+") || trimmed.replace(/\D+/g, "").startsWith("00")) {
		return normalizeInternationalPhoneToE164(trimmed, defaultCountryCode ?? "RU");
	}
	if (defaultCountryCode && defaultCountryCode.trim().length > 0) {
		return normalizeInternationalPhoneToE164(trimmed, defaultCountryCode.trim().toUpperCase());
	}
	// Без явного кода страны не подставляем +7 вслепую на 10-значные номера (US/DE/IN/CO 9*).
	const digits = trimmed.replace(/\D+/g, "");
	if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("8")) {
		return normalizeInternationalPhoneToE164(`+${digits}`, "US");
	}
	return null;
}

export function extractNormalizedPhones(
	rawValues: readonly (string | null | undefined)[],
	defaultCountryCode?: string | null | undefined,
): string[] {
	const result = new Set<string>();
	for (const raw of rawValues) {
		if (!raw) continue;
		const tokens = raw.split(/[;,/|]+/);
		for (const token of tokens) {
			const e164 = normalizeRuPhoneE164(token, defaultCountryCode);
			if (e164) {
				result.add(e164);
			}
		}
	}
	return Array.from(result);
}

export function extractBirthYear(birthDate: string | null | undefined): number | null {
	if (!birthDate) return null;
	const trimmed = birthDate.trim();
	const isoMatch = /^(\d{4})-\d{2}-\d{2}/.exec(trimmed);
	if (isoMatch?.[1]) {
		const year = Number.parseInt(isoMatch[1], 10);
		return year >= 1900 && year <= 2100 ? year : null;
	}
	const ruMatch = /^\d{2}\.\d{2}\.(\d{4})/.exec(trimmed);
	if (ruMatch?.[1]) {
		const year = Number.parseInt(ruMatch[1], 10);
		return year >= 1900 && year <= 2100 ? year : null;
	}
	return null;
}

function normalizeNameTokens(fullName: string): string[] {
	return fullName
		.normalize("NFC")
		.trim()
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^\p{L}\p{N}\s]+/gu, " ")
		.split(/\s+/)
		.filter((t) => t.length > 0);
}

function isKnownMinorInTz(
	birthDate: string | null | undefined,
	clinicTimezone: string,
	now: Date = new Date(),
): boolean {
	const iso = normalizeBirthDateIso(birthDate);
	if (!iso) return false;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	if (!match) return false;
	const bYear = Number.parseInt(match[1] ?? "0", 10);
	const bMonth = Number.parseInt(match[2] ?? "0", 10);
	const bDay = Number.parseInt(match[3] ?? "0", 10);
	const today = getClinicWallClockParts(now, clinicTimezone);
	let age = today.year - bYear;
	if (today.month < bMonth || (today.month === bMonth && today.day < bDay)) {
		age -= 1;
	}
	return age < 18;
}

function normalizeBirthDateIso(birthDate: string | null | undefined): string | null {
	if (!birthDate) return null;
	const trimmed = birthDate.trim();
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
	if (isoMatch) {
		return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
	}
	const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(trimmed);
	if (ruMatch) {
		return `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}`;
	}
	return null;
}

function buildNameBirthKey(fullName: string, birthDate: string | null | undefined): string | null {
	const isoDate = normalizeBirthDateIso(birthDate);
	if (!isoDate) return null;
	const sorted = [...normalizeNameTokens(fullName)].sort().join(" ");
	if (!sorted) return null;
	return `${sorted}::${isoDate}`;
}

export function areNamesCompatibleForMerge(a: string, b: string): {
	readonly exactOrFuzzyMatch: boolean;
	readonly score: number;
	readonly distinctFirstName: boolean;
} {
	const ta = normalizeNameTokens(a);
	const tb = normalizeNameTokens(b);
	if (ta.length === 0 || tb.length === 0) {
		return { exactOrFuzzyMatch: false, score: 0, distinctFirstName: false };
	}
	if (ta.join(" ") === tb.join(" ")) {
		return { exactOrFuzzyMatch: true, score: 1.0, distinctFirstName: false };
	}
	const setA = new Set(ta);
	let overlap = 0;
	for (const token of tb) {
		if (setA.has(token)) overlap += 1;
	}
	const unionSize = new Set([...ta, ...tb]).size;
	const jaccard = unionSize > 0 ? overlap / unionSize : 0;

	const firstA = ta[1] ?? ta[0] ?? "";
	const firstB = tb[1] ?? tb[0] ?? "";
	const sameSurname = (ta[0] ?? "") === (tb[0] ?? "");
	const distinctFirstName =
		sameSurname &&
		firstA.length >= 2 &&
		firstB.length >= 2 &&
		firstA !== firstB &&
		!firstA.startsWith(firstB) &&
		!firstB.startsWith(firstA);

	return {
		exactOrFuzzyMatch: jaccard >= 0.66 && !distinctFirstName,
		score: Number(jaccard.toFixed(4)),
		distinctFirstName,
	};
}

function readStringField(
	record: Record<string, unknown> | null | undefined,
	keys: readonly string[],
): string | null {
	if (!record) return null;
	for (const key of keys) {
		const val = record[key];
		if (typeof val === "string" && val.trim().length > 0) {
			return val.trim();
		}
	}
	return null;
}

export interface FamilyCollisionEvaluation {
	readonly isFamilyCollision: boolean;
	readonly reason: string | null;
}

/**
 * Prevents merging parent and child sharing the same contact phone.
 */
export function evaluateFamilyCollisionGuard(params: {
	primaryFullName: string;
	primaryBirthDate: string | null;
	secondaryFullName: string;
	secondaryBirthDate: string | null;
	birthYearDiffThreshold: number;
}): FamilyCollisionEvaluation {
	const primaryYear = extractBirthYear(params.primaryBirthDate);
	const secondaryYear = extractBirthYear(params.secondaryBirthDate);
	if (primaryYear !== null && secondaryYear !== null) {
		const diff = Math.abs(primaryYear - secondaryYear);
		if (diff >= params.birthYearDiffThreshold) {
			return {
				isFamilyCollision: true,
				reason: `birth_year_diff_${diff}`,
			};
		}
	}
	const nameCheck = areNamesCompatibleForMerge(params.primaryFullName, params.secondaryFullName);
	if (nameCheck.distinctFirstName) {
		return {
			isFamilyCollision: true,
			reason: "distinct_first_name_same_surname_phone",
		};
	}
	return { isFamilyCollision: false, reason: null };
}

async function ensureFamilyLinkInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		headPatientId: string;
		headFullName: string;
		headBirthDate: string | null;
		relatedPatientId: string;
		relatedBirthDate: string | null;
		clinicTimezone: string;
	},
): Promise<void> {
	const lockedPatients = await tx
		.select({
			id: patients.id,
			familyGroupId: patients.familyGroupId,
			birthDate: patients.birthDate,
		})
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, params.organizationId),
				inArray(patients.id, [params.headPatientId, params.relatedPatientId]),
			),
		)
		.orderBy(asc(patients.id))
		.limit(2)
		.for("no key update");

	const headPatient = lockedPatients.find((p) => p.id === params.headPatientId);
	const relatedPatient = lockedPatients.find((p) => p.id === params.relatedPatientId);
	if (!headPatient || !relatedPatient) {
		return;
	}

	let familyGroupId = headPatient.familyGroupId ?? relatedPatient.familyGroupId ?? null;
	if (!familyGroupId) {
		const surname = normalizeNameTokens(params.headFullName)[0] ?? "Семья";
		// Никогда не назначаем несовершеннолетнего главой семьи автоматически по общему телефону.
		const headIsMinor = isKnownMinorInTz(
			headPatient.birthDate ?? params.headBirthDate,
			params.clinicTimezone,
		);
		const safeHeadId = headIsMinor ? null : params.headPatientId;
		const [createdGroup] = await tx
			.insert(familyGroups)
			.values({
				organizationId: params.organizationId,
				name: `Семья (${surname})`,
				groupName: `Семья (${surname})`,
				headPatientId: safeHeadId,
				primaryPatientId: safeHeadId,
			})
			.returning({ id: familyGroups.id });
		if (!createdGroup) {
			return;
		}
		familyGroupId = createdGroup.id;
	}

	const patientsToAttach = [headPatient, relatedPatient]
		.filter((p) => p.familyGroupId !== familyGroupId)
		.map((p) => p.id)
		.sort();
	if (patientsToAttach.length > 0) {
		await tx
			.update(patients)
			.set({ familyGroupId, updatedAt: new Date() })
			.where(
				and(
					eq(patients.organizationId, params.organizationId),
					inArray(patients.id, patientsToAttach),
				),
			);
	}

	const [existingRel] = await tx
		.select({ id: patientRelationships.id })
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, params.organizationId),
				or(
					and(
						eq(patientRelationships.patientId, params.headPatientId),
						eq(patientRelationships.relatedPatientId, params.relatedPatientId),
					),
					and(
						eq(patientRelationships.patientId, params.relatedPatientId),
						eq(patientRelationships.relatedPatientId, params.headPatientId),
					),
				),
			),
		)
		.orderBy(asc(patientRelationships.id))
		.for("no key update")
		.limit(1);

	if (!existingRel) {
		// Совпадение контактного телефона НЕ даёт прав законного представителя, плательщика ФНС или доступа к кошельку.
		await tx.insert(patientRelationships).values({
			organizationId: params.organizationId,
			patientId: params.headPatientId,
			relatedPatientId: params.relatedPatientId,
			relationshipType: "family_shared_phone",
			isLegalRepresentative: false,
			canViewMedicalRecord: false,
			canSignConsents: false,
			canSpendFamilyWallet: false,
			isPrimaryPayer: false,
		});
	}
}

export async function runDualSourceMerge(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	primaryBundleId: string;
	input: MigrationDualSourceMergeInput;
	actorUserId?: string | null | undefined;
}): Promise<MigrationSourceMergeSummary> {
	if (params.primaryBundleId === params.input.secondaryBundleId) {
		throw new M7DomainError(
			400,
			"SAME_BUNDLE_MERGE_FORBIDDEN",
			"Нельзя объединить пакет миграции сам с собой.",
		);
	}

	const run = async (tx: TenantDb): Promise<MigrationSourceMergeSummary> => {
		const bundles = await tx
			.select({ id: migrationBundles.id })
			.from(migrationBundles)
			.where(
				and(
					eq(migrationBundles.organizationId, params.organizationId),
					inArray(migrationBundles.id, [
						params.primaryBundleId,
						params.input.secondaryBundleId,
					]),
				),
			);

		if (bundles.length < 2) {
			throw new M7DomainError(
				404,
				"MIGRATION_BUNDLE_NOT_FOUND",
				"Один или оба пакета миграции не найдены.",
			);
		}

		const secondarySources = await tx
			.select({ runId: migrationBundleSources.runId })
			.from(migrationBundleSources)
			.where(
				and(
					eq(migrationBundleSources.organizationId, params.organizationId),
					eq(migrationBundleSources.bundleId, params.input.secondaryBundleId),
				),
			);

		const [orgMeta] = await tx
			.select({ countryCode: organizations.countryCode })
			.from(organizations)
			.where(eq(organizations.id, params.organizationId))
			.limit(1);
		const [clinicMeta] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, params.organizationId))
			.orderBy(asc(clinics.id))
			.limit(1);
		const orgCountryCode = orgMeta?.countryCode?.trim().toUpperCase() || null;
		const clinicTimezone = clinicMeta?.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE;

		const runIds = secondarySources
			.map((s) => s.runId)
			.filter((id): id is string => typeof id === "string" && id.length > 0);

		type PatientIndexRow = {
			id: string;
			fullName: string;
			phone: string | null;
			email: string | null;
			birthDate: string | null;
			notes: string | null;
		};

		// Pass 1 (keyset batches of 250): collect staging keys without holding full tables in V8 RAM.
		const phoneFrequency = new Map<string, number>();
		const stagingPhoneSet = new Set<string>();
		const stagingNameBirthKeys = new Set<string>();
		if (runIds.length > 0) {
			let lastStagingId: string | null = null;
			for (;;) {
				const batch = await tx
					.select({
						id: migrationStagingRecords.id,
						normalizedJson: migrationStagingRecords.normalizedJson,
						rawJson: migrationStagingRecords.rawJson,
					})
					.from(migrationStagingRecords)
					.where(
						lastStagingId
							? and(
									eq(migrationStagingRecords.organizationId, params.organizationId),
									inArray(migrationStagingRecords.runId, runIds),
									eq(migrationStagingRecords.entityKind, "patient"),
									gt(migrationStagingRecords.id, lastStagingId),
								)
							: and(
									eq(migrationStagingRecords.organizationId, params.organizationId),
									inArray(migrationStagingRecords.runId, runIds),
									eq(migrationStagingRecords.entityKind, "patient"),
								),
					)
					.orderBy(asc(migrationStagingRecords.id))
					.limit(MERGE_BATCH_SIZE);
				if (batch.length === 0) break;
				for (const row of batch) {
					const payload = row.normalizedJson ?? row.rawJson;
					const phones = extractNormalizedPhones(
						[
							readStringField(payload, ["phone", "phones", "mobile", "contactPhone"]),
							readStringField(payload, ["phone2", "secondaryPhone"]),
						],
						orgCountryCode,
					);
					for (const ph of phones) {
						phoneFrequency.set(ph, (phoneFrequency.get(ph) ?? 0) + 1);
						stagingPhoneSet.add(ph);
					}
					const fullName = readStringField(payload, ["fullName", "name", "patientName", "fio"]);
					const birthDate = readStringField(payload, ["birthDate", "dob", "birthday"]);
					if (fullName) {
						const nbKey = buildNameBirthKey(fullName, birthDate);
						if (nbKey) stagingNameBirthKeys.add(nbKey);
					}
					lastStagingId = row.id;
				}
				if (batch.length < MERGE_BATCH_SIZE) break;
			}
		}

		// Pass 2 (keyset batches of 250): scan existing patients and retain ONLY matching index entries.
		const patientsByPhone = new Map<string, PatientIndexRow[]>();
		const patientsByNameBirth = new Map<string, PatientIndexRow>();
		if (stagingPhoneSet.size > 0 || stagingNameBirthKeys.size > 0) {
			let lastPatientId: string | null = null;
			for (;;) {
				const patientBatch = await tx
					.select({
						id: patients.id,
						fullName: patients.fullName,
						phone: patients.phone,
						email: patients.email,
						birthDate: patients.birthDate,
						notes: patients.notes,
					})
					.from(patients)
					.where(
						lastPatientId
							? and(
									eq(patients.organizationId, params.organizationId),
									gt(patients.id, lastPatientId),
								)
							: eq(patients.organizationId, params.organizationId),
					)
					.orderBy(asc(patients.id))
					.limit(MERGE_BATCH_SIZE);
				if (patientBatch.length === 0) break;
				for (const p of patientBatch) {
					const phones = extractNormalizedPhones([p.phone], orgCountryCode);
					for (const ph of phones) {
						phoneFrequency.set(ph, (phoneFrequency.get(ph) ?? 0) + 1);
						if (stagingPhoneSet.has(ph)) {
							const list = patientsByPhone.get(ph) ?? [];
							list.push(p);
							patientsByPhone.set(ph, list);
						}
					}
					const nameBirthKey = buildNameBirthKey(p.fullName, p.birthDate);
					if (
						nameBirthKey &&
						stagingNameBirthKeys.has(nameBirthKey) &&
						!patientsByNameBirth.has(nameBirthKey)
					) {
						patientsByNameBirth.set(nameBirthKey, p);
					}
					lastPatientId = p.id;
				}
				if (patientBatch.length < MERGE_BATCH_SIZE) break;
			}
		}

		const sharedQuarantinedPhones = new Set<string>();
		for (const [ph, count] of phoneFrequency.entries()) {
			if (count >= 4) {
				sharedQuarantinedPhones.add(ph);
			}
		}

		let matchedExactPhoneCount = 0;
		let matchedFuzzyNameBirthdateCount = 0;
		let familyCollisionGuardedCount = 0;
		let sharedPhoneQuarantinedCount = 0;
		let queuedForManualReviewCount = 0;
		let newPatientsCreatedCount = 0;
		let skippedMissingNameCount = 0;

		const detailsLog: Array<{
			stagingId: string;
			outcome: string;
			patientId?: string | undefined;
			reason?: string | undefined;
		}> = [];

		// Pass 3 (keyset batches of 250): process staging rows without full-table buffering.
		if (runIds.length > 0) {
			let lastStagingId: string | null = null;
			for (;;) {
				const stagingBatch = await tx
					.select()
					.from(migrationStagingRecords)
					.where(
						lastStagingId
							? and(
									eq(migrationStagingRecords.organizationId, params.organizationId),
									inArray(migrationStagingRecords.runId, runIds),
									eq(migrationStagingRecords.entityKind, "patient"),
									gt(migrationStagingRecords.id, lastStagingId),
								)
							: and(
									eq(migrationStagingRecords.organizationId, params.organizationId),
									inArray(migrationStagingRecords.runId, runIds),
									eq(migrationStagingRecords.entityKind, "patient"),
								),
					)
					.orderBy(asc(migrationStagingRecords.id))
					.limit(MERGE_BATCH_SIZE);
				if (stagingBatch.length === 0) break;

				for (const row of stagingBatch) {
					lastStagingId = row.id;
					const payload = row.normalizedJson ?? row.rawJson;
					const fullName = readStringField(payload, [
						"fullName",
						"name",
						"patientName",
						"fio",
					]);
					if (!fullName) {
						skippedMissingNameCount += 1;
						detailsLog.push({
							stagingId: row.id,
							outcome: "skipped_missing_name",
							reason: "missing_full_name",
						});
						continue;
					}
					const birthDate = readStringField(payload, ["birthDate", "dob", "birthday"]);
					const email = readStringField(payload, ["email"]);
					const utmNote = readStringField(payload, ["utm", "leadSource", "source", "notes"]);
					const rawPhones = extractNormalizedPhones(
						[
							readStringField(payload, ["phone", "phones", "mobile", "contactPhone"]),
							readStringField(payload, ["phone2", "secondaryPhone"]),
						],
						orgCountryCode,
					);

					const nonQuarantinedPhones = rawPhones.filter(
						(ph) => !sharedQuarantinedPhones.has(ph),
					);
					if (rawPhones.length > 0 && nonQuarantinedPhones.length < rawPhones.length) {
						sharedPhoneQuarantinedCount += 1;
					}

					let matchedPatient: PatientIndexRow | null = null;
					let matchOutcome = "new_created";
					let familyHeadCandidate: PatientIndexRow | null = null;
					let familyReason: string | null = null;
					let ambiguousMergeCandidate: PatientIndexRow | null = null;
					let ambiguousScore = 0.65;

					// Pass 2: Exact normalized non-quarantined phone + FamilyCollisionGuard
					for (const ph of nonQuarantinedPhones) {
						const candidates = patientsByPhone.get(ph) ?? [];
						for (const candidate of candidates) {
							const familyEval = evaluateFamilyCollisionGuard({
								primaryFullName: candidate.fullName,
								primaryBirthDate: candidate.birthDate,
								secondaryFullName: fullName,
								secondaryBirthDate: birthDate,
								birthYearDiffThreshold: params.input.autoLinkFamilyThresholdBirthYearDiff,
							});
							if (familyEval.isFamilyCollision) {
								if (!familyHeadCandidate) {
									familyHeadCandidate = candidate;
									familyReason = familyEval.reason;
								}
								continue;
							}
							const compat = areNamesCompatibleForMerge(candidate.fullName, fullName);
							if (compat.exactOrFuzzyMatch) {
								matchedPatient = candidate;
								matchOutcome = "matched_exact_phone";
								break;
							}
							// Keep scanning for exact match or family collision instead of breaking early.
							if (!ambiguousMergeCandidate) {
								ambiguousMergeCandidate = candidate;
								ambiguousScore = Math.max(0.65, compat.score);
								matchOutcome = "queued_manual_review";
							}
						}
						if (matchedPatient) break;
					}

					// Pass 3: Fuzzy name (order-independent tokens) + normalized birthDate
					if (!matchedPatient) {
						const pass3Key = buildNameBirthKey(fullName, birthDate);
						if (pass3Key) {
							const byNameBirth = patientsByNameBirth.get(pass3Key);
							if (byNameBirth) {
								matchedPatient = byNameBirth;
								matchOutcome = "matched_fuzzy_name_birthdate";
							}
						}
					}

					if (matchedPatient) {
						// Field-level survivorship: keep Primary MIS medical fields; enrich empty contact / CRM notes
						const nextEmail = matchedPatient.email ?? email;
						const crmAppend = utmNote ? `[CRM: ${utmNote}]` : null;
						const nextNotes =
							crmAppend && !(matchedPatient.notes ?? "").includes(crmAppend)
								? [matchedPatient.notes, crmAppend].filter(Boolean).join("\n")
								: matchedPatient.notes;

						if (nextEmail !== matchedPatient.email || nextNotes !== matchedPatient.notes) {
							await tx
								.update(patients)
								.set({
									email: nextEmail,
									notes: nextNotes,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(patients.organizationId, params.organizationId),
										eq(patients.id, matchedPatient.id),
									),
								);
							matchedPatient.email = nextEmail;
							matchedPatient.notes = nextNotes;
						}

						if (matchOutcome === "matched_exact_phone") {
							matchedExactPhoneCount += 1;
						} else {
							matchedFuzzyNameBirthdateCount += 1;
						}
						detailsLog.push({
							stagingId: row.id,
							outcome: matchOutcome,
							patientId: matchedPatient.id,
						});
						continue;
					}

					// Create new patient (for unmatched, FamilyCollisionGuard, or queued manual duplicate review)
					const primaryPhone = nonQuarantinedPhones[0] ?? rawPhones[0] ?? null;
					const [created] = await tx
						.insert(patients)
						.values({
							organizationId: params.organizationId,
							fullName,
							birthDate: normalizeBirthDateIso(birthDate) ?? birthDate,
							phone: primaryPhone,
							email,
							notes: utmNote ? `[CRM: ${utmNote}]` : null,
						})
						.returning({
							id: patients.id,
							fullName: patients.fullName,
							phone: patients.phone,
							email: patients.email,
							birthDate: patients.birthDate,
							notes: patients.notes,
						});

					if (!created) {
						throw new M7DomainError(500, "PATIENT_CREATE_FAILED", "Не удалось создать карточку пациента при слиянии.");
					}

					// Index newly created patient so duplicate rows in the same batch or re-runs deduplicate properly
					for (const ph of nonQuarantinedPhones) {
						const list = patientsByPhone.get(ph) ?? [];
						list.push(created);
						patientsByPhone.set(ph, list);
					}
					const createdKey = buildNameBirthKey(created.fullName, created.birthDate);
					if (createdKey && !patientsByNameBirth.has(createdKey)) {
						patientsByNameBirth.set(createdKey, created);
					}

					if (ambiguousMergeCandidate) {
						await tx.insert(patientDuplicateMergeQueues).values({
							organizationId: params.organizationId,
							sourcePatientId: created.id,
							targetPatientId: ambiguousMergeCandidate.id,
							matchScore: String(ambiguousScore),
							status: "pending",
						});
						queuedForManualReviewCount += 1;
						detailsLog.push({
							stagingId: row.id,
							outcome: "queued_manual_review",
							patientId: created.id,
						});
					}
					if (familyHeadCandidate) {
						await ensureFamilyLinkInTx(tx, {
							organizationId: params.organizationId,
							headPatientId: familyHeadCandidate.id,
							headFullName: familyHeadCandidate.fullName,
							headBirthDate: familyHeadCandidate.birthDate,
							relatedPatientId: created.id,
							relatedBirthDate: created.birthDate,
							clinicTimezone,
						});
						familyCollisionGuardedCount += 1;
						detailsLog.push({
							stagingId: row.id,
							outcome: "family_collision_guarded",
							patientId: created.id,
							reason: familyReason ?? undefined,
						});
					}
					if (!ambiguousMergeCandidate && !familyHeadCandidate) {
						newPatientsCreatedCount += 1;
						detailsLog.push({
							stagingId: row.id,
							outcome: "new_patient_created",
							patientId: created.id,
						});
					}
				}
				if (stagingBatch.length < MERGE_BATCH_SIZE) break;
			}
		}

		const status: MigrationSourceMergeSummary["status"] =
			sharedPhoneQuarantinedCount > 0 ||
			queuedForManualReviewCount > 0 ||
			skippedMissingNameCount > 0
				? "completed_with_warnings"
				: "completed";

		const mergeId = crypto.randomUUID();
		const survivorshipPolicyJson = {
			medicalFields: "primary_mis_wins",
			crmMarketingFields: "secondary_append_if_missing",
			sharedPhoneQuarantineThreshold: 4,
			familyBirthYearDiffThreshold: params.input.autoLinkFamilyThresholdBirthYearDiff,
		};
		const mergeDetailsJson = {
			quarantinedPhonesCount: sharedQuarantinedPhones.size,
			skippedMissingNameCount,
			sampleEntries: detailsLog.slice(0, 50),
		};
		const [saved] = await tx
			.insert(migrationSourceMerges)
			.values({
				id: mergeId,
				organizationId: params.organizationId,
				primaryBundleId: params.primaryBundleId,
				secondaryBundleId: params.input.secondaryBundleId,
				secondarySourceType: params.input.secondarySourceType,
				matchedExactPhoneCount,
				matchedFuzzyNameBirthdateCount,
				familyCollisionGuardedCount,
				sharedPhoneQuarantinedCount,
				queuedForManualReviewCount,
				newPatientsCreatedCount,
				survivorshipPolicyJson,
				mergeDetailsJson,
				status,
				createdByUserId: params.actorUserId ?? null,
			})
			.onConflictDoUpdate({
				target: [
					migrationSourceMerges.organizationId,
					migrationSourceMerges.primaryBundleId,
					migrationSourceMerges.secondaryBundleId,
				],
				set: {
					secondarySourceType: params.input.secondarySourceType,
					matchedExactPhoneCount,
					matchedFuzzyNameBirthdateCount,
					familyCollisionGuardedCount,
					sharedPhoneQuarantinedCount,
					queuedForManualReviewCount,
					newPatientsCreatedCount,
					survivorshipPolicyJson,
					mergeDetailsJson,
					status,
					createdByUserId: params.actorUserId ?? null,
				},
			})
			.returning({ id: migrationSourceMerges.id });

		return {
			mergeId: saved?.id ?? mergeId,
			primaryBundleId: params.primaryBundleId,
			secondaryBundleId: params.input.secondaryBundleId,
			secondarySourceType: params.input.secondarySourceType,
			matchedExactPhoneCount,
			matchedFuzzyNameBirthdateCount,
			familyCollisionGuardedCount,
			sharedPhoneQuarantinedCount,
			queuedForManualReviewCount,
			newPatientsCreatedCount,
			status,
		};
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}
