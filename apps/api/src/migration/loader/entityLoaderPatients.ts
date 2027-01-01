/**
 * Загрузка семейных групп [35] и пациентов [40] (оптимистичный батч <= 250 + savepoints `sp`,
 * индекс идентичности, `patient_duplicate_merge_queues`, `administrativeProfile`, Delta Cutover).
 * Layer 2: Family Groups & Patients Entity Loaders.
 */

import {
	kopecksToNumericString,
	type MigrationSyncMode,
	type PatientAdministrativeProfile,
	patientAdministrativeProfileSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	familyGroups,
	migrationEntityLinks,
	migrationStagingRecords,
	patientDuplicateMergeQueues,
	patients,
} from "../../db/schema.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
import {
	type IdentityCandidate,
	IdentityIndex,
} from "../recordResolution.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
	markStagingLoadedPairs,
	prefixedLinkKey,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import type { DbTransaction, LoadOutcome, StagedRow } from "./types.js";
import {
	chunkRows,
	groupBatches,
	parseKopecksField,
	readNumber,
	readString,
	readStringArray,
	readStringRecord,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

/** Индекс существующих пациентов организации для поиска дублей. */
export async function buildPatientIdentityIndex(
	organizationId: string,
): Promise<IdentityIndex<IdentityCandidate & { id: string }>> {
	const index = new IdentityIndex<IdentityCandidate & { id: string }>();
	const existing = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
				birthDate: patients.birthDate,
				email: patients.email,
			})
			.from(patients)
			.where(eq(patients.organizationId, organizationId)),
	);

	for (const patient of existing) {
		index.add({
			id: patient.id,
			fullName: patient.fullName,
			phone: patient.phone,
			birthDate: patient.birthDate,
			email: patient.email,
		});
	}
	return index;
}

/** Собирает примечание пациента, сохраняя происхождение неструктурированных данных. */
export function buildPatientNotes(values: Record<string, unknown>): string | null {
	const parts: string[] = [];
	if (typeof values.notes === "string" && values.notes.trim())
		parts.push(values.notes.trim());
	if (typeof values.address === "string" && values.address.trim())
		parts.push(`Адрес: ${values.address.trim()}`);
	if (typeof values.gender === "string")
		parts.push(`Пол: ${values.gender === "male" ? "мужской" : "женский"}`);
	if (typeof values.secondaryPhone === "string")
		parts.push(`Дополнительный телефон: ${values.secondaryPhone}`);
	return parts.length > 0 ? parts.join("\n") : null;
}

function buildAdminProfilePatch(
	values: Record<string, unknown>,
): PatientAdministrativeProfile | null {
	const rawPatch: Record<string, unknown> = {};
	const extId = readString(values, "externalId");
	if (extId) rawPatch.legacyExternalId = extId;
	const cardNumber = readString(values, "cardNumber");
	if (cardNumber) rawPatch.legacyCardNumber = cardNumber;
	const discountPercent = readNumber(values, "discountPercent");
	if (discountPercent !== null && discountPercent >= 0 && discountPercent <= 100) {
		rawPatch.discountPercent = discountPercent;
	}
	const referralSource = readString(values, "referralSource");
	if (referralSource) rawPatch.referralSource = referralSource;
	const allergies = readStringArray(values, "allergies");
	if (allergies.length > 0) rawPatch.allergies = allergies.join(", ");
	const chronic = readStringArray(values, "chronicConditions");
	if (chronic.length > 0) rawPatch.chronicConditions = chronic.join(", ");
	const legacyMetadata = readStringRecord(values, "legacyMetadata");
	if (legacyMetadata) rawPatch.legacyMetadata = legacyMetadata;
	if (Object.keys(rawPatch).length === 0) return null;
	return patientAdministrativeProfileSchema.parse(rawPatch);
}

