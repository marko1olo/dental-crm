/**
 * familyFnsTaxService.ts — FNS Tax Certificate Generation (КНД 1151156) for Family Wallets.
 *
 * Fully compliant with:
 * - Приказ ФНС России от 08.11.2023 № ЕА-7-11/824@ (КНД 1151156 / 1184043, Формат 5.01)
 * - Ст. 219 НК РФ: годовой лимит 150 000 ₽ по Коду 01 с 2024 года (120 000 ₽ до 2024 года), без лимита по Коду 02
 * - Законные представители и граф родственных связей (ст. 20 и 54 № 323-ФЗ)
 */

import {
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_2024,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_PRE2024,
	classifyNdflServiceCode,
	classifyTaxDeduction804n,
	computeKnd1151156MedicalBaseFromAllocations,
	extractTaxYearFromDate,
	formatShortEntityCode,
	isNonMedicalGood,
	kopecksToRubles,
	normalizeTaxDeductionCode,
	rublesToKopecks,
	normalizePaymentsForTaxCertificate,
	type KndAllocationProjection,
	type TaxDeductionPaymentItem,
} from "@dental/shared";
import { and, eq, inArray, or } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { NON_MEDICAL_CALCULATION_SUBJECTS } from "../../documents/taxPaymentSnapshot.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	familyGroups,
	invoiceItems,
	patientRelationships,
	patients,
	payments,
	type PaymentFiscalLineAllocationRow,
} from "../../db/schema.js";
import { isReturnOrRefundedReceipt } from "../medlegal/taxDeductionModules/taxDeductionCalculator.pure.js";
import {
	parseIdentityDocString,
	readExplicitIdentityDocTypeCode,
} from "../medlegal/taxDeductionModules/taxDeductionPayer.pure.js";
import { loadFiscalLineAllocationsByPaymentIdsInTx } from "../medlegal/taxDeductionModules/taxDeductionRepo.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import {
	buildFnsKnd1151156Xml,
	type FnsClinicInfo,
	type FnsPatientInfo,
	type FnsPersonInfo,
	type FnsTaxPayload,
} from "@dental/shared";
import {
	FamilyWalletError,
	type FnsTaxCertificateSummary,
} from "./familyWalletTypes.js";

const NON_MEDICAL_FISCAL_CATEGORIES = new Set<string>([
	"retail_goods",
	"marked_goods",
	"advance_deposit",
	"goods",
	"retail",
	"merchandise",
	"hygiene_products",
	"non_medical",
	"товары",
	"сопутствующие",
	"сопутствующие товары",
]);

interface FamilyTaxInvoiceItemRow {
	readonly invoiceId: string;
	readonly name: string;
	readonly quantity: string | null;
	readonly totalPriceKopecks: bigint;
	readonly unitPriceKopecks: bigint;
	readonly fiscalCategory: string;
	readonly isMedicalTaxDeductible: boolean;
	readonly taxDeductionCode: string | null;
}

interface NormalizedTaxLineInput {
	readonly name?: string | undefined;
	readonly category?: string | undefined;
	readonly fiscalCategory?: string | undefined;
	readonly subject?: string | undefined;
	readonly isMedicalTaxDeductible?: boolean | undefined;
	readonly taxDeductionCode?: string | undefined;
	readonly code804n?: string | undefined;
	readonly amountKopecks: bigint;
}

function readRefundParentPaymentId(payment: {
	readonly parentPaymentId: string | null;
	readonly note: string | null;
}): string | null {
	const directParent = payment.parentPaymentId?.trim();
	if (directParent) return directParent;
	const noteMatch = /\[ref:([^\]]+)\]/.exec(payment.note ?? "");
	return noteMatch?.[1]?.trim() || null;
}

function isPflaRowNonMedical(row: PaymentFiscalLineAllocationRow): boolean {
	if (!row.isMedicalTaxDeductible) return true;
	const fiscalCatNorm = row.fiscalCategory.trim().toLowerCase().replaceAll("ё", "е");
	if (fiscalCatNorm && NON_MEDICAL_FISCAL_CATEGORIES.has(fiscalCatNorm)) return true;
	return isNonMedicalGood(row.itemName, row.fiscalCategory);
}

function resolvePflaRowTaxCode(
	row: PaymentFiscalLineAllocationRow,
	explicitPaymentCode: "1" | "2" | null,
): "01" | "02" {
	const explicitRowCode = normalizeTaxDeductionCode(row.taxDeductionCode);
	if (explicitRowCode !== null) return explicitRowCode;
	if (explicitPaymentCode === "2") return "02";
	if (explicitPaymentCode === "1") return "01";
	return classifyTaxDeduction804n(undefined, row.itemName).categoryCode === "2" ||
		classifyNdflServiceCode(row.itemName) === "2"
		? "02"
		: "01";
}

