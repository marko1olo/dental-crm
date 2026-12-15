import type { ScanInstallImplantBody } from "@dental/shared";
import { and, asc, eq, ne } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	type ImplantOsseointegrationCheckpoint,
	implantOsseointegrationCheckpoints,
	type PatientImplantPassport,
	patientImplantPassports,
	patients,
	proactiveClinicalAlerts,
	stockBatches,
	visits,
	warrantyCertificates,
} from "../../../db/schema.js";
import { ImplantOrthoDomainError } from "../implantOrthoErrors.js";
import { buildDefaultOsseointegrationMilestones } from "./implantPassport.pure.js";
import type { WarrantyCertificateSpec } from "./implantPassport.types.js";

export async function assertPatientAndVisitForImplantInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	visitId: string | null | undefined,
): Promise<void> {
	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(eq(patients.organizationId, organizationId), eq(patients.id, patientId)),
		)
		.limit(1);

	if (!patientRow) {
		throw new ImplantOrthoDomainError(
			404,
			"PatientNotFound",
			"Пациент не найден в текущей клинике.",
		);
	}

	if (visitId) {
		const [visitRow] = await tx
			.select({ id: visits.id, patientId: visits.patientId })
			.from(visits)
			.where(and(eq(visits.organizationId, organizationId), eq(visits.id, visitId)))
			.limit(1);

		if (!visitRow) {
			throw new ImplantOrthoDomainError(
				404,
				"VisitNotFound",
				"Визит не найден в текущей клинике.",
			);
		}
		if (visitRow.patientId !== patientId) {
			throw new ImplantOrthoDomainError(
				400,
				"VisitPatientMismatch",
				"Указанный визит относится к другому пациенту.",
			);
		}
	}
}

export async function assertNoDuplicateActiveSerialInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		gtin: string;
		lotNumber: string;
		serialNumber: string | null;
	},
): Promise<void> {
	if (params.serialNumber === null) return;
	const [duplicateActive] = await tx
		.select({
			id: patientImplantPassports.id,
			toothNumber: patientImplantPassports.toothNumber,
		})
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, params.organizationId),
				eq(patientImplantPassports.gtin, params.gtin),
				eq(patientImplantPassports.lotNumber, params.lotNumber),
				eq(patientImplantPassports.serialNumber, params.serialNumber),
				ne(patientImplantPassports.status, "explanted"),
			),
		)
		.orderBy(asc(patientImplantPassports.id))
		.for("update")
		.limit(1);

	if (duplicateActive) {
		throw new ImplantOrthoDomainError(
			409,
			"DuplicateActiveImplantSerial",
			`Имплантат с серийным номером ${params.serialNumber} (GTIN ${params.gtin}, LOT ${params.lotNumber}) уже активен в паспорте (зуб ${duplicateActive.toothNumber}).`,
		);
	}
}

export async function resolveAndLockStockBatchInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		stockBatchId: string | null;
		stockItemId: string | null;
		lotNumber: string;
	},
): Promise<{ resolvedStockBatchId: string | null; resolvedStockItemId: string | null }> {
	let resolvedStockBatchId = params.stockBatchId;
	let resolvedStockItemId = params.stockItemId;

	if (resolvedStockBatchId) {
		const [batch] = await tx
			.select({
				id: stockBatches.id,
				inventoryItemId: stockBatches.inventoryItemId,
			})
			.from(stockBatches)
			.where(
				and(
					eq(stockBatches.organizationId, params.organizationId),
					eq(stockBatches.id, resolvedStockBatchId),
				),
			)
			.orderBy(asc(stockBatches.id))
			.for("update")
			.limit(1);

		if (batch) {
			resolvedStockItemId = resolvedStockItemId ?? batch.inventoryItemId;
		} else {
			resolvedStockBatchId = null;
		}
	} else {
		const [matchedBatch] = await tx
			.select({
				id: stockBatches.id,
				inventoryItemId: stockBatches.inventoryItemId,
			})
			.from(stockBatches)
			.where(
				and(
					eq(stockBatches.organizationId, params.organizationId),
					eq(stockBatches.batchNumber, params.lotNumber),
				),
			)
			.orderBy(asc(stockBatches.id))
			.for("update")
			.limit(1);

		if (matchedBatch) {
			resolvedStockBatchId = matchedBatch.id;
			resolvedStockItemId = resolvedStockItemId ?? matchedBatch.inventoryItemId;
		}
	}

	return { resolvedStockBatchId, resolvedStockItemId };
}

