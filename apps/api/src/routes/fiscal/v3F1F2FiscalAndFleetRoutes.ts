import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	branchOfflineLeaseRefreshRequestSchema,
	branchOfflineLeaseRevokeRequestSchema,
	branchOfflineLeaseSettleRequestSchema,
	ffd12VatRateSchema,
	type Ffd12VatRate,
	fleetUpgradeEventInputSchema,
	issueCorrectionReceiptRequestSchema,
	mixedReceiptPreviewRequestSchema,
	probeFnRequestSchema,
	refundByItemsPreviewRequestSchema,
	resourceLeaseReleaseSchema,
	resourceLeaseRequestSchema,
	upsertClinicTaxProfileSchema,
} from "@dental/shared";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../security/cashboxAccessGuard.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	branchDepositEscrowReserves,
	branchOfflineLeases,
	clinicTaxProfiles,
	fiscalSagaAttempts,
	fleetUpgradeEvents,
} from "../../db/schema/v3F1F2FiscalAndFleet.js";
import {
	HybridBranchLeaseError,
	refreshBranchOfflineLeaseInTx,
	revokeBranchOfflineLeaseInTx,
	settleBranchOfflineLeaseInTx,
} from "../../services/fiscal/hybridBranchLeaseService.js";
import {
	issueCorrectionReceiptForSaga,
	probeUnknownFiscalSaga,
	type FiscalSagaTransport,
} from "../../services/fiscal/paymentFiscalSagaService.js";
import { globalResourceArbitrator } from "../../services/fiscal/resourceGovernorService.js";
import {
	previewMixedReceiptInTx,
	previewRefundByItemsInTx,
	upsertClinicTaxProfileInTx,
} from "../../services/fiscal/taxProfileResolver.js";
import {
	dispatchAtolSyncTask,
	formatAtolJsonTask,
	getDefaultKktConfig,
	probeAtolRequestUuid,
} from "../../services/hardware/kktModules/kktProtocolFraming.js";
import { probeShtrikhFnLastDocument } from "../../services/hardware/kktModules/kktStatusChecker.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";
import { createApiLogger } from "../../observability/logger.js";
import { toNullableBigIntKopecks } from "../../lib/moneyBigint.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

const logger = createApiLogger("v3F1F2FiscalAndFleetRoutes");

type FiscalTaxationSystem = "osn" | "usn_income" | "usn_income_expense" | "esxn" | "psn";

function isFiscalTaxationSystem(value: unknown): value is FiscalTaxationSystem {
	return (
		value === "osn" ||
		value === "usn_income" ||
		value === "usn_income_expense" ||
		value === "esxn" ||
		value === "psn"
	);
}

const sagaIdParamsSchema = z.object({
	sagaId: z.string().uuid(),
}).strict();

const leaseQuerySchema = z.object({
	clinicId: z.string().uuid().optional(),
	deviceId: z.string().min(1).max(128).optional(),
}).strict();

