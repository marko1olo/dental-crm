import { randomBytes } from "node:crypto";
import {
	type AddDmsRegistryItemsBody,
	type CreateDmsBillingRegistryBody,
	type DmsBillingRegistryStatus,
	formatDateKeyInTimeZone,
	type ListDmsBillingRegistriesQuery,
	parseStrictFiniteNumber,
	type ReconcileDmsBankPaymentBody,
	type RecordDmsMeeDefectBody,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	bankStatementTransactions,
	clinics,
	dmsBillingRegistries,
	type DmsBillingRegistryRow,
	dmsGuaranteeLetters,
	dmsRegistryItems,
	type DmsRegistryItemRow,
	insuranceContracts,
	invoiceItems,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentItems,
	visits,
} from "../../db/schema.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import { toBigIntKopecks, toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import {
	buildSummaryFromItems,
	type DmsBillingRegistryDetailResult,
	DmsClaimsRegistryError,
	type SerializedDmsBillingRegistry,
	serializeDmsBillingRegistry,
	serializeDmsRegistryItem,
} from "./dmsClaimsRegistryHelpers.js";

export {
	DmsClaimsRegistryError,
	renderDmsRegistryExport,
	type DmsBillingRegistryDetailResult,
	type SerializedDmsBillingRegistry,
	type SerializedDmsRegistryItem,
} from "./dmsClaimsRegistryHelpers.js";

function extractIcd10(rawDiagnosis: string | null | undefined): string {
	if (!rawDiagnosis) return "";
	const m = rawDiagnosis.match(/[A-Z]\d{2}(\.\d{1,2})?/i);
	return m ? m[0].toUpperCase() : "";
}

async function lockRegistryOrThrow(
	tx: TenantDb,
	orgId: string,
	registryId: string,
): Promise<DmsBillingRegistryRow> {
	const [row] = await tx
		.select()
		.from(dmsBillingRegistries)
		.where(
			and(
				eq(dmsBillingRegistries.id, registryId),
				eq(dmsBillingRegistries.organizationId, orgId),
			),
		)
		.orderBy(asc(dmsBillingRegistries.id))
		.for("update")
		.limit(1);

	if (!row) {
		throw new DmsClaimsRegistryError(
			404,
			"DmsRegistryNotFound",
			"Реестр счетов ДМС не найден в вашей клинике.",
		);
	}
	return row;
}

async function syncRegistryTotalsFromDb(
	tx: TenantDb,
	orgId: string,
	registry: DmsBillingRegistryRow,
	overrides: Partial<typeof dmsBillingRegistries.$inferInsert> = {},
): Promise<DmsBillingRegistryDetailResult> {
	const items = await tx
		.select()
		.from(dmsRegistryItems)
		.where(
			and(
				eq(dmsRegistryItems.organizationId, orgId),
				eq(dmsRegistryItems.registryId, registry.id),
			),
		)
		.orderBy(asc(dmsRegistryItems.serviceDate), asc(dmsRegistryItems.id));

	const totalPaidKop =
		overrides.totalPaidKopecks !== undefined
			? toSafeKopecksNumber(overrides.totalPaidKopecks)
			: toSafeKopecksNumber(registry.totalPaidKopecks);

	const reconciliation = buildSummaryFromItems(items, totalPaidKop);
	const now = new Date();

	const [updated] = await tx
		.update(dmsBillingRegistries)
		.set({
			itemsCount: reconciliation.itemsCount,
			totalGrossKopecks: toBigIntKopecks(reconciliation.totalGrossKopecks),
			totalPatientPaidKopecks: toBigIntKopecks(reconciliation.totalPatientPaidKopecks),
			totalInsurerClaimedKopecks: toBigIntKopecks(reconciliation.totalInsurerClaimedKopecks),
			totalMeeDeductedKopecks: toBigIntKopecks(reconciliation.totalMeeDeductedKopecks),
			totalInsurerAcceptedKopecks: toBigIntKopecks(reconciliation.totalInsurerAcceptedKopecks),
			...overrides,
			updatedAt: now,
		})
		.where(
			and(
				eq(dmsBillingRegistries.id, registry.id),
				eq(dmsBillingRegistries.organizationId, orgId),
			),
		)
		.returning();

	const finalRegistry = updated ?? registry;
	return {
		registry: serializeDmsBillingRegistry(finalRegistry),
		items: items.map(serializeDmsRegistryItem),
		reconciliation,
	};
}