function computeSellPflaSplit(
	sellRows: readonly PaymentFiscalLineAllocationRow[],
	explicitPaymentCode: "1" | "2" | null,
): { readonly standardCode01Kopecks: number; readonly expensiveCode02Kopecks: number } {
	const projections: KndAllocationProjection[] = sellRows.map((row) => {
		const nonMed = isPflaRowNonMedical(row);
		return {
			receiptRole: row.receiptRole,
			fiscalCategory: row.fiscalCategory,
			isMedicalTaxDeductible: !nonMed,
			taxDeductionCode: nonMed ? null : resolvePflaRowTaxCode(row, explicitPaymentCode),
			lineNetKopecks: toSafeKopecksNumber(row.lineNetKopecks),
			refundedCashKopecks: toSafeKopecksNumber(row.refundedCashKopecks),
			refundedCardKopecks: toSafeKopecksNumber(row.refundedCardKopecks),
			refundedSbpKopecks: toSafeKopecksNumber(row.refundedSbpKopecks),
			refundedAdvanceKopecks: toSafeKopecksNumber(row.refundedAdvanceKopecks),
			refundedCreditKopecks: toSafeKopecksNumber(row.refundedCreditKopecks),
		};
	});
	const result = computeKnd1151156MedicalBaseFromAllocations(projections);
	return {
		standardCode01Kopecks: result.standardCode01Kopecks,
		expensiveCode02Kopecks: result.expensiveCode02Kopecks,
	};
}

function computeOrphanSellReturnPflaSplit(
	sellReturnRows: readonly PaymentFiscalLineAllocationRow[],
	explicitPaymentCode: "1" | "2" | null,
): { readonly standardCode01Kopecks: number; readonly expensiveCode02Kopecks: number } {
	let code1Bi = 0n;
	let code2Bi = 0n;
	for (const row of sellReturnRows) {
		if (isPflaRowNonMedical(row)) continue;
		const lineKopBi = row.lineNetKopecks > 0n ? row.lineNetKopecks : 0n;
		if (lineKopBi <= 0n) continue;
		if (resolvePflaRowTaxCode(row, explicitPaymentCode) === "02") {
			code2Bi += lineKopBi;
		} else {
			code1Bi += lineKopBi;
		}
	}
	return {
		standardCode01Kopecks: toSafeKopecksNumber(code1Bi),
		expensiveCode02Kopecks: toSafeKopecksNumber(code2Bi),
	};
}

function isNormalizedLineNonMedical(line: NormalizedTaxLineInput): boolean {
	if (line.isMedicalTaxDeductible === false) return true;
	if (line.subject && NON_MEDICAL_CALCULATION_SUBJECTS.has(line.subject)) return true;
	const fiscalCatNorm = (line.fiscalCategory ?? "").trim().toLowerCase().replaceAll("ё", "е");
	if (fiscalCatNorm && NON_MEDICAL_FISCAL_CATEGORIES.has(fiscalCatNorm)) return true;
	return isNonMedicalGood(line.name, line.category ?? line.fiscalCategory);
}

function readReceiptLineKopecks(item: Record<string, unknown>): bigint {
	const rawAmountKop = Reflect.get(item, "amountKopecks");
	if (typeof rawAmountKop === "bigint") return rawAmountKop > 0n ? rawAmountKop : 0n;
	if (typeof rawAmountKop === "number" && Number.isFinite(rawAmountKop) && rawAmountKop > 0) {
		return BigInt(Math.round(rawAmountKop));
	}
	const rawAmountRub = Reflect.get(item, "amountRub");
	if (typeof rawAmountRub === "number" && Number.isFinite(rawAmountRub) && rawAmountRub > 0) {
		return BigInt(rublesToKopecks(rawAmountRub));
	}
	const rawPriceKop = Reflect.get(item, "priceKopecks");
	const rawQty = Reflect.get(item, "quantity");
	const qty = typeof rawQty === "number" && Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
	if (typeof rawPriceKop === "bigint" && rawPriceKop > 0n) {
		return (rawPriceKop * BigInt(Math.round(qty * 1000)) + 500n) / 1000n;
	}
	if (typeof rawPriceKop === "number" && Number.isFinite(rawPriceKop) && rawPriceKop > 0) {
		return (BigInt(Math.round(rawPriceKop)) * BigInt(Math.round(qty * 1000)) + 500n) / 1000n;
	}
	return 0n;
}

function extractReceiptLines(rawReceipt: Record<string, unknown> | null): NormalizedTaxLineInput[] {
	if (!rawReceipt) return [];
	const rawItems = Reflect.get(rawReceipt, "items");
	if (!Array.isArray(rawItems) || rawItems.length === 0) return [];
	const lines: NormalizedTaxLineInput[] = [];
	for (const entry of rawItems) {
		if (!isPlainRecord(entry)) continue;
		const nameVal = Reflect.get(entry, "name");
		const catVal = Reflect.get(entry, "category");
		const fiscalCatVal = Reflect.get(entry, "fiscalCategory");
		const subjVal = Reflect.get(entry, "subject");
		const paySubjVal = Reflect.get(entry, "paymentSubject");
		const deductibleVal = Reflect.get(entry, "isMedicalTaxDeductible");
		const codeVal = Reflect.get(entry, "taxDeductionCode");
		const code804nVal = Reflect.get(entry, "code804n");
		lines.push({
			name: typeof nameVal === "string" ? nameVal : undefined,
			category: typeof catVal === "string" ? catVal : undefined,
			fiscalCategory: typeof fiscalCatVal === "string" ? fiscalCatVal : undefined,
			subject: typeof subjVal === "string" ? subjVal : typeof paySubjVal === "string" ? paySubjVal : undefined,
			isMedicalTaxDeductible: typeof deductibleVal === "boolean" ? deductibleVal : undefined,
			taxDeductionCode: typeof codeVal === "string" ? codeVal : undefined,
			code804n: typeof code804nVal === "string" ? code804nVal : undefined,
			amountKopecks: readReceiptLineKopecks(entry),
		});
	}
	return lines;
}

