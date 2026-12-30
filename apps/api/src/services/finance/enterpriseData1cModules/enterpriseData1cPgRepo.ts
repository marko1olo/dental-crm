import { resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import {
	cashBoxes,
	cashOperations,
	clinics,
	dentalLabPartners,
	doctorPayrollStatements,
	inventorySupplierInvoices,
	labSettlementActs,
	organizations,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../../db/schema.js";
import { resolvePeriodDateBoundsInTimeZone } from "../../../routes/payrollModules/payrollTypesAndQueries.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
} from "../trainingSandboxIsolation.js";
import {
	buildEnterpriseDataPackageFromRows,
	type Raw1cCashOpRow,
	type Raw1cLabActRow,
	type Raw1cPaymentRow,
	type Raw1cPayrollRow,
	type Raw1cSupplierInvoiceRow,
	type Raw1cTreatmentRow,
} from "./enterpriseData1cPackageMapper.pure.js";
import {
	EnterpriseData1cError,
	type EnterpriseData1cExportResult,
	type EnterpriseDataExportOptions,
} from "./enterpriseData1cTypes.js";
import { generateEnterpriseData1cXml } from "./enterpriseData1cXmlBuilder.pure.js";

/**
 * Loads PG18 accounting facts inside a `READ ONLY` TX and generates EnterpriseData 1.15+ XML.
 */
export async function exportEnterpriseData1cInTx(
	tx: TenantDb,
	organizationId: string,
	options: EnterpriseDataExportOptions,
): Promise<EnterpriseData1cExportResult> {
	const [orgRow] = await tx
		.select({
			name: organizations.name,
			inn: organizations.inn,
			kpp: organizations.kpp,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const organizationInn = orgRow?.inn?.trim();
	if (!organizationInn) {
		throw new EnterpriseData1cError(
			"MISSING_ORGANIZATION_INN",
			"Не указан ИНН организации для выгрузки 1С EnterpriseData 1.15+.",
			400,
		);
	}

	const organizationName = orgRow?.name?.trim();
	if (!organizationName) {
		throw new EnterpriseData1cError(
			"ClinicNameRequired",
			"Укажите наименование клиники в настройках организации.",
			409,
		);
	}

	const [clinicRow] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);

	const tz = resolveValidIanaTimeZone(
		clinicRow?.timezone?.trim() || (await clinicTimeZone(organizationId, tx)),
	);
	const { fromDate: startTs, toDate: endTs } = resolvePeriodDateBoundsInTimeZone(
		options.startDateIso,
		options.endDateIso,
		tz,
	);

	const paymentRows: readonly Raw1cPaymentRow[] =
		options.includeCashOrders || options.includeAcquiring
			? await tx
					.select({
						id: payments.id,
						method: payments.method,
						status: payments.status,
						amountKopecks: payments.amountKopecks,
						paidAt: payments.paidAt,
						note: payments.note,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							inArray(payments.status, ["paid", "refunded"]),
							gte(payments.paidAt, startTs),
							lte(payments.paidAt, endTs),
							isNotSandboxPaymentSql(),
						),
					)
			: [];

	const cashOpRows: readonly Raw1cCashOpRow[] = options.includeCashOrders
		? await tx
				.select({
					id: cashOperations.id,
					operationType: cashOperations.operationType,
					amountKopecks: cashOperations.amountKopecks,
					reasonText: cashOperations.reasonText,
					createdAt: cashOperations.createdAt,
					boxType: cashBoxes.type,
				})
				.from(cashOperations)
				.innerJoin(cashBoxes, eq(cashBoxes.id, cashOperations.cashBoxId))
				.where(
					and(
						eq(cashOperations.organizationId, organizationId),
						gte(cashOperations.createdAt, startTs),
						lte(cashOperations.createdAt, endTs),
						eq(cashOperations.operationType, "expense"),
					),
				)
		: [];

	let treatmentRows: readonly Raw1cTreatmentRow[] = [];
	if (options.includeRetailSales) {
		const dateFilter = or(
			isNull(treatmentItems.visitId),
			and(isNotNull(visits.signedAt), gte(visits.signedAt, startTs), lte(visits.signedAt, endTs)),
			and(isNull(visits.signedAt), isNotNull(visits.createdAt), gte(visits.createdAt, startTs), lte(visits.createdAt, endTs)),
		);
		treatmentRows = await tx
			.select({
				id: treatmentItems.id,
				title: treatmentItems.title,
				quantity: treatmentItems.quantity,
				priceKopecks: treatmentItems.priceKopecks,
				discountKopecks: treatmentItems.discountKopecks,
			})
			.from(treatmentItems)
			.leftJoin(visits, eq(visits.id, treatmentItems.visitId))
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.status, "completed"),
					dateFilter,
					isNotSandboxTreatmentItemSql(),
				),
			);
	}

	const payrollRows: readonly Raw1cPayrollRow[] = options.includePayroll
		? await tx
				.select({
					id: doctorPayrollStatements.id,
					doctorId: doctorPayrollStatements.doctorId,
					period: doctorPayrollStatements.period,
					totalAccruedKopecks: doctorPayrollStatements.totalAccruedKopecks,
					ndfl13Kopecks: doctorPayrollStatements.ndfl13Kopecks,
					netPayoutKopecks: doctorPayrollStatements.netPayoutKopecks,
					fullName: users.fullName,
					role: users.role,
				})
				.from(doctorPayrollStatements)
				.innerJoin(users, eq(users.id, doctorPayrollStatements.doctorId))
				.where(eq(doctorPayrollStatements.organizationId, organizationId))
		: [];

	let supInvoices: readonly Raw1cSupplierInvoiceRow[] = [];
	let labActs: readonly Raw1cLabActRow[] = [];
	if (options.includeReceipts) {
		supInvoices = await tx
			.select()
			.from(inventorySupplierInvoices)
			.where(
				and(
					eq(inventorySupplierInvoices.organizationId, organizationId),
					gte(inventorySupplierInvoices.invoiceDate, options.startDateIso),
					lte(inventorySupplierInvoices.invoiceDate, options.endDateIso),
				),
			);
		labActs = await tx
			.select({
				id: labSettlementActs.id,
				actNumber: labSettlementActs.actNumber,
				periodYm: labSettlementActs.periodYm,
				netPayableKopecks: labSettlementActs.netPayableKopecks,
				partnerId: dentalLabPartners.id,
				partnerName: dentalLabPartners.name,
				partnerInn: dentalLabPartners.inn,
			})
			.from(labSettlementActs)
			.innerJoin(dentalLabPartners, eq(dentalLabPartners.id, labSettlementActs.labPartnerId))
			.where(eq(labSettlementActs.organizationId, organizationId));
	}

	const pkg = buildEnterpriseDataPackageFromRows({
		organizationId,
		organizationName,
		organizationInn,
		organizationKpp: orgRow?.kpp,
		tz,
		createdAtIso: new Date().toISOString(),
		options,
		paymentRows,
		cashOpRows,
		treatmentRows,
		payrollRows,
		supInvoices,
		labActs,
	});

	return generateEnterpriseData1cXml(pkg);
}