const fleetEventsQuerySchema = z.object({
	deviceId: z.string().min(1).max(128).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();

function resolveSnapshotVatRate(snap: Record<string, unknown>): Ffd12VatRate | null {
	const direct = ffd12VatRateSchema.safeParse(snap.vatRate);
	if (direct.success) return direct.data;
	if (Array.isArray(snap.items) && snap.items.length > 0 && isPlainRecord(snap.items[0])) {
		const firstVat = ffd12VatRateSchema.safeParse(snap.items[0].vatRate);
		if (firstVat.success) return firstVat.data;
	}
	return null;
}

export function createDefaultLanFiscalSagaTransport(): FiscalSagaTransport {
	return {
		async sendReceipt({ externalRequestId, operationType, totalKopecks, payload, signal }) {
			if (signal.aborted) {
				logger.warn(
					{ externalRequestId, operationType },
					"Fiscal saga receipt dispatch aborted before send",
				);
				return {
					status: "unknown_timeout",
					errorCode: "KKT_ABORT_TIMEOUT",
					errorMessage:
						"Отправка чека прервана до связи с кассой. Оплата сохранена — проверьте связь с кассой и повторите отправку.",
				};
			}
			const cfg = getDefaultKktConfig();
			if (cfg.model === "emulator" || cfg.model === "shtrikh_m_tcp") {
				logger.warn(
					{ externalRequestId, operationType, kktModel: cfg.model },
					cfg.model === "emulator"
						? "Live KKT adapter not configured (KKT_MODEL=emulator); enqueue or configure ATOL LAN"
						: "Shtrikh-M direct correction receipts must be spooled via fiscalReceiptQueue",
				);
				return {
					status: "rejected_pre_fiscal",
					errorCode:
						cfg.model === "emulator"
							? "NO_LIVE_KKT_CONFIGURED"
							: "SHTRIKH_DIRECT_CORRECTION_REQUIRES_QUEUE",
					errorMessage:
						cfg.model === "emulator"
							? "Касса не подключена к рабочему режиму — чек не отправлен. Оплата сохранена, подключите аппарат или поставьте чек в очередь печати."
							: "Эта касса не принимает прямой чек коррекции — оплата сохранена. Поставьте чек в общую очередь печати.",
				};
			}
			const isReturn =
				operationType === "sell_return" ||
				operationType === "sell_return_correction";
			const isCorrection =
				operationType === "sell_correction" ||
				operationType === "sell_return_correction";

			// S04 P1-2 / S55: fiscal attributes must come from the ORIGINAL receipt
			// snapshot — never synthetic defaults (zero-UUID patient, usn_income
			// constant, whole total on sbp tender). Honest reject when unknown.
			if (
				isCorrection &&
				payload.baseReceiptSnapshot !== undefined &&
				payload.baseReceiptSnapshot !== null &&
				!isPlainRecord(payload.baseReceiptSnapshot)
			) {
				return {
					status: "rejected_pre_fiscal",
					errorCode: "CORRECTION_SNAPSHOT_INVALID",
					errorMessage: "Снимок исходного чека имеет некорректный формат — коррекционный чек не выпущен.",
				};
			}
			const snap =
				isCorrection && isPlainRecord(payload.baseReceiptSnapshot)
					? payload.baseReceiptSnapshot
					: payload;
			const snapTaxation = snap.taxationSystem;
			if (!isFiscalTaxationSystem(snapTaxation)) {
				return {
					status: "rejected_pre_fiscal",
					errorCode: "CORRECTION_TAXATION_UNKNOWN",
					errorMessage: "Система налогообложения исходного чека недоступна — коррекционный чек не выпущен (синтетика запрещена).",
				};
			}
			const snapPatientId = snap.patientId;
			if (typeof snapPatientId !== "string" || !isValidUuid(snapPatientId)) {
				return {
					status: "rejected_pre_fiscal",
					errorCode: "CORRECTION_PATIENT_UNKNOWN",
					errorMessage: "Пациент исходного чека недоступен — коррекционный чек не выпущен (zero-UUID синтетика запрещена).",
				};
			}
			const snapNum = (key: string): number => {
				const value = snap[key];
				return typeof value === "number" && Number.isFinite(value) ? value : 0;
			};
			const cashKop = snapNum("cashKopecks");
			const electronicKop = snapNum("electronicCardKopecks");
			const sbpKop = snapNum("sbpKopecks");
			if (cashKop + electronicKop + sbpKop !== totalKopecks) {
				return {
					status: "rejected_pre_fiscal",
					errorCode: "CORRECTION_TENDER_UNKNOWN",
					errorMessage: "Разбивка способа оплаты исходного чека не сходится с суммой — коррекционный чек не выпущен.",
				};
			}
			const snapVatRate = resolveSnapshotVatRate(snap);
			if (!snapVatRate) {
				return {
					status: "rejected_pre_fiscal",
					errorCode: "CORRECTION_VAT_UNKNOWN",
					errorMessage: "Ставка НДС исходного чека недоступна — коррекционный чек не выпущен (синтетика vat_none запрещена).",
				};
			}

			const snapCashierName =
				typeof snap.cashierFullName === "string" && snap.cashierFullName.trim().length > 0
					? snap.cashierFullName.trim()
					: typeof payload.cashierFullName === "string" && payload.cashierFullName.trim().length > 0
						? payload.cashierFullName.trim()
						: "";
			const receipt = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: snapPatientId,
				operationType: isReturn ? "income_return" : "income",
				taxationSystem: snapTaxation,
				cashierFullName: snapCashierName,
				totalKopecks,
				cashKopecks: cashKop,
				electronicCardKopecks: electronicKop,
				sbpKopecks: sbpKop,
				isCorrection,
				additionalAttribute1192:
					typeof payload.tag1192_additionalAttribute === "string"
						? payload.tag1192_additionalAttribute
						: undefined,
				items: [
					{
						name: "Коррекция расчёта",
						priceKopecks: totalKopecks,
						quantity: 1,
						amountKopecks: totalKopecks,
						subject: "service",
						method: "full_payment",
						vatRate: snapVatRate,
						measure: "piece",
					},
				],
			});
			const outcome = await dispatchAtolSyncTask(
				cfg,
				formatAtolJsonTask(receipt),
				"fiscal-saga-transport",
				15_000,
				{ externalRequestId, checkExistingBeforePost: true, signal },
			);
			if (outcome.ok) {
				const fnNumber =
					typeof outcome.firstResult.fnNumber === "string"
						? outcome.firstResult.fnNumber
						: undefined;
				const fdNumber =
					typeof outcome.firstResult.fiscalDocumentNumber === "number"
						? outcome.firstResult.fiscalDocumentNumber
						: undefined;
				const fpd =
					typeof outcome.firstResult.fiscalDocumentSign === "string"
						? outcome.firstResult.fiscalDocumentSign
						: undefined;
				return {
					status: "confirmed",
					fnNumber,
					fdNumber,
					fpd,
					fiscalSign: fpd,
				};
			}
			return {
				status: "unknown_timeout",
				errorCode: outcome.errorCode,
				errorMessage: outcome.errorMessage,
			};
		},

		async probeUnknownReceipt({
			externalRequestId,
			lastKnownFdBeforeSend,
			receiptTotalKopecks,
			signal,
		}) {
			const cfg = getDefaultKktConfig();
			if (cfg.model === "atol_web_server" || cfg.model === "atol_json_tcp") {
				const probed = await probeAtolRequestUuid(cfg, externalRequestId, signal);
				if (probed.status === "confirmed" && probed.firstResult) {
					return {
						outcome: "confirmed",
						matchedBy: "atol_uuid_get",
						fnNumber:
							typeof probed.firstResult.fnNumber === "string"
								? probed.firstResult.fnNumber
								: undefined,
						fdNumber:
							typeof probed.firstResult.fiscalDocumentNumber === "number"
								? probed.firstResult.fiscalDocumentNumber
								: undefined,
						fpd:
							typeof probed.firstResult.fiscalDocumentSign === "string"
								? probed.firstResult.fiscalDocumentSign
								: undefined,
					};
				}
				if (probed.status === "not_found_404") {
					logger.warn(
						{ externalRequestId, kktModel: cfg.model, probeStatus: probed.status },
						"ATOL request UUID returned 404",
					);
					return {
						outcome: "not_written_safe_to_retry",
						errorMessage:
							"Чек не найден на кассе — операция не подтверждена, можно безопасно повторить отправку.",
					};
				}
				logger.warn(
					{ externalRequestId, kktModel: cfg.model, probeStatus: probed.status },
					"ATOL probe returned ambiguous status",
				);
				return {
					outcome: "still_pending_ambiguous",
					errorMessage:
						"Касса ещё не подтвердила статус чека — оплата сохранена. Подождите несколько секунд и повторите проверку.",
				};
			}

			if (cfg.model === "shtrikh_m_tcp") {
				const fnProbe = await probeShtrikhFnLastDocument(cfg);
				if (
					fnProbe.ok &&
					fnProbe.lastFdNumber !== null &&
					(lastKnownFdBeforeSend === null ||
						fnProbe.lastFdNumber > lastKnownFdBeforeSend) &&
					fnProbe.totalKopecks === receiptTotalKopecks
				) {
					return {
						outcome: "confirmed",
						matchedBy: "fn_archive_0xff0a",
						fdNumber: fnProbe.lastFdNumber,
						fpd: fnProbe.fiscalSign ?? undefined,
						fiscalSign: fnProbe.fiscalSign ?? undefined,
					};
				}
				if (
					fnProbe.ok &&
					fnProbe.lastFdNumber !== null &&
					lastKnownFdBeforeSend !== null &&
					fnProbe.lastFdNumber <= lastKnownFdBeforeSend
				) {
					logger.warn(
						{
							externalRequestId,
							kktModel: cfg.model,
							lastKnownFdBeforeSend,
							lastFdNumber: fnProbe.lastFdNumber,
						},
						"FN archive shows no new fiscal document after send",
					);
					return {
						outcome: "not_written_safe_to_retry",
						errorMessage:
							"Новый чек в фискальном накопителе не обнаружен — оплата сохранена, можно безопасно повторить отправку.",
					};
				}
			}

			logger.warn(
				{ externalRequestId, kktModel: cfg.model },
				"Live KKT probe did not match definitively",
			);
			return {
				outcome: "still_pending_ambiguous",
				errorMessage:
					"Касса не дала однозначного ответа — оплата сохранена. Проверьте связь с аппаратом и повторите проверку.",
			};
		},
	};
}

