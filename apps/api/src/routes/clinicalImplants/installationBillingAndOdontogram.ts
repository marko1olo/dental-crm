import { and, asc, eq, notInArray } from "drizzle-orm";
import {
	type ResolvedImplantInstallationInput,
	kopecksToRubles,
	parseStrictRublesToKopecks,
	rublesToKopecks,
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
import { createApiLogger } from "../../observability/logger.js";

const implantBillingLog = createApiLogger("installationBillingAndOdontogram");

type InstallationInput = ResolvedImplantInstallationInput;

export const IMPLANT_BILLING_UNRESOLVED_MESSAGE =
	"Имплантация сохранена. Для выставления счёта укажите цену в прайсе или в счёте вручную.";

export interface ImplantBillingSummary {
	readonly operationPriceRub: number | null;
	readonly operationPriceKopecks: string | null;
	readonly amountKopecks: string | null;
	readonly totalAmountRub: number | null;
	readonly totalAmountKopecks: string | null;
	readonly implantCostRub: number;
	readonly implantCostKopecks: string;
	readonly consumablesCostRub: number;
	readonly consumablesCostKopecks: string;
	readonly totalMaterialsCostRub: number;
	readonly totalMaterialsCostKopecks: string;
	readonly doctorGrossMarginRub: number | null;
	readonly doctorGrossMarginKopecks: string | null;
	readonly netDoctorIncomeRub: number | null;
	readonly netDoctorIncomeKopecks: string | null;
	readonly invoiceId: string | null;
	readonly invoiceCreated: boolean;
	readonly billingUnresolved: boolean;
	readonly marginPercent: number | null;
	readonly isClientPriceOverride: boolean;
	readonly messageRu?: string | undefined;
}

function parseNonNegativeBigIntKopecks(raw: unknown): bigint | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === "bigint") {
		return raw >= 0n ? raw : null;
	}
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || !Number.isInteger(raw) || !Number.isSafeInteger(raw) || raw < 0) {
			return null;
		}
		return BigInt(raw);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!/^\d+$/.test(trimmed)) return null;
		return BigInt(trimmed);
	}
	return null;
}

function resolveCatalogPriceKopecks(item: {
	priceKopecks?: bigint | number | string | null;
}): bigint | null {
	return parseNonNegativeBigIntKopecks(item.priceKopecks);
}

