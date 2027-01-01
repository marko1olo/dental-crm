/**
 * paymentFiscalSaga.ts — Wave W18 (DDL 0344): Two-Phase PaymentFiscalSaga + MINE-27 + Ordered FFD 1.2 TLV
 *
 * Strictly decouples PG18 transactions from slow KKT/OFD hardware & network I/O:
 * - Phase 1 (short READ WRITE TX): allocates mixed VAT lines via canonical `allocateMixedReceiptBigInt`,
 *   builds FFD 1.2 payload + ordered statutory TLV tags (1054/1055/1021/1059/1020/1031/1081/1215),
 *   checks MINE-27 (24h FN shift at >= 23h 55m), records/replays `fiscal_saga_jobs` row in `LOCAL_RESERVED`, and COMMITS.
 * - Phase 2 (STRICTLY OFF-TX): rotates FN shift when `>= 23h 55m` (if `autoRotateShift` enabled),
 *   then dispatches receipt to KKT/OFD under `AbortController` timeout (`10_000 ms`).
 * - Phase 3 (short READ WRITE TX): updates `fiscal_saga_jobs` (`FISCAL_CONFIRMED` with FD/FPD/FN,
 *   or `KKT_UNKNOWN_TIMEOUT`, or `FAILED_REVERSIBLE` / `DEAD_LETTER`) and links receipt metadata onto `payments`.
 */

import {
	allocateMixedReceiptBigInt,
	type Ffd12PaymentMethod,
	ffd12PaymentMethodSchema,
	type Ffd12QuantityMeasure,
	ffd12QuantityMeasureSchema,
	type Ffd12TaxationSystem,
	formatInClinicTz,
	type HamiltonItemInputBigInt,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type W18ExecuteFiscalSagaRequest,
	type W18SagaJobState,
	type W18SagaOperationType,
} from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { clinics, fiscalSagaJobs, payments } from "../../db/schema.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	resolveClinicTaxProfile,
	resolvePositionTaxation,
} from "../fiscal/taxProfileResolver.js";
import { LanKktDriverService } from "../hardware/lanKktDriverService.js";
import {
	assertValidFfd12TlvTags,
	buildOrderedFfd12TlvTags,
	evaluateFnShift24hMine27Guard,
	type Ffd12OrderedTlvEntry,
	type Ffd12ReceiptPayload,
	FiscalReceiptFactory,
} from "../kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../kkt/resolveCashierFullName.js";

const logger = createApiLogger("paymentFiscalSaga");
const KKT_PHASE2_TIMEOUT_MS = 10_000;
const MAX_RETRY_ATTEMPTS = 5;

export class PaymentFiscalSagaError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "PaymentFiscalSagaError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export interface KktSagaDispatchOutcome {
	readonly status: "confirmed" | "timeout" | "error";
	readonly fdNumber?: string | undefined;
	readonly fpd?: string | undefined;
	readonly fnSerial?: string | undefined;
	readonly kktRegNumber?: string | undefined;
	readonly fiscalReceiptNumber?: string | undefined;
	readonly errorMessage?: string | undefined;
}

export interface KktSagaTransportPort {
	readonly rotateShift: (params: {
		readonly clinicId: string;
		readonly kktRegNumber?: string | undefined;
		readonly cashierName?: string | undefined;
		readonly timeZone?: string | undefined;
		readonly signal: AbortSignal;
	}) => Promise<{ readonly newShiftOpenedAt: string }>;
	readonly printReceipt: (params: {
		readonly clinicId: string;
		readonly idempotencyKey: string;
		readonly operationType: W18SagaOperationType;
		readonly receiptPayload: Ffd12ReceiptPayload;
		readonly tlvTags: readonly Ffd12OrderedTlvEntry[];
		readonly timeZone?: string | undefined;
		readonly signal: AbortSignal;
	}) => Promise<KktSagaDispatchOutcome>;
}

function toJsonRecord(payload: Ffd12ReceiptPayload): Record<string, unknown> {
	return Object.fromEntries(Object.entries(payload));
}

/**
 * Default live LAN KKT transport adapter (purely off-TX).
 * Never fabricates FD/FPD: returns real hardware response or honest `error` / `timeout`.
 */
