import { randomBytes } from "node:crypto";
import {
	calculateExpectedLoadingDate,
	type PublicImplantPassportDto,
	sha256Hex,
} from "@dental/shared";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { resolvePublicRouteIndex } from "../../../security/publicRouteIndex.js";
import { fefoStockService } from "../../inventory/fefoStockService.js";
import { mdlpOutboxService } from "../../mdlp/mdlpOutboxService.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import { ImplantOrthoDomainError } from "../implantOrthoErrors.js";
import {
	buildWarrantyCertificateSpec,
	computeCheckpointPassportTransition,
	resolveImplantUdiFields,
} from "./implantPassport.pure.js";
import type {
	CreateManufacturerClaimParams,
	ScanInstallImplantParams,
	UpdateOsseointegrationCheckpointParams,
} from "./implantPassport.types.js";
import {
	assertNoDuplicateActiveSerialInTx,
	assertPatientAndVisitForImplantInTx,
	insertPassportWithCheckpointsInTx,
	insertWarrantyCertificateInTx,
	resolveAndLockStockBatchInTx,
} from "./implantPassportInstallRepo.js";
import { upsertToothImplantStateInTx } from "./implantPassportOdontogramRepo.js";
import {
	findPatientPassportsWithCheckpointsInTx,
	loadPublicPassportBundleInTx,
	lockCheckpointAndPassportInTx,
	lockPassportForClaimInTx,
	persistCheckpointAndPassportUpdateInTx,
	persistManufacturerClaimInTx,
} from "./implantPassportQueryAndClaimRepo.js";
import {
	buildManufacturerClaimPayload,
	serializeCheckpoint,
	serializePassport,
} from "./implantPassportSerializer.pure.js";

export async function scanInstallImplantInTx(
	tx: TenantDb,
	params: ScanInstallImplantParams,
) {
	const { organizationId, actorUserId, body } = params;

	await assertPatientAndVisitForImplantInTx(
		tx,
		organizationId,
		body.patientId,
		body.visitId,
	);

	const now = new Date();
	const udi = resolveImplantUdiFields(body, now);

	await assertNoDuplicateActiveSerialInTx(tx, {
		organizationId,
		gtin: udi.resolvedGtin,
		lotNumber: udi.resolvedLot,
		serialNumber: udi.resolvedSerial,
	});

	const { resolvedStockBatchId, resolvedStockItemId } =
		await resolveAndLockStockBatchInTx(tx, {
			organizationId,
			stockBatchId: body.stockBatchId ?? null,
			stockItemId: body.stockItemId ?? null,
			lotNumber: udi.resolvedLot,
		});

	let stockDeducted = false;
	if (body.deductFromStock !== false && resolvedStockItemId) {
		await fefoStockService.deductFefo(tx, {
			organizationId,
			inventoryItemId: resolvedStockItemId,
			warehouseId: body.warehouseId ?? undefined,
			requiredQty: 1,
			notes: `Установка имплантата в позицию зуба ${body.toothNumber} (LOT ${udi.resolvedLot})`,
			visitId: body.visitId ?? undefined,
			userId: actorUserId ?? undefined,
			allowOverdraft: true,
		});
		stockDeducted = true;
	}

	let mdlpEnqueued = false;
	if (body.enqueueMdlpMarking && body.rawGs1Datamatrix && body.visitId) {
		const mdlpRes = await mdlpOutboxService.enqueueVisitOutbox(tx, {
			organizationId,
			visitId: body.visitId,
			patientId: body.patientId,
			doctorId: actorUserId,
			drugName: body.systemName ?? "Dental Implant",
			mdlpItems: [
				{
					rawBarcode: body.rawGs1Datamatrix,
					gtin: udi.resolvedGtin,
					serialNumber: udi.resolvedSerial,
				},
			],
		});
		mdlpEnqueued = mdlpRes.enqueued;
	}

	const timeZone =
		(await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	const expectedLoadingDate =
		body.expectedLoadingDate ??
		calculateExpectedLoadingDate({
			installedAt: now,
			boneDensityType: body.boneDensityType ?? null,
			toothNumber: body.toothNumber,
			sinusLiftPerformed: body.sinusLiftPerformed ?? false,
			timeZone,
		});

	const rawPublicToken = randomBytes(24).toString("base64url");
	const passportPublicTokenHash = sha256Hex(rawPublicToken);

	let warrantyCertificateId: string | null = null;
	if (body.warrantyMonths && body.warrantyMonths > 0) {
		const certSpec = buildWarrantyCertificateSpec({
			organizationId,
			patientId: body.patientId,
			toothNumber: body.toothNumber,
			resolvedGtin: udi.resolvedGtin,
			resolvedLot: udi.resolvedLot,
			resolvedSerial: udi.resolvedSerial,
			warrantyMonths: body.warrantyMonths,
			now,
			timeZone,
		});
		warrantyCertificateId = await insertWarrantyCertificateInTx(
			tx,
			organizationId,
			body.patientId,
			body.visitId,
			certSpec,
		);
	}

	const { passport, checkpoints } = await insertPassportWithCheckpointsInTx(tx, {
		organizationId,
		actorUserId,
		body,
		resolvedStockItemId,
		resolvedStockBatchId,
		rawGs1Datamatrix: udi.parsedUdi?.rawNormalized ?? body.rawGs1Datamatrix ?? null,
		resolvedGtin: udi.resolvedGtin,
		resolvedLot: udi.resolvedLot,
		resolvedSerial: udi.resolvedSerial,
		resolvedArticle: udi.resolvedArticle,
		resolvedExpiry: udi.resolvedExpiry,
		now,
		expectedLoadingDate,
		timeZone,
		passportPublicTokenHash,
		warrantyCertificateId,
	});

	if (body.updateOdontogram !== false) {
		await upsertToothImplantStateInTx(tx, {
			organizationId,
			patientId: body.patientId,
			toothNumber: body.toothNumber,
			visitId: body.visitId,
			actorUserId,
			systemName: body.systemName,
			resolvedLot: udi.resolvedLot,
			resolvedSerial: udi.resolvedSerial,
			now,
		});
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "patient_implant_passport",
			entityId: passport.id,
			action: "implant_passport.scan_install",
			reason: `Зуб ${body.toothNumber}, GTIN ${udi.resolvedGtin}, LOT ${udi.resolvedLot}`,
			actorUserId,
		},
		tx,
	);

	return {
		passport: serializePassport(passport),
		checkpoints: checkpoints.map(serializeCheckpoint),
		qrToken: rawPublicToken,
		qrPublicPath: `/api/public/implant-passport/${rawPublicToken}`,
		parsedUdi: udi.parsedUdi,
		stockDeducted,
		mdlpEnqueued,
		postCommitUnitMarginVisitId: body.visitId ?? null,
	};
}

