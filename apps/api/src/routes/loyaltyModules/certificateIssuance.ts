/**
 * apps/api/src/routes/loyaltyModules/certificateIssuance.ts
 *
 * Statutory 54-FZ Gift Certificate Issuance & Luhn-16 Verification Engine.
 * Mandate 8b Sweet Spot Architecture (<= 250 lines).
 */

import crypto from "node:crypto";
import {
	assertIntegerKopecks,
	FFD12_TAG_1055_TAXATION_CODES,
	FFD12_TAG_1199_VAT_CODES,
	formatKopecksToRub,
	generateLuhn16Certificate,
	isExpiredInClinicTimeZone,
	kopecksToNumericString,
	kopecksToRubles,
	parseKopecks,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	shiftCalendarDay,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
	type IssueCertificateBody,
} from "@dental/shared";
import { getClinicDayBoundsUtc, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { and, asc, eq, sql } from "drizzle-orm";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { resolveClinicTaxProfile, resolvePositionTaxation } from "../../services/fiscal/taxProfileResolver.js";
import { resolveEffectiveCashierFullName } from "../../services/kkt/resolveCashierFullName.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	fiscalReceiptQueue,
	giftCertificates,
	patients,
	payments,
} from "../../db/schema.js";
import type { FormattedCertificateDto } from "./certificateTypes.js";
import { addCashBoxShiftDelta } from "./shiftLedgerSync.js";

function isPgUniqueViolation(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	if ("code" in err && err.code === "23505") return true;
	if ("cause" in err && err.cause) return isPgUniqueViolation(err.cause);
	return false;
}

export class CertificateIssuanceError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(message: string, statusCode = 400, code = "CertificateIssuanceError") {
		super(message);
		this.name = "CertificateIssuanceError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

function formatIssuedCertificateDto(
	cert: typeof giftCertificates.$inferSelect,
	replayed = false,
): FormattedCertificateDto {
	const nomKop = Number(cert.nominalKopecks ?? 0);
	const initBalKop = Number(cert.initialBalanceKopecks ?? 0);
	const curBalKop = Number(cert.currentBalanceKopecks ?? 0);
	return {
		id: cert.id,
		serialNumber: cert.serialNumber,
		nominalRub: kopecksToRubles(nomKop),
		initialBalanceRub: kopecksToRubles(initBalKop),
		currentBalanceRub: kopecksToRubles(curBalKop),
		nominalKop: nomKop,
		initialBalanceKop: initBalKop,
		currentBalanceKop: curBalKop,
		purchaserPatientId: cert.purchaserPatientId,
		purchaserName: cert.purchaserName,
		recipientPatientId: cert.recipientPatientId,
		recipientName: cert.recipientName,
		recipientPhone: cert.recipientPhone,
		status: cert.status,
		issuedAtIso: cert.issuedAt.toISOString(),
		expiresAtIso: cert.expiresAt.toISOString(),
		notes: cert.notes,
		relatedPaymentId: cert.relatedPaymentId,
		replayed,
	};
}

async function findIssuedCertificateByMutationId(
	tx: TenantDb,
	orgId: string,
	clientMutationId: string,
	lockRows: boolean,
): Promise<typeof giftCertificates.$inferSelect | null> {
	const paymentQuery = tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				eq(payments.clientMutationId, clientMutationId),
			),
		)
		.limit(1);
	const [existingPayment] = lockRows ? await paymentQuery.for("update") : await paymentQuery;

	if (existingPayment) {
		const certQuery = tx
			.select()
			.from(giftCertificates)
			.where(
				and(
					eq(giftCertificates.organizationId, orgId),
					eq(giftCertificates.relatedPaymentId, existingPayment.id),
				),
			)
			.limit(1);
		const [existingCert] = lockRows ? await certQuery.for("update") : await certQuery;
		if (existingCert) return existingCert;
	}

	const [existingOp] = await tx
		.select({ metadata: cashOperations.metadata })
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, orgId),
				sql`${cashOperations.metadata}->>'idempotencyKey' = ${clientMutationId}`,
			),
		)
		.limit(1);
	const opMeta = existingOp?.metadata;
	const opSerial =
		opMeta && typeof opMeta === "object" && "serialNumber" in opMeta
			? opMeta.serialNumber
			: undefined;
	if (typeof opSerial === "string" && opSerial.length > 0) {
		const [certByOp] = await tx
			.select()
			.from(giftCertificates)
			.where(
				and(
					eq(giftCertificates.organizationId, orgId),
					eq(giftCertificates.serialNumber, opSerial),
				),
			)
			.limit(1);
		if (certByOp) return certByOp;
	}

	const [existingQueue] = await tx
		.select({ payloadJson: fiscalReceiptQueue.payloadJson })
		.from(fiscalReceiptQueue)
		.where(
			and(
				eq(fiscalReceiptQueue.organizationId, orgId),
				sql`${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${clientMutationId}`,
			),
		)
		.limit(1);
	const queuePayload = existingQueue?.payloadJson;
	const queueCertNum =
		queuePayload && typeof queuePayload === "object" && "certificateNumber" in queuePayload
			? queuePayload.certificateNumber
			: undefined;
	if (typeof queueCertNum === "string" && queueCertNum.length > 0) {
		const [certByQueue] = await tx
			.select()
			.from(giftCertificates)
			.where(
				and(
					eq(giftCertificates.organizationId, orgId),
					eq(giftCertificates.serialNumber, queueCertNum),
				),
			)
			.limit(1);
		if (certByQueue) return certByQueue;
	}

	return null;
}