export function createDefaultKktSagaTransport(): KktSagaTransportPort {
	return {
		async rotateShift(params) {
			const baseCfg = LanKktDriverService.getDefaultConfig();
			const cfg = {
				...baseCfg,
				...(params.timeZone ? { timeZone: params.timeZone } : {}),
				signal: params.signal,
			};
			const cashierName = params.cashierName?.trim() || "";
			const closeRes = await LanKktDriverService.closeShift(
				cashierName ? { cashierName } : {},
				cfg,
			);
			if (!closeRes.success) {
				throw new Error(
					closeRes.errorMessage || "Не удалось закрыть 24-часовую смену ФН",
				);
			}
			const openRes = await LanKktDriverService.openShift(
				cashierName ? { cashierName } : {},
				cfg,
			);
			if (!openRes.success) {
				throw new Error(
					openRes.errorMessage || "Не удалось открыть новую смену ФН",
				);
			}
			return { newShiftOpenedAt: new Date().toISOString() };
		},
		async printReceipt(params) {
			const baseCfg = LanKktDriverService.getDefaultConfig();
			const cfg = {
				...baseCfg,
				externalRequestId: params.idempotencyKey,
				...(params.timeZone ? { timeZone: params.timeZone } : {}),
				signal: params.signal,
			};
			const res = await LanKktDriverService.printFiscalReceipt(
				params.receiptPayload,
				cfg,
			);
			if (res.success && res.fiscalDocumentNumber && res.fiscalSign && res.fnSerial) {
				return {
					status: "confirmed",
					fdNumber: res.fiscalDocumentNumber,
					fpd: res.fiscalSign,
					fnSerial: res.fnSerial,
					fiscalReceiptNumber: `ФД-${res.fiscalDocumentNumber}`,
				};
			}
			if (
				res.errorCode?.includes("TIMEOUT") ||
				res.errorCode?.includes("ABORT") ||
				res.errorMessage?.toLowerCase().includes("aborted") ||
				params.signal.aborted
			) {
				return {
					status: "timeout",
					errorMessage: res.errorMessage || "Таймаут ответа ККТ / ОФД",
				};
			}
			return {
				status: "error",
				errorMessage:
					res.errorMessage || "ККТ недоступна или не вернула фискальные признаки",
			};
		},
	};
}

function mapOperationToFactoryType(
	op: W18SagaOperationType,
): "income" | "income_return" {
	return op === "income_return" || op === "income_return_correction"
		? "income_return"
		: "income";
}

function mapTaxSystem(raw: string): Ffd12TaxationSystem {
	switch (raw) {
		case "osn":
		case "usn_income":
		case "usn_income_expense":
			return raw;
		case "eshn":
		case "esxn":
			return "esxn";
		case "patent":
		case "psn":
			return "psn";
		default:
			throw new PaymentFiscalSagaError(
				400,
				"UNSUPPORTED_TAX_SYSTEM",
				`Неподдерживаемая система налогообложения для фискализации: «${raw}».`,
			);
	}
}

function readOptionalItemPaymentMethod(item: object): Ffd12PaymentMethod | undefined {
	if (!("paymentMethod" in item)) return undefined;
	const raw = Reflect.get(item, "paymentMethod");
	if (raw === undefined || raw === null) return undefined;
	const parsed = ffd12PaymentMethodSchema.safeParse(raw);
	if (!parsed.success) {
		throw new PaymentFiscalSagaError(
			400,
			"INVALID_PAYMENT_METHOD",
			`Недопустимый признак способа расчёта (тег 1214): ${String(raw)}.`,
		);
	}
	return parsed.data;
}

function readOptionalItemMeasure(item: object): Ffd12QuantityMeasure | undefined {
	if (!("measure" in item)) return undefined;
	const raw = Reflect.get(item, "measure");
	if (raw === undefined || raw === null) return undefined;
	const parsed = ffd12QuantityMeasureSchema.safeParse(raw);
	if (!parsed.success) {
		throw new PaymentFiscalSagaError(
			400,
			"INVALID_QUANTITY_MEASURE",
			`Недопустимая мера количества (тег 2108): ${String(raw)}.`,
		);
	}
	return parsed.data;
}