export async function createDmsBillingRegistry(
	tx: TenantDb,
	orgId: string,
	userId: string | null,
	input: CreateDmsBillingRegistryBody,
): Promise<DmsBillingRegistryDetailResult> {
	if (input.periodStart > input.periodEnd) {
		throw new DmsClaimsRegistryError(
			400,
			"InvalidPeriodRange",
			"Дата начала периода реестра не может быть позже даты окончания.",
		);
	}

	if (input.clinicId) {
		const [clinicRow] = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(and(eq(clinics.id, input.clinicId), eq(clinics.organizationId, orgId)))
			.limit(1);
		if (!clinicRow) {
			throw new DmsClaimsRegistryError(
				404,
				"ClinicNotFound",
				"Указанный филиал клиники не найден.",
			);
		}
	}

	if (input.contractId) {
		const [contractRow] = await tx
			.select({ id: insuranceContracts.id })
			.from(insuranceContracts)
			.where(
				and(
					eq(insuranceContracts.id, input.contractId),
					eq(insuranceContracts.organizationId, orgId),
				),
			)
			.limit(1);
		if (!contractRow) {
			throw new DmsClaimsRegistryError(
				404,
				"ContractNotFound",
				"Договор ДМС не найден в вашей клинике.",
			);
		}
	}

	const registryNumber =
		input.registryNumber?.trim() ||
		`РЕЕСТР-${input.periodStart.replace(/-/g, "")}-${randomBytes(6).toString("hex").toUpperCase()}`;

	const [existingNumber] = await tx
		.select({ id: dmsBillingRegistries.id })
		.from(dmsBillingRegistries)
		.where(
			and(
				eq(dmsBillingRegistries.organizationId, orgId),
				eq(dmsBillingRegistries.registryNumber, registryNumber),
			),
		)
		.limit(1);

	if (existingNumber) {
		throw new DmsClaimsRegistryError(
			409,
			"DuplicateRegistryNumber",
			`Реестр с номером "${registryNumber}" уже существует.`,
		);
	}

	const [created] = await tx
		.insert(dmsBillingRegistries)
		.values({
			organizationId: orgId,
			clinicId: input.clinicId ?? null,
			contractId: input.contractId ?? null,
			insurerKey: input.insurerKey,
			insurerName: input.insurerName.trim(),
			insurerInn: input.insurerInn.trim(),
			registryNumber,
			periodStart: input.periodStart,
			periodEnd: input.periodEnd,
			status: "draft",
			reconciliationNotes: input.reconciliationNotes ?? "",
			createdByUserId: userId,
		})
		.returning();

	if (!created) {
		throw new DmsClaimsRegistryError(
			409,
			"RegistryCreationFailed",
			"Не удалось создать реестр счетов ДМС.",
		);
	}

	return {
		registry: serializeDmsBillingRegistry(created),
		items: [],
		reconciliation: buildSummaryFromItems([], 0),
	};
}

export async function listDmsBillingRegistries(
	tx: TenantDb,
	orgId: string,
	filters: ListDmsBillingRegistriesQuery,
): Promise<readonly SerializedDmsBillingRegistry[]> {
	const conditions: SQL[] = [eq(dmsBillingRegistries.organizationId, orgId)];
	if (filters.status) {
		conditions.push(eq(dmsBillingRegistries.status, filters.status));
	}
	if (filters.contractId) {
		conditions.push(eq(dmsBillingRegistries.contractId, filters.contractId));
	}
	if (filters.insurerKey) {
		conditions.push(eq(dmsBillingRegistries.insurerKey, filters.insurerKey));
	}

	const rows = await tx
		.select()
		.from(dmsBillingRegistries)
		.where(and(...conditions))
		.orderBy(desc(dmsBillingRegistries.createdAt), desc(dmsBillingRegistries.id))
		.limit(filters.limit);

	return rows.map(serializeDmsBillingRegistry);
}

function splitKopecksBigIntByFranchise(
	grossKop: bigint,
	franchisePct: number,
): { patientKop: bigint; insurerKop: bigint } {
	if (grossKop <= 0n) {
		return { patientKop: 0n, insurerKop: 0n };
	}
	const bps = BigInt(Math.max(0, Math.min(10000, Math.round(franchisePct * 100))));
	const patientKop = (grossKop * bps + 5_000n) / 10_000n;
	return { patientKop, insurerKop: grossKop - patientKop };
}