/** [35] Загрузчик семейных групп (`family_groups`, баланс в рублях и `*Kopecks`). */
export async function loadFamilyGroups(input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
}): Promise<LoadOutcome> {
	const outcome: LoadOutcome = {
		created: 0,
		updated: 0,
		duplicates: 0,
		failed: 0,
		issuesByStagingId: new Map(),
	};

	const resolver =
		input.resolver ??
		(await MigrationLinkResolver.create(input.organizationId, input.sourceSystem));

	const validItems: Array<{ row: StagedRow; sourceEntityId: string }> = [];
	for (const row of input.rows) {
		const name = readString(row.transformed.values, "name");
		if (!name) {
			recordRowIssue(outcome, row, {
				reason: "missing_required_field",
				blocking: true,
				fieldPath: "name",
				message: `Строка ${row.sourceRowNumber} (семейная группа): не указано название группы.`,
				suggestedFix: "Укажите название или фамилию семейной группы.",
			});
			continue;
		}
		validItems.push({
			row,
			sourceEntityId: prefixedLinkKey("family_group", sourceEntityIdOf(row)),
		});
	}

	let processed = 0;
	for (const batch of chunkRows(validItems)) {
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "unknown",
			targetTable: "family_groups",
			items: batch,
		});

		if (deltaPlan.skipped.length > 0 && !input.dryRun) {
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				await markStagingBatchStatus(
					tx,
					deltaPlan.skipped.map((s) => s.row.stagingId),
					"skipped",
				);
			});
		}

		if (deltaPlan.conflicts.length > 0) {
			for (const c of deltaPlan.conflicts) {
				recordRowIssue(outcome, c.row, {
					reason: "duplicate_conflict",
					blocking: true,
					fieldPath: "delta_conflict",
					message: `Строка ${c.row.sourceRowNumber} (семейная группа): изменена и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "unknown",
						conflicts: deltaPlan.conflicts,
					});
				});
			}
		}

		if (input.dryRun) {
			outcome.created += deltaPlan.inserts.length;
			outcome.updated += deltaPlan.updates.length;
			processed += batch.length;
			await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
			continue;
		}

		const writeSingleGroup = async (
			sp: DbTransaction,
			item: { row: StagedRow; sourceEntityId: string },
			delta: { created: number; updated: number },
			registerList: Array<{ id: string; name: string; groupName: string; externalId: string }>,
		): Promise<void> => {
			const v = item.row.transformed.values;
			const name =
				readString(v, "name") ?? `Семья #${item.row.sourceRowNumber}`;
			const balanceKopecks = parseKopecksField(v, "balanceKopecks", "balanceRub") ?? 0;
			const balanceStr = kopecksToNumericString(balanceKopecks);
			const existingId = resolver.resolveFamilyGroupId(name);

			let targetId: string;
			let wasUpdated = false;
			if (existingId) {
				await sp
					.update(familyGroups)
					.set({
						name,
						groupName: name,
						balance: balanceStr,
						balanceKopecks: BigInt(balanceKopecks),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(familyGroups.id, existingId),
							eq(familyGroups.organizationId, input.organizationId),
						),
					);
				targetId = existingId;
				wasUpdated = true;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"updated",
				);
			} else {
				const [inserted] = await sp
					.insert(familyGroups)
					.values({
						organizationId: input.organizationId,
						name,
						groupName: name,
						balance: balanceStr,
						balanceKopecks: BigInt(balanceKopecks),
					})
					.returning({ id: familyGroups.id });
				if (!inserted) {
					throw new Error("Не удалось создать семейную группу.");
				}
				targetId = inserted.id;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"loaded",
				);
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "unknown",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: targetId,
					naturalKey: item.row.naturalKey
						? prefixedLinkKey("family_group", item.row.naturalKey)
						: null,
					lastSyncedHash: item.row.rawHash,
				},
			]);

			registerList.push({
				id: targetId,
				name,
				groupName: name,
				externalId: sourceEntityIdOf(item.row),
			});
			if (wasUpdated) {
				delta.updated += 1;
			} else {
				delta.created += 1;
			}
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				let pendingInsDelta = { created: 0, updated: 0 };
				let pendingInsRegisters: Array<{ id: string; name: string; groupName: string; externalId: string }> = [];
				const insRes = await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"семейная группа",
					async (sp, subRows) => {
						pendingInsDelta = { created: 0, updated: 0 };
						pendingInsRegisters = [];
						const byStaging = new Map(
							deltaPlan.inserts.map((i) => [i.row.stagingId, i]),
						);
						for (const r of subRows) {
							const item = byStaging.get(r.stagingId);
							if (item) await writeSingleGroup(sp, item, pendingInsDelta, pendingInsRegisters);
						}
					},
					async (sp, row) => {
						const item = deltaPlan.inserts.find(
							(i) => i.row.stagingId === row.stagingId,
						);
						if (!item) return;
						const rowDelta = { created: 0, updated: 0 };
						const rowRegisters: Array<{ id: string; name: string; groupName: string; externalId: string }> = [];
						await writeSingleGroup(sp, item, rowDelta, rowRegisters);
						for (const reg of rowRegisters) {
							resolver.registerFamilyGroup(reg);
						}
						outcome.created += rowDelta.created;
						outcome.updated += rowDelta.updated;
					},
				);
				if (!insRes.fallbackUsed) {
					for (const reg of pendingInsRegisters) {
						resolver.registerFamilyGroup(reg);
					}
					outcome.created += pendingInsDelta.created;
					outcome.updated += pendingInsDelta.updated;
				}
			}

			if (deltaPlan.updates.length > 0) {
				const updatesByStaging = new Map(
					deltaPlan.updates.map((u) => [u.row.stagingId, u]),
				);
				let pendingUpdCount = 0;
				const updRes = await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление семейной группы",
					async (sp, subRows) => {
						pendingUpdCount = 0;
						const appliedUpdates: typeof deltaPlan.updates = [];
						for (const row of subRows) {
							const upd = updatesByStaging.get(row.stagingId);
							if (!upd) continue;
							const v = upd.row.transformed.values;
							const name =
								readString(v, "name") ?? `Семья #${upd.row.sourceRowNumber}`;
							const balanceKopecks =
								parseKopecksField(v, "balanceKopecks", "balanceRub") ?? 0;
							await sp
								.update(familyGroups)
								.set({
									name,
									groupName: name,
									balance: kopecksToNumericString(balanceKopecks),
									balanceKopecks: BigInt(balanceKopecks),
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(familyGroups.id, upd.targetEntityId),
										eq(familyGroups.organizationId, input.organizationId),
									),
								);
							appliedUpdates.push(upd);
						}
						if (appliedUpdates.length === 0) return;
						await upsertEntityLinksBatch(
							sp,
							appliedUpdates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "unknown",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey
									? prefixedLinkKey("family_group", upd.row.naturalKey)
									: null,
								lastSyncedHash: upd.row.rawHash,
							})),
						);
						await markStagingLoadedPairs(
							sp,
							appliedUpdates.map((u) => ({
								stagingId: u.row.stagingId,
								targetEntityId: u.targetEntityId,
							})),
							"updated",
						);
						pendingUpdCount = appliedUpdates.length;
					},
					async (sp, row) => {
						const upd = updatesByStaging.get(row.stagingId);
						if (!upd) return;
						const rowDelta = { created: 0, updated: 0 };
						const rowRegisters: Array<{ id: string; name: string; groupName: string; externalId: string }> = [];
						await writeSingleGroup(
							sp,
							{ row: upd.row, sourceEntityId: upd.sourceEntityId },
							rowDelta,
							rowRegisters,
						);
						for (const reg of rowRegisters) {
							resolver.registerFamilyGroup(reg);
						}
						outcome.created += rowDelta.created;
						outcome.updated += rowDelta.updated;
					},
				);
				if (!updRes.fallbackUsed) {
					outcome.updated += pendingUpdCount;
				}
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}

