import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { kopecksToRubles, resolveValidIanaTimeZone, rublesToKopecks, sumKopecks } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import type { TenantDb } from "../../../../db/rls.js";
import {
	invoiceItems,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
} from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { formatCanonicalInvoiceNumber, formatInvoiceNumber } from "../../../invoiceRoutes/invoiceCalculationHelpers.js";
import { calculateEffectivePlanDiscount } from "../treatmentPlanTotalsCalculator.js";
import { chunkBatchRows } from "./treatmentPlanBatchUpdate.js";

export interface CreatedInvoiceSummary {
	id: string;
	number: string;
	invoiceNumber: string;
	patientId: string;
	patientName: string;
	treatmentPlanId: string | null;
	visitId: string | null;
	totalAmountRub: number;
	status: string;
	issuedAt: string;
	createdAt: string;
	items: Array<{
		id: string;
		name: string;
		quantity: number;
		unitPriceRub: number;
		priceRub: number;
		serviceCode?: string | undefined;
		toothCode?: string | undefined;
	}>;
}

export async function createInvoiceForApprovedPlan(
	tx: TenantDb,
	params: {
		organizationId: string;
		patientId: string;
		planId: string;
		planName: string;
		planTotalPriceRub?: string | number | null;
		discountMode?: string | null | undefined;
		planDiscountPercent?: number | null | undefined;
		planDiscountRub?: number | null | undefined;
		planDiscountKopecks?: bigint | number | null | undefined;
		totalPriceKopecks?: bigint | number | null | undefined;
		planDiscountDistributed?: boolean | undefined;
	},
): Promise<CreatedInvoiceSummary> {
	const { organizationId, patientId, planId, planName, planTotalPriceRub } = params;
	const now = new Date();
	const resolvedClinicTz = resolveValidIanaTimeZone(
		await clinicTimeZone(organizationId, tx),
		DEFAULT_CLINIC_TIMEZONE,
	);

	// Сериализуем создание счёта для пары (organizationId, planId), т.к. SELECT ... FOR UPDATE при 0 строках не блокирует конкурентную вставку.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`plan_approve_invoice:${organizationId}:${planId}`}::text, 0))`,
	);

	// [W13-BIZ-12] Исключаем voided/cancelled счета при проверке идемпотентности повторного утверждения плана
	const [existingInvoice] = await tx
		.select()
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, organizationId),
				eq(patientInvoices.treatmentPlanId, planId),
				notInArray(patientInvoices.status, ["voided", "cancelled"]),
			),
		)
		.orderBy(asc(patientInvoices.id))
		.for("update")
		.limit(1);

	if (existingInvoice) {
		const existingItems = await tx
			.select()
			.from(invoiceItems)
			.where(
				and(
					eq(invoiceItems.organizationId, organizationId),
					eq(invoiceItems.invoiceId, existingInvoice.id),
				),
			);

		const [patient] = await tx
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
			.limit(1);

		const issuedYear = getClinicWallClockParts(
			existingInvoice.issuedAt ? new Date(existingInvoice.issuedAt) : now,
			resolvedClinicTz,
		).year;
		const deterministicReplayNumber = formatCanonicalInvoiceNumber(existingInvoice.id, issuedYear);

		return {
			id: existingInvoice.id,
			number: deterministicReplayNumber,
			invoiceNumber: deterministicReplayNumber,
			patientId,
			patientName: patient?.fullName?.trim() || "",
			treatmentPlanId: planId,
			visitId: existingInvoice.visitId,
			totalAmountRub: kopecksToRubles(existingInvoice.totalPriceKopecks ?? 0n),
			status: existingInvoice.status || "draft",
			issuedAt: existingInvoice.issuedAt ? new Date(existingInvoice.issuedAt).toISOString() : now.toISOString(),
			createdAt: existingInvoice.createdAt ? new Date(existingInvoice.createdAt).toISOString() : now.toISOString(),
			items: existingItems.map((it) => ({
				id: it.id,
				name: it.name,
				quantity: Number(it.quantity || 1),
				unitPriceRub: kopecksToRubles(it.unitPriceKopecks || 0),
				priceRub: kopecksToRubles(it.totalPriceKopecks || 0),
				serviceCode: it.serviceCode || undefined,
				toothCode: it.toothCode || undefined,
			})),
		};
	}

	const invoiceId = randomUUID();

	const planItems = await tx
		.select()
		.from(treatmentPlanItemsNew)
		.where(
			and(
				eq(treatmentPlanItemsNew.planId, planId),
				eq(treatmentPlanItemsNew.organizationId, organizationId),
			),
		);

	const [patient] = await tx
		.select({ id: patients.id, fullName: patients.fullName })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	const patientName = patient?.fullName?.trim() || "";
	const invoiceNumber =
		formatInvoiceNumber("invoice", patientId) ||
		formatCanonicalInvoiceNumber(invoiceId, getClinicWallClockParts(now, resolvedClinicTz).year);

	let totalAmountKopecks = 0;
	const returnedItems: CreatedInvoiceSummary["items"] = [];
	const itemsToInsert: Array<typeof invoiceItems.$inferInsert> = [];

	if (planItems.length > 0) {
		const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		const nonUuidCodes = Array.from(
			new Set(
				planItems
					.map((it) => it.priceId?.trim().toUpperCase())
					.filter((code): code is string => Boolean(code && !uuidPattern.test(code))),
			),
		);
		const catalogIdByCode = new Map<string, string>();
		if (nonUuidCodes.length > 0) {
			const matchedCatalogRows = await tx
				.select({
					id: serviceCatalogItems.id,
					code: serviceCatalogItems.code,
					order804nCode: serviceCatalogItems.order804nCode,
				})
				.from(serviceCatalogItems)
				.where(
					and(
						eq(serviceCatalogItems.organizationId, organizationId),
						eq(serviceCatalogItems.isActive, true),
						or(
							inArray(sql`upper(btrim(${serviceCatalogItems.code}))`, nonUuidCodes),
							inArray(sql`upper(btrim(${serviceCatalogItems.order804nCode}))`, nonUuidCodes),
						),
					),
				)
				.orderBy(asc(serviceCatalogItems.id));
			for (const row of matchedCatalogRows) {
				const codeKey = row.code.trim().toUpperCase();
				if (codeKey && !catalogIdByCode.has(codeKey)) catalogIdByCode.set(codeKey, row.id);
				const orderKey = row.order804nCode?.trim().toUpperCase();
				if (orderKey && !catalogIdByCode.has(orderKey)) catalogIdByCode.set(orderKey, row.id);
			}
		}

		let sumOfLineDiscountsKopecks = 0;
		const rawLineData = planItems.map((it) => {
			const qty = Math.max(1, it.quantity || 1);
			const unitPrice = Number(it.price || 0);
			const lineDiscountRub = Number(it.discount || 0);
			const unitPriceKopecks =
				it.priceKopecks != null && (Number(it.priceKopecks) > 0 || unitPrice <= 0)
					? Number(it.priceKopecks)
					: rublesToKopecks(unitPrice);
			const lineDiscountKopecks =
				it.discountKopecks != null && (Number(it.discountKopecks) > 0 || lineDiscountRub <= 0)
					? Number(it.discountKopecks)
					: rublesToKopecks(lineDiscountRub);
			sumOfLineDiscountsKopecks += lineDiscountKopecks;
			const lineBaseKopecks = Math.max(0, unitPriceKopecks * qty - lineDiscountKopecks);
			return {
				it,
				qty,
				unitPriceKopecks,
				lineBaseKopecks,
			};
		});

		const sumOfLinesKopecks = sumKopecks(rawLineData.map((l) => l.lineBaseKopecks));
		// Если вызывающий код явно указал planDiscountDistributed, верим ему.
		// Иначе не вычитаем скидку второй раз, только когда totalPriceKopecks уже равен сумме строк после построчной скидки.
		const hasLineDiscountsAlreadyApplied =
			params.planDiscountDistributed === true ||
			(params.planDiscountDistributed !== false &&
				sumOfLineDiscountsKopecks > 0 &&
				params.totalPriceKopecks != null &&
				Number(params.totalPriceKopecks) === sumOfLinesKopecks);
		const effectiveDiscount = hasLineDiscountsAlreadyApplied
			? { discountKopecks: 0, finalTotalKopecks: sumOfLinesKopecks }
			: calculateEffectivePlanDiscount({
					baseTotalKopecks: sumOfLinesKopecks,
					discountMode: params.discountMode ?? "plan_fixed",
					planDiscountPercent: Number(params.planDiscountPercent ?? 0),
					planDiscountRub: Number(params.planDiscountRub ?? 0),
					planDiscountKopecks: params.planDiscountKopecks,
				});

		const targetFinalTotalKopecks = effectiveDiscount.finalTotalKopecks;
		const totalDiscountToApplyKopecks = effectiveDiscount.discountKopecks;
		let remainingDiscountKopecks = totalDiscountToApplyKopecks;

		for (let i = 0; i < rawLineData.length; i++) {
			const line = rawLineData[i];
			if (!line) continue;
			let lineAdditionalDiscountKopecks = 0;

			if (totalDiscountToApplyKopecks > 0 && sumOfLinesKopecks > 0) {
				if (i === rawLineData.length - 1) {
					lineAdditionalDiscountKopecks = Math.min(line.lineBaseKopecks, remainingDiscountKopecks);
				} else {
					lineAdditionalDiscountKopecks = Math.min(
						line.lineBaseKopecks,
						Math.round((line.lineBaseKopecks * totalDiscountToApplyKopecks) / sumOfLinesKopecks),
					);
					lineAdditionalDiscountKopecks = Math.min(lineAdditionalDiscountKopecks, remainingDiscountKopecks);
				}
				remainingDiscountKopecks -= lineAdditionalDiscountKopecks;
			}

			const lineFinalKopecks = Math.max(0, line.lineBaseKopecks - lineAdditionalDiscountKopecks);
			const lineFinalRub = kopecksToRubles(lineFinalKopecks);
			const fullLinePriceKopecks = line.unitPriceKopecks * line.qty;
			const totalLineDiscountKopecks = Math.max(0, fullLinePriceKopecks - lineFinalKopecks);
			const effectiveDiscountPercent = fullLinePriceKopecks > 0
				? Math.min(100, Math.round((totalLineDiscountKopecks / fullLinePriceKopecks) * 100))
				: 0;

			const itemId = randomUUID();

			const rawPriceId = line.it.priceId?.trim() || "";
			const resolvedPriceListItemId = uuidPattern.test(rawPriceId)
				? rawPriceId
				: rawPriceId
					? (catalogIdByCode.get(rawPriceId.toUpperCase()) ?? null)
					: null;

			itemsToInsert.push({
				id: itemId,
				organizationId,
				invoiceId,
				priceListItemId: resolvedPriceListItemId,
				name: line.it.name || "Стоматологическая услуга плана лечения",
				quantity: String(line.qty),
				unitPriceKopecks: BigInt(line.unitPriceKopecks),
				discountPercent: String(effectiveDiscountPercent),
				totalPriceKopecks: BigInt(lineFinalKopecks),
				serviceCode: line.it.priceId || null,
				toothCode: line.it.toothNumber ? String(line.it.toothNumber) : null,
				createdAt: now,
			});

			returnedItems.push({
				id: itemId,
				name: line.it.name || "Стоматологическая услуга плана лечения",
				quantity: line.qty,
				unitPriceRub: kopecksToRubles(line.unitPriceKopecks),
				priceRub: lineFinalRub,
				serviceCode: line.it.priceId || undefined,
				toothCode: line.it.toothNumber ? String(line.it.toothNumber) : undefined,
			});
		}

		totalAmountKopecks = targetFinalTotalKopecks;
	} else {
		const rawTotalRub = Number(planTotalPriceRub || 0);
		const planDiscountKopNum =
			params.planDiscountKopecks != null ? Number(params.planDiscountKopecks) : 0;
		const hasAuthoritativeTotalKopecks =
			params.totalPriceKopecks != null &&
			(Number(params.totalPriceKopecks) > 0 || planDiscountKopNum > 0);
		const grossKopecks = hasAuthoritativeTotalKopecks
			? Number(params.totalPriceKopecks) + planDiscountKopNum
			: rublesToKopecks(rawTotalRub);

		const effectiveDiscount = calculateEffectivePlanDiscount({
			baseTotalKopecks: grossKopecks,
			discountMode: params.discountMode ?? "plan_fixed",
			planDiscountPercent: Number(params.planDiscountPercent ?? 0),
			planDiscountRub: Number(params.planDiscountRub ?? 0),
			planDiscountKopecks: params.planDiscountKopecks,
		});

		const finalTotalKopecks = effectiveDiscount.finalTotalKopecks;
		totalAmountKopecks = finalTotalKopecks;
		const totalAmountRub = kopecksToRubles(finalTotalKopecks);
		const itemId = randomUUID();
		const discountPercent = grossKopecks > 0
			? Math.min(100, Math.round((effectiveDiscount.discountKopecks / grossKopecks) * 100))
			: 0;

		itemsToInsert.push({
			id: itemId,
			organizationId,
			invoiceId,
			name: `План лечения: «${planName}»`,
			quantity: "1",
			unitPriceKopecks: BigInt(grossKopecks),
			discountPercent: String(discountPercent),
			totalPriceKopecks: BigInt(finalTotalKopecks),
			createdAt: now,
		});

		returnedItems.push({
			id: itemId,
			name: `План лечения: «${planName}»`,
			quantity: 1,
			unitPriceRub: kopecksToRubles(grossKopecks),
			priceRub: totalAmountRub,
		});
	}

	const finalTotalAmountRub = kopecksToRubles(totalAmountKopecks);

	await tx.insert(patientInvoices).values({
		id: invoiceId,
		organizationId,
		patientId,
		treatmentPlanId: planId,
		visitId: null,
		totalPriceKopecks: BigInt(totalAmountKopecks),
		status: "draft",
		issuedAt: now,
		createdAt: now,
	});

	for (const chunk of chunkBatchRows(itemsToInsert)) {
		await tx.insert(invoiceItems).values(chunk);
	}

	return {
		id: invoiceId,
		number: invoiceNumber,
		invoiceNumber,
		patientId,
		patientName,
		treatmentPlanId: planId,
		visitId: null,
		totalAmountRub: finalTotalAmountRub,
		status: "draft",
		issuedAt: now.toISOString(),
		createdAt: now.toISOString(),
		items: returnedItems,
	};
}