function assertExistingSagaJobAllowsDispatch(
	existingJob: typeof fiscalSagaJobs.$inferSelect,
): "replay" | "retry" {
	switch (existingJob.state) {
		case "FISCAL_CONFIRMED":
			return "replay";
		case "KKT_DISPATCHING":
			throw new PaymentFiscalSagaError(
				409,
				"FISCAL_DISPATCH_IN_PROGRESS",
				"Чек с этим ключом идемпотентности уже отправляется на ККТ. Дождитесь завершения текущей операции.",
			);
		case "KKT_UNKNOWN_TIMEOUT":
			throw new PaymentFiscalSagaError(
				409,
				"FISCAL_RECONCILIATION_REQUIRED",
				"Статус предыдущей попытки печати чека неизвестен (таймаут ККТ/ОФД). Выполните сверку статуса на ККТ перед повтором, чтобы исключить двойной чек.",
			);
		case "DEAD_LETTER":
			throw new PaymentFiscalSagaError(
				409,
				"FISCAL_JOB_DEAD_LETTER",
				"Задача фискализации переведена в очередь ручного разбора после исчерпания попыток.",
			);
		case "LOCAL_RESERVED":
		case "SHIFT_ROTATION_REQUIRED":
		case "FAILED_REVERSIBLE":
			return "retry";
	}
}

export interface ExecutePaymentFiscalSagaResult {
	readonly job: typeof fiscalSagaJobs.$inferSelect;
	readonly replayed: boolean;
	readonly shiftGuard: {
		readonly rotationRequired: boolean;
		readonly shiftAutoRotated: boolean;
		readonly elapsedMinutes: number | null;
	};
	readonly tlvTagsOrder: readonly number[];
}

function isAbortOrTimeoutError(err: unknown): boolean {
	if (err instanceof Error) {
		const msg = err.message.toLowerCase();
		return (
			err.name === "AbortError" ||
			err.name === "TimeoutError" ||
			msg.includes("timeout") ||
			msg.includes("aborted") ||
			msg.includes("timed out")
		);
	}
	return false;
}