function assertLetterMatchesPatient(
	explicitLetter: typeof dmsGuaranteeLetters.$inferSelect | undefined,
	patientId: string | null | undefined,
): void {
	if (!explicitLetter || !patientId) return;
	if (patientId !== explicitLetter.patientId) {
		throw new DmsClaimsRegistryError(
			400,
			"GuaranteeLetterPatientMismatch",
			"Гарантийное письмо оформлено на другого пациента и не может быть применено к этой позиции.",
		);
	}
}

export async function getDmsBillingRegistryDetail(
	tx: TenantDb,
	orgId: string,
	registryId: string,
): Promise<{
	row: DmsBillingRegistryRow;
	itemRows: DmsRegistryItemRow[];
	detail: DmsBillingRegistryDetailResult;
}> {
	const [row] = await tx
		.select()
		.from(dmsBillingRegistries)
		.where(
			and(
				eq(dmsBillingRegistries.id, registryId),
				eq(dmsBillingRegistries.organizationId, orgId),
			),
		)
		.limit(1);

	if (!row) {
		throw new DmsClaimsRegistryError(
			404,
			"DmsRegistryNotFound",
			"Реестр счетов ДМС не найден в вашей клинике.",
		);
	}

	const itemRows = await tx
		.select()
		.from(dmsRegistryItems)
		.where(
			and(
				eq(dmsRegistryItems.organizationId, orgId),
				eq(dmsRegistryItems.registryId, registryId),
			),
		)
		.orderBy(asc(dmsRegistryItems.serviceDate), asc(dmsRegistryItems.id));

	return {
		row,
		itemRows,
		detail: {
			registry: serializeDmsBillingRegistry(row),
			items: itemRows.map(serializeDmsRegistryItem),
			reconciliation: buildSummaryFromItems(itemRows, toSafeKopecksNumber(row.totalPaidKopecks)),
		},
	};
}

export async function addItemsToDmsBillingRegistry(
	tx: TenantDb,
	orgId: string,
	registryId: string,
	input: AddDmsRegistryItemsBody,
): Promise<
	DmsBillingRegistryDetailResult & {
		readonly addedCount: number;
		readonly skippedDuplicateCount: number;
	}
