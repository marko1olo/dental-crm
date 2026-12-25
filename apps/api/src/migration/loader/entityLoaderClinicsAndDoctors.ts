/**
 * Топологические загрузчики [10] Клиник/Кресел и [20] Врачей/Сотрудников.
 * Layer 2: Clinics, Chairs & Doctors Loaders (`<= 250` batch + `sp` savepoints + Delta Cutover).
 */

import { resolveValidIanaTimeZone, type MigrationSyncMode } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	chairs,
	clinics,
	doctorCommissions,
	migrationEntityLinks,
	users,
} from "../../db/schema.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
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
	readBoolean,
	readNumber,
	readString,
	recordRowIssue,
	sourceEntityIdOf,
} from "./valueAccessors.js";

const VALID_SPECIALTIES = [
	"therapist",
	"orthopedist",
	"surgeon",
	"orthodontist",
	"periodontist",
	"hygienist",
	"pediatric",
	"implantologist",
	"radiologist",
	"universal",
] as const;

type DentalSpecialty = (typeof VALID_SPECIALTIES)[number];

function normalizeRole(raw: string | null): string {
	if (!raw) return "doctor";
	const lower = raw.trim().toLowerCase();
	if (/(ассист|assist|медсестр)/.test(lower)) return "assistant";
	if (/(админ|admin|регистр|куратор)/.test(lower)) return "admin";
	if (/(руков|директ|owner)/.test(lower)) return "owner";
	return "doctor";
}

function normalizeSpecialty(raw: string | null): DentalSpecialty {
	if (!raw) return "universal";
	const lower = raw.trim().toLowerCase();
	for (const s of VALID_SPECIALTIES) {
		if (lower === s) return s;
	}
	if (/ортопед|протез/.test(lower)) return "orthopedist";
	if (/хирург/.test(lower)) return "surgeon";
	if (/имплант/.test(lower)) return "implantologist";
	if (/ортодонт|брекет/.test(lower)) return "orthodontist";
	if (/пародонт/.test(lower)) return "periodontist";
	if (/гигиен/.test(lower)) return "hygienist";
	if (/детск/.test(lower)) return "pediatric";
	if (/рентген|кт/.test(lower)) return "radiologist";
	if (/терап/.test(lower)) return "therapist";
	return "universal";
}