function invoiceRowToTaxLine(row: FamilyTaxInvoiceItemRow): NormalizedTaxLineInput {
	let lineKop = row.totalPriceKopecks > 0n ? row.totalPriceKopecks : 0n;
	if (lineKop === 0n && row.unitPriceKopecks > 0n) {
		const parsedQty = row.quantity ? Number.parseFloat(row.quantity) : 1;
		const qty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
		lineKop = (row.unitPriceKopecks * BigInt(Math.round(qty * 1000)) + 500n) / 1000n;
	}
	return {
		name: row.name,
		fiscalCategory: row.fiscalCategory,
		isMedicalTaxDeductible: row.isMedicalTaxDeductible,
		taxDeductionCode: row.taxDeductionCode ?? undefined,
		amountKopecks: lineKop,
	};
}

function resolveLineTaxCode(line: NormalizedTaxLineInput, explicitPaymentCode: "1" | "2" | null): "1" | "2" {
	const normalizedLineCode = normalizeTaxDeductionCode(line.taxDeductionCode);
	if (normalizedLineCode === "02") return "2";
	if (normalizedLineCode === "01") return "1";
	if (explicitPaymentCode !== null) return explicitPaymentCode;
	return classifyTaxDeduction804n(line.code804n, line.name).categoryCode === "2" ||
		classifyNdflServiceCode(line.name, line.code804n) === "2"
		? "2"
		: "1";
}

function splitMixedMedicalLinesBigInt(
	lines: readonly NormalizedTaxLineInput[],
	rawAmtKopBi: bigint,
	explicitPaymentCode: "1" | "2" | null,
): { readonly hasNonMedical: boolean; readonly code1KopecksBi: bigint; readonly code2KopecksBi: bigint } {
	let nonMedCount = 0;
	let medCode1Bi = 0n;
	let medCode2Bi = 0n;
	let nonMedTotalBi = 0n;
	for (const line of lines) {
		if (isNormalizedLineNonMedical(line)) {
			nonMedCount += 1;
			nonMedTotalBi += line.amountKopecks;
			continue;
		}
		if (line.amountKopecks <= 0n) continue;
		if (resolveLineTaxCode(line, explicitPaymentCode) === "2") {
			medCode2Bi += line.amountKopecks;
		} else {
			medCode1Bi += line.amountKopecks;
		}
	}
	if (nonMedCount === 0) {
		return { hasNonMedical: false, code1KopecksBi: 0n, code2KopecksBi: 0n };
	}
	const medTotalBi = medCode1Bi + medCode2Bi;
	if (medTotalBi <= 0n) {
		return { hasNonMedical: true, code1KopecksBi: 0n, code2KopecksBi: 0n };
	}
	const absAmtBi = rawAmtKopBi < 0n ? -rawAmtKopBi : rawAmtKopBi;
	const totalItemsBi = medTotalBi + nonMedTotalBi;
	const targetMedBi =
		totalItemsBi > 0n && absAmtBi < totalItemsBi
			? (absAmtBi * medTotalBi) / totalItemsBi
			: medTotalBi < absAmtBi
				? medTotalBi
				: absAmtBi;
	if (targetMedBi <= 0n) {
		return { hasNonMedical: true, code1KopecksBi: 0n, code2KopecksBi: 0n };
	}
	const code2ShareBi = medCode1Bi === 0n ? targetMedBi : (targetMedBi * medCode2Bi) / medTotalBi;
	const code1ShareBi = targetMedBi - code2ShareBi;
	const sign = rawAmtKopBi < 0n ? -1n : 1n;
	return {
		hasNonMedical: true,
		code1KopecksBi: code1ShareBi * sign,
		code2KopecksBi: code2ShareBi * sign,
	};
}