> {
	const registry = await lockRegistryOrThrow(tx, orgId, registryId);
	if (registry.status === "paid" || registry.status === "reconciled") {
		throw new DmsClaimsRegistryError(
			409,
			"RegistryLockedForEdits",
			"Нельзя добавлять позиции в уже сверенный или оплаченный реестр ДМС.",
		);
	}

	const validTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));

	let explicitLetter: typeof dmsGuaranteeLetters.$inferSelect | undefined;
	if (input.guaranteeLetterId) {
		const [found] = await tx
			.select()
			.from(dmsGuaranteeLetters)
			.where(
				and(
					eq(dmsGuaranteeLetters.id, input.guaranteeLetterId),
					eq(dmsGuaranteeLetters.organizationId, orgId),
				),
			)
			.limit(1);
		if (!found) {
			throw new DmsClaimsRegistryError(
				404,
				"GuaranteeLetterNotFound",
				"Гарантийное письмо ДМС не найдено в вашей клинике.",
			);
		}
		explicitLetter = found;
	}

	const candidates: Array<typeof dmsRegistryItems.$inferInsert> = [];

	if (input.treatmentItemIds && input.treatmentItemIds.length > 0) {
		const uniqueIds = [...new Set(input.treatmentItemIds)].sort();
		const rows = await tx
			.select({
				item: treatmentItems,
				patientFullName: patients.fullName,
				patientAdminProfile: patients.administrativeProfile,
				catalogCode: serviceCatalogItems.code,
				catalogOrder804nCode: serviceCatalogItems.order804nCode,
				visitDiagnosis: visits.diagnosis,
				visitSignedAt: visits.signedAt,
				visitCreatedAt: visits.createdAt,
			})
			.from(treatmentItems)
			.innerJoin(
				patients,
				and(eq(patients.id, treatmentItems.patientId), eq(patients.organizationId, orgId)),
			)
			.leftJoin(
				serviceCatalogItems,
				and(
					eq(serviceCatalogItems.id, treatmentItems.serviceId),
					eq(serviceCatalogItems.organizationId, orgId),
				),
			)
			.leftJoin(
				visits,
				and(eq(visits.id, treatmentItems.visitId), eq(visits.organizationId, orgId)),
			)
			.where(
				and(
					eq(treatmentItems.organizationId, orgId),
					inArray(treatmentItems.id, uniqueIds),
				),
			)
			.orderBy(asc(treatmentItems.id));

		if (rows.length !== uniqueIds.length) {
			throw new DmsClaimsRegistryError(
				404,
				"TreatmentItemNotFound",
				"Одна или несколько указанных процедур не найдены в вашей клинике.",
			);
		}

		for (const row of rows) {
			assertLetterMatchesPatient(explicitLetter, row.item.patientId);
			const parsedQty = parseStrictFiniteNumber(row.item.quantity);
			const qty = Math.max(1, Math.round(parsedQty !== null && parsedQty > 0 ? parsedQty : 1));
			const unitPriceKop = toBigIntKopecks(row.item.unitPriceKopecks);
			const unitKopBig =
				unitPriceKop > 0n ? unitPriceKop : toBigIntKopecks(row.item.priceKopecks);
			const rawGrossKopBig =
				unitKopBig * BigInt(qty) - toBigIntKopecks(row.item.discountKopecks);
			const grossKopBig = rawGrossKopBig > 0n ? rawGrossKopBig : 0n;
			const franchisePct = explicitLetter
				? Number(explicitLetter.franchisePct)
				: 0;
			const split = splitKopecksBigIntByFranchise(grossKopBig, franchisePct);
			const serviceDate = row.visitSignedAt
				? formatDateKeyInTimeZone(row.visitSignedAt, validTz)
				: row.visitCreatedAt
					? formatDateKeyInTimeZone(row.visitCreatedAt, validTz)
					: registry.periodStart;

			candidates.push({
				organizationId: orgId,
				registryId: registry.id,
				patientId: row.item.patientId,
				treatmentItemId: row.item.id,
				invoiceId: row.item.invoiceId ?? null,
				guaranteeLetterId: explicitLetter?.id ?? null,
				doctorUserId: row.item.plannedDoctorUserId ?? null,
				sourceKey: `treatment:${row.item.id}`,
				serviceDate,
				patientFullName: row.patientFullName,
				policyNumber:
					explicitLetter?.policyNumber ||
					row.patientAdminProfile?.insurancePolicyNumber ||
					"",
				letterNumber: explicitLetter?.letterNumber || "",
				serviceCode804n: row.catalogOrder804nCode || row.catalogCode || "",
				serviceName: row.item.title,
				diagnosisMkb10: extractIcd10(row.visitDiagnosis),
				toothCode: row.item.toothCode ?? null,
				quantity: qty,
				unitPriceKopecks: unitKopBig,
				totalGrossKopecks: grossKopBig,
				patientPaidKopecks: split.patientKop,
				insurerClaimedKopecks: split.insurerKop,
				meeDeductedKopecks: 0n,
				insurerAcceptedKopecks: split.insurerKop,
				status: "included",
				meeDefectCode: "NONE",
				meeDefectReason: "",
			});
		}
	}

	if (input.invoiceIds && input.invoiceIds.length > 0) {
		const uniqueInvoiceIds = [...new Set(input.invoiceIds)].sort();
		const invoicesRows = await tx
			.select({
				invoice: patientInvoices,
				patientFullName: patients.fullName,
				patientAdminProfile: patients.administrativeProfile,
			})
			.from(patientInvoices)
			.innerJoin(
				patients,
				and(eq(patients.id, patientInvoices.patientId), eq(patients.organizationId, orgId)),
			)
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					inArray(patientInvoices.id, uniqueInvoiceIds),
				),
			)
			.orderBy(asc(patientInvoices.id));

		if (invoicesRows.length !== uniqueInvoiceIds.length) {
			throw new DmsClaimsRegistryError(
				404,
				"InvoiceNotFound",
				"Один или несколько счетов не найдены в вашей клинике.",
			);
		}

		const invMetaById = new Map(invoicesRows.map((r) => [r.invoice.id, r]));
		const invItems = await tx
			.select()
			.from(invoiceItems)
			.where(
				and(
					eq(invoiceItems.organizationId, orgId),
					inArray(invoiceItems.invoiceId, uniqueInvoiceIds),
				),
			)
			.orderBy(asc(invoiceItems.id));

		for (const invItem of invItems) {
			const meta = invMetaById.get(invItem.invoiceId);
			if (!meta) continue;
			assertLetterMatchesPatient(explicitLetter, meta.invoice.patientId);
			const grossKopBig = toBigIntKopecks(invItem.totalPriceKopecks);
			const franchisePct = explicitLetter
				? Number(explicitLetter.franchisePct)
				: 0;
			const split = splitKopecksBigIntByFranchise(grossKopBig, franchisePct);
			const serviceDate = meta.invoice.issuedAt
				? formatDateKeyInTimeZone(meta.invoice.issuedAt, validTz)
				: formatDateKeyInTimeZone(meta.invoice.createdAt, validTz);

			candidates.push({
				organizationId: orgId,
				registryId: registry.id,
				patientId: meta.invoice.patientId,
				treatmentItemId: null,
				invoiceId: meta.invoice.id,
				guaranteeLetterId: explicitLetter?.id ?? null,
				doctorUserId: null,
				sourceKey: `invoice_item:${invItem.id}`,
				serviceDate,
				patientFullName: meta.patientFullName,
				policyNumber:
					explicitLetter?.policyNumber ||
					meta.patientAdminProfile?.insurancePolicyNumber ||
					"",
				letterNumber: explicitLetter?.letterNumber || "",
				serviceCode804n: invItem.serviceCode ?? "",
				serviceName: invItem.name,
				diagnosisMkb10: "",
				toothCode: invItem.toothCode ?? null,
				quantity: Math.max(1, Math.round(Number(invItem.quantity) || 1)),
				unitPriceKopecks: invItem.unitPriceKopecks,
				totalGrossKopecks: grossKopBig,
				patientPaidKopecks: split.patientKop,
				insurerClaimedKopecks: split.insurerKop,
				meeDeductedKopecks: 0n,
				insurerAcceptedKopecks: split.insurerKop,
				status: "included",
				meeDefectCode: "NONE",
				meeDefectReason: "",
			});
		}
	}

	if (input.items && input.items.length > 0) {
		for (const manual of input.items) {
			assertLetterMatchesPatient(explicitLetter, manual.patientId);
			candidates.push({
				organizationId: orgId,
				registryId: registry.id,
				patientId: manual.patientId ?? null,
				treatmentItemId: manual.treatmentItemId ?? null,
				invoiceId: manual.invoiceId ?? null,
				guaranteeLetterId: manual.guaranteeLetterId ?? explicitLetter?.id ?? null,
				doctorUserId: manual.doctorUserId ?? null,
				sourceKey: manual.sourceKey,
				serviceDate: manual.serviceDate,
				patientFullName: manual.patientFullName,
				policyNumber: manual.policyNumber,
				letterNumber: manual.letterNumber,
				serviceCode804n: manual.serviceCode804n,
				serviceName: manual.serviceName,
				diagnosisMkb10: manual.diagnosisMkb10,
				toothCode: manual.toothCode ?? null,
				quantity: manual.quantity,
				unitPriceKopecks: toBigIntKopecks(manual.unitPriceKopecks),
				totalGrossKopecks: toBigIntKopecks(manual.totalGrossKopecks),
				patientPaidKopecks: toBigIntKopecks(manual.patientPaidKopecks),
				insurerClaimedKopecks: toBigIntKopecks(manual.insurerClaimedKopecks),
				meeDeductedKopecks: 0n,
				insurerAcceptedKopecks: toBigIntKopecks(manual.insurerClaimedKopecks),
				status: "included",
				meeDefectCode: "NONE",
				meeDefectReason: "",
			});
		}
	}

	// Дедупликация внутри батча и идемпотентный INSERT без дублей
	const dedupedBySource = new Map<
		string,
		typeof dmsRegistryItems.$inferInsert
	>();
	let skippedInPayload = 0;
	for (const candidate of candidates) {
		if (dedupedBySource.has(candidate.sourceKey)) {
			skippedInPayload += 1;
			continue;
		}
		dedupedBySource.set(candidate.sourceKey, candidate);
	}

	const toInsert = Array.from(dedupedBySource.values());
	let addedCount = 0;
	if (toInsert.length > 0) {
		const inserted = await tx
			.insert(dmsRegistryItems)
			.values(toInsert)
			.onConflictDoNothing({
				target: [
					dmsRegistryItems.organizationId,
					dmsRegistryItems.registryId,
					dmsRegistryItems.sourceKey,
				],
			})
			.returning({ id: dmsRegistryItems.id });
		addedCount = inserted.length;
	}

	const skippedDuplicateCount =
		skippedInPayload + Math.max(0, toInsert.length - addedCount);
	const synced = await syncRegistryTotalsFromDb(tx, orgId, registry);
	return {
		...synced,
		addedCount,
		skippedDuplicateCount,
	};
}