/** [10] Загрузчик клиник / филиалов и кресел. */
export async function loadClinics(input: {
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
				message: `Строка ${row.sourceRowNumber} (клиника): не указано название клиники.`,
				suggestedFix: "Укажите название клиники или филиала.",
			});
			continue;
		}
		validItems.push({
			row,
			sourceEntityId: prefixedLinkKey("clinic", sourceEntityIdOf(row)),
		});
	}

	let processed = 0;
	for (const batch of chunkRows(validItems)) {
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "unknown",
			targetTable: "clinics",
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
					message: `Строка ${c.row.sourceRowNumber} (клиника): изменена и в источнике, и в DENTE.`,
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

		const insertClinicRow = async (
			sp: DbTransaction,
			item: { row: StagedRow; sourceEntityId: string },
		): Promise<void> => {
			const v = item.row.transformed.values;
			const name = readString(v, "name") ?? `Клиника #${item.row.sourceRowNumber}`;
			const phone = readString(v, "phone");
			const address = readString(v, "address");
			const timezone = resolveValidIanaTimeZone(readString(v, "timezone"));
			const rawExtId = sourceEntityIdOf(item.row);
			const existingId = resolver.resolveClinicId(name);

			let targetId: string;
			if (existingId && input.syncMode !== "delta_cutover") {
				await sp
					.update(clinics)
					.set({ address, phone, timezone })
					.where(
						and(
							eq(clinics.id, existingId),
							eq(clinics.organizationId, input.organizationId),
						),
					);
				targetId = existingId;
				outcome.updated += 1;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"updated",
				);
			} else {
				const [inserted] = await sp
					.insert(clinics)
					.values({
						organizationId: input.organizationId,
						name,
						address,
						phone,
						timezone,
					})
					.returning({ id: clinics.id });
				if (!inserted) {
					throw new Error("Не удалось создать клинику.");
				}
				targetId = inserted.id;
				outcome.created += 1;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"loaded",
				);
			}

			const chairName = readString(v, "chairName");
			if (chairName && !resolver.resolveChairId(chairName, targetId)) {
				const [chair] = await sp
					.insert(chairs)
					.values({
						organizationId: input.organizationId,
						clinicId: targetId,
						name: chairName,
						isActive: true,
					})
					.returning({ id: chairs.id });
				if (chair) {
					resolver.registerChair({ id: chair.id, clinicId: targetId, name: chairName });
				}
			}

			resolver.registerClinic({
				id: targetId,
				name,
				phone,
				externalId: rawExtId,
			});

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "unknown",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: targetId,
					naturalKey: item.row.naturalKey
						? prefixedLinkKey("clinic", item.row.naturalKey)
						: null,
					lastSyncedHash: item.row.rawHash,
				},
			]);
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"клиника",
					async (sp, subRows) => {
						const byStaging = new Map(
							deltaPlan.inserts.map((i) => [i.row.stagingId, i]),
						);
						const brandNew: typeof deltaPlan.inserts = [];
						for (const r of subRows) {
							const item = byStaging.get(r.stagingId);
							if (!item) continue;
							const name = readString(r.transformed.values, "name") ?? "";
							if (resolver.resolveClinicId(name)) {
								await insertClinicRow(sp, item);
							} else {
								brandNew.push(item);
							}
						}
						if (brandNew.length > 0) {
							const createdRows = await sp
								.insert(clinics)
								.values(
									brandNew.map((item) => ({
										organizationId: input.organizationId,
										name:
											readString(item.row.transformed.values, "name") ??
											`Клиника #${item.row.sourceRowNumber}`,
										address: readString(item.row.transformed.values, "address"),
										phone: readString(item.row.transformed.values, "phone"),
										timezone: resolveValidIanaTimeZone(
											readString(item.row.transformed.values, "timezone"),
										),
									})),
								)
								.returning({ id: clinics.id, name: clinics.name, phone: clinics.phone });

							const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
							const loadedPairs: Array<{ stagingId: string; targetEntityId: string }> = [];
							for (let idx = 0; idx < brandNew.length; idx += 1) {
								const item = brandNew[idx];
								const created = createdRows[idx];
								if (!item || !created) continue;
								resolver.registerClinic({
									id: created.id,
									name: created.name,
									phone: created.phone,
									externalId: sourceEntityIdOf(item.row),
								});
								loadedPairs.push({
									stagingId: item.row.stagingId,
									targetEntityId: created.id,
								});
								linksToWrite.push({
									organizationId: input.organizationId,
									runId: input.runId,
									sourceSystem: input.sourceSystem,
									entityKind: "unknown",
									sourceEntityId: item.sourceEntityId,
									targetEntityId: created.id,
									naturalKey: item.row.naturalKey
										? prefixedLinkKey("clinic", item.row.naturalKey)
										: null,
									lastSyncedHash: item.row.rawHash,
								});
							}
							await upsertEntityLinksBatch(sp, linksToWrite);
							await markStagingLoadedPairs(sp, loadedPairs, "loaded");
							outcome.created += brandNew.length;
						}
					},
					async (sp, row) => {
						const item = deltaPlan.inserts.find((i) => i.row.stagingId === row.stagingId);
						if (item) await insertClinicRow(sp, item);
					},
				);
			}

			for (const upd of deltaPlan.updates) {
				await executeOptimisticBatch(
					tx,
					[upd.row],
					outcome,
					"обновление клиники",
					async (sp) => {
						const v = upd.row.transformed.values;
						await sp
							.update(clinics)
							.set({
								name: readString(v, "name") ?? undefined,
								address: readString(v, "address"),
								phone: readString(v, "phone"),
								timezone: readString(v, "timezone") ?? undefined,
							})
							.where(
								and(
									eq(clinics.id, upd.targetEntityId),
									eq(clinics.organizationId, input.organizationId),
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
									eq(migrationEntityLinks.entityKind, "unknown"),
									eq(migrationEntityLinks.sourceSystem, input.sourceSystem),
									eq(migrationEntityLinks.sourceEntityId, upd.sourceEntityId),
								),
							);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: upd.row.stagingId, targetEntityId: upd.targetEntityId }],
							"updated",
						);
						outcome.updated += 1;
					},
					async () => {
						throw new Error("Не удалось обновить клинику.");
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}