export function registerV3F1F2FiscalAndFleetRoutes(app: FastifyInstance): void {
	const defaultTransport = createDefaultLanFiscalSagaTransport();

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fiscal/tax-profiles",
		permission: CASHBOX_READ_PERMISSION,
		handler: async ({ tx, organizationId }) => {
			const profiles = await tx
				.select()
				.from(clinicTaxProfiles)
				.where(eq(clinicTaxProfiles.organizationId, organizationId))
				.orderBy(desc(clinicTaxProfiles.effectiveFrom), desc(clinicTaxProfiles.createdAt))
				.limit(50);
			return { ok: true, profiles };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/fiscal/tax-profiles",
		permission: "settings.write",
		bodySchema: upsertClinicTaxProfileSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof RangeError) {
				await reply.status(422).send({
					ok: false,
					error: "INVALID_TAX_PROFILE_WINDOW",
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, body }) => {
			const profile = await upsertClinicTaxProfileInTx(tx, organizationId, {
				clinicId: body.clinicId ?? null,
				taxSystem: body.taxSystem,
				usnVatRegime: body.usnVatRegime,
				medicalVatExempt: body.medicalVatExempt,
				retailDefaultVatRate: body.retailDefaultVatRate,
				effectiveFrom: body.effectiveFrom,
				effectiveTo: body.effectiveTo ?? null,
			});
			return { ok: true, profile };
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/cashbox/mixed-receipt/preview",
		permission: CASHBOX_READ_PERMISSION,
		bodySchema: mixedReceiptPreviewRequestSchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				const preview = await previewMixedReceiptInTx(tx, organizationId, body);
				return { ok: true, ...preview };
			} catch (err: unknown) {
				if (err instanceof RangeError) {
					return reply.status(422).send({
						ok: false,
						error: "MIXED_RECEIPT_ALLOCATION_ERROR",
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/cashbox/refunds/preview-by-items",
		permission: CASHBOX_READ_PERMISSION,
		bodySchema: refundByItemsPreviewRequestSchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				const preview = await previewRefundByItemsInTx(tx, organizationId, body);
				return { ok: true, ...preview };
			} catch (err: unknown) {
				if (err instanceof RangeError) {
					return reply.status(422).send({
						ok: false,
						error: "REFUND_ALLOCATION_ERROR",
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fiscal/sagas",
		permission: CASHBOX_READ_PERMISSION,
		handler: async ({ tx, organizationId }) => {
			const sagas = await tx
				.select()
				.from(fiscalSagaAttempts)
				.where(eq(fiscalSagaAttempts.organizationId, organizationId))
				.orderBy(desc(fiscalSagaAttempts.updatedAt))
				.limit(50);
			return { ok: true, sagas };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/sagas/:sagaId/probe-fn",
		permission: CASHBOX_WRITE_PERMISSION,
		paramsSchema: sagaIdParamsSchema,
		bodySchema: probeFnRequestSchema.default({}),
		handler: async ({ organizationId, params, body, runReadTx, runWriteTx, reply }) => {
			try {
				const attempt = await probeUnknownFiscalSaga({
					organizationId,
					sagaAttemptId: params.sagaId,
					runReadTx,
					runWriteTx,
					request: body,
					transport: defaultTransport,
				});
				return reply.status(200).send({ ok: true, attempt });
			} catch (err: unknown) {
				if (err instanceof RangeError) {
					return reply.status(404).send({
						ok: false,
						error: "FISCAL_SAGA_NOT_FOUND",
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/sagas/:sagaId/issue-correction",
		permission: CASHBOX_WRITE_PERMISSION,
		paramsSchema: sagaIdParamsSchema,
		bodySchema: issueCorrectionReceiptRequestSchema.default({
			correctionBasis: "self_detected",
		}),
		handler: async ({ organizationId, params, body, runReadTx, runWriteTx, reply }) => {
			try {
				const attempt = await issueCorrectionReceiptForSaga({
					organizationId,
					sagaAttemptId: params.sagaId,
					runReadTx,
					runWriteTx,
					request: body,
					transport: defaultTransport,
				});
				return reply.status(200).send({ ok: true, attempt });
			} catch (err: unknown) {
				if (err instanceof RangeError) {
					const isConfirmedConflict = err.message.startsWith(
						"FISCAL_SAGA_ALREADY_CONFIRMED",
					);
					return reply.status(isConfirmedConflict ? 409 : 404).send({
						ok: false,
						error: isConfirmedConflict
							? "FISCAL_SAGA_ALREADY_CONFIRMED"
							: "FISCAL_SAGA_NOT_FOUND",
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/branch-lease/active",
		permission: CASHBOX_READ_PERMISSION,
		querySchema: leaseQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const filters = [
				eq(branchOfflineLeases.organizationId, organizationId),
				eq(branchOfflineLeases.status, "active"),
			];
			if (query.clinicId) {
				filters.push(eq(branchOfflineLeases.clinicId, query.clinicId));
			}
			if (query.deviceId) {
				filters.push(eq(branchOfflineLeases.deviceId, query.deviceId));
			}
			const leases = await tx
				.select()
				.from(branchOfflineLeases)
				.where(and(...filters))
				.orderBy(desc(branchOfflineLeases.issuedAt))
				.limit(20);

			const reserves = await tx
				.select()
				.from(branchDepositEscrowReserves)
				.where(eq(branchDepositEscrowReserves.organizationId, organizationId))
				.limit(200);

			return { ok: true, leases, reserves };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/branch-lease/refresh",
		permission: CASHBOX_WRITE_PERMISSION,
		bodySchema: branchOfflineLeaseRefreshRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof HybridBranchLeaseError) {
				await reply.status(err.statusCode).send({
					ok: false,
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, body }) => {
			const result = await refreshBranchOfflineLeaseInTx(tx, organizationId, body);
			return { ok: true, ...result };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/branch-lease/settle",
		permission: CASHBOX_WRITE_PERMISSION,
		bodySchema: branchOfflineLeaseSettleRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof HybridBranchLeaseError) {
				await reply.status(err.statusCode).send({
					ok: false,
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, body }) => {
			const result = await settleBranchOfflineLeaseInTx(tx, organizationId, body);
			return { ok: true, ...result };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/branch-lease/revoke",
		permission: CASHBOX_WRITE_PERMISSION,
		bodySchema: branchOfflineLeaseRevokeRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof HybridBranchLeaseError) {
				await reply.status(err.statusCode).send({
					ok: false,
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, body }) => {
			const result = await revokeBranchOfflineLeaseInTx(tx, organizationId, body);
			return { ok: true, ...result };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/fleet/upgrade-events",
		permission: "settings.write",
		bodySchema: fleetUpgradeEventInputSchema,
		handler: async ({ tx, organizationId, body }) => {
			const inserted = await tx
				.insert(fleetUpgradeEvents)
				.values({
					organizationId,
					clinicId: body.clinicId ?? null,
					nodeId: body.nodeId ?? null,
					deviceId: body.deviceId,
					targetVersion: body.targetVersion,
					previousVersion: body.previousVersion ?? null,
					targetSlot: body.targetSlot,
					stage: body.stage,
					migrationHead: body.migrationHead ?? null,
					freeDiskBytes: toNullableBigIntKopecks(body.freeDiskBytes),
					pgdataSizeBytes: toNullableBigIntKopecks(body.pgdataSizeBytes),
					backupPath: body.backupPath ?? null,
					rollbackReason: body.rollbackReason ?? null,
					details: body.details ?? {},
				})
				.returning();
			return { ok: true, event: inserted[0] ?? null };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fleet/upgrade-events",
		permission: "settings.read",
		querySchema: fleetEventsQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const filters = [eq(fleetUpgradeEvents.organizationId, organizationId)];
			if (query.deviceId) {
				filters.push(eq(fleetUpgradeEvents.deviceId, query.deviceId));
			}
			const events = await tx
				.select()
				.from(fleetUpgradeEvents)
				.where(and(...filters))
				.orderBy(desc(fleetUpgradeEvents.createdAt))
				.limit(query.limit);
			return { ok: true, events };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/system/resource-governor",
		permission: "settings.read",
		handler: async ({ organizationId }) => {
			return {
				ok: true,
				snapshot: globalResourceArbitrator.getSnapshot(Date.now(), organizationId),
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/system/resource-governor/acquire",
		permission: "settings.write",
		idempotency: "optional_header",
		bodySchema: resourceLeaseRequestSchema,
		handler: async ({ organizationId, body }) => {
			const decision = globalResourceArbitrator.acquireLease(body, {
				organizationId,
			});
			return {
				ok: decision.granted,
				decision,
				snapshot: globalResourceArbitrator.getSnapshot(Date.now(), organizationId),
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/system/resource-governor/release",
		permission: "settings.write",
		idempotency: "optional_header",
		bodySchema: resourceLeaseReleaseSchema,
		handler: async ({ organizationId, body }) => {
			const released = globalResourceArbitrator.releaseLease(body.leaseId, organizationId);
			return {
				ok: true,
				released,
				snapshot: globalResourceArbitrator.getSnapshot(Date.now(), organizationId),
			};
		},
	});
}
