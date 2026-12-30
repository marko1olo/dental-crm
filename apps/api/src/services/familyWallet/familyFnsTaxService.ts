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
	extractTaxYearFromDate,
	formatShortEntityCode,
	isNonMedicalGood,
	kopecksToRubles,
	rublesToKopecks,
	normalizePaymentsForTaxCertificate,
	type TaxDeductionPaymentItem,
} from "@dental/shared";
import { and, eq, inArray, or } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { NON_MEDICAL_CALCULATION_SUBJECTS } from "../../documents/taxPaymentSnapshot.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { familyGroups, invoiceItems, patientRelationships, patients, payments } from "../../db/schema.js";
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
	if (line.taxDeductionCode === "2" || line.taxDeductionCode === "02") return "2";
	if (line.taxDeductionCode === "1" || line.taxDeductionCode === "01") return "1";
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
			return {
				family: familyRow,
				payerPatient: payerRow,
				members: memberRows,
				allPayments: emptyPayments,
				relationships: emptyRelationships,
				invoiceItemRows: emptyInvoiceItems,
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

		const resolvedTz = await clinicTimeZone(organizationId, tx);
		return {
			family: familyRow,
			payerPatient: payerRow,
			members: memberRows,
			allPayments: paymentRows,
			relationships: relationshipRows,
			invoiceItemRows,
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
		payerPerson.identityDocument = {
			docTypeCode: "21",
			seriesAndNumber: payerPatient.administrativeProfile.identityDocument,
		};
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
					: BigInt(Number(p.amountKopecks ?? 0));
			const rawAmtKop = Number(amountKopecks);
			// In-place voided/refunded card/SBP payments store status="refunded" with positive amountKopecks
			// and no separate negative row; skip them so they neither count as taxable nor offset unrelated paid receipts.
			if (p.status === "refunded" && rawAmtKop >= 0) {
				continue;
			}
			const amtKop = rawAmtKop;

			const explicitCode = p.taxDeductionCode === "2" ? "2" : p.taxDeductionCode === "1" ? "1" : null;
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
			const rawReceipt = isPlainRecord(p.fiscalReceipt) ? p.fiscalReceipt : null;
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

			// Ст. 219 НК РФ: исключаем сопутствующие товары (зубные щётки, пасты, ирригаторы)
			// с приоритетом: позиции фискального чека -> строки счёта invoice_items -> комментарий платежа.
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
					const splitCode1Kop = Number(split.code1KopecksBi);
					const splitCode2Kop = Number(split.code2KopecksBi);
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
		const code1Kopecks = Number(code1KopecksBi);
		const code2Kopecks = Number(code2KopecksBi);
		const totalKopecks = Number(totalKopecksBi);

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
			patientInfo.identityDocument = {
				docTypeCode: "21",
				seriesAndNumber: member.administrativeProfile.identityDocument,
			};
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
		const estimatedRefundKopecks = Number((BigInt(totalEligibleKopecks) * 13n) / 100n);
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
