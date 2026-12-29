/**
 * ═══════════════════════════════════════════════════════════════════════════
 * FNS TAX DEDUCTION & XML EDO SERVICE (КНД 1151156 / КНД 1184043)
 * Form KND 1151156 / Electronic Format UT_SVOPLMEDUSL / NO_MEDOPL 5.01
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Implements:
 * - Feature #33 (документы::выгрузка_справки_ндфл_в_xml_для_эдо)
 * - Feature #5 (документы::калькулятор_ндфл_с_блокировкой)
 *
 * Statutory references:
 * - Приказ ФНС России от 08.11.2023 № ЕА-7-11/824@
 * - XSD-схема ФНС: UT_SVOPLMEDUSL_1_278_00_05_01_02.xsd (Версия 5.01)
 * - Ст. 219 НК РФ (социальный налоговый вычет за медицинские услуги)
 * - Постановление Правительства РФ от 08.04.2020 № 458 (Дорогостоящее лечение — Код 02)
 */

import {
	buildFnsKnd1151156Xml,
	calculateNdflDeductionSplitBigInt,
	classifyNdflServiceCode,
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	type FnsFiscalReceiptItem,
	type FnsNdflPrintSigningOptions,
	type FnsNdflXmlResult,
	type FnsPreflightIssue,
	type FnsTaxPayload,
	generateFnsNdflPrintHtml,
	isDmsInsurancePayment,
	isNonMedicalGood,
	kopecksToNumericString,
	parseKopecks,
	resolveNdflDeductionCode,
	resolveValidIanaTimeZone,
	rublesFromKopecks,
	rublesToKopecks,
	sumKopecks,
	validateFnsFiscalReceiptsChecksums,
	validateFnsNdflXmlStructure,
	validateRussianInn,
	validateRussianKpp,
	validateRussianOgrn,
	validateRussianSnils,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getPaymentsByPatientIdInDb } from "../../db/billingQuery.js";
import type { TenantDb } from "../../db/client.js";
import { getDocumentsByPatientId } from "../../db/documentQuery.js";
import * as schema from "../../db/schema.js";
import { alreadyRefundedKopecksForPayment } from "../../documents/documentGuards/index.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
export class TaxPayerRequisitesRequiredError extends Error {
	readonly statusCode = 422;
	readonly code = "TaxPayerRequisitesRequiredError";
	constructor(
		message = "Для оформления справки по форме КНД 1151156 в соответствии со ст. 219 НК РФ требуются паспортные данные и ИНН налогоплательщика.",
	) {
		super(message);
		this.name = "TaxPayerRequisitesRequiredError";
	}
}
export const TaxDeductionIdentificationRequiredError = TaxPayerRequisitesRequiredError;
export type TaxDeductionIdentificationRequiredError = TaxPayerRequisitesRequiredError;

export class NdflPatientNotFoundError extends Error {
	readonly statusCode = 404;
	readonly code = "PatientNotFoundError";
	constructor(message = "Пациент не найден в базе данных клиники.") {
		super(message);
		this.name = "NdflPatientNotFoundError";
	}
}

export class NdflInvalidDateRangeError extends Error {
	readonly statusCode = 400;
	readonly code = "InvalidDateRangeError";
	constructor(message = "Некорректный диапазон дат для расчета налогового вычета.") {
		super(message);
		this.name = "NdflInvalidDateRangeError";
	}
}

/**
 * Копейки из JSON-входа — только целые. Дробное значение — грязные данные:
 * громкий отказ вместо тихого Math.round (мандат 8bm).
 */
function kopecksFromStrictNumber(value: number, field: string): bigint {
	if (!Number.isInteger(value)) {
		throw new Error(
			`${field}: ожиданы целые копейки, получено дробное значение ${value}.`,
		);
	}
	return BigInt(value);
}

const receiptItemLikeSchema = z.object({
	id: z.string().optional(),
	name: z.string().optional(),
	category: z.string().optional(),
	code804n: z.string().optional(),
	// Копейки — только целые: дробное значение на входе НДФЛ-расчёта — грязные
	// данные, а не повод для тихого округления (мандат 8bm).
	amountKopecks: z.number().int().optional(),
	amountRub: z.union([z.number(), z.string()]).optional(),
	priceRub: z.number().optional(),
	quantity: z.number().optional(),
});