export async function generateFnsTaxCertificatesForFamilyLogic(params: {
	readonly organizationId: string;
	readonly familyGroupId: string;
	readonly taxYear: string;
	readonly clinic: FnsClinicInfo;
	readonly signatory: FnsTaxPayload["signatory"];
	readonly customPayerPatientId?: string | undefined;
	readonly txClient?: TenantDb | undefined;
}): Promise<readonly FnsTaxCertificateSummary[]> {
	const { organizationId, familyGroupId, taxYear, clinic, signatory, customPayerPatientId, txClient } = params;
	const trimmedTaxYear = String(taxYear).trim();
	const targetYear = Number.parseInt(trimmedTaxYear, 10);
	if (!/^\d{4}$/.test(trimmedTaxYear) || !Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2100) {
		throw new FamilyWalletError(
			"Налоговый год должен быть корректным 4-значным числом (2000-2100)",
			400,
			"INVALID_TAX_YEAR",
		);
	}

	const loadFamilyData = async (tx: TenantDb) => {
		// 1. Fetch family group
		const [familyRow] = await tx
			.select()
			.from(familyGroups)
			.where(
				and(
					eq(familyGroups.id, familyGroupId),
					eq(familyGroups.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!familyRow) {
			throw new FamilyWalletError("Семейная группа не найдена", 404, "FAMILY_NOT_FOUND");
		}

		// 2. Identify Primary Payer (Head of Household)
		const resolvedPayerId = customPayerPatientId || familyRow.headPatientId;
		if (!resolvedPayerId) {
			throw new FamilyWalletError(
				"В семейной группе не назначен главный плательщик (глава семьи)",
				400,
				"NO_PRIMARY_PAYER",
			);
		}

		const [payerRow] = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.id, resolvedPayerId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!payerRow) {
			throw new FamilyWalletError("Главный плательщик не найден в базе пациентов", 404, "PAYER_NOT_FOUND");
		}

		if (payerRow.administrativeProfile?.isAnonymous === true) {
			throw new FamilyWalletError(
				"Анонимный пациент не может выступать налогоплательщиком в справке ФНС (КНД 1151156)",
				422,
				"ANONYMOUS_PATIENT_FORBIDDEN",
			);
		}

		// 3. Fetch all family members
		const memberRows = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.familyGroupId, familyGroupId),
					eq(patients.organizationId, organizationId),
				),
			);

		const memberIds = memberRows.map((m) => m.id);
		if (memberIds.length === 0) {
			const emptyPayments: Array<typeof payments.$inferSelect> = [];
			const emptyRelationships: Array<typeof patientRelationships.$inferSelect> = [];
			const emptyInvoiceItems: FamilyTaxInvoiceItemRow[] = [];
			const emptyPflaMap = new Map<string, PaymentFiscalLineAllocationRow[]>();
			return {
				family: familyRow,
				payerPatient: payerRow,
				members: memberRows,
				allPayments: emptyPayments,
				relationships: emptyRelationships,
				invoiceItemRows: emptyInvoiceItems,
				pflaByPaymentId: emptyPflaMap,
				payerId: resolvedPayerId,
			};
		}

		// 4. Fetch all payments, invoice lines & kinship graph inside the same tenant transaction
		const paymentRows = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					inArray(payments.patientId, memberIds),
				),
			);

		const candidateInvoiceIds = new Set<string>();
		for (const p of paymentRows) {
			if (p.invoiceId) candidateInvoiceIds.add(p.invoiceId);
			if (p.documentId && p.documentId !== familyGroupId) {
				candidateInvoiceIds.add(p.documentId);
			}
		}
		const invoiceItemRows: FamilyTaxInvoiceItemRow[] =
			candidateInvoiceIds.size > 0
				? await tx
						.select({
							invoiceId: invoiceItems.invoiceId,
							name: invoiceItems.name,
							quantity: invoiceItems.quantity,
							totalPriceKopecks: invoiceItems.totalPriceKopecks,
							unitPriceKopecks: invoiceItems.unitPriceKopecks,
							fiscalCategory: invoiceItems.fiscalCategory,
							isMedicalTaxDeductible: invoiceItems.isMedicalTaxDeductible,
							taxDeductionCode: invoiceItems.taxDeductionCode,
						})
						.from(invoiceItems)
						.where(
							and(
								eq(invoiceItems.organizationId, organizationId),
								inArray(invoiceItems.invoiceId, [...candidateInvoiceIds]),
							),
						)
				: [];

		const relationshipRows = await tx
			.select()
			.from(patientRelationships)
			.where(
				and(
					eq(patientRelationships.organizationId, organizationId),
					or(
						and(
							eq(patientRelationships.patientId, resolvedPayerId),
							inArray(patientRelationships.relatedPatientId, memberIds),
						),
						and(
							inArray(patientRelationships.patientId, memberIds),
							eq(patientRelationships.relatedPatientId, resolvedPayerId),
						),
					),
				),
			);

		const allPaymentIds = paymentRows.map((p) => p.id);
		const pflaByPaymentId: Map<string, PaymentFiscalLineAllocationRow[]> =
			allPaymentIds.length > 0
				? await loadFiscalLineAllocationsByPaymentIdsInTx(tx, organizationId, allPaymentIds)
				: new Map<string, PaymentFiscalLineAllocationRow[]>();

		const resolvedTz = await clinicTimeZone(organizationId, tx);
		return {
			family: familyRow,
			payerPatient: payerRow,
			members: memberRows,
			allPayments: paymentRows,
			relationships: relationshipRows,
			invoiceItemRows,
			pflaByPaymentId,
			payerId: resolvedPayerId,
			clinicTz: resolvedTz,
		};
	};
	const {
		family,
		payerPatient,
		members,
		allPayments,
		relationships,
		invoiceItemRows,
		pflaByPaymentId,
		payerId,
		clinicTz,
	} = txClient
		? await loadFamilyData(txClient)
		: await withTenantReadCtx(organizationId, loadFamilyData);

	const invoiceItemsByInvoiceId = new Map<string, FamilyTaxInvoiceItemRow[]>();
	for (const row of invoiceItemRows) {
		const bucket = invoiceItemsByInvoiceId.get(row.invoiceId);
		if (bucket) {
			bucket.push(row);
		} else {
			invoiceItemsByInvoiceId.set(row.invoiceId, [row]);
		}
	}

	void family;
	const memberIds = members.map((m) => m.id);
	if (memberIds.length === 0) {
		return [];
	}

	const refundedParentIds = new Set<string>();
	for (const p of allPayments) {
		const amtBi =
			typeof p.amountKopecks === "bigint"
				? p.amountKopecks
				: BigInt(toSafeKopecksNumber(p.amountKopecks));
		if (amtBi > 0n && (p.status === "refunded" || isReturnOrRefundedReceipt(p.fiscalReceipt))) {
			refundedParentIds.add(p.id);
		}
	}

	const sellPflaPaymentIds = new Set<string>();
	for (const [paymentId, rows] of pflaByPaymentId.entries()) {
		if (rows.some((r) => r.receiptRole === "sell" || r.receiptRole === "sell_correction")) {
			sellPflaPaymentIds.add(paymentId);
		}
	}

	const familyPayments = allPayments.filter((p) => {
		if (!memberIds.includes(p.patientId)) return false;
		if (p.status !== "paid" && p.status !== "refunded") return false;
		// Исключаем транзакции пополнения/возврата авансового баланса семейного счета,
		// чтобы исключить двойной учет (ст. 219 НК РФ: вычет строго за фактически оказанные медуслуги)
		if (p.documentId === familyGroupId && p.method !== "family_wallet") return false;
		// Ст. 219 НК РФ: исключаем ДМС (страховые), подарочные сертификаты и бонусные списания
		const noteLower = (p.note ?? "").toLowerCase();
		if (
			p.method === "insurance" ||
			p.method === "certificate" ||
			noteLower.includes("дмс") ||
			noteLower.includes("страхов") ||
			noteLower.includes("бонус") ||
			noteLower.includes("подарочн")
		) {
			return false;
		}
		const dateStr = p.paidAt ? p.paidAt.toISOString() : p.createdAt ? p.createdAt.toISOString() : "";
		return extractTaxYearFromDate(dateStr, clinicTz) === targetYear;
	});

	// Format Payer Info for FNS
	const payerFioParts = payerPatient.fullName.trim().split(/\s+/).filter(Boolean);
	const [payerFamily, payerGiven, ...payerPatronymicParts] = payerFioParts;
	if (!payerFamily || !payerGiven) {
		throw new FamilyWalletError(
			"Для формирования справки ФНС укажите полные фамилию и имя плательщика",
			422,
			"INCOMPLETE_PAYER_NAME",
		);
	}
	const payerFio: { family: string; given: string; patronymic?: string } = {
		family: payerFamily,
		given: payerGiven,
	};
	if (payerPatronymicParts.length > 0) {
		payerFio.patronymic = payerPatronymicParts.join(" ");
	}

	const payerPerson: FnsPersonInfo = {
		fullName: payerFio,
		birthDate: payerPatient.birthDate?.trim() || "",
	};
	if (payerPatient.administrativeProfile?.taxpayerInn) {
		payerPerson.inn = payerPatient.administrativeProfile.taxpayerInn;
	}
	if (payerPatient.administrativeProfile?.snils) {
		payerPerson.snils = payerPatient.administrativeProfile.snils;
	}
	if (payerPatient.administrativeProfile?.identityDocument) {
		const payerDocTypeCode = readExplicitIdentityDocTypeCode(
			payerPatient.administrativeProfile,
			["identityDocumentType", "identityDocTypeCode", "docTypeCode"],
		);
		const parsedPayerDoc = parseIdentityDocString(
			payerPatient.administrativeProfile.identityDocument,
			payerDocTypeCode,
		);
		if (!parsedPayerDoc) {
			throw new FamilyWalletError(
				"Не удалось однозначно определить код вида документа плательщика для справки ФНС (укажите допустимый код: 21, 03, 07, 10, 12, 14 или 91)",
				422,
				"AMBIGUOUS_IDENTITY_DOCUMENT_TYPE",
			);
		}
		payerPerson.identityDocument = parsedPayerDoc;
	}

	const certificates: FnsTaxCertificateSummary[] = [];

	// 5. Generate certificates per treated family member
	for (const member of members) {
		if (member.administrativeProfile?.isAnonymous === true) {
			continue;
		}
		const memberRawPayments = familyPayments.filter((p) => p.patientId === member.id);
		if (memberRawPayments.length === 0) continue;

		const mappedItems: TaxDeductionPaymentItem[] = [];
		for (const p of memberRawPayments) {
			const amountKopecks =
				typeof p.amountKopecks === "bigint"
					? p.amountKopecks
					: BigInt(toSafeKopecksNumber(p.amountKopecks));
			const rawAmtKop = toSafeKopecksNumber(amountKopecks);
			const rawReceipt = isPlainRecord(p.fiscalReceipt) ? p.fiscalReceipt : null;
			// In-place voided/refunded card/SBP payments store status="refunded" (or refundedInPlace=true)
			// with positive amountKopecks; skip them so they neither count as taxable nor offset unrelated paid receipts.
			if ((p.status === "refunded" || isReturnOrRefundedReceipt(rawReceipt)) && rawAmtKop >= 0) {
				continue;
			}
			const amtKop = rawAmtKop;

			const normalizedExplicitCode = normalizeTaxDeductionCode(p.taxDeductionCode);
			const explicitCode =
				normalizedExplicitCode === "02"
					? "2"
					: normalizedExplicitCode === "01"
						? "1"
						: null;
			const rawNote = p.note?.trim() || undefined;
			const isExpensive =
				explicitCode !== null
					? explicitCode === "2"
					: Boolean(
							classifyTaxDeduction804n(undefined, rawNote).categoryCode === "2" ||
								classifyNdflServiceCode(rawNote) === "2",
						);
			const paymentDateIso = (p.paidAt ? p.paidAt : p.createdAt ? p.createdAt : new Date()).toISOString();
			const docNum = p.fiscalReceiptNumber ? p.fiscalReceiptNumber.replace(/\D/g, "") : formatShortEntityCode(p.id, 8);
			if (rawReceipt) {
				if (Reflect.get(rawReceipt, "isRetailSale") === true) continue;
				const calcSubject = Reflect.get(rawReceipt, "calculationSubject");
				if (typeof calcSubject === "string" && NON_MEDICAL_CALCULATION_SUBJECTS.has(calcSubject)) {
					continue;
				}
				if (Reflect.get(rawReceipt, "operationType") === "income_return" && amountKopecks > 0n) {
					continue;
				}
			}

			const legacyFiscalSign = rawReceipt ? Reflect.get(rawReceipt, "fiscalSign") : undefined;
			const legacyFp = rawReceipt ? Reflect.get(rawReceipt, "fp") : undefined;
			const fiscalSign = typeof legacyFiscalSign === "string"
				? legacyFiscalSign
				: typeof legacyFp === "string"
					? legacyFp
					: typeof rawReceipt?.fpd === "string"
						? rawReceipt.fpd
						: "";
			const baseReceiptNum = p.fiscalReceiptNumber || `ФД-${docNum}`;
			const isRefundRow = amtKop < 0;

			// Приоритет №1 (ст. 219 НК РФ): атомарные построчные аллокации payment_fiscal_line_allocations (PFLA).
			// Для sell/sell_correction используем SSOT computeKnd1151156MedicalBaseFromAllocations (уже вычтены
			// монотонные частичные/полные возвраты по каждой позиции — без смешивания товаров и медуслуг).
			const paymentPflaRows = pflaByPaymentId.get(p.id) ?? [];
			if (isRefundRow) {
				const parentId = readRefundParentPaymentId(p);
				if (parentId !== null && refundedParentIds.has(parentId)) {
					continue;
				}
				const sellReturnRows = paymentPflaRows.filter((r) => r.receiptRole === "sell_return");
				if (sellReturnRows.length > 0) {
					// Родительский sell-платёж уже несёт обновлённые refunded* счётчики в своих PFLA-строках.
					if (parentId !== null && sellPflaPaymentIds.has(parentId)) {
						continue;
					}
					const orphanReturnSplit = computeOrphanSellReturnPflaSplit(sellReturnRows, explicitCode);
					if (orphanReturnSplit.standardCode01Kopecks > 0) {
						mappedItems.push({
							id: `${p.id}-ret-c1`,
							dateIso: paymentDateIso,
							receiptNumber: `${baseReceiptNum}/1`,
							fiscalDocumentNumber: docNum || "0",
							fiscalSign,
							serviceName: p.note || "Возврат: терапевтическая стоматология (Код 01)",
							amountRub: kopecksToRubles(-orphanReturnSplit.standardCode01Kopecks),
							amountKopecks: -orphanReturnSplit.standardCode01Kopecks,
							taxCode: "1",
							status: "refunded",
							isRefund: true,
						});
					}
					if (orphanReturnSplit.expensiveCode02Kopecks > 0) {
						mappedItems.push({
							id: `${p.id}-ret-c2`,
							dateIso: paymentDateIso,
							receiptNumber: `${baseReceiptNum}/2`,
							fiscalDocumentNumber: docNum || "0",
							fiscalSign,
							serviceName: p.note || "Возврат: хирургическое стоматологическое лечение (Код 02)",
							amountRub: kopecksToRubles(-orphanReturnSplit.expensiveCode02Kopecks),
							amountKopecks: -orphanReturnSplit.expensiveCode02Kopecks,
							taxCode: "2",
							status: "refunded",
							isRefund: true,
						});
					}
					continue;
				}
			} else if (rawAmtKop > 0) {
				const sellRows = paymentPflaRows.filter(
					(r) => r.receiptRole === "sell" || r.receiptRole === "sell_correction",
				);
				if (sellRows.length > 0) {
					const kndSplit = computeSellPflaSplit(sellRows, explicitCode);
					if (kndSplit.standardCode01Kopecks > 0) {
						mappedItems.push({
							id: `${p.id}-pfla-c1`,
							dateIso: paymentDateIso,
							receiptNumber: `${baseReceiptNum}/1`,
							fiscalDocumentNumber: docNum || "0",
							fiscalSign,
							serviceName: p.note || "Терапевтическая стоматология (Код 01)",
							amountRub: kopecksToRubles(kndSplit.standardCode01Kopecks),
							amountKopecks: kndSplit.standardCode01Kopecks,
							taxCode: "1",
							status: "paid",
							isRefund: false,
						});
					}
					if (kndSplit.expensiveCode02Kopecks > 0) {
						mappedItems.push({
							id: `${p.id}-pfla-c2`,
							dateIso: paymentDateIso,
							receiptNumber: `${baseReceiptNum}/2`,
							fiscalDocumentNumber: docNum || "0",
							fiscalSign,
							serviceName: p.note || "Хирургическое стоматологическое лечение (Код 02)",
							amountRub: kopecksToRubles(kndSplit.expensiveCode02Kopecks),
							amountKopecks: kndSplit.expensiveCode02Kopecks,
							taxCode: "2",
							status: "paid",
							isRefund: false,
						});
					}
					continue;
				}
			}

			// Ст. 219 НК РФ: исключаем сопутствующие товары (зубные щётки, пасты, ирригаторы)
			// с приоритетом: PFLA -> позиции фискального чека -> строки счёта invoice_items -> комментарий платежа.
			const receiptLines = extractReceiptLines(rawReceipt);
			const linkedInvoiceRows =
				receiptLines.length === 0
					? invoiceItemsByInvoiceId.get(p.invoiceId ?? "") ??
						(p.documentId && p.documentId !== familyGroupId
							? invoiceItemsByInvoiceId.get(p.documentId)
							: undefined) ??
						[]
					: [];
			const authoritativeLines =
				receiptLines.length > 0
					? receiptLines
					: linkedInvoiceRows.map(invoiceRowToTaxLine);

			if (authoritativeLines.length > 0) {
				const split = splitMixedMedicalLinesBigInt(
					authoritativeLines,
					amountKopecks,
					explicitCode,
				);
				if (split.hasNonMedical) {
					const splitCode1Kop = toSafeKopecksNumber(split.code1KopecksBi);
					const splitCode2Kop = toSafeKopecksNumber(split.code2KopecksBi);
					if (splitCode1Kop === 0 && splitCode2Kop === 0) {
						continue;
					}
					if (splitCode1Kop !== 0) {
						mappedItems.push({
							id: `${p.id}-c1`,
							dateIso: paymentDateIso,
							receiptNumber: `${baseReceiptNum}/1`,
							fiscalDocumentNumber: docNum || "0",
							fiscalSign,
							serviceName: p.note || "Терапевтическая стоматология (Код 01)",
							amountRub: kopecksToRubles(splitCode1Kop),
							amountKopecks: splitCode1Kop,
							taxCode: "1",
							status: p.status === "refunded" ? ("refunded" as const) : ("paid" as const),
							isRefund: isRefundRow,
						});
					}
					if (splitCode2Kop !== 0) {
						mappedItems.push({
							id: `${p.id}-c2`,
							dateIso: paymentDateIso,
							receiptNumber: `${baseReceiptNum}/2`,
							fiscalDocumentNumber: docNum || "0",
							fiscalSign,
							serviceName: p.note || "Хирургическое стоматологическое лечение (Код 02)",
							amountRub: kopecksToRubles(splitCode2Kop),
							amountKopecks: splitCode2Kop,
							taxCode: "2",
							status: p.status === "refunded" ? ("refunded" as const) : ("paid" as const),
							isRefund: isRefundRow,
						});
					}
					continue;
				}
			} else if (rawNote && isNonMedicalGood(rawNote)) {
				continue;
			}

			mappedItems.push({
				id: p.id,
				dateIso: paymentDateIso,
				receiptNumber: baseReceiptNum,
				fiscalDocumentNumber: docNum || "0",
				fiscalSign,
				serviceName: p.note || (isExpensive ? "Хирургическое стоматологическое лечение (Код 02)" : "Терапевтическая стоматология (Код 01)"),
				amountRub: kopecksToRubles(amtKop),
				amountKopecks: amtKop,
				taxCode: isExpensive ? ("2" as const) : ("1" as const),
				status: p.status === "refunded" ? ("refunded" as const) : ("paid" as const),
				isRefund: isRefundRow,
			});
		}

		const normalizedItems = normalizePaymentsForTaxCertificate(mappedItems, targetYear, clinicTz);
		if (normalizedItems.length === 0) continue;

		let code1KopecksBi = 0n;
		let code2KopecksBi = 0n;
		for (const item of normalizedItems) {
			const kopecksBi = item.amountKopecks != null
				? BigInt(item.amountKopecks)
				: BigInt(rublesToKopecks(item.amountRub));
			if (item.taxCode === "2") {
				code2KopecksBi += kopecksBi;
			} else {
				code1KopecksBi += kopecksBi;
			}
		}
		const totalKopecksBi = code1KopecksBi + code2KopecksBi;
		if (totalKopecksBi <= 0n) continue;
		const code1Kopecks = toSafeKopecksNumber(code1KopecksBi);
		const code2Kopecks = toSafeKopecksNumber(code2KopecksBi);
		const totalKopecks = toSafeKopecksNumber(totalKopecksBi);

		// Kinship code: 1 = Self, 2 = Spouse, 3 = Parent, 4 = Child, 5 = Ward
		let kinshipCode: "1" | "2" | "3" | "4" | "5" = "1";
		let kinshipNameRu = "Лично";

		if (member.id === payerId) {
			kinshipCode = "1";
			kinshipNameRu = "Лично (налогоплательщик)";
		} else {
			const rel = relationships.find(
				(r) =>
					(r.patientId === payerId && r.relatedPatientId === member.id) ||
					(r.patientId === member.id && r.relatedPatientId === payerId),
			);
			if (!rel) {
				// Без подтвержденной родственной связи в patient_relationships вычет на третье лицо запрещен ст. 219 НК РФ
				continue;
			}

			const isPayerSource = rel.patientId === payerId;
			let relType = rel.relationshipType;
			if (!isPayerSource) {
				if (relType === "parent") relType = "child";
				else if (relType === "child") relType = "parent";
				else if (relType === "guardian") relType = "ward";
				else if (relType === "ward") relType = "guardian";
			}

			if (relType === "child") {
				kinshipCode = "4";
				kinshipNameRu = "Ребенок";
			} else if (relType === "parent" || relType === "guardian") {
				kinshipCode = "3";
				kinshipNameRu = relType === "guardian" ? "Законный представитель / опекун" : "Родитель";
			} else if (relType === "spouse") {
				kinshipCode = "2";
				kinshipNameRu = "Супруг(а)";
			} else if (relType === "ward") {
				kinshipCode = "5";
				kinshipNameRu = "Подопечный";
			} else {
				// Неклассифицированная бытовая связь (relative/other) не дает законного права на налоговый вычет без подтверждения родства
				continue;
			}
		}

		const memberFioParts = member.fullName.trim().split(/\s+/).filter(Boolean);
		const [memberFamily, memberGiven, ...memberPatronymicParts] = memberFioParts;
		if (!memberFamily || !memberGiven) {
			throw new FamilyWalletError(
				"Для формирования справки ФНС укажите полные фамилию и имя пациента",
				422,
				"INCOMPLETE_PATIENT_NAME",
			);
		}
		const patientFio: { family: string; given: string; patronymic?: string } = {
			family: memberFamily,
			given: memberGiven,
		};
		if (memberPatronymicParts.length > 0) {
			patientFio.patronymic = memberPatronymicParts.join(" ");
		}

		const patientInfo: FnsPatientInfo = {
			patientKinshipCode: kinshipCode,
			fullName: patientFio,
		};
		if (member.administrativeProfile?.taxpayerInn) {
			patientInfo.inn = member.administrativeProfile.taxpayerInn;
		}
		if (member.administrativeProfile?.snils) {
			patientInfo.snils = member.administrativeProfile.snils;
		}
		if (member.birthDate) {
			patientInfo.birthDate = member.birthDate;
		}
		if (member.administrativeProfile?.identityDocument) {
			const memberDocTypeCode = readExplicitIdentityDocTypeCode(
				member.administrativeProfile,
				["identityDocumentType", "identityDocTypeCode", "docTypeCode"],
			);
			const parsedMemberDoc = parseIdentityDocString(
				member.administrativeProfile.identityDocument,
				memberDocTypeCode,
			);
			if (!parsedMemberDoc) {
				throw new FamilyWalletError(
					"Не удалось однозначно определить код вида документа пациента для справки ФНС (укажите допустимый код: 21, 03, 07, 10, 12, 14 или 91)",
					422,
					"AMBIGUOUS_IDENTITY_DOCUMENT_TYPE",
				);
			}
			patientInfo.identityDocument = parsedMemberDoc;
		}

		const certNumber = `FNS-${trimmedTaxYear}-${formatShortEntityCode(member.id, 8)}`;

		const fnsPayload: FnsTaxPayload = {
			documentNumber: certNumber,
			documentDate: new Date(),
			taxYear,
			certificateKind: "1", // Первичная справка
			clinic,
			payer: payerPerson,
			patient: patientInfo,
			expenses: {
				code1AmountKopecks: code1Kopecks,
				code2AmountKopecks: code2Kopecks,
			},
			signatory,
		};

		const { xmlContent, fileName } = buildFnsKnd1151156Xml(fnsPayload);
		const code01AmountRub = kopecksToRubles(code1Kopecks);
		const code02AmountRub = kopecksToRubles(code2Kopecks);
		const grandTotalRub = kopecksToRubles(totalKopecks);

		// Статутный расчет вычета по ст. 219 НК РФ:
		// 150 000 ₽ с 2024 года, 120 000 ₽ до 2024 года. Код 02 без ограничений!
		const statutoryLimitRub = targetYear >= 2024 ? ANNUAL_TAX_DEDUCTION_LIMIT_RUB_2024 : ANNUAL_TAX_DEDUCTION_LIMIT_RUB_PRE2024;
		const statutoryLimitKopecks = rublesToKopecks(statutoryLimitRub);
		const code01EligibleKopecks = Math.min(code1Kopecks, statutoryLimitKopecks);
		const totalEligibleKopecks = code01EligibleKopecks + code2Kopecks;
		const estimatedRefundKopecks = toSafeKopecksNumber((BigInt(totalEligibleKopecks) * 13n) / 100n);
		const estimated13PercentRefundRub = kopecksToRubles(estimatedRefundKopecks);

		const signatoryFullName = signatory?.fullName
			? [signatory.fullName.family, signatory.fullName.given, signatory.fullName.patronymic].filter(Boolean).join(" ")
			: undefined;

		certificates.push({
			certificateNumber: certNumber,
			taxYear,
			payerPatientId: payerId,
			payerFullName: payerPatient.fullName,
			payerInn: payerPatient.administrativeProfile?.taxpayerInn || undefined,
			patientId: member.id,
			patientFullName: member.fullName,
			kinshipCode,
			kinshipNameRu,
			code01AmountRub,
			code02AmountRub,
			grandTotalRub,
			estimated13PercentRefundRub,
			xmlPayload: xmlContent,
			xmlFileName: fileName,
			signatoryName: signatoryFullName,
		});
	}

	return certificates;
}