function buildPayloadFromInput(params: {
	readonly input: W18ExecuteFiscalSagaRequest;
	readonly realPatientId: string | null;
	readonly taxationSystem: Ffd12TaxationSystem;
	readonly resolvedTaxItems: ReadonlyArray<HamiltonItemInputBigInt>;
	readonly itemMetaByLineId: ReadonlyMap<
		string,
		{
			readonly paymentMethod?: Ffd12PaymentMethod | undefined;
			readonly measure?: Ffd12QuantityMeasure | undefined;
		}
	>;
	readonly resolvedCashierFullName?: string | undefined;
}): {
	readonly receiptPayload: Ffd12ReceiptPayload;
	readonly tlvTags: readonly Ffd12OrderedTlvEntry[];
	readonly totalNetKopecks: bigint;
} {
	const globalDiscountKopecks = toBigIntKopecks(params.input.globalDiscountKopecks);
	const loyaltyBonusKopecks = toBigIntKopecks(params.input.loyaltyBonusKopecks);
	const tenders = {
		cashKopecks: BigInt(params.input.tenders.cashKopecks),
		cardKopecks: BigInt(params.input.tenders.cardKopecks),
		sbpKopecks: BigInt(params.input.tenders.sbpKopecks),
		advanceKopecks: BigInt(params.input.tenders.advanceKopecks),
		creditKopecks: BigInt(params.input.tenders.creditKopecks),
	};

	const allocated = allocateMixedReceiptBigInt({
		items: params.resolvedTaxItems,
		globalDiscountKopecks,
		loyaltyBonusKopecks,
		tenders,
	});

	const isCorrection =
		params.input.operationType === "income_correction" ||
		params.input.operationType === "income_return_correction";

	const receiptPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId: params.realPatientId,
		...(params.input.invoiceId ? { invoiceId: params.input.invoiceId } : {}),
		operationType: mapOperationToFactoryType(params.input.operationType),
		taxationSystem: params.taxationSystem,
		cashierFullName:
			params.resolvedCashierFullName?.trim() || params.input.cashierFullName?.trim() || "",
		customerContact: params.input.customerContact ?? "",
		totalKopecks: requireSafeKopecksNumber(allocated.totalNetKopecks, "totalNetKopecks"),
		cashKopecks: requireSafeKopecksNumber(tenders.cashKopecks, "cashKopecks"),
		electronicCardKopecks: requireSafeKopecksNumber(tenders.cardKopecks, "cardKopecks"),
		sbpKopecks: requireSafeKopecksNumber(tenders.sbpKopecks, "sbpKopecks"),
		prepaidKopecks: requireSafeKopecksNumber(tenders.advanceKopecks, "advanceKopecks"),
		creditKopecks: requireSafeKopecksNumber(tenders.creditKopecks, "creditKopecks"),
		isCorrection,
		items: allocated.lines.map((line) => {
			const meta = params.itemMetaByLineId.get(line.sourceLineId);
			const lineMethod: Ffd12PaymentMethod =
				meta?.paymentMethod ??
				(line.fiscalCategory === "advance_deposit"
					? "advance"
					: line.tenders.creditKopecks > 0 &&
							line.tenders.creditKopecks === line.lineNetKopecks
						? "credit_handover"
						: line.tenders.creditKopecks > 0
							? "partial_payment_and_credit"
							: "full_payment");
			const lineMeasure: Ffd12QuantityMeasure = meta?.measure ?? "piece";
			return {
				name: line.name,
				priceKopecks: line.unitPriceKopecks,
				quantity: line.quantity,
				amountKopecks: line.lineNetKopecks,
				subject: line.paymentSubject,
				method: lineMethod,
				vatRate: line.vatRate,
				measure: lineMeasure,
				...(line.markingCode ? { markingCode: line.markingCode } : {}),
			};
		}),
	});

	const tlvTags = buildOrderedFfd12TlvTags(receiptPayload);
	assertValidFfd12TlvTags(tlvTags);

	return {
		receiptPayload,
		tlvTags,
		totalNetKopecks: allocated.totalNetKopecks,
	};
}

/**
 * Executes the strict two-phase PaymentFiscalSaga:
 * Phase 1 (PG TX) -> commit -> Phase 2 (off-TX KKT/OFD + MINE-27 24h shift guard) -> Phase 3 (PG TX).
 */
