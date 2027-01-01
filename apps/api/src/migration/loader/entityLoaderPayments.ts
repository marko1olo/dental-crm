/**
 * Топологический загрузчик [100] Платежей, возвратов (`status = "refunded"` через `buildCanonicalRefundPaymentAmounts`),
 * начальных авансов (`advance_deposit_taggings`) и начальных долгов (`patient_invoices` unpaid).
 * Строго `*Kopecks BIGINT` (0 `*_rub`), `clientMutationId = "mig:<runId>:<sourceKey>:<rowId>"`.
 * Layer 2: Payments & Opening Balances Entity Loader (`<= 250` batch + `sp` savepoints).
 */

import {
	buildCanonicalRefundPaymentAmounts,
	type MigrationSyncMode,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	auditEvents,
	migrationStagingRecords,
	patientInvoices,
	payments,
} from "../../db/schema.js";
import {
	evaluateThreeWayDeltaPlan,
	recordDeltaConflicts,
} from "../deltaCutover.js";
import { storedDateTimeToUtc } from "../valueNormalize.js";
import {
	commitHeartbeatOutsideTx,
	executeOptimisticBatch,
	markStagingBatchStatus,
	markStagingLoadedPairs,
	prefixedLinkKey,
	upsertEntityLinksBatch,
} from "./batchPipeline.js";
import { PAYMENT_DEFAULT_MINUTES } from "./constants.js";
import { MigrationLinkResolver } from "./linkResolver.js";
import { migrationTimeZone, transferredMoment } from "./timezonePolicy.js";
import type { DbTransaction, LoadOutcome, MigrationTimeZone, StagedRow } from "./types.js";
import {
	chunkRows,
	groupBatches,
	parseKopecksField,
	readNumber,
	readString,
	readBoolean,
	recordRowIssue,
} from "./valueAccessors.js";

function parseExplicitFiscalizedFlag(
	values: Record<string, unknown>,
): boolean | null {
	const boolVal = readBoolean(
		values,
		"legacyAdvanceAlreadyFiscalized",
		"alreadyFiscalized",
	);
	if (boolVal !== null) return boolVal;
	const strVal = readString(
		values,
		"legacyAdvanceAlreadyFiscalized",
		"alreadyFiscalized",
	);
	if (!strVal) return null;
	const lower = strVal.toLowerCase();
	if (/^(false|0|no|нет)$/.test(lower) || lower.includes("не фискал") || lower.includes("unfiscalized")) {
		return false;
	}
	if (/^(true|1|yes|да)$/.test(lower) || lower.includes("фискал") || lower.includes("1215")) {
		return true;
	}
	return null;
}

type PaymentMethod = NonNullable<typeof payments.$inferInsert.method>;

const VALID_METHOD_MAP = new Map<string, PaymentMethod>(
	(
		[
			"cash",
			"card",
			"bank_transfer",
			"online",
			"insurance",
			"family_wallet",
			"split",
			"certificate",
			"other",
		] satisfies PaymentMethod[]
	).map((method) => [method, method]),
);

function normalizePaymentMethod(raw: string | null): PaymentMethod {
	if (!raw || !raw.trim()) return "other";
	const lower = raw.trim().toLowerCase();
	const exact = VALID_METHOD_MAP.get(lower);
	if (exact !== undefined) {
		return exact;
	}
	if (/налич|cash/.test(lower)) return "cash";
	if (/карт|эквайр|card|pos/.test(lower)) return "card";
	if (/безнал|расчетн|р\/с|банк|перевод|сбп|bank|sbp/.test(lower)) {
		return "bank_transfer";
	}
	if (/онлайн|сайт|online/.test(lower)) return "online";
	if (/страх|дмс|insur/.test(lower)) return "insurance";
	if (/сем|кошел|family/.test(lower)) return "family_wallet";
	if (/сертиф|cert/.test(lower)) return "certificate";
	if (/сплит|смеш|split/.test(lower)) return "split";
	return "other";
}

function linkKeyOf(row: StagedRow): string {
	const ext = readString(row.transformed.values, "externalId");
	if (ext) return `id:${ext}`;
	if (row.naturalKey?.trim()) return row.naturalKey.trim();
	return `row:${row.sourceTable}:${row.sourceRowNumber}`;
}