export async function submitDmsBillingRegistry(
	tx: TenantDb,
	orgId: string,
	registryId: string,
): Promise<DmsBillingRegistryDetailResult> {
	const registry = await lockRegistryOrThrow(tx, orgId, registryId);
	if (registry.status === "paid") {
		throw new DmsClaimsRegistryError(
			409,
			"RegistryAlreadyPaid",
			"Оплаченный реестр ДМС нельзя повторно отправить на проверку.",
		);
	}
	return syncRegistryTotalsFromDb(tx, orgId, registry, {
		status: "submitted",
		submittedAt: registry.submittedAt ?? new Date(),
	});
}

export async function recordDmsMeeDefects(
	tx: TenantDb,
	orgId: string,
	registryId: string,
	input: RecordDmsMeeDefectBody,
): Promise<DmsBillingRegistryDetailResult> {
	const registry = await lockRegistryOrThrow(tx, orgId, registryId);
	if (registry.status === "paid") {
		throw new DmsClaimsRegistryError(
			409,
			"RegistryAlreadyPaid",
			"Нельзя вносить дефектуру МЭЭ по уже оплаченному реестру.",
		);
	}

	const targetIds = [...new Set(input.defects.map((d) => d.itemId))].sort();
	const lockedItems = await tx
		.select()
		.from(dmsRegistryItems)
		.where(
			and(
				eq(dmsRegistryItems.organizationId, orgId),
				eq(dmsRegistryItems.registryId, registryId),
				inArray(dmsRegistryItems.id, targetIds),
			),
		)
		.orderBy(asc(dmsRegistryItems.id))
		.for("update");

	if (lockedItems.length !== targetIds.length) {
		throw new DmsClaimsRegistryError(
			404,
			"DmsRegistryItemNotFound",
			"Одна или несколько позиций реестра ДМС не найдены.",
		);
	}

	const itemById = new Map(lockedItems.map((it) => [it.id, it]));
	const now = new Date();

	for (const defect of input.defects) {
		const item = itemById.get(defect.itemId);
		if (!item) continue;

		const claimedKopBig = item.insurerClaimedKopecks;
		const deductedKopBig = toBigIntKopecks(defect.meeDeductedKopecks);
		if (deductedKopBig > claimedKopBig) {
			throw new DmsClaimsRegistryError(
				400,
				"MeeDeductionExceedsClaim",
				`Снятая по МЭЭ сумма (${deductedKopBig} коп.) превышает заявленную сумму к СМО (${claimedKopBig} коп.).`,
			);
		}

		const acceptedKopBig = claimedKopBig - deductedKopBig;
		const nextStatus: DmsRegistryItemRow["status"] = defect.disputed
			? "disputed"
			: deductedKopBig === 0n
				? "accepted"
				: deductedKopBig === claimedKopBig
					? "mee_rejected"
					: "mee_partial";

		await tx
			.update(dmsRegistryItems)
			.set({
				meeDefectCode: defect.meeDefectCode,
				meeDefectReason: defect.meeDefectReason,
				meeDeductedKopecks: deductedKopBig,
				insurerAcceptedKopecks: acceptedKopBig,
				status: nextStatus,
				meeRecordedAt: now,
				updatedAt: now,
			})
			.where(
				and(
					eq(dmsRegistryItems.id, item.id),
					eq(dmsRegistryItems.organizationId, orgId),
				),
			);
	}

	const hasDisputed = input.defects.some((d) => d.disputed === true);
	return syncRegistryTotalsFromDb(tx, orgId, registry, {
		status: hasDisputed ? "disputed" : "under_review",
	});
}

