import {
	computeDmsRegistryReconciliationSummary,
	type DmsBillingRegistryStatus,
	type DmsRegistryClinicInfo,
	type DmsRegistryData,
	type DmsRegistryInsuranceCompanyInfo,
	type DmsRegistryReconciliationSummary,
	type DmsRegistryRecord,
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	generateDmsAcceptanceActA4Html,
	generateDmsRegistryCsv,
	generateDmsRegistryXml,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	clinics,
	type DmsBillingRegistryRow,
	type DmsRegistryItemRow,
	insuranceContracts,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";

export class DmsClaimsRegistryError extends Error {
	constructor(
		public readonly statusCode: 400 | 404 | 409,
		public readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "DmsClaimsRegistryError";
	}
}

export interface SerializedDmsBillingRegistry {
	readonly id: string;
	readonly organizationId: string;
	readonly clinicId: string | null;
	readonly contractId: string | null;
	readonly insurerKey: string;
	readonly insurerName: string;
	readonly insurerInn: string;
	readonly registryNumber: string;
	readonly periodStart: string;
	readonly periodEnd: string;
	readonly status: DmsBillingRegistryStatus;
	readonly itemsCount: number;
	readonly totalGrossKopecks: number;
	readonly totalPatientPaidKopecks: number;
	readonly totalInsurerClaimedKopecks: number;
	readonly totalMeeDeductedKopecks: number;
	readonly totalInsurerAcceptedKopecks: number;
	readonly totalPaidKopecks: number;
	readonly bankStatementId: string | null;
	readonly bankStatementTxId: string | null;
	readonly paymentOrderNumber: string | null;
	readonly paymentReceivedAt: string | null;
	readonly reconciliationActNumber: string | null;
	readonly reconciliationActDate: string | null;
	readonly reconciliationNotes: string;
	readonly submittedAt: string | null;
	readonly reconciledAt: string | null;
	readonly createdByUserId: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface SerializedDmsRegistryItem {
	readonly id: string;
	readonly organizationId: string;
	readonly registryId: string;
	readonly patientId: string | null;
	readonly treatmentItemId: string | null;
	readonly invoiceId: string | null;
	readonly guaranteeLetterId: string | null;
	readonly doctorUserId: string | null;
	readonly sourceKey: string;
	readonly serviceDate: string;
	readonly patientFullName: string;
	readonly policyNumber: string;
	readonly letterNumber: string;
	readonly serviceCode804n: string;
	readonly serviceName: string;
	readonly diagnosisMkb10: string;
	readonly toothCode: string | null;
	readonly quantity: number;
	readonly unitPriceKopecks: number;
	readonly totalGrossKopecks: number;
	readonly patientPaidKopecks: number;
	readonly insurerClaimedKopecks: number;
	readonly meeDeductedKopecks: number;
	readonly insurerAcceptedKopecks: number;
	readonly status: DmsRegistryItemRow["status"];
	readonly meeDefectCode: DmsRegistryItemRow["meeDefectCode"];
	readonly meeDefectReason: string;
	readonly meeRecordedAt: string | null;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface DmsBillingRegistryDetailResult {
	readonly registry: SerializedDmsBillingRegistry;
	readonly items: readonly SerializedDmsRegistryItem[];
	readonly reconciliation: DmsRegistryReconciliationSummary;
}

export function serializeDmsBillingRegistry(
	row: DmsBillingRegistryRow,
): SerializedDmsBillingRegistry {
	return {
		id: row.id,
		organizationId: row.organizationId,
		clinicId: row.clinicId ?? null,
		contractId: row.contractId ?? null,
		insurerKey: row.insurerKey,
		insurerName: row.insurerName,
		insurerInn: row.insurerInn,
		registryNumber: row.registryNumber,
		periodStart: row.periodStart,
		periodEnd: row.periodEnd,
		status: row.status,
		itemsCount: row.itemsCount,
		totalGrossKopecks: Number(row.totalGrossKopecks),
		totalPatientPaidKopecks: Number(row.totalPatientPaidKopecks),
		totalInsurerClaimedKopecks: Number(row.totalInsurerClaimedKopecks),
		totalMeeDeductedKopecks: Number(row.totalMeeDeductedKopecks),
		totalInsurerAcceptedKopecks: Number(row.totalInsurerAcceptedKopecks),
		totalPaidKopecks: Number(row.totalPaidKopecks),
		bankStatementId: row.bankStatementId ?? null,
		bankStatementTxId: row.bankStatementTxId ?? null,
		paymentOrderNumber: row.paymentOrderNumber ?? null,
		paymentReceivedAt: row.paymentReceivedAt
			? row.paymentReceivedAt.toISOString()
			: null,
		reconciliationActNumber: row.reconciliationActNumber ?? null,
		reconciliationActDate: row.reconciliationActDate ?? null,
		reconciliationNotes: row.reconciliationNotes,
		submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
		reconciledAt: row.reconciledAt ? row.reconciledAt.toISOString() : null,
		createdByUserId: row.createdByUserId ?? null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export function serializeDmsRegistryItem(
	row: DmsRegistryItemRow,
): SerializedDmsRegistryItem {
	return {
		id: row.id,
		organizationId: row.organizationId,
		registryId: row.registryId,
		patientId: row.patientId ?? null,
		treatmentItemId: row.treatmentItemId ?? null,
		invoiceId: row.invoiceId ?? null,
		guaranteeLetterId: row.guaranteeLetterId ?? null,
		doctorUserId: row.doctorUserId ?? null,
		sourceKey: row.sourceKey,
		serviceDate: row.serviceDate,
		patientFullName: row.patientFullName,
		policyNumber: row.policyNumber,
		letterNumber: row.letterNumber,
		serviceCode804n: row.serviceCode804n,
		serviceName: row.serviceName,
		diagnosisMkb10: row.diagnosisMkb10,
		toothCode: row.toothCode ?? null,
		quantity: row.quantity,
		unitPriceKopecks: Number(row.unitPriceKopecks),
		totalGrossKopecks: Number(row.totalGrossKopecks),
		patientPaidKopecks: Number(row.patientPaidKopecks),
		insurerClaimedKopecks: Number(row.insurerClaimedKopecks),
		meeDeductedKopecks: Number(row.meeDeductedKopecks),
		insurerAcceptedKopecks: Number(row.insurerAcceptedKopecks),
		status: row.status,
		meeDefectCode: row.meeDefectCode,
		meeDefectReason: row.meeDefectReason,
		meeRecordedAt: row.meeRecordedAt ? row.meeRecordedAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export function buildSummaryFromItems(
	items: readonly DmsRegistryItemRow[],
	totalPaidKopecks: number,
): DmsRegistryReconciliationSummary {
	return computeDmsRegistryReconciliationSummary(
		items.map((item) => ({
			totalGrossKopecks: Number(item.totalGrossKopecks),
			patientPaidKopecks: Number(item.patientPaidKopecks),
			insurerClaimedKopecks: Number(item.insurerClaimedKopecks),
			meeDeductedKopecks: Number(item.meeDeductedKopecks),
		})),
		totalPaidKopecks,
	);
}

export async function renderDmsRegistryExport(
	tx: TenantDb,
	orgId: string,
	registry: DmsBillingRegistryRow,
	items: readonly DmsRegistryItemRow[],
	format: "xml" | "csv" | "act_html",
): Promise<{ contentType: string; filename: string; body: string }> {
	const [orgRow] = await tx
		.select()
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);
	const [clinicRow] = await tx
		.select()
		.from(clinics)
		.where(
			registry.clinicId
				? and(
						eq(clinics.id, registry.clinicId),
						eq(clinics.organizationId, orgId),
					)
				: eq(clinics.organizationId, orgId),
		)
		.limit(1);
	const tz = await clinicTimeZone(orgId, tx);

	let contractRow: typeof insuranceContracts.$inferSelect | undefined;
	if (registry.contractId) {
		const [found] = await tx
			.select()
			.from(insuranceContracts)
			.where(
				and(
					eq(insuranceContracts.id, registry.contractId),
					eq(insuranceContracts.organizationId, orgId),
				),
			)
			.limit(1);
		contractRow = found;
	}

	const validTz = resolveValidIanaTimeZone(tz);
	const clinicInn = clinicRow?.legalInn?.trim() || orgRow?.inn?.trim() || "";
	const clinicOgrn = orgRow?.ogrn?.trim() || "";
	const insurerInn = registry.insurerInn?.trim() || "";

	if (format === "xml" && (!clinicInn || !insurerInn)) {
		throw new DmsClaimsRegistryError(
			400,
			"MISSING_DMS_REQUISITES",
			"Для XML-экспорта реестра ДМС необходимо указать ИНН клиники и страховой компании.",
		);
	}

	const clinicName = orgRow?.name?.trim() || clinicRow?.name?.trim() || "";
	if (!clinicName) {
		throw new DmsClaimsRegistryError(
			409,
			"ClinicNameRequired",
			"Укажите наименование клиники в настройках организации.",
		);
	}

	const clinicInfo: DmsRegistryClinicInfo = {
		nameRu: clinicName,
		inn: clinicInn,
		kpp: orgRow?.kpp || clinicRow?.kpp || "",
		ogrn: clinicOgrn,
		addressRu: clinicRow?.address || orgRow?.legalAddress || "Не указан",
		phone: clinicRow?.phone?.trim() || "Не указан",
		...(orgRow?.email ? { email: orgRow.email } : {}),
		medicalLicenseNumber: orgRow?.medicalLicenseNumber || "Не указана",
		chiefDoctorNameRu: orgRow?.signatoryName?.trim() || "",
		chiefAccountantNameRu: orgRow?.signatoryName?.trim() || "",
	};

	const contractDate = contractRow?.createdAt
		? formatDateKeyInTimeZone(contractRow.createdAt, validTz)
		: registry.periodStart;

	const insuranceCompany: DmsRegistryInsuranceCompanyInfo = {
		companyId: registry.contractId || registry.insurerKey,
		nameRu: registry.insurerName,
		inn: insurerInn,
		contractNumber: registry.contractId
			? `ДМС-${formatShortEntityCode(registry.contractId, 8)}`
			: "Б/Н",
		contractDate,
	};

	const patientIds = [
		...new Set(items.map((item) => item.patientId).filter((id): id is string => Boolean(id))),
	];
	const doctorUserIds = [
		...new Set(items.map((item) => item.doctorUserId).filter((id): id is string => Boolean(id))),
	];

	const patientMetaById = new Map<
		string,
		{ birthDate: string; gender: "M" | "F" | "" }
	>();
	if (patientIds.length > 0) {
		const patientRows = await tx
			.select({
				id: patients.id,
				birthDate: patients.birthDate,
				administrativeProfile: patients.administrativeProfile,
			})
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), inArray(patients.id, patientIds)))
			.limit(patientIds.length);
		for (const p of patientRows) {
			const rawBirthDate = typeof p.birthDate === "string" ? p.birthDate.trim() : "";
			const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(rawBirthDate) ? rawBirthDate : "";
			const rawGender = p.administrativeProfile?.gender;
			const gender: "M" | "F" | "" =
				rawGender === "male" ? "M" : rawGender === "female" ? "F" : "";
			patientMetaById.set(p.id, { birthDate, gender });
		}
	}

	const doctorNameById = new Map<string, string>();
	if (doctorUserIds.length > 0) {
		const doctorRows = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
			})
			.from(users)
			.where(and(eq(users.organizationId, orgId), inArray(users.id, doctorUserIds)))
			.limit(doctorUserIds.length);
		for (const u of doctorRows) {
			const cleanName = u.fullName?.trim() || "";
			if (cleanName) {
				doctorNameById.set(u.id, cleanName);
			}
		}
	}

	const invalidCodeItems: string[] = [];
	const records: DmsRegistryRecord[] = items.map((item) => {
		const rawServiceCode = item.serviceCode804n?.trim() || "";
		if (!rawServiceCode) {
			invalidCodeItems.push(item.serviceName || item.id);
		}
		const patientMeta = item.patientId ? patientMetaById.get(item.patientId) : undefined;
		const doctorFullName = item.doctorUserId ? (doctorNameById.get(item.doctorUserId) ?? "") : "";
		const grossKop = Number(item.totalGrossKopecks);
		const patKop = Number(item.patientPaidKopecks);
		const acceptedKop = Number(item.insurerAcceptedKopecks);
		const toothNum = item.toothCode
			? Number(item.toothCode.replace(/\D/g, ""))
			: undefined;
		const franchisePercent =
			grossKop > 0
				? Number(
						(BigInt(patKop) * 100n + BigInt(grossKop) / 2n) /
							BigInt(grossKop),
					)
				: 0;

		return {
			recordId: item.id,
			serviceDate: item.serviceDate,
			patientFullName: item.patientFullName,
			patientBirthDate: patientMeta?.birthDate ?? "",
			patientGender: patientMeta?.gender ?? "",
			policyNumber: item.policyNumber || "—",
			guaranteeLetterNumber: item.letterNumber || "—",
			icd10Code: item.diagnosisMkb10 || "",
			icd10DescriptionRu: item.diagnosisMkb10 || "Диагноз не указан",
			...(toothNum && toothNum > 0 ? { toothNumberFdi: toothNum } : {}),
			serviceCode804n: rawServiceCode || "Не указан",
			serviceNameRu: item.serviceName,
			doctorFullName,
			quantity: item.quantity,
			unitPriceKopecks: Number(item.unitPriceKopecks),
			totalGrossKopecks: grossKop,
			franchisePercent,
			patientPaidKopecks: patKop,
			insurerClaimKopecks: acceptedKop,
		};
	});

	if (format === "xml" && invalidCodeItems.length > 0) {
		const sample = invalidCodeItems.slice(0, 5).join(", ");
		throw new DmsClaimsRegistryError(
			400,
			"MISSING_DMS_SERVICE_CODE",
			`Для XML-экспорта реестра ДМС укажите код услуги у позиций: ${sample}.`,
		);
	}

	const registryDate =
		registry.reconciliationActDate ||
		formatDateKeyInTimeZone(registry.createdAt, validTz);

	const registryData: DmsRegistryData = {
		registryNumber: registry.registryNumber,
		registryDate,
		periodStart: registry.periodStart,
		periodEnd: registry.periodEnd,
		clinic: clinicInfo,
		insuranceCompany,
		records,
	};

	if (format === "xml") {
		return {
			contentType: "application/xml; charset=utf-8",
			filename: `${registry.registryNumber}.xml`,
			body: generateDmsRegistryXml(registryData),
		};
	}
	if (format === "csv") {
		return {
			contentType: "text/csv; charset=utf-8",
			filename: `${registry.registryNumber}.csv`,
			body: generateDmsRegistryCsv(registryData),
		};
	}
	return {
		contentType: "text/html; charset=utf-8",
		filename: `${registry.registryNumber}-act.html`,
		body: generateDmsAcceptanceActA4Html(registryData),
	};
}