const paymentSplitMetadataSchema = z.object({
	amountKopecks: z
		.union([z.number().int(), z.bigint(), z.null()])
		.optional(),
	serviceName: z.string().optional(),
	category: z.string().optional(),
	code804n: z.string().optional(),
	code1AmountKopecks: z.number().int().optional(),
	code1AmountRub: z.number().optional(),
	code2AmountKopecks: z.number().int().optional(),
	code2AmountRub: z.number().optional(),
	items: z.array(receiptItemLikeSchema).optional(),
	positions: z.array(receiptItemLikeSchema).optional(),
	serviceLines: z.array(receiptItemLikeSchema).optional(),
	fiscalReceipt: z
		.object({
			fd: z.string().optional(),
			items: z.array(receiptItemLikeSchema).optional(),
		})
		.nullable()
		.optional(),
});

type ReceiptItemLike = z.infer<typeof receiptItemLikeSchema>;

function isEntityAnonymous(entity: unknown): boolean {
	if (!isPlainRecord(entity)) return false;
	return Boolean(entity.isAnonymous);
}

export interface NdflTaxPreviewOptions {
	taxYear?: number | undefined;
	startDate?: string | undefined;
	endDate?: string | undefined;
	payerInn?: string | undefined;
	payerFullName?: string | undefined;
	payerRelationship?: string | undefined;
}

export interface NdflTaxPreviewReceipt {
	id: string;
	receiptNumber: string;
	fiscalDocumentNumber?: string | null | undefined;
	receiptDate: string;
	serviceName: string;
	deductionCode: "1" | "2";
	amountRub: number;
	isExcluded: boolean;
	exclusionReason?: string | null | undefined;
}

export interface NdflTaxPreviewResult {
	patientId: string;
	patientFullName: string;
	taxYear: number;
	startDate: string;
	endDate: string;
	isBlocked: boolean;
	blockReason: string | null;
	debtRub: number;
	code1TotalRub: number;
	code2TotalRub: number;
	totalEligibleRub: number;
	code1LimitRub: number;
	code1EligibleRub: number;
	estimatedRefund13Rub: number;
	estimatedRefund15Rub: number;
	/** Exact BigInt kopecks serialized as integer strings (zero IEEE-754 float drift, W09/W17). */
	code1TotalKopecks: string;
	code2TotalKopecks: string;
	code1LimitKopecks: string;
	code1EligibleKopecks: string;
	totalEligibleKopecks: string;
	estimatedRefund13Kopecks: string;
	estimatedRefund15Kopecks: string;
	excludedNonMedicalGoodsRub: number;
	excludedNonMedicalCount: number;
	excludedDmsInsuranceRub: number;
	excludedDmsCount: number;
	receipts: NdflTaxPreviewReceipt[];
	validationIssues: FnsPreflightIssue[];
}

