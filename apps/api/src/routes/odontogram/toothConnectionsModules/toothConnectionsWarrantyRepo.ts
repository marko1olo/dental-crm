import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, desc, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	patientImplantInstallations,
	warrantyCertificates,
} from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import type {
	ToothConnectionWarranty,
	ToothHistoryTimelineEvent,
	ToothWarrantyCertificateSummary,
} from "./toothConnections.types.js";
import { resolveWarrantyItemToothMatch } from "./toothConnectionsMediaLabFormatters.pure.js";

export interface ToothWarrantiesFetchResult {
	warrantySummary: ToothConnectionWarranty;
	events: ToothHistoryTimelineEvent[];
}

export async function fetchToothWarrantiesInTx(
	txDb: TenantDb,
	orgId: string,
	patientId: string,
	toothNum: number,
	sqlScanLimit: number,
	isExternalWork: boolean,
): Promise<ToothWarrantiesFetchResult> {
	const events: ToothHistoryTimelineEvent[] = [];
	const toothBoundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
	const toothStr = String(toothNum);

	// Sequential awaits keep queries serialized on the single PG18 transaction connection (pg v9 safe).
	const certRows = await txDb
		.select({
			id: warrantyCertificates.id,
			certificateNumber: warrantyCertificates.certificateNumber,
			status: warrantyCertificates.status,
			isPrognosticNoWarranty: warrantyCertificates.isPrognosticNoWarranty,
			itemsJson: warrantyCertificates.itemsJson,
			warrantyMonths: warrantyCertificates.warrantyMonths,
			serviceLifeMonths: warrantyCertificates.serviceLifeMonths,
			issuedAt: warrantyCertificates.issuedAt,
			expiresAt: warrantyCertificates.expiresAt,
			nextRecallDate: warrantyCertificates.nextRecallDate,
			visitId: warrantyCertificates.visitId,
		})
		.from(warrantyCertificates)
		.where(
			and(
				eq(warrantyCertificates.organizationId, orgId),
				eq(warrantyCertificates.patientId, patientId),
				sql`jsonb_typeof(${warrantyCertificates.itemsJson}) = 'array'`,
				sql`EXISTS (
					SELECT 1 FROM jsonb_array_elements(${warrantyCertificates.itemsJson}) AS elem
					WHERE COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') = ${toothStr}
					   OR COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') ~ ${toothBoundaryRegex}
					   OR COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') ~ '[-–—]'
				)`,
			),
		)
		.orderBy(desc(warrantyCertificates.issuedAt))
		.limit(sqlScanLimit);
	const implantRows = await txDb
		.select({
			id: patientImplantInstallations.id,
			toothNumberFdi: patientImplantInstallations.toothNumberFdi,
			implantBrand: patientImplantInstallations.implantBrand,
			implantDiameterMm: patientImplantInstallations.implantDiameterMm,
			implantLengthMm: patientImplantInstallations.implantLengthMm,
			installedAt: patientImplantInstallations.installedAt,
			visitId: patientImplantInstallations.visitId,
		})
		.from(patientImplantInstallations)
		.where(
			and(
				eq(patientImplantInstallations.organizationId, orgId),
				eq(patientImplantInstallations.patientId, patientId),
				eq(patientImplantInstallations.toothNumberFdi, toothNum),
				eq(patientImplantInstallations.isArchived, false),
			),
		)
		.orderBy(desc(patientImplantInstallations.installedAt))
		.limit(20);

	const nowMs = Date.now();
	const certSummaries: ToothWarrantyCertificateSummary[] = [];

	for (const cert of certRows) {
		if (!resolveWarrantyItemToothMatch(cert.itemsJson, toothNum)) continue;
		const isExpired = cert.expiresAt.getTime() < nowMs;
		const resolvedStatus =
			cert.isPrognosticNoWarranty
				? "prognostic_none"
				: cert.status === "voided"
					? "voided"
					: isExpired
						? "expired"
						: cert.status === "conditional"
							? "conditional"
							: "active";
		const statusRu =
			resolvedStatus === "prognostic_none"
				? "Без гарантии (прогностическое лечение)"
				: resolvedStatus === "voided"
					? "Аннулирована"
					: resolvedStatus === "expired"
						? "Истекла"
						: resolvedStatus === "conditional"
							? "Условная гарантия"
							: "Действует";

		certSummaries.push({
			certificateId: cert.id,
			certificateNumber: cert.certificateNumber,
			source: "certificate",
			status: resolvedStatus,
			statusRu,
			warrantyMonths: cert.warrantyMonths,
			serviceLifeMonths: cert.serviceLifeMonths,
			issuedAtIso: cert.issuedAt.toISOString(),
			expiresAtIso: cert.expiresAt.toISOString(),
			nextRecallDateIso: cert.nextRecallDate ? cert.nextRecallDate.toISOString() : null,
			isPrognosticNoWarranty: cert.isPrognosticNoWarranty,
		});

		if (!isExternalWork) {
			events.push({
				type: "warranty",
				date: cert.issuedAt,
				description: `Гарантийный сертификат ${cert.certificateNumber}: ${statusRu} (${cert.warrantyMonths} мес.)`,
				authorId: "Гарантийный реестр",
				visitId: cert.visitId ?? null,
				statusLabel: statusRu,
				links: {
					certificateId: cert.id,
					visitId: cert.visitId ?? null,
				},
			});
		}
	}

	if (implantRows.length > 0) {
		const implantTz = resolveClinicTimeZone(await clinicTimeZone(orgId, txDb));
		for (const imp of implantRows) {
			const passportNumber = `IMP-PASSPORT-${imp.toothNumberFdi}-${imp.id.slice(0, 8).toUpperCase()}`;
			const expiresAt = addCalendarMonthsInClinicTz(imp.installedAt, 120, implantTz);
			const isExpired = expiresAt.getTime() < nowMs;
			const status = isExpired ? "expired" : "active";
			const statusRu = isExpired ? "Истекла" : "Действует (паспорт имплантата)";

			certSummaries.push({
				certificateId: imp.id,
				certificateNumber: passportNumber,
				source: "implant_passport",
				status,
				statusRu,
				warrantyMonths: 120,
				serviceLifeMonths: 240,
				issuedAtIso: imp.installedAt.toISOString(),
				expiresAtIso: expiresAt.toISOString(),
				nextRecallDateIso: null,
				isPrognosticNoWarranty: false,
			});

			if (!isExternalWork) {
				events.push({
					type: "warranty",
					date: imp.installedAt,
					description: `Паспорт имплантата ${passportNumber} (${imp.implantBrand} Ø${imp.implantDiameterMm}×${imp.implantLengthMm} мм): ${statusRu}`,
					authorId: "Имплантология",
					visitId: imp.visitId ?? null,
					statusLabel: statusRu,
					links: {
						certificateId: imp.id,
						visitId: imp.visitId ?? null,
					},
				});
			}
		}
	}

	let warrantySummary: ToothConnectionWarranty;
	if (isExternalWork) {
		warrantySummary = {
			isExternalWork: true,
			hasActiveWarranty: false,
			status: "external_no_warranty",
			statusRu: "Работа другого врача (без гарантии клиники)",
			certificateNumber: null,
			expiresAtIso: null,
			warrantyMonths: null,
			certificates: [],
		};
	} else {
		const primaryActive =
			certSummaries.find((c) => c.status === "active" || c.status === "conditional") ??
			certSummaries[0];
		if (!primaryActive) {
			warrantySummary = {
				isExternalWork: false,
				hasActiveWarranty: false,
				status: "none",
				statusRu: "Сертификат не оформлен",
				certificateNumber: null,
				expiresAtIso: null,
				warrantyMonths: null,
				certificates: [],
			};
		} else {
			const isActive =
				primaryActive.status === "active" || primaryActive.status === "conditional";
			const typedStatus: ToothConnectionWarranty["status"] =
				primaryActive.status === "active" ||
				primaryActive.status === "conditional" ||
				primaryActive.status === "expired" ||
				primaryActive.status === "voided" ||
				primaryActive.status === "prognostic_none"
					? primaryActive.status
					: "none";
			warrantySummary = {
				isExternalWork: false,
				hasActiveWarranty: isActive,
				status: typedStatus,
				statusRu: primaryActive.statusRu,
				certificateNumber: primaryActive.certificateNumber,
				expiresAtIso: primaryActive.expiresAtIso,
				warrantyMonths: primaryActive.warrantyMonths,
				certificates: certSummaries,
			};
		}
	}

	return { warrantySummary, events };
}
