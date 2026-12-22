import { and, asc, eq, notInArray } from "drizzle-orm";
import {
	type ResolvedImplantInstallationInput,
	rublesToKopecks,
	kopecksToRubles,
	parseKopecks,
	toExactKopecks,
} from "@dental/shared";
import type { DbExecutor } from "../../services/treatmentConsumables/types.js";
import {
	invoiceItems,
	patientInvoices,
	serviceCatalogItems,
	toothStateHistory,
	toothStates,
	treatmentItems,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const implantBillingLog = createApiLogger("installationBillingAndOdontogram");

type InstallationInput = ResolvedImplantInstallationInput;

function resolveCatalogPriceKopecks(item: {
	priceKopecks?: bigint | number | null;
}): bigint {
	return BigInt(item.priceKopecks ?? 0);
}

function resolveInvoiceTotalKopecks(invoice: {
	totalPriceKopecks?: bigint | number | null;
}): bigint {
	return BigInt(invoice.totalPriceKopecks ?? 0);
}

export async function linkBillingAndOdontogram(
	tx: DbExecutor,
	orgId: string,
	input: InstallationInput,
	implantCost: number | bigint,
	consumablesCost: number | bigint,
	effectiveLot: string,
	isqMean: number | null,
	protocol: string,
) {
	let operationPriceKopecks: bigint | null = null;
	let resolvedServiceCatalogItemId: string | null = null;
	let isClientPriceOverride = false;

	// Приоритет live-прайскуранта клиники в PostgreSQL (service_catalog_items) над клиентским дефолтом
	const explicitServiceCandidateId = input.serviceCatalogItemId ?? input.catalogItemId;
	if (explicitServiceCandidateId) {
		const [catalogItem] = await tx
			.select()
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.id, explicitServiceCandidateId),
					eq(serviceCatalogItems.organizationId, orgId),
				),
			)
			.limit(1);
		if (catalogItem) {
			operationPriceKopecks = resolveCatalogPriceKopecks(catalogItem);
			resolvedServiceCatalogItemId = catalogItem.id;
		}
	}

	if (operationPriceKopecks === null) {
		const [implantService] = await tx
			.select()
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					eq(serviceCatalogItems.code, "A16.07.054"),
				),
			)
			.limit(1);
		if (implantService) {
			operationPriceKopecks = resolveCatalogPriceKopecks(implantService);
			resolvedServiceCatalogItemId = implantService.id;
		}
	}

	if (operationPriceKopecks === null && input.operationPriceKopecks !== undefined && input.operationPriceKopecks !== null) {
		try {
			operationPriceKopecks = BigInt(input.operationPriceKopecks);
			isClientPriceOverride = true;
		} catch (err: unknown) {
			implantBillingLog.warn(
				{ err: safeLogError(err), operationPriceKopecks: input.operationPriceKopecks },
				"Invalid operationPriceKopecks for BigInt conversion, falling back",
			);
			operationPriceKopecks = null;
		}
	}

	if (operationPriceKopecks === null && input.operationPriceRub !== undefined && input.operationPriceRub !== null) {
		operationPriceKopecks = BigInt(rublesToKopecks(Number(input.operationPriceRub)));
		isClientPriceOverride = true;
	}

	if (isClientPriceOverride) {
		implantBillingLog.info(
			{
				organizationId: orgId,
				patientId: input.patientId,
				toothNumberFdi: input.toothNumberFdi,
				operationPriceKopecks: operationPriceKopecks?.toString() ?? "0",
			},
			"[implantBilling] Doctor client price override applied (no matching service_catalog_items row)",
		);
	}

	if (operationPriceKopecks === null) {
		operationPriceKopecks = 0n;
	}
	const operationPriceRub = kopecksToRubles(operationPriceKopecks);
	const implantCostKopecks =
		typeof implantCost === "bigint" ? implantCost : BigInt(rublesToKopecks(implantCost));
	const consumablesCostKopecks =
		typeof consumablesCost === "bigint" ? consumablesCost : BigInt(rublesToKopecks(consumablesCost));
	const implantCostRub = kopecksToRubles(implantCostKopecks);
	const consumablesCostRub = kopecksToRubles(consumablesCostKopecks);
	const totalMaterialsCostKopecks = implantCostKopecks + consumablesCostKopecks;
	const doctorGrossMarginKopecks = operationPriceKopecks - totalMaterialsCostKopecks;
	const netDoctorIncomeKopecks = doctorGrossMarginKopecks > 0n ? doctorGrossMarginKopecks : 0n;

	const totalMaterialsCostRub = kopecksToRubles(totalMaterialsCostKopecks);
	const doctorGrossMarginRub = kopecksToRubles(doctorGrossMarginKopecks);
	const netDoctorIncomeRub = kopecksToRubles(netDoctorIncomeKopecks);

	let linkedInvoiceId: string | null = null;

	if (input.invoiceId) {
		const [existingInvoice] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, input.invoiceId),
					eq(patientInvoices.organizationId, orgId),
					eq(patientInvoices.patientId, input.patientId),
					notInArray(patientInvoices.status, ["voided", "paid"]),
				),
			)
			.orderBy(asc(patientInvoices.id))
			.for("update")
			.limit(1);

		if (existingInvoice) {
			linkedInvoiceId = existingInvoice.id;
			const currentTotalKopecks = resolveInvoiceTotalKopecks(existingInvoice);
			const newTotalKopecks = currentTotalKopecks + operationPriceKopecks;
			await tx
				.update(patientInvoices)
				.set({
					totalPriceKopecks: newTotalKopecks,
				})
				.where(
					and(
						eq(patientInvoices.id, existingInvoice.id),
						eq(patientInvoices.organizationId, orgId),
					),
				);
		}
	}

	if (!linkedInvoiceId && input.visitId) {
		const [existing] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					eq(patientInvoices.visitId, input.visitId),
					eq(patientInvoices.patientId, input.patientId),
					notInArray(patientInvoices.status, ["voided", "paid"]),
				),
			)
			.orderBy(asc(patientInvoices.id))
			.for("update")
			.limit(1);

		if (existing) {
			linkedInvoiceId = existing.id;
			const currentTotalKopecks = resolveInvoiceTotalKopecks(existing);
			const newTotalKopecks = currentTotalKopecks + operationPriceKopecks;
			await tx
				.update(patientInvoices)
				.set({
					totalPriceKopecks: newTotalKopecks,
				})
				.where(
					and(
						eq(patientInvoices.id, existing.id),
						eq(patientInvoices.organizationId, orgId),
					),
				);
		}
	}

	if (!linkedInvoiceId) {
		const [newInvoice] = await tx
			.insert(patientInvoices)
			.values({
				organizationId: orgId,
				patientId: input.patientId,
				visitId: input.visitId ?? null,
				totalPriceKopecks: operationPriceKopecks,
				status: "issued",
				issuedAt: new Date(),
			})
			.returning();
		linkedInvoiceId = newInvoice?.id ?? null;
	}

	// Строгая запись позиции в invoiceItems с точными копейками без float-конверсии (Мандат 8bm)
	if (linkedInvoiceId) {
		const safeItemKopecks = BigInt(toExactKopecks(operationPriceKopecks));
		await tx.insert(invoiceItems).values({
			organizationId: orgId,
			invoiceId: linkedInvoiceId,
			priceListItemId: resolvedServiceCatalogItemId,
			name: `Внутрикостная дентальная имплантация системы ${input.implantBrand} (Зуб FDI #${input.toothNumberFdi})`,
			quantity: "1",
			unitPriceKopecks: safeItemKopecks,
			discountPercent: "0",
			totalPriceKopecks: safeItemKopecks,
			serviceCode: "A16.07.054",
			toothCode: String(input.toothNumberFdi),
		});
	}

	// ВСЕГДА создаем позицию в treatmentItems (даже если visitId равен null) со строгим копеечным расчетом
	await tx.insert(treatmentItems).values({
		organizationId: orgId,
		patientId: input.patientId,
		visitId: input.visitId ?? null,
		invoiceId: linkedInvoiceId,
		toothCode: String(input.toothNumberFdi),
		title: `Внутрикостная дентальная имплантация системы ${input.implantBrand} (Зуб FDI #${input.toothNumberFdi})`,
		priceKopecks: operationPriceKopecks,
		unitPriceKopecks: operationPriceKopecks,
		quantity: "1",
		status: "completed",
		notes: `Установлен имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм. Торк: ${input.finalInsertionTorqueNcm} Н·см.${isqMean !== null ? ` ISQ: ${Math.round(isqMean)}.` : ""}`,
	});

	const marginTenthsPercent =
		operationPriceKopecks > 0n
			? Number(
					(doctorGrossMarginKopecks * 1000n +
						(doctorGrossMarginKopecks >= 0n
							? operationPriceKopecks / 2n
							: -(operationPriceKopecks / 2n))) /
						operationPriceKopecks,
				)
			: 0;

	const financialSummary = {
		operationPriceRub,
		operationPriceKopecks: operationPriceKopecks.toString(),
		amountKopecks: operationPriceKopecks.toString(),
		totalAmountRub: operationPriceRub,
		totalAmountKopecks: operationPriceKopecks.toString(),
		implantCostRub,
		implantCostKopecks: implantCostKopecks.toString(),
		consumablesCostRub,
		consumablesCostKopecks: consumablesCostKopecks.toString(),
		totalMaterialsCostRub,
		totalMaterialsCostKopecks: totalMaterialsCostKopecks.toString(),
		doctorGrossMarginRub,
		doctorGrossMarginKopecks: doctorGrossMarginKopecks.toString(),
		netDoctorIncomeRub,
		netDoctorIncomeKopecks: netDoctorIncomeKopecks.toString(),
		invoiceId: linkedInvoiceId,
		marginPercent: marginTenthsPercent / 10,
		isClientPriceOverride,
	};

	const [existingTooth] = await tx
		.select()
		.from(toothStates)
		.where(
			and(
				eq(toothStates.organizationId, orgId),
				eq(toothStates.patientId, input.patientId),
				eq(toothStates.toothNumber, input.toothNumberFdi),
			),
		)
		.orderBy(asc(toothStates.toothNumber))
		.for("update")
		.limit(1);

	const existingSurfaces = Array.isArray(existingTooth?.surfaces)
		? existingTooth.surfaces.filter((s): s is string => typeof s === "string")
		: [];
	const mergedSurfaces = Array.from(new Set([...existingSurfaces, "implant_site"]));

	const newNote = `Имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм (${isqMean !== null ? `ISQ: ${Math.round(isqMean)}, ` : ""}${input.finalInsertionTorqueNcm} Н·см, LOT: ${effectiveLot})`;
	const mergedNotes = existingTooth?.notes
		? `${existingTooth.notes}; ${newNote}`
		: newNote;

	const now = new Date();
	await tx
		.insert(toothStates)
		.values({
			organizationId: orgId,
			patientId: input.patientId,
			toothNumber: input.toothNumberFdi,
			state: "Implant",
			surfaces: mergedSurfaces,
			notes: mergedNotes,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [
				toothStates.organizationId,
				toothStates.patientId,
				toothStates.toothNumber,
			],
			set: {
				state: "Implant",
				surfaces: mergedSurfaces,
				notes: mergedNotes,
				updatedAt: now,
			},
		});

	await tx.insert(toothStateHistory).values({
		organizationId: orgId,
		patientId: input.patientId,
		toothNumber: input.toothNumberFdi,
		newState: "Implant",
		newSurfaces: mergedSurfaces,
		reason: `Хирургическая установка имплантата ${input.implantBrand}. Протокол: ${protocol}`,
	});

	return financialSummary;
}