function formatCertificateSerialCanonical(rawSerial: string): string {
	const cleaned = rawSerial.replace(/[\s-]/g, "");
	if (!/^\d{16}$/.test(cleaned)) {
		return rawSerial.trim();
	}
	return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}-${cleaned.slice(12, 16)}`;
}

function resolveAdvanceTaxationSystem(taxSystem: string): Ffd12TaxationSystem {
	switch (taxSystem) {
		case "osn":
			return "osn";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
			return "esxn";
		case "patent":
			return "psn";
		case "usn_income":
		default:
			return "usn_income";
	}
}

export function resolveEndOfDayAfterDaysInClinicTz(
	daysAhead: number,
	clinicTz: string,
	now: Date = new Date(),
): Date {
	const resolvedTz = resolveValidIanaTimeZone(clinicTz);
	const todayYmd = getClinicTodayYmd(resolvedTz, now);
	const targetYmd = shiftCalendarDay(todayYmd, Math.max(0, Math.trunc(daysAhead)));
	const { endUtc } = getClinicDayBoundsUtc(targetYmd, resolvedTz);
	return new Date(endUtc.getTime() - 1);
}

/**
 * Выпуск нового подарочного сертификата с 16-значным Luhn-номером.
 * Фискализация аванса по 54-ФЗ (тег 1214: Аванс, предмет расчета тег 1212 = 10).
 * Поддержка розничной продажи без карты пациента (ст. 1.2, 4.7 54-ФЗ).
 */
export async function executeIssueGiftCertificate(
	orgId: string,
	data: IssueCertificateBody,
	clientMutationId?: string | null | undefined,
	txClient?: TenantDb | undefined,
	cashierFullName?: string | null | undefined,
): Promise<FormattedCertificateDto | null> {
	// ВАЖНО: parseKopecks умножает integer-рубли на 100! Если клиент передал nominalKopecks,
	// это уже копейки — переводить повторно через parseKopecks нельзя (была 100x-инфляция суммы!).
	const nominalKopExact = data.nominalKopecks != null
		? (() => {
				assertIntegerKopecks(data.nominalKopecks);
				return data.nominalKopecks;
			})()
		: data.nominalRub != null
			? rublesToKopecks(data.nominalRub)
			: parseKopecks(0);
	if (!Number.isInteger(nominalKopExact) || nominalKopExact <= 0) {
		throw new CertificateIssuanceError(
			"Номинал подарочного сертификата должен быть строго больше нуля",
			400,
			"InvalidCertificateNominal",
		);
	}
	const nominalRub = kopecksToRubles(nominalKopExact);
	const nominalRubNum = Number(nominalRub);
	const expiresInDays = data.expiresInDays ?? 365;
	const {
		purchaserPatientId,
		purchaserName,
		recipientPatientId,
		recipientName,
		recipientPhone,
		notes,
	} = data;

	const serialNumber = generateLuhn16Certificate();

	const execute = async (tx: TenantDb) => {
		if (clientMutationId) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cert_issue:' || ${clientMutationId}))`,
			);
			const existingCert = await findIssuedCertificateByMutationId(
				tx,
				orgId,
				clientMutationId,
				true,
			);
			if (existingCert) {
				return formatIssuedCertificateDto(existingCert, true);
			}
		}

		const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		const expiresAt = resolveEndOfDayAfterDaysInClinicTz(expiresInDays, clinicTz);

		let resolvedPurchaserName = purchaserName ?? null;
		if (purchaserPatientId) {
			const [p] = await tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, purchaserPatientId)))
				.limit(1);
			if (!p) {
				throw new CertificateIssuanceError(
					"Покупатель (пациент) не найден в клинике",
					404,
					"PatientNotFound",
				);
			}
			if (!resolvedPurchaserName) {
				resolvedPurchaserName = p.fullName;
			}
		}

		if (recipientPatientId) {
			const [recipient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, recipientPatientId)))
				.limit(1);
			if (!recipient) {
				throw new CertificateIssuanceError(
					"Получатель (пациент) не найден в клинике",
					404,
					"PatientNotFound",
				);
			}
		}

		// Разрешение покупателя: если передан purchaserPatientId — привязываем к карте.
		// Если розничная продажа без заведения карты (ст. 1.2, 4.7 54-ФЗ) — purchaserPatientId: null,
		// без создания мусорных фейковых записей с +70000000000 в клинической таблице patients.
		const effectivePurchaserId = purchaserPatientId ?? null;
		const displayName = resolvedPurchaserName || (effectivePurchaserId ? "Пациент" : "Розничный покупатель");

		const nominalBig = BigInt(nominalKopExact);
		const effectivePaymentMethod = data.paymentMethod ?? "card";
		const dbPaymentMethod = effectivePaymentMethod === "sbp" ? "online" : effectivePaymentMethod;
		const certDocNumber = `CERT-SALE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
		const operatorName = await resolveEffectiveCashierFullName(tx, orgId, cashierFullName);
		let paymentId: string | null = null;
		if (effectivePurchaserId) {
			const [payment] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: effectivePurchaserId,
					amountKopecks: nominalBig,
					method: dbPaymentMethod,
					status: "paid",
					paidAt: new Date(),
					note: `Продажа подарочного сертификата ${serialNumber} (тег 1214: Аванс, предмет расчета 1212 = 10)`,
					clientMutationId: clientMutationId ?? null,
				})
				.returning({ id: payments.id });
			paymentId = payment?.id ?? null;
		}

		// Наличные идут в ящик «main», безналичные (карта / СБП) — строго в безналичный/СБП ящик,
		// чтобы розничная продажа сертификата без карты пациента никогда не терялась из выручки.
		if (effectivePaymentMethod === "cash") {
			const [cashDeskBox] = await tx
				.select()
				.from(cashBoxes)
				.where(
					and(
						eq(cashBoxes.organizationId, orgId),
						eq(cashBoxes.type, "main"),
						eq(cashBoxes.isLocked, false),
					),
				)
				.orderBy(asc(cashBoxes.id))
				.limit(1)
				.for("update");

			if (cashDeskBox) {
				const currentBalKop = BigInt(cashDeskBox.balanceKopecks ?? 0n);
				const newBalanceKop = currentBalKop + nominalBig;
				const shiftId = await addCashBoxShiftDelta({
					tx,
					organizationId: orgId,
					cashBoxId: cashDeskBox.id,
					kind: "income",
					deltaKopecks: Number(nominalKopExact),
				});
				await tx.insert(cashOperations).values({
					organizationId: orgId,
					cashBoxId: cashDeskBox.id,
					shiftId,
					operationType: "income",
					amountKopecks: nominalBig,
					balanceBeforeKopecks: currentBalKop,
					balanceAfterKopecks: newBalanceKop,
					patientId: effectivePurchaserId,
					kkmDocNumber: certDocNumber,
					reasonText: `Продажа подарочного сертификата №${serialNumber} (тег 1214: Аванс, предмет расчета 1212 = 10)`,
					operatorName,
					metadata: {
						tenderType: "certificate_sale",
						paymentMethod: effectivePaymentMethod,
						serialNumber,
						...(clientMutationId ? { idempotencyKey: clientMutationId } : {}),
					},
				});
				await tx
					.update(cashBoxes)
					.set({
						balanceKopecks: newBalanceKop,
						updatedAt: new Date(),
					})
					.where(and(eq(cashBoxes.id, cashDeskBox.id), eq(cashBoxes.organizationId, orgId)));
			}
		} else {
			const orgBoxes = await tx
				.select()
				.from(cashBoxes)
				.where(
					and(
						eq(cashBoxes.organizationId, orgId),
						eq(cashBoxes.isLocked, false),
					),
				)
				.orderBy(asc(cashBoxes.id))
				.for("update");
			const cashlessBox =
				(effectivePaymentMethod === "sbp"
					? orgBoxes.find((b) => b.type === "sbp" && b.type !== "main")
					: undefined) ??
				orgBoxes.find((b) => b.type === "cashless" || b.type === "bank_account") ??
				orgBoxes.find((b) => b.isCashless && b.type !== "main" && b.type !== "dms" && b.type !== "insurance");

			if (cashlessBox) {
				const currentBalKop = BigInt(cashlessBox.balanceKopecks ?? 0n);
				const newBalanceKop = currentBalKop + nominalBig;
				const shiftId = await addCashBoxShiftDelta({
					tx,
					organizationId: orgId,
					cashBoxId: cashlessBox.id,
					kind: "income",
					deltaKopecks: Number(nominalKopExact),
				});
				await tx.insert(cashOperations).values({
					organizationId: orgId,
					cashBoxId: cashlessBox.id,
					shiftId,
					operationType: "income",
					amountKopecks: nominalBig,
					balanceBeforeKopecks: currentBalKop,
					balanceAfterKopecks: newBalanceKop,
					patientId: effectivePurchaserId,
					kkmDocNumber: certDocNumber,
					reasonText: `Безналичная продажа подарочного сертификата №${serialNumber} (тег 1214: Аванс, предмет расчета 1212 = 10)`,
					operatorName,
					metadata: {
						tenderType: "certificate_sale",
						paymentMethod: effectivePaymentMethod,
						serialNumber,
						...(clientMutationId ? { idempotencyKey: clientMutationId } : {}),
					},
				});
				await tx
					.update(cashBoxes)
					.set({
						balanceKopecks: newBalanceKop,
						updatedAt: new Date(),
					})
					.where(and(eq(cashBoxes.id, cashlessBox.id), eq(cashBoxes.organizationId, orgId)));
			}
		}

		// Фискализация чека продажи по ФФД 1.2 (тег 1214 = 3 Аванс, тег 1212 = 10 Платеж/Аванс)
		const orgClinics = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.orderBy(asc(clinics.id))
			.limit(2);
		const taxClinicId = orgClinics.length === 1 ? orgClinics[0]?.id ?? null : null;
		const taxProfile = await resolveClinicTaxProfile(tx, orgId, taxClinicId);
		const taxationSystem = resolveAdvanceTaxationSystem(taxProfile.taxSystem);
		const tag1055 = FFD12_TAG_1055_TAXATION_CODES[taxationSystem];
		const resolvedAdvanceTax = resolvePositionTaxation(taxProfile, {
			fiscalCategory: "advance_deposit",
		});
		const advanceVatRate: Ffd12VatRate = resolvedAdvanceTax.vatRate;
		const tag1199 = FFD12_TAG_1199_VAT_CODES[advanceVatRate];
		const totalFormatted = kopecksToNumericString(nominalBig);
		const cashKopNum = effectivePaymentMethod === "cash" ? Number(nominalKopExact) : 0;
		const cardKopNum = effectivePaymentMethod === "card" ? Number(nominalKopExact) : 0;
		const sbpKopNum = effectivePaymentMethod === "sbp" ? Number(nominalKopExact) : 0;
		const electronicKopNum = cardKopNum + sbpKopNum;
		const certSaleItemName = `Подарочный сертификат №${serialNumber}`;

		await tx.insert(fiscalReceiptQueue).values({
			organizationId: orgId,
			paymentId: paymentId ?? undefined,
			clientMutationId: clientMutationId ?? null,
			receiptType: "income",
			status: "pending_print",
			payloadJson: {
				tag1054_operationType: 1,
				tag1055_taxationSystem: tag1055,
				tag1021_cashierName: operatorName,
				tag1008_customerContact: recipientPhone ?? "",
				tag1227_customerName: displayName,
				tag1020_totalRub: totalFormatted,
				totalKopecks: Number(nominalKopExact),
				payments: {
					tag1031_cashRub: kopecksToNumericString(cashKopNum),
					cashKopecks: cashKopNum,
					tag1081_electronicRub: kopecksToNumericString(electronicKopNum),
					electronicCardKopecks: cardKopNum,
					sbpKopecks: sbpKopNum,
					tag1215_prepaidAdvanceOffsetRub: "0.00",
					prepaidKopecks: 0,
				},
				items: [
					{
						name: certSaleItemName,
						priceKopecks: Number(nominalKopExact),
						quantity: 1,
						amountKopecks: Number(nominalKopExact),
						tag1030_subjectName: certSaleItemName,
						tag1079_unitPriceRub: totalFormatted,
						tag1023_quantity: 1,
						tag1043_amountRub: totalFormatted,
						tag1212_paymentSubject: 10,
						tag1214_paymentMethod: 3,
						tag1199_vatRate: tag1199,
						tag2108_quantityMeasure: 0,
						tag1222_agentSign: null,
						isMedicalTaxDeductible: false,
						taxDeductionCode: null,
					},
				],
				taxDeductionCategory: "1",
				amountRub: nominalRubNum,
				amountKopecks: Number(nominalKopExact),
				method: effectivePaymentMethod,
				calculationSubjectTag1212: 10,
				calculationMethodTag1214: 3,
				subjectType: 10,
				advancePaymentRub: nominalRubNum,
				certificateNumber: serialNumber,
				patientId: effectivePurchaserId,
				patientName: displayName,
				clientMutationId: clientMutationId ?? null,
				note: `Продажа подарочного сертификата ${serialNumber} (тег 1214: Аванс, тег 1212: 10)`,
			},
			retryCount: 0,
		});

		const [created] = await tx
			.insert(giftCertificates)
			.values({
				organizationId: orgId,
				serialNumber,
				nominalKopecks: nominalBig,
				initialBalanceKopecks: nominalBig,
				currentBalanceKopecks: nominalBig,
				purchaserPatientId: effectivePurchaserId,
				purchaserName: resolvedPurchaserName || displayName,
				recipientPatientId: recipientPatientId || null,
				recipientName: recipientName || null,
				recipientPhone: recipientPhone || null,
				status: "active",
				expiresAt,
				notes: notes || `Подарочный сертификат на сумму ${formatKopecksToRub(nominalBig)}`,
				relatedPaymentId: paymentId || null,
			})
			.returning();

		if (!created) return null;
		return formatIssuedCertificateDto(created, false);
	};

	const execTenant = () =>
		txClient ? withSavepoint(txClient, execute) : withTenantWriteCtx(orgId, execute);

	if (clientMutationId) {
		try {
			return await execTenant();
		} catch (err) {
			if (isPgUniqueViolation(err)) {
				const lookupReplay = async (tx: TenantDb) => {
					const existingCert = await findIssuedCertificateByMutationId(
						tx,
						orgId,
						clientMutationId,
						false,
					);
					return existingCert ? formatIssuedCertificateDto(existingCert, true) : null;
				};
				const replayed = txClient
					? await lookupReplay(txClient)
					: await withTenantReadCtx(orgId, lookupReplay);
				if (replayed) return replayed;
			}
			throw err;
		}
	}

	return execTenant();
}

/**
 * Поиск сертификата по номеру (чистый READ без побочных мутаций статуса).
 */
export async function lookupGiftCertificateBySerial(
	orgId: string,
	rawSerial: string,
	txClient?: TenantDb | undefined,
	asOfDate: Date = new Date(),
): Promise<{ readonly found: boolean; readonly certificate?: FormattedCertificateDto | undefined }> {
	const cleaned = rawSerial.replace(/[\s-]/g, "");
	const canonicalFormatted = formatCertificateSerialCanonical(rawSerial);

	const run = async (tx: TenantDb) => {
		const [cert] = await tx
			.select()
			.from(giftCertificates)
			.where(
				and(
					eq(giftCertificates.organizationId, orgId),
					sql`REPLACE(REPLACE(${giftCertificates.serialNumber}, '-', ''), ' ', '') = ${cleaned}`,
				),
			)
			.limit(1);

		if (!cert) {
			return { found: false };
		}

		const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		const isExpired = isExpiredInClinicTimeZone(cert.expiresAt, clinicTz, asOfDate);
		const effectiveStatus = isExpired && cert.status === "active" ? "expired" : cert.status;

		const nomKop = Number(cert.nominalKopecks ?? 0);
		const curBalKop = Number(cert.currentBalanceKopecks ?? 0);

		return {
			found: true,
			certificate: {
				id: cert.id,
				serialNumber: canonicalFormatted,
				nominalRub: kopecksToRubles(nomKop),
				currentBalanceRub: kopecksToRubles(curBalKop),
				nominalKop: nomKop,
				currentBalanceKop: curBalKop,
				status: effectiveStatus,
				issuedAtIso: cert.issuedAt.toISOString(),
				expiresAtIso: cert.expiresAt.toISOString(),
				purchaserName: cert.purchaserName,
				recipientName: cert.recipientName,
				recipientPhone: cert.recipientPhone,
				notes: cert.notes,
			},
		};
	};

	return txClient ? run(txClient) : withTenantReadCtx(orgId, run);
}