export class NdflTaxService {
	/**
	 * Расчет предварительных сумм по Коду 1 vs Коду 2 с анти-аномальным контролем (Фича №5).
	 */
	static async calculatePreview(
		organizationId: string,
		patientId: string,
		options: NdflTaxPreviewOptions = {},
		tx?: TenantDb,
	): Promise<NdflTaxPreviewResult> {
		const patient = await getPatientByIdFromDb(organizationId, patientId, tx);
		if (!patient) {
			throw new NdflPatientNotFoundError();
		}

		const isPatientAnonymous =
			isEntityAnonymous(patient) ||
			Boolean(patient.fullName?.startsWith("UUID_ANON")) ||
			Boolean(patient.fullName?.toLowerCase().includes("аноним")) ||
			Boolean(
				isPlainRecord(patient.administrativeProfile) &&
					patient.administrativeProfile.isAnonymous,
			);

		if (isPatientAnonymous) {
			throw new TaxDeductionIdentificationRequiredError(
				"Для оформления справки по форме КНД 1151156 в соответствии со ст. 219 НК РФ требуются паспортные данные и ИНН налогоплательщика.",
			);
		}

		const rawClinicTimeZone = await clinicTimeZone(organizationId, tx);
		const resolvedClinicTimeZone = resolveValidIanaTimeZone(
			rawClinicTimeZone,
			DEFAULT_CLINIC_TIMEZONE,
		);
		const currentYear = getClinicWallClockParts(new Date(), resolvedClinicTimeZone).year;
		const targetYear = options.taxYear || currentYear;

		let start: Date;
		let endExclusive: Date;
		const pureDateRegex = /^\d{4}-\d{2}-\d{2}$/;

		if (options.startDate !== undefined || options.endDate !== undefined) {
			if (options.startDate && pureDateRegex.test(options.startDate.trim())) {
				start = getClinicDayBoundsUtc(options.startDate.trim(), resolvedClinicTimeZone).startUtc;
			} else {
				start = options.startDate
					? new Date(options.startDate)
					: getClinicDayBoundsUtc(`${targetYear}-01-01`, resolvedClinicTimeZone).startUtc;
			}
			if (options.endDate && pureDateRegex.test(options.endDate.trim())) {
				endExclusive = getClinicDayBoundsUtc(options.endDate.trim(), resolvedClinicTimeZone).endUtc;
			} else if (options.endDate) {
				const parsedEnd = new Date(options.endDate);
				if (
					!Number.isNaN(parsedEnd.getTime()) &&
					parsedEnd.getUTCHours() === 0 &&
					parsedEnd.getUTCMinutes() === 0 &&
					parsedEnd.getUTCSeconds() === 0 &&
					parsedEnd.getUTCMilliseconds() === 0
				) {
					endExclusive = new Date(parsedEnd.getTime() + 86_400_000);
				} else {
					endExclusive = new Date(parsedEnd.getTime() + 1);
				}
			} else {
				endExclusive = getClinicDayBoundsUtc(`${targetYear}-12-31`, resolvedClinicTimeZone).endUtc;
			}
			if (
				Number.isNaN(start.getTime()) ||
				Number.isNaN(endExclusive.getTime()) ||
				start.getTime() >= endExclusive.getTime()
			) {
				throw new NdflInvalidDateRangeError();
			}
		} else {
			start = getClinicDayBoundsUtc(`${targetYear}-01-01`, resolvedClinicTimeZone).startUtc;
			endExclusive = getClinicDayBoundsUtc(`${targetYear}-12-31`, resolvedClinicTimeZone).endUtc;
		}
		const end = new Date(endExclusive.getTime() - 1);

		// 1. Проверка задолженности и анонимности (ст. 219 НК РФ, Приказ ФНС от 08.11.2023 № ЕА-7-11/824@)
		const patientBalanceKop = Reflect.get(patient, "balanceKopecks");
		const rawBalanceKop =
			typeof patientBalanceKop === "number"
				? patientBalanceKop
				: typeof patientBalanceKop === "bigint"
					? Number(patientBalanceKop)
					: parseKopecks(patient.balanceRub);
		const debtRub = rawBalanceKop < 0 ? rublesFromKopecks(Math.abs(rawBalanceKop)) : 0;
		let isBlocked = false;
		let blockReason: string | null = null;

		if (isPatientAnonymous) {
			isBlocked = true;
			blockReason =
				"Формирование справки для налогового вычета по форме КНД 1151156 для анонимных карт (UUID_ANON / isAnonymous) категорически запрещено по ст. 219 НК РФ и Приказу ФНС от 08.11.2023 № ЕА-7-11/824@ (отсутствуют обязательные паспортные данные и ИНН налогоплательщика).";
		}

		// 2. Получение оплат, выданных документов пациента и таблицы country_fiscal_codes (W17/W09)
		const allPayments = await getPaymentsByPatientIdInDb(organizationId, patientId, tx);
		const patientDocuments = await getDocumentsByPatientId(organizationId, patientId, tx);
		const ruFiscalCodeRows = tx
			? await tx
					.select({
						fiscalCode: schema.countryFiscalCodes.fiscalCode,
						taxDeductionCode: schema.countryFiscalCodes.taxDeductionCode,
					})
					.from(schema.countryFiscalCodes)
					.where(
						and(
							eq(schema.countryFiscalCodes.organizationId, organizationId),
							eq(schema.countryFiscalCodes.countryCode, "RU"),
						),
					)
					.limit(500)
			: [];
		const ruFiscalCodeMap = new Map<string, "1" | "2">();
		for (const row of ruFiscalCodeRows) {
			if (row.taxDeductionCode === "1" || row.taxDeductionCode === "2") {
				ruFiscalCodeMap.set(row.fiscalCode.trim().toUpperCase(), row.taxDeductionCode);
			}
		}
		const resolveServiceCode = (
			explicitCode: string | null | undefined,
			serviceName: string | undefined,
			code804n: string | undefined,
		): "1" | "2" => {
			const dbOverride = code804n
				? ruFiscalCodeMap.get(code804n.trim().toUpperCase())
				: undefined;
			return resolveNdflDeductionCode(
				{
					fiscalTaxDeductionCode: dbOverride,
					explicitCode,
					code804n,
					serviceName,
				},
				targetYear,
			).code;
		};

		const periodPayments = allPayments.filter((p) => {
			if (p.status !== "paid" && p.status !== "refunded") return false;
			const date = p.paidAt || p.createdAt;
			if (!date) return false;
			const paidTime = new Date(date).getTime();
			return paidTime >= start.getTime() && paidTime < endExclusive.getTime();
		});

		const readRawAmountKopBi = (p: (typeof allPayments)[number]): bigint => {
			const parsed = paymentSplitMetadataSchema.safeParse(p);
			const meta = parsed.success ? parsed.data : {};
			if (typeof meta.amountKopecks === "bigint") return meta.amountKopecks;
			if (typeof meta.amountKopecks === "number") {
				return kopecksFromStrictNumber(meta.amountKopecks, "paymentSplitMetadata.amountKopecks");
			}
			return BigInt(parseKopecks(p.amountRub));
		};
		const resolveParentPaymentId = (p: (typeof allPayments)[number]): string | null => {
			const directParent = Reflect.get(p, "parentPaymentId");
			if (typeof directParent === "string" && directParent.trim().length > 0) {
				return directParent.trim();
			}
			const noteMatch = /\[ref:([^\]]+)\]/.exec(p.note ?? "");
			return noteMatch?.[1]?.trim() || null;
		};