export async function executePaymentFiscalSaga(params: {
	readonly runReadTx: TenantTxRunner;
	readonly runWriteTx: TenantTxRunner;
	readonly organizationId: string;
	readonly input: W18ExecuteFiscalSagaRequest;
	readonly idempotencyKeyOverride?: string | undefined;
	readonly transport?: KktSagaTransportPort | undefined;
}): Promise<ExecutePaymentFiscalSagaResult> {
	const idempotencyKey =
		params.input.idempotencyKey?.trim() ||
		params.idempotencyKeyOverride?.trim() ||
		"";
	if (!idempotencyKey) {
		throw new PaymentFiscalSagaError(
			400,
			"IDEMPOTENCY_KEY_REQUIRED",
			"Ключ идемпотентности (idempotencyKey) обязателен для выполнения фискализации.",
		);
	}

	// ── PHASE 1: Short READ WRITE TX (allocate, enforce statutory FFD 1.2 TLV order, reserve job, commit) ──
	const phase1 = await params.runWriteTx(async (tx) => {
		const lockKey = `${params.organizationId}:${idempotencyKey}`;
		await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

		const [clinic] = await tx
			.select({ id: clinics.id, timezone: clinics.timezone })
			.from(clinics)
			.where(
				and(
					eq(clinics.organizationId, params.organizationId),
					eq(clinics.id, params.input.clinicId),
				),
			)
			.limit(1);

		if (!clinic) {
			throw new PaymentFiscalSagaError(
				404,
				"CLINIC_NOT_FOUND",
				"Филиал не найден в текущей организации.",
			);
		}

		const [existingJob] = await tx
			.select()
			.from(fiscalSagaJobs)
			.where(
				and(
					eq(fiscalSagaJobs.organizationId, params.organizationId),
					eq(fiscalSagaJobs.idempotencyKey, idempotencyKey),
				),
			)
			.for("update")
			.limit(1);

		if (existingJob) {
			const action = assertExistingSagaJobAllowsDispatch(existingJob);
			if (action === "replay") {
				const emptyTlvTags: readonly Ffd12OrderedTlvEntry[] = [];
				return {
					replayed: true as const,
					job: existingJob,
					receiptPayload: null,
					tlvTags: emptyTlvTags,
					shiftGuard: evaluateFnShift24hMine27Guard({
						shiftOpenedAt: params.input.shiftOpenedAt ?? existingJob.shiftOpenedAt,
					}),
					resolvedCashierFullName: "",
				};
			}
		}

		let realPatientId: string | null = null;
		let paymentTaxDateInstant: Date | null = null;
		if (params.input.paymentId) {
			const [paymentRow] = await tx
				.select({
					patientId: payments.patientId,
					paidAt: payments.paidAt,
					createdAt: payments.createdAt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, params.organizationId),
						eq(payments.id, params.input.paymentId),
					),
				)
				.limit(1);
			if (paymentRow) {
				realPatientId = paymentRow.patientId ?? null;
				paymentTaxDateInstant = paymentRow.paidAt ?? paymentRow.createdAt ?? null;
			}
		}

		const tz = resolveValidIanaTimeZone(clinic.timezone);
		const taxProfileDateKey = paymentTaxDateInstant
			? formatInClinicTz(paymentTaxDateInstant, tz, "YYYY-MM-DD")
			: todayDateKeyInTimeZone(tz);
		const profile = await resolveClinicTaxProfile(
			tx,
			params.organizationId,
			clinic.id,
			taxProfileDateKey,
		);
		const taxationSystem = mapTaxSystem(params.input.taxationSystem ?? profile.taxSystem);

		const itemMetaByLineId = new Map<
			string,
			{
				readonly paymentMethod?: Ffd12PaymentMethod | undefined;
				readonly measure?: Ffd12QuantityMeasure | undefined;
			}
		>();
		const resolvedItems: HamiltonItemInputBigInt[] = params.input.items.map((item) => {
			const paymentMethod = readOptionalItemPaymentMethod(item);
			const measure = readOptionalItemMeasure(item);
			itemMetaByLineId.set(item.lineId, { paymentMethod, measure });
			const taxed = resolvePositionTaxation(profile, {
				fiscalCategory: item.fiscalCategory,
				paymentSubject: item.paymentSubject,
				vatRateOverride: item.vatRateOverride,
				isMedicalTaxDeductible: item.isMedicalTaxDeductible,
				taxDeductionCode: item.taxDeductionCode,
				markingCode: item.markingCode,
			});
			return {
				lineId: item.lineId,
				...(item.invoiceItemId ? { invoiceItemId: item.invoiceItemId } : {}),
				...(item.serviceCatalogItemId
					? { serviceCatalogItemId: item.serviceCatalogItemId }
					: {}),
				name: item.name,
				fiscalCategory: taxed.fiscalCategory,
				paymentSubject: taxed.paymentSubject,
				tag1212: taxed.tag1212,
				vatRate: taxed.vatRate,
				unitPriceKopecks: BigInt(item.unitPriceKopecks),
				quantity: item.quantity,
				lineDiscountKopecks: BigInt(item.lineDiscountKopecks),
				allowCheckDiscount: item.allowCheckDiscount,
				isMedicalTaxDeductible: taxed.isMedicalTaxDeductible,
				taxDeductionCode: taxed.taxDeductionCode,
				markingCode: item.markingCode ?? null,
			};
		});

		const resolvedCashierFullName = await resolveEffectiveCashierFullName(
			tx,
			params.organizationId,
			params.input.cashierFullName,
		);

		const built = buildPayloadFromInput({
			input: { ...params.input, idempotencyKey },
			realPatientId,
			taxationSystem,
			resolvedTaxItems: resolvedItems,
			itemMetaByLineId,
			resolvedCashierFullName,
		});

		const tlvOrderNumbers = built.tlvTags.map((t) => t.tag);
		const shiftOpenedDate = params.input.shiftOpenedAt
			? new Date(params.input.shiftOpenedAt)
			: existingJob?.shiftOpenedAt ?? null;

		const shiftGuard = evaluateFnShift24hMine27Guard({
			shiftOpenedAt: shiftOpenedDate,
		});

		const now = new Date();
		const targetState =
			shiftGuard.rotationRequired && !params.input.autoRotateShift
				? "SHIFT_ROTATION_REQUIRED"
				: "KKT_DISPATCHING";
		let jobRow: typeof fiscalSagaJobs.$inferSelect | undefined;
		if (existingJob) {
			const [updated] = await tx
				.update(fiscalSagaJobs)
				.set({
					state: targetState,
					receiptTotalKopecks: built.totalNetKopecks,
					receiptPayloadJsonb: toJsonRecord(built.receiptPayload),
					tlvTagsOrderJsonb: tlvOrderNumbers,
					shiftOpenedAt: shiftOpenedDate,
					updatedAt: now,
				})
				.where(
					and(
						eq(fiscalSagaJobs.organizationId, params.organizationId),
						eq(fiscalSagaJobs.id, existingJob.id),
					),
				)
				.returning();
			jobRow = updated;
		} else {
			const [inserted] = await tx
				.insert(fiscalSagaJobs)
				.values({
					organizationId: params.organizationId,
					clinicId: params.input.clinicId,
					paymentId: params.input.paymentId ?? null,
					invoiceId: params.input.invoiceId ?? null,
					idempotencyKey,
					operationType: params.input.operationType,
					state: targetState,
					attempts: 0,
					receiptTotalKopecks: built.totalNetKopecks,
					receiptPayloadJsonb: toJsonRecord(built.receiptPayload),
					tlvTagsOrderJsonb: tlvOrderNumbers,
					shiftOpenedAt: shiftOpenedDate,
					kktRegNumber: params.input.kktRegNumber ?? null,
					fnSerial: params.input.fnSerial ?? null,
				})
				.onConflictDoNothing({
					target: [fiscalSagaJobs.organizationId, fiscalSagaJobs.idempotencyKey],
				})
				.returning();
			if (inserted) {
				jobRow = inserted;
			} else {
				const [racedJob] = await tx
					.select()
					.from(fiscalSagaJobs)
					.where(
						and(
							eq(fiscalSagaJobs.organizationId, params.organizationId),
							eq(fiscalSagaJobs.idempotencyKey, idempotencyKey),
						),
					)
					.for("update")
					.limit(1);
				if (!racedJob) {
					throw new Error("Не удалось зарезервировать задачу фискализации");
				}
				const action = assertExistingSagaJobAllowsDispatch(racedJob);
				if (action === "replay") {
					const emptyTlvTags: readonly Ffd12OrderedTlvEntry[] = [];
					return {
						replayed: true as const,
						job: racedJob,
						receiptPayload: null,
						tlvTags: emptyTlvTags,
						shiftGuard,
						resolvedCashierFullName: "",
					};
				}
				const [updatedRaced] = await tx
					.update(fiscalSagaJobs)
					.set({
						state: targetState,
						receiptTotalKopecks: built.totalNetKopecks,
						receiptPayloadJsonb: toJsonRecord(built.receiptPayload),
						tlvTagsOrderJsonb: tlvOrderNumbers,
						shiftOpenedAt: shiftOpenedDate,
						updatedAt: now,
					})
					.where(
						and(
							eq(fiscalSagaJobs.organizationId, params.organizationId),
							eq(fiscalSagaJobs.id, racedJob.id),
						),
					)
					.returning();
				jobRow = updatedRaced;
			}
		}

		if (!jobRow) {
			throw new Error("Не удалось зарезервировать задачу фискализации");
		}

		return {
			replayed: false as const,
			job: jobRow,
			receiptPayload: built.receiptPayload,
			tlvTags: built.tlvTags,
			shiftGuard,
			clinicTimeZone: tz,
			resolvedCashierFullName,
		};
	});

	if (phase1.replayed || !phase1.receiptPayload) {
		return {
			job: phase1.job,
			replayed: true,
			shiftGuard: {
				rotationRequired: phase1.shiftGuard.rotationRequired,
				shiftAutoRotated: phase1.job.shiftAutoRotated,
				elapsedMinutes: phase1.shiftGuard.elapsedMinutes,
			},
			tlvTagsOrder: phase1.job.tlvTagsOrderJsonb,
		};
	}

	if (phase1.shiftGuard.rotationRequired && !params.input.autoRotateShift) {
		return {
			job: phase1.job,
			replayed: false,
			shiftGuard: {
				rotationRequired: true,
				shiftAutoRotated: false,
				elapsedMinutes: phase1.shiftGuard.elapsedMinutes,
			},
			tlvTagsOrder: phase1.job.tlvTagsOrderJsonb,
		};
	}

	// ── PHASE 2: STRICTLY OFF-TX (NO PG connection held during KKT/OFD network I/O) ──
	const transport = params.transport ?? createDefaultKktSagaTransport();
	const abortController = new AbortController();
	const timeoutHandle = setTimeout(() => abortController.abort(), KKT_PHASE2_TIMEOUT_MS);

	let shiftAutoRotated = false;
	let rotatedShiftOpenedAt: Date | null = null;
	let outcome: KktSagaDispatchOutcome;

	try {
		if (phase1.shiftGuard.rotationRequired && params.input.autoRotateShift) {
			const rotated = await transport.rotateShift({
				clinicId: params.input.clinicId,
				kktRegNumber: params.input.kktRegNumber,
				...(phase1.resolvedCashierFullName
					? { cashierName: phase1.resolvedCashierFullName }
					: {}),
				...(phase1.clinicTimeZone ? { timeZone: phase1.clinicTimeZone } : {}),
				signal: abortController.signal,
			});
			shiftAutoRotated = true;
			rotatedShiftOpenedAt = new Date(rotated.newShiftOpenedAt);
		}

		outcome = await transport.printReceipt({
			clinicId: params.input.clinicId,
			idempotencyKey,
			operationType: params.input.operationType,
			receiptPayload: phase1.receiptPayload,
			tlvTags: phase1.tlvTags,
			...(phase1.clinicTimeZone ? { timeZone: phase1.clinicTimeZone } : {}),
			signal: abortController.signal,
		});
	} catch (err) {
		logger.warn(
			{
				err: safeLogError(err),
				jobId: phase1.job.id,
				clinicId: params.input.clinicId,
			},
			"Phase 2 off-TX KKT dispatch failed",
		);
		const timedOut = isAbortOrTimeoutError(err);
		outcome = {
			status: timedOut ? "timeout" : "error",
			errorMessage:
				err instanceof Error ? err.message : "Ошибка обмена с ККТ во время фискализации",
		};
	} finally {
		clearTimeout(timeoutHandle);
	}

	// ── PHASE 3: Short READ WRITE TX (persist FD/FPD or timeout/retry state) ──
	const finalJob = await params.runWriteTx(async (tx) => {
		const now = new Date();
		const nextAttempts = phase1.job.attempts + 1;

		const hasConfirmedTriplet =
			outcome.status === "confirmed" &&
			Boolean(outcome.fdNumber?.trim() && outcome.fpd?.trim() && outcome.fnSerial?.trim());
		const missingFnError =
			outcome.status === "confirmed" && !hasConfirmedTriplet
				? "ККТ не вернула полный комплект фискальных признаков (ФН, ФД и ФПД)."
				: undefined;

		let nextState: W18SagaJobState;
		if (hasConfirmedTriplet) {
			nextState = "FISCAL_CONFIRMED";
		} else if (outcome.status === "timeout") {
			nextState = "KKT_UNKNOWN_TIMEOUT";
		} else if (nextAttempts >= MAX_RETRY_ATTEMPTS) {
			nextState = "DEAD_LETTER";
		} else {
			nextState = "FAILED_REVERSIBLE";
		}

		const nextRetryAt =
			nextState === "KKT_UNKNOWN_TIMEOUT" || nextState === "FAILED_REVERSIBLE"
				? new Date(now.getTime() + Math.min(300_000, 15_000 * nextAttempts))
				: null;

		const [updatedJob] = await tx
			.update(fiscalSagaJobs)
			.set({
				state: nextState,
				attempts: nextAttempts,
				lastKktError:
					nextState === "FISCAL_CONFIRMED"
						? null
						: missingFnError ?? outcome.errorMessage ?? "Ошибка фискализации на ККТ",
				fdNumber: outcome.fdNumber ?? phase1.job.fdNumber,
				fpd: outcome.fpd ?? phase1.job.fpd,
				fnSerial: outcome.fnSerial ?? phase1.job.fnSerial,
				kktRegNumber: outcome.kktRegNumber ?? phase1.job.kktRegNumber,
				fiscalReceiptNumber:
					outcome.fiscalReceiptNumber ??
					(outcome.fdNumber ? `Чек №${outcome.fdNumber}` : phase1.job.fiscalReceiptNumber),
				shiftAutoRotated: shiftAutoRotated || phase1.job.shiftAutoRotated,
				shiftOpenedAt: rotatedShiftOpenedAt ?? phase1.job.shiftOpenedAt,
				fiscalizedAt: nextState === "FISCAL_CONFIRMED" ? now : null,
				nextRetryAt,
				updatedAt: now,
			})
			.where(
				and(
					eq(fiscalSagaJobs.organizationId, params.organizationId),
					eq(fiscalSagaJobs.id, phase1.job.id),
				),
			)
			.returning();

		if (!updatedJob) {
			throw new Error("Не удалось зафиксировать итог фискальной операции");
		}

		if (
			nextState === "FISCAL_CONFIRMED" &&
			updatedJob.paymentId &&
			updatedJob.fdNumber &&
			updatedJob.fpd &&
			updatedJob.fnSerial
		) {
			const [lockedPayment] = await tx
				.select({
					id: payments.id,
					fiscalReceipt: payments.fiscalReceipt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, params.organizationId),
						eq(payments.id, updatedJob.paymentId),
					),
				)
				.for("update")
				.limit(1);

			if (lockedPayment) {
				const existingFiscal =
					lockedPayment.fiscalReceipt &&
					typeof lockedPayment.fiscalReceipt === "object" &&
					!Array.isArray(lockedPayment.fiscalReceipt)
						? lockedPayment.fiscalReceipt
						: {};
				await tx
					.update(payments)
					.set({
						fiscalReceiptNumber:
							updatedJob.fiscalReceiptNumber ?? `ФД-${updatedJob.fdNumber}`,
						fiscalReceiptIssuedAt: now.toISOString(),
						fiscalReceipt: {
							...existingFiscal,
							fn: updatedJob.fnSerial,
							fd: updatedJob.fdNumber,
							fpd: updatedJob.fpd,
							operationType: mapOperationToFactoryType(updatedJob.operationType),
						},
						updatedAt: now,
					})
					.where(
						and(
							eq(payments.organizationId, params.organizationId),
							eq(payments.id, lockedPayment.id),
						),
					);
			}
		}

		return updatedJob;
	});

	return {
		job: finalJob,
		replayed: false,
		shiftGuard: {
			rotationRequired: phase1.shiftGuard.rotationRequired,
			shiftAutoRotated,
			elapsedMinutes: phase1.shiftGuard.elapsedMinutes,
		},
		tlvTagsOrder: finalJob.tlvTagsOrderJsonb,
	};
}

export async function listFiscalSagaJobsInTx(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | undefined,
	limit = 50,
): Promise<ReadonlyArray<typeof fiscalSagaJobs.$inferSelect>> {
	return tx
		.select()
		.from(fiscalSagaJobs)
		.where(
			clinicId
				? and(
						eq(fiscalSagaJobs.organizationId, organizationId),
						eq(fiscalSagaJobs.clinicId, clinicId),
					)
				: eq(fiscalSagaJobs.organizationId, organizationId),
		)
		.orderBy(desc(fiscalSagaJobs.createdAt))
		.limit(Math.max(1, Math.min(limit, 100)));
}