/** [40] Загрузчик пациентов. */
export async function loadPatients(input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	identityIndex?: IdentityIndex<IdentityCandidate & { id: string }> | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
	skipBatchAudit?: boolean | undefined;
	existingTx?: TenantDb | undefined;
}): Promise<LoadOutcome> {
	const outcome: LoadOutcome = {
		created: 0,
		updated: 0,
		duplicates: 0,
		failed: 0,
		issuesByStagingId: new Map(),
	};

	const resolver =
		input.resolver ??
		(await MigrationLinkResolver.create(input.organizationId, input.sourceSystem));
	const identityIndex =
		input.identityIndex ?? (await buildPatientIdentityIndex(input.organizationId));

	const loadable = input.rows.filter(
		(row) => !row.issues.some((issue) => issue.blocking),
	);

	const linkKeyOf = (row: StagedRow): string => {
		const externalId = readString(row.transformed.values, "externalId");
		if (externalId) return `id:${externalId}`;
		if (row.naturalKey?.trim()) return row.naturalKey.trim();
		return `row:${row.sourceTable}:${row.sourceRowNumber}`;
	};

	let processed = 0;
	for (const batchGroup of groupBatches(chunkRows(loadable), 10)) {
		const runBatchGroup = async (tx: TenantDb) => {
			for (const batch of batchGroup) {
				const batchItems = batch.map((row) => ({
					row,
					sourceEntityId: linkKeyOf(row),
				}));

				const deltaPlan = await evaluateThreeWayDeltaPlan({
					organizationId: input.organizationId,
					sourceSystem: input.sourceSystem,
					entityKind: "patient",
					targetTable: "patients",
					items: batchItems,
					existingTx: tx,
					skipDbLookupIfNoLinksIn:
						input.syncMode === "delta_cutover" ? undefined : resolver,
				});

				// В режиме delta_cutover нетронутые строки отмечаем как дубликат/пропуск, а конфликты — в карантин.
				if (
					deltaPlan.skipped.length > 0 &&
					input.syncMode === "delta_cutover"
				) {
					outcome.duplicates += deltaPlan.skipped.length;
					if (!input.dryRun) {
						await markStagingLoadedPairs(
							tx,
							deltaPlan.skipped.map((skip) => ({
								stagingId: skip.row.stagingId,
								targetEntityId: skip.targetEntityId,
							})),
							"duplicate",
						);
					}
				}

				if (deltaPlan.conflicts.length > 0) {
					for (const conflict of deltaPlan.conflicts) {
						recordRowIssue(outcome, conflict.row, {
							reason: "duplicate_conflict",
							blocking: true,
							fieldPath: "delta_conflict",
							message: `[delta_conflict] Карточка пациента изменена и в источнике, и в DENTE после последней синхронизации.`,
							suggestedFix:
								"Подтвердите в дельта-сверке: сохранить ручные правки в DENTE или принять данные источника.",
						});
					}
					if (!input.dryRun) {
						await recordDeltaConflicts(tx, {
							runId: input.runId,
							organizationId: input.organizationId,
							entityKind: "patient",
							conflicts: deltaPlan.conflicts,
						});
					}
				}

		// При full-прогоне без delta строки с совпавшим rawHash тоже обновляются безопасно (идемпотентно)
		const toUpdate =
			input.syncMode === "delta_cutover"
				? deltaPlan.updates
				: [...deltaPlan.updates, ...deltaPlan.skipped];

		if (input.dryRun) {
			for (const upd of toUpdate) {
				void upd;
				outcome.duplicates += 1;
			}
			for (const item of deltaPlan.inserts) {
				const v = item.row.transformed.values;
				const fullName = readString(v, "fullName");
				if (!fullName) {
					outcome.failed += 1;
					continue;
				}
				const candidate: IdentityCandidate = {
					fullName,
					phone: readString(v, "phone"),
					birthDate: readString(v, "birthDate"),
					email: readString(v, "email"),
				};
				const match = identityIndex.findBest(candidate);
				if (match && match.verdict.action === "same") {
					outcome.duplicates += 1;
					continue;
				}
				if (match && match.verdict.action === "needs_review" && !readString(v, "externalId")) {
					outcome.issuesByStagingId.set(item.row.stagingId, {
						reason: "duplicate_conflict",
						blocking: true,
						fieldPath: null,
						message: `Возможный дубль существующей карточки (${Math.round(match.verdict.score * 100)}%).`,
						suggestedFix: "Сравните карточки и решите вручную.",
					});
					continue;
				}
				outcome.created += 1;
				identityIndex.add({ ...candidate, id: `dry:${item.row.stagingId}` });
			}
			processed += batch.length;
			continue;
		}

		interface PatientLocalDelta {
			created: number;
			updated: number;
			duplicates: number;
			failed: number;
			issues: Array<{ stagingId: string; issue: NonNullable<ReturnType<typeof outcome.issuesByStagingId.get>> }>;
			identityAdds: Array<IdentityCandidate & { id: string }>;
			resolverAdds: Array<{
				id: string;
				fullName: string;
				phone: string | null;
				birthDate: string | null;
				externalId: string;
				cardNumber: string | null;
				naturalKey: string | null;
			}>;
		}
		const createLocalDelta = (): PatientLocalDelta => ({
			created: 0,
			updated: 0,
			duplicates: 0,
			failed: 0,
			issues: [],
			identityAdds: [],
			resolverAdds: [],
		});
		const applyLocalDelta = (delta: PatientLocalDelta): void => {
			outcome.created += delta.created;
			outcome.updated += delta.updated;
			outcome.duplicates += delta.duplicates;
			outcome.failed += delta.failed;
			for (const entry of delta.issues) {
				outcome.issuesByStagingId.set(entry.stagingId, entry.issue);
			}
			for (const add of delta.identityAdds) {
				identityIndex.add(add);
			}
			for (const reg of delta.resolverAdds) {
				resolver.registerPatient(reg);
			}
		};

		const updateSinglePatient = async (
			sp: DbTransaction,
			upd: { row: StagedRow; sourceEntityId: string; targetEntityId: string },
			delta: PatientLocalDelta,
		): Promise<void> => {
			const v = upd.row.transformed.values;
			const fullName = readString(v, "fullName");
			if (!fullName) {
				delta.failed += 1;
				return;
			}
			const phone = readString(v, "phone");
			const birthDate = readString(v, "birthDate");
			const email = readString(v, "email");
			const notes = buildPatientNotes(v);
			const familyGroupId = resolver.resolveFamilyGroupId(
				readString(v, "familyGroupRef"),
			);
			const homeClinicId = resolver.resolveClinicId(readString(v, "clinicRef"));
			const adminProfile = buildAdminProfilePatch(v);

			await sp
				.update(patients)
				.set({
					fullName,
					...(phone ? { phone } : {}),
					...(birthDate ? { birthDate } : {}),
					...(email ? { email } : {}),
					...(notes ? { notes } : {}),
					...(familyGroupId ? { familyGroupId } : {}),
					...(homeClinicId ? { homeClinicId } : {}),
					...(adminProfile ? { administrativeProfile: adminProfile } : {}),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patients.id, upd.targetEntityId),
						eq(patients.organizationId, input.organizationId),
					),
				);

			await sp
				.update(migrationEntityLinks)
				.set({
					lastSyncedHash: upd.row.rawHash,
					lastSyncedAt: new Date(),
					lastUpdatedByRunId: input.runId,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(migrationEntityLinks.organizationId, input.organizationId),
						eq(migrationEntityLinks.entityKind, "patient"),
						eq(migrationEntityLinks.sourceSystem, input.sourceSystem),
						eq(migrationEntityLinks.sourceEntityId, upd.sourceEntityId),
					),
				);

			await sp
				.update(migrationStagingRecords)
				.set({
					status: "updated",
					targetEntityId: upd.targetEntityId,
					updatedAt: new Date(),
				})
				.where(eq(migrationStagingRecords.id, upd.row.stagingId));

			delta.updated += 1;
		};

		const insertOrResolveSinglePatient = async (
			sp: DbTransaction,
			item: { row: StagedRow; sourceEntityId: string },
			delta: PatientLocalDelta,
		): Promise<void> => {
			const v = item.row.transformed.values;
			const fullName = readString(v, "fullName");
			if (!fullName) {
				delta.failed += 1;
				return;
			}
			const externalId = readString(v, "externalId");
			const phone = readString(v, "phone");
			const birthDate = readString(v, "birthDate");
			const email = readString(v, "email");
			const candidate: IdentityCandidate = { fullName, phone, birthDate, email };

			const match = identityIndex.findBest(candidate);
			if (match && match.verdict.action === "same") {
				await upsertEntityLinksBatch(sp, [
					{
						organizationId: input.organizationId,
						runId: input.runId,
						sourceSystem: input.sourceSystem,
						entityKind: "patient",
						sourceEntityId: item.sourceEntityId,
						targetEntityId: match.record.id,
						naturalKey: item.row.naturalKey,
						lastSyncedHash: item.row.rawHash,
					},
				]);
				await sp
					.update(migrationStagingRecords)
					.set({
						status: "duplicate",
						targetEntityId: match.record.id,
						updatedAt: new Date(),
					})
					.where(eq(migrationStagingRecords.id, item.row.stagingId));
				delta.duplicates += 1;
				delta.issues.push({
					stagingId: item.row.stagingId,
					issue: {
						reason: "duplicate_conflict",
						blocking: false,
						fieldPath: null,
						message: `Пациент уже есть в базе (совпадение ${Math.round(match.verdict.score * 100)}%: ${match.verdict.rationale}). Карточка не создана повторно, данные привязаны к существующей.`,
						suggestedFix: null,
					},
				});
				return;
			}

			let reviewTargetId: string | null = null;
			let reviewScore = 0;
			let pendingReviewIssue: NonNullable<ReturnType<typeof outcome.issuesByStagingId.get>> | null = null;
			if (match && match.verdict.action === "needs_review") {
				if (!externalId) {
					await markStagingBatchStatus(sp, [item.row.stagingId], "quarantined");
					delta.issues.push({
						stagingId: item.row.stagingId,
						issue: {
							reason: "duplicate_conflict",
							blocking: true,
							fieldPath: null,
							message: `Возможный дубль существующей карточки: совпадение ${Math.round(
								match.verdict.score * 100,
							)}% (${match.verdict.rationale}). В источнике нет собственного ключа записи, поэтому решение оставлено человеку.`,
							suggestedFix:
								"Сравните карточки и решите: слить с существующей либо создать новую. Оба действия доступны из карантина.",
						},
					});
					return;
				}
				reviewTargetId = match.record.id;
				reviewScore = match.verdict.score;
				pendingReviewIssue = {
					reason: "duplicate_conflict",
					blocking: false,
					fieldPath: null,
					message: `Похоже на существующую карточку (совпадение ${Math.round(
						match.verdict.score * 100,
					)}%: ${match.verdict.rationale}), но в старой системе это отдельная запись с ключом «${externalId}». Карточка создана; проверьте, не дубль ли это.`,
					suggestedFix:
						"Сравните карточки и при необходимости слейте их штатным слиянием пациентов.",
				};
			}

			const rawStatus = readString(v, "status");
			const status: "active" | "archived" =
				rawStatus === "archived" ? "archived" : "active";
			const familyGroupId = resolver.resolveFamilyGroupId(
				readString(v, "familyGroupRef"),
			);
			const homeClinicId = resolver.resolveClinicId(readString(v, "clinicRef"));
			const adminProfile = buildAdminProfilePatch(v);

			const [created] = await sp
				.insert(patients)
				.values({
					organizationId: input.organizationId,
					fullName,
					birthDate,
					phone,
					email,
					notes: buildPatientNotes(v),
					status,
					familyGroupId,
					homeClinicId,
					...(adminProfile ? { administrativeProfile: adminProfile } : {}),
				})
				.returning({ id: patients.id });

			if (!created) {
				throw new Error("Не удалось создать карточку пациента.");
			}

			if (reviewTargetId) {
				await sp.insert(patientDuplicateMergeQueues).values({
					organizationId: input.organizationId,
					sourcePatientId: created.id,
					targetPatientId: reviewTargetId,
					matchScore: reviewScore.toFixed(4),
					status: "pending",
				});
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "patient",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: created.id,
					naturalKey: item.row.naturalKey,
					lastSyncedHash: item.row.rawHash,
				},
			]);

			await sp
				.update(migrationStagingRecords)
				.set({
					status: "loaded",
					targetEntityId: created.id,
					updatedAt: new Date(),
				})
				.where(eq(migrationStagingRecords.id, item.row.stagingId));

			await sp.insert(auditEvents).values({
				organizationId: input.organizationId,
				entityType: "patient",
				entityId: created.id,
				action: "patient_migrated",
				reason: `Перенос из «${input.sourceName}», строка ${item.row.sourceRowNumber}. Прогон ${input.runId}.`,
			});

			if (pendingReviewIssue) {
				delta.issues.push({
					stagingId: item.row.stagingId,
					issue: pendingReviewIssue,
				});
			}
			delta.identityAdds.push({ ...candidate, id: created.id });
			delta.resolverAdds.push({
				id: created.id,
				fullName,
				phone,
				birthDate,
				externalId: item.sourceEntityId,
				cardNumber: readString(v, "cardNumber"),
				naturalKey: item.row.naturalKey,
			});
			delta.created += 1;
		};

		{
			if (toUpdate.length > 0) {
				const byStaging = new Map(toUpdate.map((u) => [u.row.stagingId, u]));
				let pendingUpdateDelta = createLocalDelta();
				const updateBatchRes = await executeOptimisticBatch(
					tx,
					toUpdate.map((u) => u.row),
					outcome,
					"обновление пациента",
					async (sp, subRows) => {
						pendingUpdateDelta = createLocalDelta();
						for (const row of subRows) {
							const upd = byStaging.get(row.stagingId);
							if (upd) await updateSinglePatient(sp, upd, pendingUpdateDelta);
						}
					},
					async (sp, row) => {
						const upd = byStaging.get(row.stagingId);
						if (!upd) return;
						const rowDelta = createLocalDelta();
						await updateSinglePatient(sp, upd, rowDelta);
						applyLocalDelta(rowDelta);
					},
				);
				if (!updateBatchRes.fallbackUsed) {
					applyLocalDelta(pendingUpdateDelta);
				}
			}

			if (deltaPlan.inserts.length > 0) {
				const byStaging = new Map(
					deltaPlan.inserts.map((i) => [i.row.stagingId, i]),
				);
				let pendingInsertDelta = createLocalDelta();
				const insertBatchRes = await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"пациент",
					async (sp, subRows) => {
						pendingInsertDelta = createLocalDelta();
						// Быстрый проход: делим на конфликтных/особых (одиночных) и чистых новых (пакетный INSERT!).
						const bulkReady: Array<{
							item: (typeof deltaPlan.inserts)[number];
							candidate: IdentityCandidate;
							insertValues: typeof patients.$inferInsert;
						}> = [];
						const batchSeenPhones = new Set<string>();

						for (const row of subRows) {
							const item = byStaging.get(row.stagingId);
							if (!item) continue;
							const v = row.transformed.values;
							const fullName = readString(v, "fullName");
							if (!fullName) {
								pendingInsertDelta.failed += 1;
								continue;
							}
							const candidate: IdentityCandidate = {
								fullName,
								phone: readString(v, "phone"),
								birthDate: readString(v, "birthDate"),
								email: readString(v, "email"),
							};
							const match = identityIndex.findBest(candidate);
							const duplicatePhoneInBatch =
								Boolean(candidate.phone) &&
								batchSeenPhones.has(`${fullName}|${candidate.phone}`);
							if (
								(match && match.verdict.action !== "different") ||
								duplicatePhoneInBatch
							) {
								await insertOrResolveSinglePatient(sp, item, pendingInsertDelta);
								continue;
							}
							if (candidate.phone) {
								batchSeenPhones.add(`${fullName}|${candidate.phone}`);
							}
							const rawStatus = readString(v, "status");
							const status: "active" | "archived" =
								rawStatus === "archived" ? "archived" : "active";
							const familyGroupId = resolver.resolveFamilyGroupId(
								readString(v, "familyGroupRef"),
							);
							const homeClinicId = resolver.resolveClinicId(
								readString(v, "clinicRef"),
							);
							const adminProfile = buildAdminProfilePatch(v);

							bulkReady.push({
								item,
								candidate,
								insertValues: {
									organizationId: input.organizationId,
									fullName,
									birthDate: candidate.birthDate,
									phone: candidate.phone,
									email: candidate.email,
									notes: buildPatientNotes(v),
									status,
									familyGroupId,
									homeClinicId,
									...(adminProfile ? { administrativeProfile: adminProfile } : {}),
								},
							});
						}

						if (bulkReady.length > 0) {
							const createdPatients = await sp
								.insert(patients)
								.values(bulkReady.map((b) => b.insertValues))
								.returning({ id: patients.id });

							const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
							const stagingPairs: Array<{ stagingId: string; targetEntityId: string }> = [];

							for (let idx = 0; idx < bulkReady.length; idx += 1) {
								const entry = bulkReady[idx];
								const created = createdPatients[idx];
								if (!entry || !created) continue;
								const v = entry.item.row.transformed.values;

								pendingInsertDelta.identityAdds.push({ ...entry.candidate, id: created.id });
								pendingInsertDelta.resolverAdds.push({
									id: created.id,
									fullName: entry.candidate.fullName,
									phone: entry.candidate.phone,
									birthDate: entry.candidate.birthDate,
									externalId: entry.item.sourceEntityId,
									cardNumber: readString(v, "cardNumber"),
									naturalKey: entry.item.row.naturalKey,
								});

								linksToWrite.push({
									organizationId: input.organizationId,
									runId: input.runId,
									sourceSystem: input.sourceSystem,
									entityKind: "patient",
									sourceEntityId: entry.item.sourceEntityId,
									targetEntityId: created.id,
									naturalKey: entry.item.row.naturalKey,
									lastSyncedHash: entry.item.row.rawHash,
								});
								stagingPairs.push({
									stagingId: entry.item.row.stagingId,
									targetEntityId: created.id,
								});
							}
							await upsertEntityLinksBatch(sp, linksToWrite);
							const firstCreated = createdPatients[0];
							const firstEntry = bulkReady[0];
							const lastEntry = bulkReady[bulkReady.length - 1];
							if (!input.skipBatchAudit && firstCreated && firstEntry && lastEntry) {
								await sp.insert(auditEvents).values({
									organizationId: input.organizationId,
									entityType: "patient",
									entityId: firstCreated.id,
									action: "patients_batch_migrated",
									reason: `Пакетный перенос из «${input.sourceName}» (${createdPatients.length} записей, строки ${firstEntry.item.row.sourceRowNumber}..${lastEntry.item.row.sourceRowNumber}). Прогон ${input.runId}.`,
								});
							}
							await markStagingLoadedPairs(sp, stagingPairs, "loaded");
							pendingInsertDelta.created += createdPatients.length;
						}
					},
					async (sp, row) => {
						const item = byStaging.get(row.stagingId);
						if (!item) return;
						const rowDelta = createLocalDelta();
						await insertOrResolveSinglePatient(sp, item, rowDelta);
						applyLocalDelta(rowDelta);
					},
				);
				if (!insertBatchRes.fallbackUsed) {
					applyLocalDelta(pendingInsertDelta);
				}
			}
		}

		processed += batch.length;
			}
		};
		if (input.existingTx) {
			await runBatchGroup(input.existingTx);
		} else {
			await withTenantWriteCtx(input.organizationId, runBatchGroup);
		}
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