export async function insertWarrantyCertificateInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	visitId: string | null | undefined,
	spec: WarrantyCertificateSpec,
): Promise<string | null> {
	const [certRow] = await tx
		.insert(warrantyCertificates)
		.values({
			organizationId,
			patientId,
			visitId: visitId ?? null,
			certificateNumber: spec.certificateNumber,
			status: "active",
			itemsJson: spec.itemsJson,
			warrantyMonths: spec.warrantyMonths,
			serviceLifeMonths: spec.serviceLifeMonths,
			issuedAt: spec.issuedAt,
			expiresAt: spec.expiresAt,
			integritySha256: spec.integritySha256,
		})
		.returning({ id: warrantyCertificates.id });
	return certRow?.id ?? null;
}

export async function insertPassportWithCheckpointsInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		body: ScanInstallImplantBody;
		resolvedStockItemId: string | null;
		resolvedStockBatchId: string | null;
		rawGs1Datamatrix: string | null;
		resolvedGtin: string;
		resolvedLot: string;
		resolvedSerial: string | null;
		resolvedArticle: string | null;
		resolvedExpiry: string | null;
		now: Date;
		expectedLoadingDate: string;
		timeZone: string;
		passportPublicTokenHash: string;
		warrantyCertificateId: string | null;
	},
): Promise<{
	passport: PatientImplantPassport;
	checkpoints: ImplantOsseointegrationCheckpoint[];
}> {
	const { body, organizationId, actorUserId, now, expectedLoadingDate, timeZone } =
		params;

	const [passport] = await tx
		.insert(patientImplantPassports)
		.values({
			organizationId,
			patientId: body.patientId,
			visitId: body.visitId ?? null,
			installedByDoctorId: actorUserId,
			toothNumber: body.toothNumber,
			stockItemId: params.resolvedStockItemId,
			stockBatchId: params.resolvedStockBatchId,
			rawGs1Datamatrix: params.rawGs1Datamatrix,
			gtin: params.resolvedGtin,
			lotNumber: params.resolvedLot,
			serialNumber: params.resolvedSerial,
			catalogArticle: params.resolvedArticle,
			expiryDate: params.resolvedExpiry,
			manufacturerName: body.manufacturerName ?? null,
			systemName: body.systemName ?? null,
			diameterMm:
				body.diameterMm !== null && body.diameterMm !== undefined
					? body.diameterMm.toFixed(2)
					: null,
			lengthMm:
				body.lengthMm !== null && body.lengthMm !== undefined
					? body.lengthMm.toFixed(2)
					: null,
			boneDensityType: body.boneDensityType ?? null,
			sinusLiftPerformed: body.sinusLiftPerformed ?? false,
			primaryTorqueNcm:
				body.primaryTorqueNcm !== null && body.primaryTorqueNcm !== undefined
					? body.primaryTorqueNcm.toFixed(1)
					: null,
			primaryIsq:
				body.primaryIsq !== null && body.primaryIsq !== undefined
					? body.primaryIsq.toFixed(1)
					: null,
			installedAt: now,
			expectedLoadingDate,
			status: "osseointegrating",
			passportPublicTokenHash: params.passportPublicTokenHash,
			warrantyCertificateId: params.warrantyCertificateId,
		})
		.returning();

	if (!passport) {
		throw new ImplantOrthoDomainError(
			500,
			"PassportCreationFailed",
			"Не удалось сохранить цифровой паспорт имплантата.",
		);
	}

	const milestones = buildDefaultOsseointegrationMilestones({
		organizationId,
		passportId: passport.id,
		now,
		expectedLoadingDate,
		timeZone,
	});

	const insertedCheckpoints = await tx
		.insert(implantOsseointegrationCheckpoints)
		.values(milestones.rows)
		.returning();

	await tx
		.insert(proactiveClinicalAlerts)
		.values({
			organizationId,
			patientId: body.patientId,
			visitId: body.visitId ?? null,
			alertDomain: "implant_osseointegration",
			dedupeKey: `implant_loading_14d:${passport.id}`,
			severity: "info",
			title: `Контроль остеоинтеграции (зуб ${body.toothNumber})`,
			message: `Рекомендуемый контроль стабильности имплантата за 14 дней до ориентировочной нагрузки (${expectedLoadingDate}).`,
			payloadJson: {
				passportId: passport.id,
				toothNumber: body.toothNumber,
				reminderDate: milestones.isqReminderDate,
				expectedLoadingDate,
			},
		})
		.onConflictDoNothing();

	return { passport, checkpoints: insertedCheckpoints };
}
