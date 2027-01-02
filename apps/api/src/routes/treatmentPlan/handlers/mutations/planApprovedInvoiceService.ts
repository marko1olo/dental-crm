import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import {
	allocateGlobalDiscountCents,
	formatDiscountPercent,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	safeParseKopecks,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { requireSafeKopecksNumber } from "../../../../core/safeJson.js";
import type { TenantDb } from "../../../../db/rls.js";
import {
	invoiceItems,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
} from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { formatCanonicalInvoiceNumber } from "../../../invoiceRoutes/invoiceCalculationHelpers.js";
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
	const issuedYear = getClinicWallClockParts(now, resolvedClinicTz).year;
	const invoiceNumber = formatCanonicalInvoiceNumber(invoiceId, issuedYear);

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

		let sumOfLineDiscountsKopecksBig = 0n;
		const rawLineData = planItems.map((it, idx) => {
			const rawQty = it.quantity ?? 1;
			if (typeof rawQty !== "number" || !Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 1) {
				throw new RangeError(
					`Количество позиции плана "${it.name || it.id}" должно быть целым положительным числом (получено: ${String(rawQty)}).`,
				);
			}
			const qty = rawQty;
			const qtyBig = BigInt(qty);
			const storedUnitKop =
				it.priceKopecks != null
					? BigInt(
							requireSafeKopecksNumber(
								it.priceKopecks,
								"treatment_plan_items_new.price_kopecks",
							),
						)
					: 0n;
			const legacyUnitKop =
				storedUnitKop === 0n && it.price !== null && it.price !== undefined
					? BigInt(safeParseKopecks(it.price) ?? 0)
					: 0n;
			const unitPriceKopecksBig = storedUnitKop > 0n ? storedUnitKop : legacyUnitKop;
			if (unitPriceKopecksBig < 0n) {
				throw new RangeError("Цена позиции плана не может быть отрицательной.");
			}

			const storedDiscKop =
				it.discountKopecks != null
					? BigInt(
							requireSafeKopecksNumber(
								it.discountKopecks,
								"treatment_plan_items_new.discount_kopecks",
							),
						)
					: 0n;
			const legacyDiscKop =
				storedDiscKop === 0n && it.discount !== null && it.discount !== undefined
					? BigInt(safeParseKopecks(it.discount) ?? 0)
					: 0n;
			const lineDiscountKopecksBig = storedDiscKop > 0n ? storedDiscKop : legacyDiscKop;
			if (lineDiscountKopecksBig < 0n) {
				throw new RangeError("Скидка позиции плана не может быть отрицательной.");
			}

			sumOfLineDiscountsKopecksBig += lineDiscountKopecksBig;
			const grossLineKopecksBig = unitPriceKopecksBig * qtyBig;
			const lineBaseKopecksBig =
				grossLineKopecksBig > lineDiscountKopecksBig
					? grossLineKopecksBig - lineDiscountKopecksBig
					: 0n;
			return {
				key: it.id || `line-${idx}`,
				it,
				qty,
				unitPriceKopecksBig,
				grossLineKopecksBig,
				lineBaseKopecksBig,
			};
		});

		const sumOfLinesKopecksBig = rawLineData.reduce(
			(acc, line) => acc + line.lineBaseKopecksBig,
			0n,
		);
		const sumOfLinesKopecks = requireSafeKopecksNumber(
			sumOfLinesKopecksBig,
			"invoice_items.sum_of_lines_kopecks",
		);
		// Если вызывающий код явно указал planDiscountDistributed, верим ему.
		// Иначе не вычитаем скидку второй раз, только когда totalPriceKopecks уже равен сумме строк после построчной скидки.
		const hasLineDiscountsAlreadyApplied =
			params.planDiscountDistributed === true ||
			(params.planDiscountDistributed !== false &&
				sumOfLineDiscountsKopecksBig > 0n &&
				params.totalPriceKopecks != null &&
				BigInt(params.totalPriceKopecks) === sumOfLinesKopecksBig);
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
		const allocatedDiscounts = allocateGlobalDiscountCents(
			rawLineData.map((line) => ({
				id: line.key,
				amountCents: line.lineBaseKopecksBig,
			})),
			BigInt(totalDiscountToApplyKopecks),
		);

		for (const line of rawLineData) {
			const lineAdditionalDiscountKopecksBig = allocatedDiscounts.get(line.key) ?? 0n;
			const lineFinalKopecksBig =
				line.lineBaseKopecksBig > lineAdditionalDiscountKopecksBig
					? line.lineBaseKopecksBig - lineAdditionalDiscountKopecksBig
					: 0n;
			const lineFinalRub = kopecksToRubles(lineFinalKopecksBig);
			const totalLineDiscountKopecksBig =
				line.grossLineKopecksBig > lineFinalKopecksBig
					? line.grossLineKopecksBig - lineFinalKopecksBig
					: 0n;
			const effectiveDiscountPercent = formatDiscountPercent(
				line.grossLineKopecksBig,
				totalLineDiscountKopecksBig,
			);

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
				unitPriceKopecks: line.unitPriceKopecksBig,
				discountPercent: effectiveDiscountPercent,
				totalPriceKopecks: lineFinalKopecksBig,
				serviceCode: line.it.priceId || null,
				toothCode: line.it.toothNumber ? String(line.it.toothNumber) : null,
				createdAt: now,
			});

			returnedItems.push({
				id: itemId,
				name: line.it.name || "Стоматологическая услуга плана лечения",
				quantity: line.qty,
				unitPriceRub: kopecksToRubles(line.unitPriceKopecksBig),
				priceRub: lineFinalRub,
				serviceCode: line.it.priceId || undefined,
				toothCode: line.it.toothNumber ? String(line.it.toothNumber) : undefined,
			});
		}

		totalAmountKopecks = targetFinalTotalKopecks;
	} else {
		const planDiscountKopSafe =
			params.planDiscountKopecks != null
				? requireSafeKopecksNumber(
						params.planDiscountKopecks,
						"treatment_plans.plan_discount_kopecks",
					)
				: 0;
		const hasAuthoritativeTotalKopecks =
			params.totalPriceKopecks != null &&
			(BigInt(params.totalPriceKopecks) > 0n || planDiscountKopSafe > 0);
		const authoritativeNetKopecks = hasAuthoritativeTotalKopecks
			? requireSafeKopecksNumber(
					params.totalPriceKopecks ?? 0n,
					"treatment_plans.total_price_kopecks",
				)
			: (safeParseKopecks(planTotalPriceRub ?? 0) ?? 0);
		const isDiscountDisabled =
			params.discountMode === "none" || params.discountMode === "on_selection";
		// В treatment_plans.total_price_kopecks хранится net-сумма; восстанавливаем gross
		// только когда скидка активна и положительный planDiscountKopecks уже вычтен из net.
		// Если planDiscountKopecks === 0n, а задан только planDiscountPercent > 0, считаем
		// переданную сумму уже валовой и применяем процентную скидку ниже.
		const grossKopecks =
			hasAuthoritativeTotalKopecks && !isDiscountDisabled && planDiscountKopSafe > 0
				? authoritativeNetKopecks + planDiscountKopSafe
				: authoritativeNetKopecks;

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
		const discountPercent = formatDiscountPercent(
			BigInt(grossKopecks),
			BigInt(effectiveDiscount.discountKopecks),
		);

		itemsToInsert.push({
			id: itemId,
			organizationId,
			invoiceId,
			name: `План лечения: «${planName}»`,
			quantity: "1",
			unitPriceKopecks: BigInt(grossKopecks),
			discountPercent,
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