		const paymentById = new Map(allPayments.map((p) => [p.id, p]));
		const inPeriodRefundedParentIds = new Set<string>();
		const linkedCashboxRefundKopByParentId = new Map<string, bigint>();
		for (const p of periodPayments) {
			const amtBi = readRawAmountKopBi(p);
			if (amtBi > 0n && p.status === "refunded") {
				inPeriodRefundedParentIds.add(p.id);
			}
		}
		for (const p of periodPayments) {
			const amtBi = readRawAmountKopBi(p);
			if (amtBi < 0n) {
				const parentId = resolveParentPaymentId(p);
				if (parentId && !inPeriodRefundedParentIds.has(parentId)) {
					linkedCashboxRefundKopByParentId.set(
						parentId,
						(linkedCashboxRefundKopByParentId.get(parentId) ?? 0n) + -amtBi,
					);
				}
			}
		}

		const splitLines: Array<{
			amountKopecks: bigint;
			deductionCode: "1" | "2";
			isRefund?: boolean;
		}> = [];
		let excludedNonMedicalKopecks = 0n;
		let excludedNonMedicalCount = 0;
		let excludedDmsKopecks = 0n;
		let excludedDmsCount = 0;

		const receipts: NdflTaxPreviewReceipt[] = [];

		for (const pay of periodPayments) {
			const fallbackReceiptCode = formatShortEntityCode(pay.id, 8);
			const parsedMeta = paymentSplitMetadataSchema.safeParse(pay);
			const payMeta = parsedMeta.success ? parsedMeta.data : {};

			const serviceName =
				payMeta.serviceName || "Стоматологические медицинские услуги";
			const note = pay.note || "";
			const method = pay.method || "";
			let receiptDate = "";
			if (pay.paidAt) {
				const d = new Date(pay.paidAt);
				receiptDate = Number.isNaN(d.getTime())
					? ""
					: formatDateKeyInTimeZone(d, resolvedClinicTimeZone);
			}
			const fiscalDocNum =
				pay.fiscalReceipt?.fd ||
				pay.fiscalReceiptNumber ||
				null;

			const rawAmountKopBi =
				typeof payMeta.amountKopecks === "bigint"
					? payMeta.amountKopecks
					: typeof payMeta.amountKopecks === "number"
						? kopecksFromStrictNumber(payMeta.amountKopecks, "paymentSplitMetadata.amountKopecks")
						: BigInt(parseKopecks(pay.amountRub));
			const rawAmountKop = Number(rawAmountKopBi);

			// Отрицательные кассовые возвраты (54-ФЗ возврат прихода) уменьшают сумму соответствующего кода вычета
			if (rawAmountKopBi < 0n) {
				const absRefundKopBi = -rawAmountKopBi;
				const parentId = resolveParentPaymentId(pay);
				const parentPayment = parentId ? paymentById.get(parentId) : undefined;
				const parentMetaParsed = parentPayment
					? paymentSplitMetadataSchema.safeParse(parentPayment)
					: null;
				const parentMeta = parentMetaParsed?.success ? parentMetaParsed.data : undefined;
				const deductionCode = resolveServiceCode(
					pay.taxDeductionCode ?? parentPayment?.taxDeductionCode,
					payMeta.serviceName || parentMeta?.serviceName || serviceName,
					payMeta.code804n ?? parentMeta?.code804n,
				);
				if (parentId && inPeriodRefundedParentIds.has(parentId)) {
					// Исходный платёж в этом же периоде уже помечен status='refunded' и полностью исключён:
					// повторное вычитание контр-строки исказило бы сумму остальных оплат пациента.
					receipts.push({
						id: pay.id,
						receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
						fiscalDocumentNumber: fiscalDocNum,
						receiptDate,
						serviceName: serviceName.toLowerCase().startsWith("возврат") ? serviceName : `Возврат средств: ${serviceName}`,
						deductionCode,
						amountRub: rublesFromKopecks(rawAmountKop),
						isExcluded: true,
						exclusionReason: "Возврат уже учтён: исходный платёж полностью возвращён и исключён из расчёта",
					});
					continue;
				}
				splitLines.push({
					amountKopecks: absRefundKopBi,
					deductionCode,
					isRefund: true,
				});
				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName: serviceName.toLowerCase().startsWith("возврат") ? serviceName : `Возврат средств: ${serviceName}`,
					deductionCode,
					amountRub: rublesFromKopecks(rawAmountKop),
					isExcluded: false,
				});
				continue;
			}

			// Положительные платежи со статусом 'refunded' всегда исключаются
			if (pay.status === "refunded") {
				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName,
					deductionCode: "1",
					amountRub: rublesFromKopecks(rawAmountKop),
					isExcluded: true,
					exclusionReason: "Сумма по чеку полностью возвращена пациенту",
				});
				continue;
			}

			const docRefundedKopBi = BigInt(
				alreadyRefundedKopecksForPayment(pay.id, patientDocuments),
			);
			const linkedCashboxRefundKopBi = linkedCashboxRefundKopByParentId.get(pay.id) ?? 0n;
			const extraDocRefundKopBi =
				docRefundedKopBi > linkedCashboxRefundKopBi
					? docRefundedKopBi - linkedCashboxRefundKopBi
					: 0n;
			const amountKopBi =
				rawAmountKopBi > extraDocRefundKopBi
					? rawAmountKopBi - extraDocRefundKopBi
					: 0n;
			const amountKop = Number(amountKopBi);

			if (amountKopBi <= 0n) {
				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName,
					deductionCode: "1",
					amountRub: rublesFromKopecks(rawAmountKop),
					isExcluded: true,
					exclusionReason: "Сумма по чеку полностью возвращена пациенту (заявление на возврат)",
				});
				continue;
			}

			// Проверка на ДМС
			if (isDmsInsurancePayment(method, note)) {
				excludedDmsKopecks += amountKopBi;
				excludedDmsCount += 1;
				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName,
					deductionCode: "1",
					amountRub: rublesFromKopecks(amountKop),
					isExcluded: true,
					exclusionReason:
						"Оплата по договору ДМС со стороны страховой компании",
				});
				continue;
			}

			// Ст. 219 НК РФ: оплата подарочным сертификатом или бонусными баллами не является расходом налогоплательщика
			const noteLower = note.toLowerCase();
			if (
				method === "certificate" ||
				noteLower.includes("бонус") ||
				noteLower.includes("подарочн")
			) {
				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName,
					deductionCode: "1",
					amountRub: rublesFromKopecks(amountKop),
					isExcluded: true,
					exclusionReason:
						"Оплата подарочным сертификатом или бонусами не подлежит налоговому вычету (ст. 219 НК РФ)",
				});
				continue;
			}

			// Проверка на немедицинский товар
			if (isNonMedicalGood(serviceName, payMeta.category)) {
				excludedNonMedicalKopecks += amountKopBi;
				excludedNonMedicalCount += 1;
				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName,
					deductionCode: "1",
					amountRub: rublesFromKopecks(amountKop),
					isExcluded: true,
					exclusionReason:
						"Сопутствующий товар (не является медицинской услугой по ст. 219 НК РФ)",
				});
				continue;
			}

			// [DOC-07 Fix + W09 BigInt]: Автоматическое разделение смешанного чека на Код 1 и Код 2 (ПП РФ №458)
			const c1Explicit = payMeta.code1AmountKopecks ?? (payMeta.code1AmountRub != null ? parseKopecks(payMeta.code1AmountRub) : undefined);
			const c2Explicit = payMeta.code2AmountKopecks ?? (payMeta.code2AmountRub != null ? parseKopecks(payMeta.code2AmountRub) : undefined);
			const items: ReceiptItemLike[] = payMeta.items || payMeta.positions || payMeta.serviceLines || payMeta.fiscalReceipt?.items || [];

			if (c1Explicit !== undefined || c2Explicit !== undefined) {
				const c1RawBi = c1Explicit !== undefined && c1Explicit > 0 ? BigInt(Math.round(c1Explicit)) : 0n;
				const c2RawBi = c2Explicit !== undefined && c2Explicit > 0 ? BigInt(Math.round(c2Explicit)) : 0n;
				let splitCode1KopBi = 0n;
				let splitCode2KopBi = 0n;
				if (c1Explicit !== undefined && c2Explicit !== undefined) {
					const explicitSumBi = c1RawBi + c2RawBi;
					if (explicitSumBi > amountKopBi && explicitSumBi > 0n) {
						splitCode2KopBi =
							c1RawBi === 0n
								? amountKopBi
								: (c2RawBi * amountKopBi) / explicitSumBi;
						splitCode1KopBi = c1RawBi > 0n ? amountKopBi - splitCode2KopBi : 0n;
					} else {
						splitCode1KopBi = c1RawBi;
						splitCode2KopBi = c2RawBi;
					}
				} else if (c1Explicit !== undefined) {
					splitCode1KopBi = c1RawBi < amountKopBi ? c1RawBi : amountKopBi;
					splitCode2KopBi = amountKopBi > splitCode1KopBi ? amountKopBi - splitCode1KopBi : 0n;
				} else {
					splitCode2KopBi = c2RawBi < amountKopBi ? c2RawBi : amountKopBi;
					splitCode1KopBi = amountKopBi > splitCode2KopBi ? amountKopBi - splitCode2KopBi : 0n;
				}

				if (splitCode1KopBi > 0n) {
					splitLines.push({ amountKopecks: splitCode1KopBi, deductionCode: "1" });
					receipts.push({
						id: `${pay.id}-code1`,
						receiptNumber: `${pay.fiscalReceiptNumber || fallbackReceiptCode}/1`,
						fiscalDocumentNumber: fiscalDocNum,
						receiptDate,
						serviceName: `${serviceName} (Код 1: стандартное лечение)`,
						deductionCode: "1",
						amountRub: rublesFromKopecks(Number(splitCode1KopBi)),
						isExcluded: false,
					});
				}
				if (splitCode2KopBi > 0n) {
					splitLines.push({ amountKopecks: splitCode2KopBi, deductionCode: "2" });
					receipts.push({
						id: `${pay.id}-code2`,
						receiptNumber: `${pay.fiscalReceiptNumber || fallbackReceiptCode}/2`,
						fiscalDocumentNumber: fiscalDocNum,
						receiptDate,
						serviceName: `${serviceName} (Код 2: дорогостоящее лечение, ПП РФ №458)`,
						deductionCode: "2",
						amountRub: rublesFromKopecks(Number(splitCode2KopBi)),
						isExcluded: false,
					});
				}
			} else if (items.length > 0) {
				const medicalItems: Array<{
					idSuffix: string;
					name: string;
					code: "1" | "2";
					kopBi: bigint;
				}> = [];
				let medicalTotalKopBi = 0n;

				for (const item of items) {
					const itemKopBi =
						typeof item.amountKopecks === "number"
							? kopecksFromStrictNumber(item.amountKopecks, "receiptItem.amountKopecks")
							: item.amountRub != null
								? BigInt(parseKopecks(item.amountRub))
								: typeof item.priceRub === "number"
									? (BigInt(parseKopecks(item.priceRub)) *
											BigInt(Math.round((item.quantity ?? 1) * 1000)) +
											500n) /
										1000n
									: 0n;
					if (itemKopBi <= 0n) continue;

					if (isNonMedicalGood(item.name, item.category)) {
						excludedNonMedicalKopecks += itemKopBi;
						excludedNonMedicalCount += 1;
						receipts.push({
							id: `${pay.id}-${item.id || item.name}`,
							receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
							fiscalDocumentNumber: fiscalDocNum,
							receiptDate,
							serviceName: item.name || "Сопутствующий товар",
							deductionCode: "1",
							amountRub: rublesFromKopecks(Number(itemKopBi)),
							isExcluded: true,
							exclusionReason: "Сопутствующий товар (ст. 219 НК РФ)",
						});
					} else {
						const itCode = resolveServiceCode(undefined, item.name, item.code804n);
						medicalTotalKopBi += itemKopBi;
						medicalItems.push({
							idSuffix: item.id || item.name || "item",
							name: item.name || serviceName,
							code: itCode,
							kopBi: itemKopBi,
						});
					}
				}

				if (medicalItems.length > 0 && medicalTotalKopBi > 0n) {
					let remainingTargetKopBi =
						medicalTotalKopBi > amountKopBi ? amountKopBi : medicalTotalKopBi;
					const shouldScale = medicalTotalKopBi > amountKopBi;
					for (let idx = 0; idx < medicalItems.length; idx++) {
						const entry = medicalItems[idx];
						if (!entry) continue;
						const scaledKopBi = shouldScale
							? idx === medicalItems.length - 1
								? remainingTargetKopBi > 0n
									? remainingTargetKopBi
									: 0n
								: (entry.kopBi * amountKopBi) / medicalTotalKopBi
							: entry.kopBi;
						remainingTargetKopBi -= scaledKopBi;
						if (scaledKopBi <= 0n) continue;
						splitLines.push({
							amountKopecks: scaledKopBi,
							deductionCode: entry.code,
						});
						receipts.push({
							id: `${pay.id}-${entry.idSuffix}`,
							receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
							fiscalDocumentNumber: fiscalDocNum,
							receiptDate,
							serviceName: entry.name,
							deductionCode: entry.code,
							amountRub: rublesFromKopecks(Number(scaledKopBi)),
							isExcluded: false,
						});
					}
				}
			} else {
				const deductionCode = resolveServiceCode(
					pay.taxDeductionCode,
					serviceName,
					payMeta.code804n,
				);
				splitLines.push({ amountKopecks: amountKopBi, deductionCode });

				receipts.push({
					id: pay.id,
					receiptNumber: pay.fiscalReceiptNumber || fallbackReceiptCode,
					fiscalDocumentNumber: fiscalDocNum,
					receiptDate,
					serviceName,
					deductionCode,
					amountRub: rublesFromKopecks(amountKop),
					isExcluded: false,
				});
			}
		}

		const splitSummary = calculateNdflDeductionSplitBigInt(splitLines, targetYear);
		const code1TotalRub = rublesFromKopecks(Number(splitSummary.code1NetKopecks));
		const code2TotalRub = rublesFromKopecks(Number(splitSummary.code2NetKopecks));
		const totalEligibleRub = rublesFromKopecks(
			Number(splitSummary.totalPaidNetKopecks),
		);
		const code1LimitRub = rublesFromKopecks(Number(splitSummary.code1LimitKopecks));
		const code1EligibleRub = rublesFromKopecks(
			Number(splitSummary.code1EligibleKopecks),
		);
		const refund13 = rublesFromKopecks(
			Number(splitSummary.estimatedRefund13Kopecks),
		);
		const refund15 = rublesFromKopecks(
			Number(splitSummary.estimatedRefund15Kopecks),
		);

		const validationIssues: FnsPreflightIssue[] = [];

		if (isBlocked && blockReason) {
			validationIssues.push({
				field: "patient.anonymous",
				message: blockReason,
				severity: "error",
			});
		}

		if (debtRub > 0) {
			validationIssues.push({
				field: "patient.debt",
				message: `У пациента имеется задолженность в размере ${debtRub.toFixed(2)} ₽. Справка для налогового вычета формируется исключительно на фактически оплаченные фискальные суммы за выбранный налоговый период.`,
				severity: "warning",
			});
		}

		if (
			receipts.filter((r) => !r.isExcluded).length === 0 ||
			splitSummary.totalPaidNetKopecks <= 0n
		) {
			validationIssues.push({
				field: "receipts",
				message:
					"За указанный период нет оплаченных медицинских услуг для вычета",
				severity: "warning",
			});
		}

		return {
			patientId,
			patientFullName: patient.fullName,
			taxYear: targetYear,
			startDate: start.toISOString(),
			endDate: end.toISOString(),
			isBlocked,
			blockReason,
			debtRub,
			code1TotalRub,
			code2TotalRub,
			totalEligibleRub,
			code1LimitRub,
			code1EligibleRub,
			estimatedRefund13Rub: refund13,
			estimatedRefund15Rub: refund15,
			code1TotalKopecks: splitSummary.code1NetKopecks.toString(),
			code2TotalKopecks: splitSummary.code2NetKopecks.toString(),
			code1LimitKopecks: splitSummary.code1LimitKopecks.toString(),
			code1EligibleKopecks: splitSummary.code1EligibleKopecks.toString(),
			totalEligibleKopecks: splitSummary.totalEligibleKopecks.toString(),
			estimatedRefund13Kopecks: splitSummary.estimatedRefund13Kopecks.toString(),
			estimatedRefund15Kopecks: splitSummary.estimatedRefund15Kopecks.toString(),
			excludedNonMedicalGoodsRub: rublesFromKopecks(Number(excludedNonMedicalKopecks)),
			excludedNonMedicalCount,
			excludedDmsInsuranceRub: rublesFromKopecks(Number(excludedDmsKopecks)),
			excludedDmsCount,
			receipts,
			validationIssues,
		};
	}

	/**
	 * Генерация XML-справки КНД 1184043 / 1151156 для ЭДО (Фича №33).
	 */
	static generateXml(
		payload: FnsTaxPayload,
		customUuid?: string,
	): FnsNdflXmlResult {
		const payerName = payload.payer?.fullName?.family || "";
		const patientName = payload.patient?.fullName?.family || "";
		const isAnonymous =
			payerName.startsWith("UUID_ANON") ||
			payerName.toLowerCase().includes("аноним") ||
			patientName.startsWith("UUID_ANON") ||
			patientName.toLowerCase().includes("аноним") ||
			isEntityAnonymous(payload.patient) ||
			isEntityAnonymous(payload.payer);

		if (isAnonymous) {
			throw new TaxDeductionIdentificationRequiredError(
				"Для оформления справки по форме КНД 1151156 в соответствии со ст. 219 НК РФ требуются паспортные данные и ИНН налогоплательщика.",
			);
		}

		const result = buildFnsKnd1151156Xml(payload, customUuid);
		const validation = validateFnsNdflXmlStructure(result.xmlContent);

		if (!validation.isValid) {
			result.isValidForSubmission = false;
			for (const err of validation.errors) {
				result.preflightIssues.push({
					field: "xml.structure",
					message: err,
					severity: "error",
				});
			}
		}

		// Валидация контрольных сумм и целостности фискальных чеков
		const checksumValidation = validateFnsFiscalReceiptsChecksums(payload);
		if (!checksumValidation.isValid) {
			result.isValidForSubmission = false;
			for (const err of checksumValidation.errors) {
				result.preflightIssues.push({
					field: "receipts.checksum",
					message: err,
					severity: "error",
				});
			}
		}

		return result;
	}

	/**
	 * Рендеринг официальной печатной формы КНД 1151156 с автоматическим нанесением синего штампа УКЭП.
	 */
	static renderCertificatePrintHtml(
		payload: FnsTaxPayload,
		signingOptions?: FnsNdflPrintSigningOptions | boolean | undefined,
	): string {
		return generateFnsNdflPrintHtml(payload, signingOptions);
	}
}