function resolveInvoiceTotalKopecks(invoice: {
	totalPriceKopecks?: bigint | number | null;
}): bigint {
	return parseNonNegativeBigIntKopecks(invoice.totalPriceKopecks) ?? 0n;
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
): Promise<ImplantBillingSummary> {
	let operationPriceKopecks: bigint | null = null;
	let resolvedServiceCatalogItemId: string | null = null;
	let isClientPriceOverride = false;

	// Приоритет live-прайскуранта клиники в PostgreSQL (service_catalog_items) над клиентским вводом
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
			const catalogPrice = resolveCatalogPriceKopecks(catalogItem);
			if (catalogPrice !== null) {
				operationPriceKopecks = catalogPrice;
				resolvedServiceCatalogItemId = catalogItem.id;
			}
		}
	}

	if (operationPriceKopecks === null) {
		const [implantService] = await tx
			.select()
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					eq(serviceCatalogItems.isActive, true),
					eq(serviceCatalogItems.code, "A16.07.054"),
				),
			)
			.limit(1);
		if (implantService) {
			const implantPrice = resolveCatalogPriceKopecks(implantService);
			if (implantPrice !== null) {
				operationPriceKopecks = implantPrice;
				resolvedServiceCatalogItemId = implantService.id;
			}
		}
	}

	if (operationPriceKopecks === null && input.operationPriceKopecks !== undefined && input.operationPriceKopecks !== null) {
		const parsedKopecks = parseNonNegativeBigIntKopecks(input.operationPriceKopecks);
		if (parsedKopecks !== null) {
			operationPriceKopecks = parsedKopecks;
			isClientPriceOverride = true;
		} else {
			implantBillingLog.warn(
				{ operationPriceKopecks: input.operationPriceKopecks },
				"Invalid operationPriceKopecks ignored (price remains unresolved)",
			);
		}
	}

	if (operationPriceKopecks === null && input.operationPriceRub !== undefined && input.operationPriceRub !== null) {
		const parsedRubKopecks = parseStrictRublesToKopecks(input.operationPriceRub);
		if (parsedRubKopecks !== null && parsedRubKopecks >= 0) {
			operationPriceKopecks = BigInt(parsedRubKopecks);
			isClientPriceOverride = true;
		} else {
			implantBillingLog.warn(
				{ operationPriceRub: input.operationPriceRub },
				"Invalid operationPriceRub ignored (price remains unresolved)",
			);
		}
	}

	if (isClientPriceOverride && operationPriceKopecks !== null) {
		implantBillingLog.info(
			{
				organizationId: orgId,
				patientId: input.patientId,
				toothNumberFdi: input.toothNumberFdi,
				operationPriceKopecks: operationPriceKopecks.toString(),
			},
			"[implantBilling] Doctor client price override applied (no matching service_catalog_items row)",
		);
	}

	const billingUnresolved = operationPriceKopecks === null;
	const implantCostKopecks =
		typeof implantCost === "bigint" ? implantCost : BigInt(rublesToKopecks(implantCost));
	const consumablesCostKopecks =
		typeof consumablesCost === "bigint" ? consumablesCost : BigInt(rublesToKopecks(consumablesCost));
	const implantCostRub = kopecksToRubles(implantCostKopecks);
	const consumablesCostRub = kopecksToRubles(consumablesCostKopecks);
	const totalMaterialsCostKopecks = implantCostKopecks + consumablesCostKopecks;
	const totalMaterialsCostRub = kopecksToRubles(totalMaterialsCostKopecks);

	let linkedInvoiceId: string | null = null;
	let invoiceCreated = false;
	let financialSummary: ImplantBillingSummary;

	if (billingUnresolved || operationPriceKopecks === null) {
		// Мандат 8e (День 1 без прайса): сохраняем имплантат и формулу зуба, но НЕ создаём фейковый 0 ₽ счёт.
		financialSummary = {
			operationPriceRub: null,
			operationPriceKopecks: null,
			amountKopecks: null,
			totalAmountRub: null,
			totalAmountKopecks: null,
			implantCostRub,
			implantCostKopecks: implantCostKopecks.toString(),
			consumablesCostRub,
			consumablesCostKopecks: consumablesCostKopecks.toString(),
			totalMaterialsCostRub,
			totalMaterialsCostKopecks: totalMaterialsCostKopecks.toString(),
			doctorGrossMarginRub: null,
			doctorGrossMarginKopecks: null,
			netDoctorIncomeRub: null,
			netDoctorIncomeKopecks: null,
			invoiceId: null,
			invoiceCreated: false,
			billingUnresolved: true,
			marginPercent: null,
			isClientPriceOverride: false,
			messageRu: IMPLANT_BILLING_UNRESOLVED_MESSAGE,
		};
	} else {
		const operationPriceRub = kopecksToRubles(operationPriceKopecks);
		const doctorGrossMarginKopecks = operationPriceKopecks - totalMaterialsCostKopecks;
		const netDoctorIncomeKopecks = doctorGrossMarginKopecks > 0n ? doctorGrossMarginKopecks : 0n;
		const doctorGrossMarginRub = kopecksToRubles(doctorGrossMarginKopecks);
		const netDoctorIncomeRub = kopecksToRubles(netDoctorIncomeKopecks);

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
			invoiceCreated = Boolean(linkedInvoiceId);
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

		// Создаём позицию в treatmentItems (даже если visitId равен null) только при известной или явно заданной цене (вкл. 0n)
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

		financialSummary = {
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
			invoiceCreated,
			billingUnresolved: false,
			marginPercent: marginTenthsPercent / 10,
			isClientPriceOverride,
		};
	}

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