/** [20] Загрузчик врачей и сотрудников клиники (+ ставки в `doctor_commissions`). */
export async function loadDoctors(input: {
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
		const fullName = readString(row.transformed.values, "fullName");
		if (!fullName) {
			recordRowIssue(outcome, row, {
				reason: "missing_required_field",
				blocking: true,
				fieldPath: "fullName",
				message: `Строка ${row.sourceRowNumber} (врач): не указано ФИО врача.`,
				suggestedFix: "Укажите ФИО врача или сопоставьте колонку.",
			});
			continue;
		}
		validItems.push({
			row,
			sourceEntityId: sourceEntityIdOf(row),
		});
	}

	let processed = 0;
	for (const batch of chunkRows(validItems)) {
		const deltaPlan = await evaluateThreeWayDeltaPlan({
			organizationId: input.organizationId,
			sourceSystem: input.sourceSystem,
			entityKind: "doctor",
			targetTable: "users",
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
					message: `Строка ${c.row.sourceRowNumber} (врач): изменена и в источнике, и в DENTE.`,
					suggestedFix: "Разрешите дельта-конфликт вручную.",
				});
			}
			if (!input.dryRun) {
				await withTenantWriteCtx(input.organizationId, async (tx) => {
					await recordDeltaConflicts(tx, {
						runId: input.runId,
						organizationId: input.organizationId,
						entityKind: "doctor",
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

		const upsertCommissionIfPresent = async (
			sp: DbTransaction,
			userId: string,
			specialty: DentalSpecialty,
			values: Record<string, unknown>,
		): Promise<void> => {
			const pct = readNumber(values, "commissionPercent");
			if (pct === null || pct < 0 || pct > 100) return;
			await sp.insert(doctorCommissions).values({
				organizationId: input.organizationId,
				userId,
				doctorId: userId,
				specialty,
				commissionPercent: pct.toFixed(2),
				commissionPct: pct.toFixed(2),
			});
		};

		const insertOrMatchSingleDoctor = async (
			sp: DbTransaction,
			item: { row: StagedRow; sourceEntityId: string },
		): Promise<void> => {
			const v = item.row.transformed.values;
			const fullName =
				readString(v, "fullName") ?? `Врач #${item.row.sourceRowNumber}`;
			const phone = readString(v, "phone");
			const email = readString(v, "email");
			const snils = readString(v, "snils");
			const specialty = normalizeSpecialty(readString(v, "specialty"));
			const role = normalizeRole(readString(v, "role"));
			const isActive = readBoolean(v, "isActive") ?? true;

			const matched = resolver.resolveDoctor({
				externalId: readString(v, "externalId"),
				snils,
				phone,
				email,
				fullName,
			});

			let targetId: string;
			if (matched) {
				targetId = matched.id;
				await sp
					.update(users)
					.set({
						phone: phone ?? undefined,
						email: email ?? undefined,
						snils: snils ?? undefined,
						specialties: [specialty],
						isActive,
					})
					.where(
						and(
							eq(users.id, targetId),
							eq(users.organizationId, input.organizationId),
						),
					);
				outcome.updated += 1;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"updated",
				);
			} else {
				const [inserted] = await sp
					.insert(users)
					.values({
						organizationId: input.organizationId,
						fullName,
						role,
						phone,
						email,
						snils,
						isActive,
						specialties: [specialty],
						isMedicalWorker: role === "doctor" || role === "assistant",
					})
					.returning({ id: users.id });
				if (!inserted) {
					throw new Error("Не удалось создать карточку врача.");
				}
				targetId = inserted.id;
				await upsertCommissionIfPresent(sp, targetId, specialty, v);
				outcome.created += 1;
				await markStagingLoadedPairs(
					sp,
					[{ stagingId: item.row.stagingId, targetEntityId: targetId }],
					"loaded",
				);
			}

			resolver.registerDoctor({
				id: targetId,
				fullName,
				phone,
				email,
				snils,
				externalId: item.sourceEntityId,
				naturalKey: item.row.naturalKey,
			});

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "doctor",
					sourceEntityId: item.sourceEntityId,
					targetEntityId: targetId,
					naturalKey: item.row.naturalKey,
					lastSyncedHash: item.row.rawHash,
				},
			]);
		};

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			if (deltaPlan.inserts.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"врач",
					async (sp, subRows) => {
						const byStaging = new Map(
							deltaPlan.inserts.map((i) => [i.row.stagingId, i]),
						);
						const brandNew: Array<{
							item: (typeof deltaPlan.inserts)[number];
							specialty: DentalSpecialty;
						}> = [];
						for (const r of subRows) {
							const item = byStaging.get(r.stagingId);
							if (!item) continue;
							const v = r.transformed.values;
							const existing = resolver.resolveDoctor({
								externalId: readString(v, "externalId"),
								snils: readString(v, "snils"),
								phone: readString(v, "phone"),
								email: readString(v, "email"),
								fullName: readString(v, "fullName"),
							});
							if (existing) {
								await insertOrMatchSingleDoctor(sp, item);
							} else {
								brandNew.push({
									item,
									specialty: normalizeSpecialty(readString(v, "specialty")),
								});
							}
						}

						if (brandNew.length > 0) {
							const createdUsers = await sp
								.insert(users)
								.values(
									brandNew.map(({ item, specialty }) => {
										const v = item.row.transformed.values;
										const role = normalizeRole(readString(v, "role"));
										return {
											organizationId: input.organizationId,
											fullName:
												readString(v, "fullName") ??
												`Врач #${item.row.sourceRowNumber}`,
											role,
											phone: readString(v, "phone"),
											email: readString(v, "email"),
											snils: readString(v, "snils"),
											isActive: readBoolean(v, "isActive") ?? true,
											specialties: [specialty],
											isMedicalWorker: role === "doctor" || role === "assistant",
										};
									}),
								)
								.returning({ id: users.id });

							const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
							const loadedPairs: Array<{ stagingId: string; targetEntityId: string }> = [];
							const commissionRows: Array<typeof doctorCommissions.$inferInsert> = [];
							for (let idx = 0; idx < brandNew.length; idx += 1) {
								const entry = brandNew[idx];
								const created = createdUsers[idx];
								if (!entry || !created) continue;
								const v = entry.item.row.transformed.values;
								resolver.registerDoctor({
									id: created.id,
									fullName:
										readString(v, "fullName") ??
										`Врач #${entry.item.row.sourceRowNumber}`,
									phone: readString(v, "phone"),
									email: readString(v, "email"),
									snils: readString(v, "snils"),
									externalId: entry.item.sourceEntityId,
									naturalKey: entry.item.row.naturalKey,
								});
								const pct = readNumber(v, "commissionPercent");
								if (pct !== null && pct >= 0 && pct <= 100) {
									commissionRows.push({
										organizationId: input.organizationId,
										userId: created.id,
										doctorId: created.id,
										specialty: entry.specialty,
										commissionPercent: pct.toFixed(2),
										commissionPct: pct.toFixed(2),
									});
								}
								loadedPairs.push({
									stagingId: entry.item.row.stagingId,
									targetEntityId: created.id,
								});
								linksToWrite.push({
									organizationId: input.organizationId,
									runId: input.runId,
									sourceSystem: input.sourceSystem,
									entityKind: "doctor",
									sourceEntityId: entry.item.sourceEntityId,
									targetEntityId: created.id,
									naturalKey: entry.item.row.naturalKey,
									lastSyncedHash: entry.item.row.rawHash,
								});
							}
							if (commissionRows.length > 0) {
								await sp.insert(doctorCommissions).values(commissionRows);
							}
							await upsertEntityLinksBatch(sp, linksToWrite);
							await markStagingLoadedPairs(sp, loadedPairs, "loaded");
							outcome.created += brandNew.length;
						}
					},
					async (sp, row) => {
						const item = deltaPlan.inserts.find((i) => i.row.stagingId === row.stagingId);
						if (item) await insertOrMatchSingleDoctor(sp, item);
					},
				);
			}

			if (deltaPlan.updates.length > 0) {
				await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление врача",
					async (sp) => {
						for (const upd of deltaPlan.updates) {
							const v = upd.row.transformed.values;
							const specialty = normalizeSpecialty(readString(v, "specialty"));
							await sp
								.update(users)
								.set({
									fullName: readString(v, "fullName") ?? undefined,
									phone: readString(v, "phone"),
									email: readString(v, "email"),
									snils: readString(v, "snils"),
									specialties: [specialty],
									isActive: readBoolean(v, "isActive") ?? true,
								})
								.where(
									and(
										eq(users.id, upd.targetEntityId),
										eq(users.organizationId, input.organizationId),
									),
								);
						}
						await upsertEntityLinksBatch(
							sp,
							deltaPlan.updates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "doctor",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey,
								lastSyncedHash: upd.row.rawHash,
							})),
						);
						await markStagingLoadedPairs(
							sp,
							deltaPlan.updates.map((u) => ({
								stagingId: u.row.stagingId,
								targetEntityId: u.targetEntityId,
							})),
							"updated",
						);
						outcome.updated += deltaPlan.updates.length;
					},
					async (sp, row) => {
						const upd = deltaPlan.updates.find((u) => u.row.stagingId === row.stagingId);
						if (!upd) return;
						const v = upd.row.transformed.values;
						await sp
							.update(users)
							.set({
								fullName: readString(v, "fullName") ?? undefined,
								phone: readString(v, "phone"),
								email: readString(v, "email"),
								snils: readString(v, "snils"),
							})
							.where(
								and(
									eq(users.id, upd.targetEntityId),
									eq(users.organizationId, input.organizationId),
								),
							);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: row.stagingId, targetEntityId: upd.targetEntityId }],
							"updated",
						);
						outcome.updated += 1;
					},
				);
			}
		});

		processed += batch.length;
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