export async function listPatientImplantPassportsInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	return findPatientPassportsWithCheckpointsInTx(tx, organizationId, patientId);
}

export async function updateOsseointegrationCheckpointInTx(
	tx: TenantDb,
	params: UpdateOsseointegrationCheckpointParams,
) {
	const { organizationId, actorUserId, checkpointId, body } = params;
	const { checkpoint, passport } = await lockCheckpointAndPassportInTx(
		tx,
		organizationId,
		checkpointId,
	);

	if (passport.status === "explanted") {
		throw new ImplantOrthoDomainError(
			409,
			"ImplantAlreadyExplanted",
			"Невозможно обновить веху: имплантат уже удалён (explanted).",
		);
	}

	const now = new Date();
	const transition = computeCheckpointPassportTransition({
		passport,
		checkpoint,
		body,
		now,
	});

	const { updatedCheckpoint, updatedPassport } =
		await persistCheckpointAndPassportUpdateInTx(tx, {
			checkpoint,
			passportId: passport.id,
			actorUserId,
			body,
			nextPassportStatus: transition.nextPassportStatus,
			nextLoadedAt: transition.nextLoadedAt,
			nextSecondaryIsq: transition.nextSecondaryIsq,
			now,
		});

	return {
		checkpoint: serializeCheckpoint(updatedCheckpoint),
		passport: serializePassport(updatedPassport),
	};
}

export async function createManufacturerClaimInTx(
	tx: TenantDb,
	params: CreateManufacturerClaimParams,
) {
	const { organizationId, actorUserId, passportId, body } = params;
	const passport = await lockPassportForClaimInTx(tx, organizationId, passportId);

	const now = new Date();
	const claimPayload = buildManufacturerClaimPayload(
		passport,
		body.explantationReason,
		now,
	);

	const updatedPassport = await persistManufacturerClaimInTx(tx, {
		passport,
		explantationReason: body.explantationReason,
		claimPayload,
		now,
	});

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "patient_implant_passport",
			entityId: passport.id,
			action: "implant_passport.manufacturer_claim",
			reason: body.explantationReason,
			actorUserId,
		},
		tx,
	);

	return {
		passport: serializePassport(updatedPassport),
		claimPackage: claimPayload,
	};
}

/**
 * Публичный QR-паспорт имплантата без персональных данных пациента.
 * Резолвит организацию и passportId строго через public_route_index (0 withSuperuserBypass).
 */
export async function getPublicImplantPassportByToken(
	rawToken: string,
): Promise<PublicImplantPassportDto | null> {
	const clean = rawToken.trim();
	if (clean.length < 12) {
		return null;
	}

	const tokenHash = sha256Hex(clean);
	const resolved = await resolvePublicRouteIndex("implant_passport_qr", tokenHash);
	if (resolved.status !== "found" || !resolved.resourceId) {
		return null;
	}
	const passportId = resolved.resourceId;
	const orgId = resolved.organizationId;

	return withTenantReadCtx(orgId, async (tx) =>
		loadPublicPassportBundleInTx(tx, orgId, passportId, tokenHash),
	);
}