export async function reconcileDmsRegistryWithBankStatement(
	tx: TenantDb,
	orgId: string,
	registryId: string,
	input: ReconcileDmsBankPaymentBody,
): Promise<DmsBillingRegistryDetailResult> {
	const registry = await lockRegistryOrThrow(tx, orgId, registryId);

	let bankStatementId = registry.bankStatementId ?? null;
	let bankStatementTxId = registry.bankStatementTxId ?? null;
	let paymentOrderNumber =
		input.paymentOrderNumber?.trim() || registry.paymentOrderNumber || null;
	let incomingKopBig =
		input.paidAmountKopecks !== undefined ? toBigIntKopecks(input.paidAmountKopecks) : 0n;
	if (incomingKopBig < 0n) {
		throw new DmsClaimsRegistryError(
			400,
			"InvalidBankTxAmount",
			"Сумма оплаты по реестру ДМС не может быть отрицательной.",
		);
	}

	if (input.bankStatementTransactionId) {
		if (registry.bankStatementTxId === input.bankStatementTransactionId) {
			throw new DmsClaimsRegistryError(
				409,
				"BankTxAlreadyReconciled",
				"Эта банковская транзакция уже привязана к данному реестру ДМС.",
			);
		}

		const [bankTx] = await tx
			.select()
			.from(bankStatementTransactions)
			.where(
				and(
					eq(bankStatementTransactions.id, input.bankStatementTransactionId),
					eq(bankStatementTransactions.organizationId, orgId),
				),
			)
			.orderBy(asc(bankStatementTransactions.id))
			.for("update")
			.limit(1);

		if (!bankTx) {
			throw new DmsClaimsRegistryError(
				404,
				"BankStatementTransactionNotFound",
				"Банковская операция из выписки не найдена в вашей клинике.",
			);
		}

		if (bankTx.direction !== "incoming") {
			throw new DmsClaimsRegistryError(
				400,
				"InvalidBankTxDirection",
				"К реестру ДМС можно привязать только входящее поступление от страховой компании.",
			);
		}

		if (bankTx.matchStatus === "matched") {
			throw new DmsClaimsRegistryError(
				409,
				"BankTxAlreadyMatched",
				"Эта банковская операция уже сопоставлена с другим реестром ДМС или платежом.",
			);
		}

		bankStatementId = bankTx.statementId;
		bankStatementTxId = bankTx.id;
		paymentOrderNumber = paymentOrderNumber ?? bankTx.documentNumber;
		if (input.paidAmountKopecks === undefined) {
			incomingKopBig = toBigIntKopecks(bankTx.amountKopecks);
		}

		await tx
			.update(bankStatementTransactions)
			.set({ matchStatus: "matched" })
			.where(
				and(
					eq(bankStatementTransactions.id, bankTx.id),
					eq(bankStatementTransactions.organizationId, orgId),
				),
			);
	}

	const items = await tx
		.select()
		.from(dmsRegistryItems)
		.where(
			and(
				eq(dmsRegistryItems.organizationId, orgId),
				eq(dmsRegistryItems.registryId, registryId),
			),
		)
		.orderBy(asc(dmsRegistryItems.id))
		.for("update");

	const newTotalPaidKopBig = toBigIntKopecks(registry.totalPaidKopecks) + incomingKopBig;
	const newTotalPaidKop = toSafeKopecksNumber(newTotalPaidKopBig);
	const summary = buildSummaryFromItems(items, newTotalPaidKop);
	const now = new Date();
	const validTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
	const actDate =
		input.reconciliationActDate ?? todayDateKeyInTimeZone(validTz, now);
	const actNumber =
		input.reconciliationActNumber?.trim() ||
		registry.reconciliationActNumber ||
		`АКТ-СВ-${registry.registryNumber}`;

	const nextRegistryStatus: DmsBillingRegistryStatus =
		summary.outstandingAcceptedKopecks === 0
			? "paid"
			: input.markDisputedIfUnderpaid
				? "disputed"
				: "reconciled";

	if (nextRegistryStatus === "paid") {
		await tx
			.update(dmsRegistryItems)
			.set({
				status: "paid",
				updatedAt: now,
			})
			.where(
				and(
					eq(dmsRegistryItems.organizationId, orgId),
					eq(dmsRegistryItems.registryId, registryId),
					inArray(dmsRegistryItems.status, [
						"included",
						"accepted",
						"mee_partial",
					]),
				),
			);
	}

	return syncRegistryTotalsFromDb(tx, orgId, registry, {
		status: nextRegistryStatus,
		totalPaidKopecks: newTotalPaidKopBig,
		bankStatementId,
		bankStatementTxId,
		paymentOrderNumber,
		paymentReceivedAt: now,
		reconciliationActNumber: actNumber,
		reconciliationActDate: actDate,
		...(input.reconciliationNotes !== undefined
			? { reconciliationNotes: input.reconciliationNotes }
			: {}),
		reconciledAt: now,
	});
}