/** [100] Загрузчик платежей, возвратов и начальных сальдо (авансы/долги). */
export async function loadPayments(input: {
	runId: string;
	organizationId: string;
	sourceSystem: string;
	sourceName: string;
	rows: StagedRow[];
	dryRun: boolean;
	syncMode?: MigrationSyncMode | undefined;
	resolver?: MigrationLinkResolver | undefined;
	onHeartbeat?: ((processedInPhase: number) => Promise<void>) | undefined;
	timeZone?: MigrationTimeZone | undefined;
	skipBatchAudit?: boolean | undefined;
	skipPaymentLinkCache?: boolean | undefined;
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
	const { readingZone: timeZone } =
		input.timeZone ?? (await migrationTimeZone(input.organizationId, "платёж"));

	const loadable = input.rows.filter(
		(row) => !row.issues.some((issue) => issue.blocking),
	);

	type OperationKind = "payment" | "refund" | "opening_advance" | "opening_debt";

	interface PreparedPayment {
		row: StagedRow;
		sourceEntityId: string;
		patientId: string;
		patientName: string;
		visitId: string | null;
		invoiceId: string | null;
		kind: OperationKind;
		absKopecks: number;
		method: PaymentMethod;
		paidAt: Date;
		clientMutationId: string;
		note: string;
		legacyAdvanceAlreadyFiscalized: boolean;
		legacyFiscalDocNumber: string | null;
		legacyFiscalReceiptDate: Date | null;
	}

	const prepared: PreparedPayment[] = [];
	const invalidIds: string[] = [];

	for (const row of loadable) {
		const v = row.transformed.values;
		const patientRef = readString(v, "patientRef");
		const patientMatch = resolver.resolvePatient({
			ref: patientRef,
			phone: readString(v, "patientPhone"),
			fullName: readString(v, "patientFullName"),
			birthDate: readString(v, "patientBirthDate"),
		});
		if (!patientMatch) {
			recordRowIssue(outcome, row, {
				reason: "broken_reference",
				blocking: true,
				fieldPath: "patientRef",
				message: patientRef
					? `Платёж ссылается на пациента «${patientRef}», которого нет среди перенесённых. Деньги нельзя записать на неизвестного плательщика.`
					: "В строке платежа нет ссылки на пациента.",
				suggestedFix:
					"Перенесите таблицу пациентов, затем повторите загрузку платежей.",
			});
			invalidIds.push(row.stagingId);
			continue;
		}

		const signedKop =
			readNumber(v, "signedAmountKopecks") ??
			parseKopecksField(v, "amountKopecks", "amountRub");
		if (signedKop === null) {
			recordRowIssue(outcome, row, {
				reason: "unparsable_value",
				blocking: true,
				fieldPath: "amountKopecks",
				message: `Строка ${row.sourceRowNumber}: некорректная или пустая сумма платежа.`,
				suggestedFix: "Укажите числовую сумму платежа.",
			});
			invalidIds.push(row.stagingId);
			continue;
		}

		const absKopecks = Math.round(Math.abs(signedKop));
		const rawKind = readString(v, "paymentKind");
		const rawStatus = readString(v, "status");
		const isOpeningAdvance =
			rawKind === "opening_advance" || rawKind === "advance_writeoff";
		const isOpeningDebt = rawKind === "opening_debt" || rawKind === "debt";
		const isRefund =
			!isOpeningAdvance &&
			!isOpeningDebt &&
			(signedKop < 0 || rawKind === "refund" || rawStatus === "refunded");

		const kind: OperationKind = isOpeningDebt
			? "opening_debt"
			: isOpeningAdvance
				? "opening_advance"
				: isRefund
					? "refund"
					: "payment";

		const paidAtRaw = readString(v, "paidAt");
		const parsedPaidAt = paidAtRaw
			? storedDateTimeToUtc(paidAtRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
			: null;
		const paidMoment = transferredMoment(parsedPaidAt);
		if (!paidMoment.known) {
			recordRowIssue(outcome, row, {
				reason: "unparsable_value",
				blocking: true,
				fieldPath: "paidAt",
				message:
					"В строке платежа нет даты оплаты либо она не распознана. Подставлять дату импорта нельзя: платёж уехал бы в неверный кассовый отчёт.",
				suggestedFix:
					"Заполните дату платежа в источнике или сопоставьте правильную колонку.",
			});
			invalidIds.push(row.stagingId);
			continue;
		}

		const sourceEntityId = linkKeyOf(row);
		const visitId = resolver.resolveVisitId({
			ref: readString(v, "visitRef"),
		});
		const invoiceId = resolver.resolveInvoiceId({
			ref: readString(v, "invoiceRef"),
			patientId: patientMatch.id,
			visitId,
		});
		const clientMutationId = `mig:${input.runId}:${input.sourceSystem}:${row.sourceTable}:${row.sourceRowNumber}:${sourceEntityId}`;
		const rawNote = readString(v, "note");
		const baseNote =
			kind === "opening_advance"
				? `Начальный аванс при миграции из «${input.sourceName}».`
				: kind === "opening_debt"
					? `Начальный долг при миграции из «${input.sourceName}».`
					: kind === "refund"
						? `Возврат перенесён из «${input.sourceName}».`
						: `Перенесено из «${input.sourceName}».`;

		const legacyFiscalDocNumber =
			readString(v, "legacyFiscalDocNumber") ?? readString(v, "fiscalDocNumber") ?? null;
		const explicitFiscalizedFlag = parseExplicitFiscalizedFlag(v);
		const legacyAdvanceAlreadyFiscalized =
			kind === "opening_advance"
				? explicitFiscalizedFlag === true ||
					(explicitFiscalizedFlag === null && Boolean(legacyFiscalDocNumber))
				: false;
		const legacyFiscalReceiptDateRaw =
			readString(v, "legacyFiscalReceiptDate") ?? readString(v, "fiscalReceiptDate");
		const parsedLegacyReceiptDate = legacyFiscalReceiptDateRaw
			? storedDateTimeToUtc(legacyFiscalReceiptDateRaw, timeZone, PAYMENT_DEFAULT_MINUTES)
			: null;
		const legacyReceiptMoment = parsedLegacyReceiptDate
			? transferredMoment(parsedLegacyReceiptDate)
			: null;

		prepared.push({
			row,
			sourceEntityId,
			patientId: patientMatch.id,
			patientName:
				readString(v, "patientFullName") ?? patientRef ?? "",
			visitId,
			invoiceId,
			kind,
			absKopecks,
			method: normalizePaymentMethod(readString(v, "method")),
			paidAt: paidMoment.at,
			clientMutationId,
			note: rawNote ? `${rawNote} | ${baseNote}` : baseNote,
			legacyAdvanceAlreadyFiscalized,
			legacyFiscalDocNumber,
			legacyFiscalReceiptDate:
				legacyReceiptMoment && legacyReceiptMoment.known
					? legacyReceiptMoment.at
					: null,
		});
	}

	if (invalidIds.length > 0 && !input.dryRun) {
		if (input.existingTx) {
			await markStagingBatchStatus(input.existingTx, invalidIds, "quarantined");
		} else {
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				await markStagingBatchStatus(tx, invalidIds, "quarantined");
			});
		}
	}

	let processed = 0;
	for (const batchGroup of groupBatches(chunkRows(prepared), 10)) {
		const runPaymentGroup = async (tx: TenantDb) => {
			let groupBulkCreated = 0;
			let groupFirstCreatedId: string | null = null;
			let groupFirstRowNumber = 0;
			let groupLastRowNumber = 0;
			for (const batch of batchGroup) {
				const byStaging = new Map(batch.map((item) => [item.row.stagingId, item]));
				const paymentOrAdvanceItems = batch.filter(
					(item) => item.kind !== "opening_debt",
				);
				const debtItems = batch.filter((item) => item.kind === "opening_debt");

				const deltaPlan = await evaluateThreeWayDeltaPlan({
					organizationId: input.organizationId,
					sourceSystem: input.sourceSystem,
					entityKind: "payment",
					targetTable: "payments",
					items: paymentOrAdvanceItems.map((p) => ({
						row: p.row,
						sourceEntityId: p.sourceEntityId,
					})),
					existingTx: tx,
					skipDbLookupIfNoLinksIn:
						input.syncMode === "delta_cutover" ? undefined : resolver,
				});

				const debtDeltaPlan = await evaluateThreeWayDeltaPlan({
					organizationId: input.organizationId,
					sourceSystem: input.sourceSystem,
					entityKind: "unknown",
					targetTable: "patient_invoices",
					items: debtItems.map((p) => ({
						row: p.row,
						sourceEntityId: prefixedLinkKey("invoice", `debt:${p.sourceEntityId}`),
					})),
					existingTx: tx,
					skipDbLookupIfNoLinksIn:
						input.syncMode === "delta_cutover" ? undefined : resolver,
				});

				const allSkipped = [...deltaPlan.skipped, ...debtDeltaPlan.skipped];
				if (allSkipped.length > 0) {
					outcome.duplicates += allSkipped.length;
					if (!input.dryRun) {
						await markStagingLoadedPairs(
							tx,
							allSkipped.map((skip) => ({
								stagingId: skip.row.stagingId,
								targetEntityId: skip.targetEntityId,
							})),
							"duplicate",
						);
					}
				}

				const allConflicts = [...deltaPlan.conflicts, ...debtDeltaPlan.conflicts];
				if (allConflicts.length > 0) {
					for (const c of allConflicts) {
						recordRowIssue(outcome, c.row, {
							reason: "duplicate_conflict",
							blocking: true,
							fieldPath: "delta_conflict",
							message: `[delta_conflict] Финансовая операция изменена и в источнике, и в DENTE.`,
							suggestedFix: "Разрешите дельта-конфликт вручную.",
						});
					}
					if (!input.dryRun) {
						await recordDeltaConflicts(tx, {
							runId: input.runId,
							organizationId: input.organizationId,
							entityKind: "payment",
							conflicts: allConflicts,
						});
					}
				}

				if (input.dryRun) {
					outcome.created +=
						deltaPlan.inserts.length + debtDeltaPlan.inserts.length;
					outcome.updated +=
						deltaPlan.updates.length + debtDeltaPlan.updates.length;
					processed += batch.length;
					continue;
				}

		const buildPaymentInsert = (
			item: PreparedPayment,
		): typeof payments.$inferInsert => {
			if (item.kind === "refund") {
				const refundAmounts = buildCanonicalRefundPaymentAmounts(
					item.absKopecks,
				);
				return {
					organizationId: input.organizationId,
					patientId: item.patientId,
					visitId: item.visitId,
					invoiceId: item.invoiceId,
					clientMutationId: item.clientMutationId,
					amountKopecks: refundAmounts.amountKopecks,
					method: item.method,
					status: refundAmounts.status,
					paidAt: item.paidAt,
					fiscalReceipt: {
						operationType: "income_return",
					},
					note: item.note,
				};
			}
			return {
				organizationId: input.organizationId,
				patientId: item.patientId,
				visitId: item.visitId,
				invoiceId: item.invoiceId,
				clientMutationId: item.clientMutationId,
				amountKopecks: BigInt(item.absKopecks),
				method: item.method,
				status: "paid",
				paidAt: item.paidAt,
				fiscalReceipt:
					item.kind === "opening_advance"
						? { operationType: "income" }
						: null,
				legacyAdvanceAlreadyFiscalized: item.legacyAdvanceAlreadyFiscalized,
				legacyFiscalDocNumber:
					item.kind === "opening_advance" ? item.legacyFiscalDocNumber : null,
				legacyFiscalReceiptDate:
					item.kind === "opening_advance" ? item.legacyFiscalReceiptDate : null,
				legacyAdvanceRemainingKopecks:
					item.kind === "opening_advance" ? BigInt(item.absKopecks) : null,
				note: item.note,
			};
		};

		const updateSinglePayment = async (
			sp: DbTransaction,
			targetEntityId: string,
			item: PreparedPayment,
		): Promise<void> => {
			const nextValues = buildPaymentInsert(item);
			await sp
				.update(payments)
				.set({
					amountKopecks: nextValues.amountKopecks,
					method: nextValues.method,
					status: nextValues.status,
					paidAt: nextValues.paidAt,
					visitId: nextValues.visitId,
					invoiceId: nextValues.invoiceId,
					fiscalReceipt: nextValues.fiscalReceipt,
					legacyAdvanceAlreadyFiscalized: nextValues.legacyAdvanceAlreadyFiscalized,
					legacyFiscalDocNumber: nextValues.legacyFiscalDocNumber,
					legacyFiscalReceiptDate: nextValues.legacyFiscalReceiptDate,
					legacyAdvanceRemainingKopecks: nextValues.legacyAdvanceRemainingKopecks,
					note: nextValues.note,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(payments.id, targetEntityId),
						eq(payments.organizationId, input.organizationId),
					),
				);
		};

		const insertSinglePayment = async (
			sp: DbTransaction,
			item: PreparedPayment,
			localDelta: { created: number; duplicates: number },
			registerList: Array<{ id: string; externalId: string; clientMutationId: string }>,
		): Promise<void> => {
			if (item.kind === "opening_debt") {
				const [inv] = await sp
					.insert(patientInvoices)
					.values({
						organizationId: input.organizationId,
						patientId: item.patientId,
						visitId: item.visitId,
						totalPriceKopecks: BigInt(item.absKopecks),
						status: "unpaid",
						issuedAt: item.paidAt,
					})
					.returning({ id: patientInvoices.id });
				if (!inv) {
					throw new Error("Не удалось зафиксировать начальный долг пациента.");
				}
				await upsertEntityLinksBatch(sp, [
					{
						organizationId: input.organizationId,
						runId: input.runId,
						sourceSystem: input.sourceSystem,
						entityKind: "unknown",
						sourceEntityId: prefixedLinkKey(
							"invoice",
							`debt:${item.sourceEntityId}`,
						),
						targetEntityId: inv.id,
						naturalKey: item.row.naturalKey
							? prefixedLinkKey("invoice", `debt:${item.row.naturalKey}`)
							: null,
						lastSyncedHash: item.row.rawHash,
					},
				]);
				await sp
					.update(migrationStagingRecords)
					.set({
						status: "loaded",
						targetEntityId: inv.id,
						updatedAt: new Date(),
					})
					.where(eq(migrationStagingRecords.id, item.row.stagingId));
				localDelta.created += 1;
				return;
			}

			const existingId = resolver.resolvePaymentId({
				ref: item.sourceEntityId,
				clientMutationId: item.clientMutationId,
			});
			if (existingId) {
				await sp
					.update(migrationStagingRecords)
					.set({
						status: "duplicate",
						targetEntityId: existingId,
						updatedAt: new Date(),
					})
					.where(eq(migrationStagingRecords.id, item.row.stagingId));
				localDelta.duplicates += 1;
				return;
			}

			const [created] = await sp
				.insert(payments)
				.values(buildPaymentInsert(item))
				.returning({ id: payments.id });
			if (!created) {
				throw new Error("Не удалось провести платёж.");
			}

			if (item.kind === "opening_advance" && item.absKopecks > 0) {
				await sp.insert(advanceDepositTaggings).values({
					organizationId: input.organizationId,
					patientId: item.patientId,
					patientName: item.patientName,
					depositAmountKopecks: BigInt(item.absKopecks),
					taggedTargetType: "general",
					taggedTargetName: `Начальный аванс (${input.sourceName})`,
					allocationStatus: "unallocated",
				});
			}

			await upsertEntityLinksBatch(sp, [
				{
					organizationId: input.organizationId,
					runId: input.runId,
					sourceSystem: input.sourceSystem,
					entityKind: "payment",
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
				entityType: "payment",
				entityId: created.id,
				action: "payment_migrated",
				reason: `${item.kind} из «${input.sourceName}», строка ${item.row.sourceRowNumber}.`,
			});

			registerList.push({
				id: created.id,
				externalId: item.sourceEntityId,
				clientMutationId: item.clientMutationId,
			});
			localDelta.created += 1;
		};

		{
			if (deltaPlan.inserts.length > 0) {
				let pendingBatchCreated = 0;
				let pendingBatchGroupBulk = 0;
				let pendingFirstCreatedId: string | null = null;
				let pendingFirstRowNumber = 0;
				let pendingLastRowNumber = 0;
				let pendingRegisters: Array<{ id: string; externalId: string; clientMutationId: string }> = [];

				const insertBatchRes = await executeOptimisticBatch(
					tx,
					deltaPlan.inserts.map((i) => i.row),
					outcome,
					"платёж",
					async (sp, subRows) => {
						pendingBatchCreated = 0;
						pendingBatchGroupBulk = 0;
						pendingFirstCreatedId = null;
						pendingFirstRowNumber = 0;
						pendingLastRowNumber = 0;
						pendingRegisters = [];

						const items: PreparedPayment[] = [];
						for (const r of subRows) {
							const p = byStaging.get(r.stagingId);
							if (p) items.push(p);
						}
						if (items.length === 0) return;

						const inserted = await sp
							.insert(payments)
							.values(items.map(buildPaymentInsert))
							.returning({ id: payments.id });

						const advanceRows: Array<
							typeof advanceDepositTaggings.$inferInsert
						> = [];
						const linksToWrite: Parameters<typeof upsertEntityLinksBatch>[1] = [];
						const stagingPairs: Array<{ stagingId: string; targetEntityId: string }> = [];

						for (let idx = 0; idx < items.length; idx += 1) {
							const item = items[idx];
							const created = inserted[idx];
							if (!item || !created) continue;
							if (item.kind === "opening_advance" && item.absKopecks > 0) {
								advanceRows.push({
									organizationId: input.organizationId,
									patientId: item.patientId,
									patientName: item.patientName,
									depositAmountKopecks: BigInt(item.absKopecks),
									taggedTargetType: "general",
									taggedTargetName: `Начальный аванс (${input.sourceName})`,
									allocationStatus: "unallocated",
								});
							}
							if (!input.skipPaymentLinkCache) {
								pendingRegisters.push({
									id: created.id,
									externalId: item.sourceEntityId,
									clientMutationId: item.clientMutationId,
								});
							}
							linksToWrite.push({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "payment",
								sourceEntityId: item.sourceEntityId,
								targetEntityId: created.id,
								naturalKey: item.row.naturalKey,
								lastSyncedHash: item.row.rawHash,
							});
							stagingPairs.push({
								stagingId: item.row.stagingId,
								targetEntityId: created.id,
							});
						}

						if (advanceRows.length > 0) {
							await sp.insert(advanceDepositTaggings).values(advanceRows);
						}
						await upsertEntityLinksBatch(sp, linksToWrite);
						const firstInserted = inserted[0];
						const firstItem = items[0];
						const lastItem = items[items.length - 1];
						if (firstInserted && firstItem && lastItem) {
							pendingBatchGroupBulk = inserted.length;
							pendingFirstCreatedId = firstInserted.id;
							pendingFirstRowNumber = firstItem.row.sourceRowNumber;
							pendingLastRowNumber = lastItem.row.sourceRowNumber;
						}
						await markStagingLoadedPairs(sp, stagingPairs, "loaded");
						pendingBatchCreated = inserted.length;
					},
					async (sp, row) => {
						const p = byStaging.get(row.stagingId);
						if (!p) return;
						const rowDelta = { created: 0, duplicates: 0 };
						const rowRegisters: Array<{ id: string; externalId: string; clientMutationId: string }> = [];
						await insertSinglePayment(sp, p, rowDelta, rowRegisters);
						for (const reg of rowRegisters) {
							resolver.registerPayment(reg);
						}
						outcome.created += rowDelta.created;
						outcome.duplicates += rowDelta.duplicates;
					},
				);

				if (!insertBatchRes.fallbackUsed) {
					for (const reg of pendingRegisters) {
						resolver.registerPayment(reg);
					}
					if (pendingFirstCreatedId) {
						groupBulkCreated += pendingBatchGroupBulk;
						if (!groupFirstCreatedId) {
							groupFirstCreatedId = pendingFirstCreatedId;
							groupFirstRowNumber = pendingFirstRowNumber;
						}
						groupLastRowNumber = pendingLastRowNumber;
					}
					outcome.created += pendingBatchCreated;
				}
			}

			if (debtDeltaPlan.inserts.length > 0) {
				let pendingDebtDelta = { created: 0, duplicates: 0 };
				let pendingDebtRegisters: Array<{ id: string; externalId: string; clientMutationId: string }> = [];
				const debtBatchRes = await executeOptimisticBatch(
					tx,
					debtDeltaPlan.inserts.map((i) => i.row),
					outcome,
					"начальный долг",
					async (sp, subRows) => {
						pendingDebtDelta = { created: 0, duplicates: 0 };
						pendingDebtRegisters = [];
						for (const r of subRows) {
							const p = byStaging.get(r.stagingId);
							if (p) await insertSinglePayment(sp, p, pendingDebtDelta, pendingDebtRegisters);
						}
					},
					async (sp, row) => {
						const p = byStaging.get(row.stagingId);
						if (!p) return;
						const rowDelta = { created: 0, duplicates: 0 };
						const rowRegisters: Array<{ id: string; externalId: string; clientMutationId: string }> = [];
						await insertSinglePayment(sp, p, rowDelta, rowRegisters);
						for (const reg of rowRegisters) {
							resolver.registerPayment(reg);
						}
						outcome.created += rowDelta.created;
						outcome.duplicates += rowDelta.duplicates;
					},
				);
				if (!debtBatchRes.fallbackUsed) {
					for (const reg of pendingDebtRegisters) {
						resolver.registerPayment(reg);
					}
					outcome.created += pendingDebtDelta.created;
					outcome.duplicates += pendingDebtDelta.duplicates;
				}
			}

			if (deltaPlan.updates.length > 0) {
				const updatesByStaging = new Map(
					deltaPlan.updates.map((u) => [u.row.stagingId, u]),
				);
				let pendingUpdated = 0;
				const updBatchRes = await executeOptimisticBatch(
					tx,
					deltaPlan.updates.map((u) => u.row),
					outcome,
					"обновление платежа",
					async (sp, subRows) => {
						pendingUpdated = 0;
						const appliedUpdates: typeof deltaPlan.updates = [];
						for (const row of subRows) {
							const upd = updatesByStaging.get(row.stagingId);
							const p = byStaging.get(row.stagingId);
							if (!upd || !p) continue;
							await updateSinglePayment(sp, upd.targetEntityId, p);
							appliedUpdates.push(upd);
						}
						if (appliedUpdates.length === 0) return;
						await upsertEntityLinksBatch(
							sp,
							appliedUpdates.map((upd) => ({
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "payment",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey,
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
						pendingUpdated = appliedUpdates.length;
					},
					async (sp, row) => {
						const upd = updatesByStaging.get(row.stagingId);
						const p = byStaging.get(row.stagingId);
						if (!upd || !p) return;
						await updateSinglePayment(sp, upd.targetEntityId, p);
						await upsertEntityLinksBatch(sp, [
							{
								organizationId: input.organizationId,
								runId: input.runId,
								sourceSystem: input.sourceSystem,
								entityKind: "payment",
								sourceEntityId: upd.sourceEntityId,
								targetEntityId: upd.targetEntityId,
								naturalKey: upd.row.naturalKey,
								lastSyncedHash: upd.row.rawHash,
							},
						]);
						await markStagingLoadedPairs(
							sp,
							[{ stagingId: row.stagingId, targetEntityId: upd.targetEntityId }],
							"updated",
						);
						outcome.updated += 1;
					},
				);
				if (!updBatchRes.fallbackUsed) {
					outcome.updated += pendingUpdated;
				}
			}
		}

		processed += batch.length;
			}
			if (!input.skipBatchAudit && groupBulkCreated > 0 && groupFirstCreatedId) {
				await tx.insert(auditEvents).values({
					organizationId: input.organizationId,
					entityType: "payment",
					entityId: groupFirstCreatedId,
					action: "payments_batch_migrated",
					reason: `Пакетный перенос платежей из «${input.sourceName}» (${groupBulkCreated} записей, строки ${groupFirstRowNumber}..${groupLastRowNumber}). Прогон ${input.runId}.`,
				});
			}
		};
		if (input.existingTx) {
			await runPaymentGroup(input.existingTx);
		} else {
			await withTenantWriteCtx(input.organizationId, runPaymentGroup);
		}
		await commitHeartbeatOutsideTx(input.onHeartbeat, processed);
	}

	return outcome;
}
