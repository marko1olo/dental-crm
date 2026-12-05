import { createHash, randomBytes } from "node:crypto";
import {
	addDaysToDateKey,
	calculateExpectedLoadingDate,
	type ManufacturerClaimBody,
	parseGs1ImplantUdi,
	type PublicImplantPassportDto,
	type ScanInstallImplantBody,
	sha256Hex,
	type UpdateImplantCheckpointBody,
} from "@dental/shared";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import {
	type ImplantManufacturerClaimPayload,
	type ImplantOsseointegrationCheckpoint,
	implantOsseointegrationCheckpoints,
	organizations,
	type PatientImplantPassport,
	patientImplantPassports,
	patients,
	proactiveClinicalAlerts,
	stockBatches,
	toothStateHistory,
	toothStates,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import { fefoStockService } from "../inventory/fefoStockService.js";
import { mdlpOutboxService } from "../mdlp/mdlpOutboxService.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { ImplantOrthoDomainError } from "./implantOrthoErrors.js";

function toNullableNumber(val: unknown): number | null {
	if (val === null || val === undefined) return null;
	if (typeof val === "number") return Number.isFinite(val) ? val : null;
	if (typeof val === "string" && val.trim() !== "") {
		const parsed = Number(val);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

function escapeXml(raw: string): string {
	return raw
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function buildClaimXmlDocument(claim: Omit<ImplantManufacturerClaimPayload, "xmlDocument">): string {
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		"<ImplantManufacturerClaim>",
		`  <PassportId>${escapeXml(claim.passportId)}</PassportId>`,
		`  <GeneratedAt>${escapeXml(claim.generatedAt)}</GeneratedAt>`,
		`  <ToothNumber>${claim.toothNumber}</ToothNumber>`,
		`  <GTIN>${escapeXml(claim.gtin)}</GTIN>`,
		`  <LotNumber>${escapeXml(claim.lotNumber)}</LotNumber>`,
		`  <SerialNumber>${escapeXml(claim.serialNumber ?? "")}</SerialNumber>`,
		`  <CatalogArticle>${escapeXml(claim.catalogArticle ?? "")}</CatalogArticle>`,
		`  <ExpiryDate>${escapeXml(claim.expiryDate ?? "")}</ExpiryDate>`,
		`  <Manufacturer>${escapeXml(claim.manufacturerName ?? "")}</Manufacturer>`,
		`  <System>${escapeXml(claim.systemName ?? "")}</System>`,
		`  <DiameterMm>${claim.diameterMm ?? ""}</DiameterMm>`,
		`  <LengthMm>${claim.lengthMm ?? ""}</LengthMm>`,
		`  <InstalledAt>${escapeXml(claim.installedAt)}</InstalledAt>`,
		`  <ExplantedAt>${escapeXml(claim.explantedAt)}</ExplantedAt>`,
		`  <ExplantationReason>${escapeXml(claim.explantationReason)}</ExplantationReason>`,
		`  <BoneDensityType>${escapeXml(claim.boneDensityType ?? "")}</BoneDensityType>`,
		`  <SinusLiftPerformed>${claim.sinusLiftPerformed ? "true" : "false"}</SinusLiftPerformed>`,
		`  <PrimaryTorqueNcm>${claim.primaryTorqueNcm ?? ""}</PrimaryTorqueNcm>`,
		`  <PrimaryIsq>${claim.primaryIsq ?? ""}</PrimaryIsq>`,
		`  <SecondaryIsq>${claim.secondaryIsq ?? ""}</SecondaryIsq>`,
		"</ImplantManufacturerClaim>",
	].join("\n");
}

function serializePassport(row: PatientImplantPassport) {
	return {
		id: row.id,
		organizationId: row.organizationId,
		patientId: row.patientId,
		visitId: row.visitId,
		installedByDoctorId: row.installedByDoctorId,
		toothNumber: row.toothNumber,
		stockItemId: row.stockItemId,
		stockBatchId: row.stockBatchId,
		gtin: row.gtin,
		lotNumber: row.lotNumber,
		serialNumber: row.serialNumber,
		catalogArticle: row.catalogArticle,
		expiryDate: row.expiryDate,
		manufacturerName: row.manufacturerName,
		systemName: row.systemName,
		diameterMm: toNullableNumber(row.diameterMm),
		lengthMm: toNullableNumber(row.lengthMm),
		boneDensityType: row.boneDensityType,
		sinusLiftPerformed: row.sinusLiftPerformed,
		primaryTorqueNcm: toNullableNumber(row.primaryTorqueNcm),
		primaryIsq: toNullableNumber(row.primaryIsq),
		secondaryIsq: toNullableNumber(row.secondaryIsq),
		installedAt: row.installedAt.toISOString(),
		expectedLoadingDate: row.expectedLoadingDate,
		loadedAt: row.loadedAt ? row.loadedAt.toISOString() : null,
		explantedAt: row.explantedAt ? row.explantedAt.toISOString() : null,
		explantationReason: row.explantationReason,
		status: row.status,
		warrantyCertificateId: row.warrantyCertificateId,
		manufacturerClaimJson: row.manufacturerClaimJson,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

function serializeCheckpoint(row: ImplantOsseointegrationCheckpoint) {
	return {
		id: row.id,
		passportId: row.passportId,
		milestoneType: row.milestoneType,
		dueDate: row.dueDate,
		completedAt: row.completedAt ? row.completedAt.toISOString() : null,
		isqValue: toNullableNumber(row.isqValue),
		torqueNcm: toNullableNumber(row.torqueNcm),
		clinicalNotes: row.clinicalNotes,
		status: row.status,
		completedByUserId: row.completedByUserId,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function scanInstallImplantInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		body: ScanInstallImplantBody;
	},
) {
	const { organizationId, actorUserId, body } = params;

	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, body.patientId),
			),
		)
		.limit(1);

	if (!patientRow) {
		throw new ImplantOrthoDomainError(
			404,
			"PatientNotFound",
			"Пациент не найден в текущей клинике.",
		);
	}

	if (body.visitId) {
		const [visitRow] = await tx
			.select({ id: visits.id, patientId: visits.patientId })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					eq(visits.id, body.visitId),
				),
			)
			.limit(1);

		if (!visitRow) {
			throw new ImplantOrthoDomainError(
				404,
				"VisitNotFound",
				"Визит не найден в текущей клинике.",
			);
		}
		if (visitRow.patientId !== body.patientId) {
			throw new ImplantOrthoDomainError(
				400,
				"VisitPatientMismatch",
				"Указанный визит относится к другому пациенту.",
			);
		}
	}

	const now = new Date();
	const parsedUdi = body.rawGs1Datamatrix
		? parseGs1ImplantUdi(body.rawGs1Datamatrix, now)
		: null;

	if (parsedUdi && !parsedUdi.valid) {
		throw new ImplantOrthoDomainError(
			400,
			"InvalidGs1DataMatrix",
			`Некорректный код маркировки GS1 DataMatrix: ${parsedUdi.errors.join("; ")}`,
			{ errors: parsedUdi.errors },
		);
	}
	if (parsedUdi?.isExpired) {
		throw new ImplantOrthoDomainError(
			422,
			"ExpiredImplantLot",
			`Срок годности имплантата истёк (${parsedUdi.expiryDateIso ?? "неизвестно"}).`,
		);
	}

	const resolvedGtin = parsedUdi?.gtin ?? body.gtin ?? null;
	const resolvedLot = parsedUdi?.lotNumber ?? body.lotNumber ?? null;
	const resolvedSerial = parsedUdi?.serialNumber ?? body.serialNumber ?? null;
	const resolvedArticle =
		parsedUdi?.catalogArticle ?? body.catalogArticle ?? null;
	const resolvedExpiry = parsedUdi?.expiryDateIso ?? body.expiryDate ?? null;

	if (!resolvedGtin || !resolvedLot) {
		throw new ImplantOrthoDomainError(
			400,
			"MissingUdiFields",
			"Необходимо передать штрихкод GS1 UDI DataMatrix либо обязательные поля GTIN и LOT.",
		);
	}

	if (resolvedSerial !== null) {
		const [duplicateActive] = await tx
			.select({ id: patientImplantPassports.id, toothNumber: patientImplantPassports.toothNumber })
			.from(patientImplantPassports)
			.where(
				and(
					eq(patientImplantPassports.organizationId, organizationId),
					eq(patientImplantPassports.gtin, resolvedGtin),
					eq(patientImplantPassports.lotNumber, resolvedLot),
					eq(patientImplantPassports.serialNumber, resolvedSerial),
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
				`Имплантат с серийным номером ${resolvedSerial} (GTIN ${resolvedGtin}, LOT ${resolvedLot}) уже активен в паспорте (зуб ${duplicateActive.toothNumber}).`,
			);
		}
	}

	let resolvedStockBatchId = body.stockBatchId ?? null;
	let resolvedStockItemId = body.stockItemId ?? null;

	if (resolvedStockBatchId) {
		const [batch] = await tx
			.select({
				id: stockBatches.id,
				inventoryItemId: stockBatches.inventoryItemId,
			})
			.from(stockBatches)
			.where(
				and(
					eq(stockBatches.organizationId, organizationId),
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
					eq(stockBatches.organizationId, organizationId),
					eq(stockBatches.batchNumber, resolvedLot),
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

	let stockDeducted = false;
	if (body.deductFromStock !== false && resolvedStockItemId) {
		await fefoStockService.deductFefo(tx, {
			organizationId,
			inventoryItemId: resolvedStockItemId,
			warehouseId: body.warehouseId ?? undefined,
			requiredQty: 1,
			notes: `Установка имплантата в позицию зуба ${body.toothNumber} (LOT ${resolvedLot})`,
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
					gtin: resolvedGtin,
					serialNumber: resolvedSerial,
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
		const expiresAt = new Date(now.getTime());
		expiresAt.setMonth(expiresAt.getMonth() + body.warrantyMonths);
		const certNum = `IMP-${resolvedLot.slice(0, 8)}-${randomBytes(3).toString("hex").toUpperCase()}`;
		const itemsJson = {
			kind: "implant_passport",
			toothNumber: body.toothNumber,
			gtin: resolvedGtin,
			lotNumber: resolvedLot,
			serialNumber: resolvedSerial,
		};
		const integritySha256 = createHash("sha256")
			.update(JSON.stringify({ org: organizationId, patient: body.patientId, certNum, itemsJson }))
			.digest("hex");

		const [certRow] = await tx
			.insert(warrantyCertificates)
			.values({
				organizationId,
				patientId: body.patientId,
				visitId: body.visitId ?? null,
				certificateNumber: certNum,
				status: "active",
				itemsJson,
				warrantyMonths: body.warrantyMonths,
				serviceLifeMonths: Math.max(body.warrantyMonths, 120),
				issuedAt: now,
				expiresAt,
				integritySha256,
			})
			.returning({ id: warrantyCertificates.id });
		warrantyCertificateId = certRow?.id ?? null;
	}

	const [passport] = await tx
		.insert(patientImplantPassports)
		.values({
			organizationId,
			patientId: body.patientId,
			visitId: body.visitId ?? null,
			installedByDoctorId: actorUserId,
			toothNumber: body.toothNumber,
			stockItemId: resolvedStockItemId,
			stockBatchId: resolvedStockBatchId,
			rawGs1Datamatrix: parsedUdi?.rawNormalized ?? body.rawGs1Datamatrix ?? null,
			gtin: resolvedGtin,
			lotNumber: resolvedLot,
			serialNumber: resolvedSerial,
			catalogArticle: resolvedArticle,
			expiryDate: resolvedExpiry,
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
			passportPublicTokenHash,
			warrantyCertificateId,
		})
		.returning();

	if (!passport) {
		throw new ImplantOrthoDomainError(
			500,
			"PassportCreationFailed",
			"Не удалось сохранить цифровой паспорт имплантата.",
		);
	}

	const loadingTimestamp = new Date(`${expectedLoadingDate}T09:00:00Z`);
	const isqReminderDate = addDaysToDateKey(loadingTimestamp, -14, timeZone);

	const insertedCheckpoints = await tx
		.insert(implantOsseointegrationCheckpoints)
		.values([
			{
				organizationId,
				passportId: passport.id,
				milestoneType: "suture_removal",
				dueDate: addDaysToDateKey(now, 10, timeZone),
				status: "pending",
			},
			{
				organizationId,
				passportId: passport.id,
				milestoneType: "control_xray_1m",
				dueDate: addDaysToDateKey(now, 30, timeZone),
				status: "pending",
			},
			{
				organizationId,
				passportId: passport.id,
				milestoneType: "isq_healing_abutment",
				dueDate: isqReminderDate,
				status: "pending",
			},
			{
				organizationId,
				passportId: passport.id,
				milestoneType: "prosthetic_handoff",
				dueDate: expectedLoadingDate,
				status: "pending",
			},
		])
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
				reminderDate: isqReminderDate,
				expectedLoadingDate,
			},
		})
		.onConflictDoNothing();

	if (body.updateOdontogram !== false) {
		const [existingTooth] = await tx
			.select()
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, organizationId),
					eq(toothStates.patientId, body.patientId),
					eq(toothStates.toothNumber, body.toothNumber),
				),
			)
			.limit(1);

		const existingSurfaces = Array.isArray(existingTooth?.surfaces)
			? existingTooth.surfaces.filter((s): s is string => typeof s === "string")
			: [];
		const mergedSurfaces = Array.from(
			new Set([...existingSurfaces, "implant_site"]),
		);
		const summaryNote = `Имплантат ${body.systemName ?? "UDI"} (LOT: ${resolvedLot}${resolvedSerial ? `, SN: ${resolvedSerial}` : ""})`;
		const mergedNotes = existingTooth?.notes
			? `${existingTooth.notes}; ${summaryNote}`
			: summaryNote;

		if (existingTooth) {
			await tx
				.update(toothStates)
				.set({
					state: "Implant",
					surfaces: mergedSurfaces,
					notes: mergedNotes,
					updatedAt: now,
				})
				.where(
					and(
						eq(toothStates.organizationId, organizationId),
						eq(toothStates.patientId, body.patientId),
						eq(toothStates.toothNumber, body.toothNumber),
					),
				);
		} else {
			await tx.insert(toothStates).values({
				organizationId,
				patientId: body.patientId,
				toothNumber: body.toothNumber,
				state: "Implant",
				surfaces: mergedSurfaces,
				notes: mergedNotes,
			});
		}

		await tx.insert(toothStateHistory).values({
			organizationId,
			patientId: body.patientId,
			toothNumber: body.toothNumber,
			previousState: existingTooth?.state ?? null,
			newState: "Implant",
			changedByUserId: actorUserId,
			visitId: body.visitId ?? null,
		});
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "patient_implant_passport",
			entityId: passport.id,
			action: "implant_passport.scan_install",
			reason: `Зуб ${body.toothNumber}, GTIN ${resolvedGtin}, LOT ${resolvedLot}`,
			actorUserId,
		},
		tx,
	);

	return {
		passport: serializePassport(passport),
		checkpoints: insertedCheckpoints.map(serializeCheckpoint),
		qrToken: rawPublicToken,
		qrPublicPath: `/api/public/implant-passport/${rawPublicToken}`,
		parsedUdi,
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
	const passports = await tx
		.select()
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patientImplantPassports.patientId, patientId),
			),
		)
		.orderBy(desc(patientImplantPassports.installedAt));

	if (passports.length === 0) {
		return [];
	}

	const checkpoints = await tx
		.select()
		.from(implantOsseointegrationCheckpoints)
		.where(eq(implantOsseointegrationCheckpoints.organizationId, organizationId))
		.orderBy(asc(implantOsseointegrationCheckpoints.dueDate));

	const checkpointsByPassport = new Map<
		string,
		ReturnType<typeof serializeCheckpoint>[]
	>();
	for (const cp of checkpoints) {
		const list = checkpointsByPassport.get(cp.passportId) ?? [];
		list.push(serializeCheckpoint(cp));
		checkpointsByPassport.set(cp.passportId, list);
	}

	return passports.map((p) => ({
		...serializePassport(p),
		checkpoints: checkpointsByPassport.get(p.id) ?? [],
	}));
}

export async function updateOsseointegrationCheckpointInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		checkpointId: string;
		body: UpdateImplantCheckpointBody;
	},
) {
	const { organizationId, actorUserId, checkpointId, body } = params;

	const [checkpoint] = await tx
		.select()
		.from(implantOsseointegrationCheckpoints)
		.where(
			and(
				eq(implantOsseointegrationCheckpoints.organizationId, organizationId),
				eq(implantOsseointegrationCheckpoints.id, checkpointId),
			),
		)
		.orderBy(asc(implantOsseointegrationCheckpoints.id))
		.for("update")
		.limit(1);

	if (!checkpoint) {
		throw new ImplantOrthoDomainError(
			404,
			"CheckpointNotFound",
			"Веха остеоинтеграции не найдена.",
		);
	}

	const [passport] = await tx
		.select()
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patientImplantPassports.id, checkpoint.passportId),
			),
		)
		.orderBy(asc(patientImplantPassports.id))
		.for("update")
		.limit(1);

	if (!passport) {
		throw new ImplantOrthoDomainError(
			404,
			"PassportNotFound",
			"Паспорт имплантата не найден.",
		);
	}

	if (passport.status === "explanted") {
		throw new ImplantOrthoDomainError(
			409,
			"ImplantAlreadyExplanted",
			"Невозможно обновить веху: имплантат уже удалён (explanted).",
		);
	}

	const now = new Date();
	const [updatedCheckpoint] = await tx
		.update(implantOsseointegrationCheckpoints)
		.set({
			status: body.status,
			completedAt: body.status === "completed" ? now : null,
			isqValue:
				body.isqValue !== undefined
					? body.isqValue !== null
						? body.isqValue.toFixed(1)
						: null
					: checkpoint.isqValue,
			torqueNcm:
				body.torqueNcm !== undefined
					? body.torqueNcm !== null
						? body.torqueNcm.toFixed(1)
						: null
					: checkpoint.torqueNcm,
			clinicalNotes:
				body.clinicalNotes !== undefined
					? body.clinicalNotes
					: checkpoint.clinicalNotes,
			completedByUserId: body.status === "completed" ? actorUserId : null,
			updatedAt: now,
		})
		.where(eq(implantOsseointegrationCheckpoints.id, checkpoint.id))
		.returning();

	let nextPassportStatus = passport.status;
	let nextLoadedAt = passport.loadedAt;
	let nextSecondaryIsq = passport.secondaryIsq;

	if (
		body.isqValue !== undefined &&
		body.isqValue !== null &&
		(checkpoint.milestoneType === "isq_healing_abutment" ||
			checkpoint.milestoneType === "prosthetic_handoff")
	) {
		nextSecondaryIsq = body.isqValue.toFixed(1);
	}

	if (
		body.status === "completed" &&
		checkpoint.milestoneType === "isq_healing_abutment" &&
		passport.status === "osseointegrating"
	) {
		nextPassportStatus = "ready_for_loading";
	}

	if (
		body.markPassportLoaded === true ||
		(body.status === "completed" &&
			checkpoint.milestoneType === "prosthetic_handoff")
	) {
		nextPassportStatus = "loaded";
		nextLoadedAt = now;
	}

	const [updatedPassport] = await tx
		.update(patientImplantPassports)
		.set({
			status: nextPassportStatus,
			loadedAt: nextLoadedAt,
			secondaryIsq: nextSecondaryIsq,
			updatedAt: now,
		})
		.where(eq(patientImplantPassports.id, passport.id))
		.returning();

	if (!updatedCheckpoint || !updatedPassport) {
		throw new ImplantOrthoDomainError(
			500,
			"CheckpointUpdateFailed",
			"Не удалось обновить веху остеоинтеграции.",
		);
	}

	return {
		checkpoint: serializeCheckpoint(updatedCheckpoint),
		passport: serializePassport(updatedPassport),
	};
}

export async function createManufacturerClaimInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId: string | null;
		passportId: string;
		body: ManufacturerClaimBody;
	},
) {
	const { organizationId, actorUserId, passportId, body } = params;

	const [passport] = await tx
		.select()
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patientImplantPassports.id, passportId),
			),
		)
		.orderBy(asc(patientImplantPassports.id))
		.for("update")
		.limit(1);

	if (!passport) {
		throw new ImplantOrthoDomainError(
			404,
			"PassportNotFound",
			"Паспорт имплантата не найден.",
		);
	}

	const now = new Date();
	const explantedAtIso = (passport.explantedAt ?? now).toISOString();
	const baseClaim: Omit<ImplantManufacturerClaimPayload, "xmlDocument"> = {
		generatedAt: now.toISOString(),
		passportId: passport.id,
		gtin: passport.gtin,
		lotNumber: passport.lotNumber,
		serialNumber: passport.serialNumber,
		catalogArticle: passport.catalogArticle,
		expiryDate: passport.expiryDate,
		manufacturerName: passport.manufacturerName,
		systemName: passport.systemName,
		diameterMm: toNullableNumber(passport.diameterMm),
		lengthMm: toNullableNumber(passport.lengthMm),
		toothNumber: passport.toothNumber,
		installedAt: passport.installedAt.toISOString(),
		explantedAt: explantedAtIso,
		explantationReason: body.explantationReason,
		boneDensityType: passport.boneDensityType,
		sinusLiftPerformed: passport.sinusLiftPerformed,
		primaryTorqueNcm: toNullableNumber(passport.primaryTorqueNcm),
		primaryIsq: toNullableNumber(passport.primaryIsq),
		secondaryIsq: toNullableNumber(passport.secondaryIsq),
	};
	const claimPayload: ImplantManufacturerClaimPayload = {
		...baseClaim,
		xmlDocument: buildClaimXmlDocument(baseClaim),
	};

	const [updatedPassport] = await tx
		.update(patientImplantPassports)
		.set({
			status: "explanted",
			explantedAt: passport.explantedAt ?? now,
			explantationReason: body.explantationReason,
			manufacturerClaimJson: claimPayload,
			updatedAt: now,
		})
		.where(eq(patientImplantPassports.id, passport.id))
		.returning();

	if (!updatedPassport) {
		throw new ImplantOrthoDomainError(
			500,
			"ManufacturerClaimFailed",
			"Не удалось сформировать пакет рекламации производителю.",
		);
	}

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
	const resolved = await resolvePublicRouteIndex(
		"implant_passport_qr",
		tokenHash,
	);
	if (resolved.status !== "found" || !resolved.resourceId) {
		return null;
	}
	const passportId = resolved.resourceId;
	const orgId = resolved.organizationId;

	return withTenantReadCtx(orgId, async (tx) => {
		const [passport] = await tx
			.select({
				id: patientImplantPassports.id,
				toothNumber: patientImplantPassports.toothNumber,
				gtin: patientImplantPassports.gtin,
				lotNumber: patientImplantPassports.lotNumber,
				serialNumber: patientImplantPassports.serialNumber,
				catalogArticle: patientImplantPassports.catalogArticle,
				expiryDate: patientImplantPassports.expiryDate,
				manufacturerName: patientImplantPassports.manufacturerName,
				systemName: patientImplantPassports.systemName,
				diameterMm: patientImplantPassports.diameterMm,
				lengthMm: patientImplantPassports.lengthMm,
				installedAt: patientImplantPassports.installedAt,
				expectedLoadingDate: patientImplantPassports.expectedLoadingDate,
				loadedAt: patientImplantPassports.loadedAt,
				explantedAt: patientImplantPassports.explantedAt,
				status: patientImplantPassports.status,
			})
			.from(patientImplantPassports)
			.where(
				and(
					eq(patientImplantPassports.organizationId, orgId),
					eq(patientImplantPassports.id, passportId),
					eq(patientImplantPassports.passportPublicTokenHash, tokenHash),
				),
			)
			.limit(1);

		if (!passport) {
			return null;
		}

		const [orgRow] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const checkpoints = await tx
			.select({
				milestoneType: implantOsseointegrationCheckpoints.milestoneType,
				dueDate: implantOsseointegrationCheckpoints.dueDate,
				completedAt: implantOsseointegrationCheckpoints.completedAt,
				status: implantOsseointegrationCheckpoints.status,
			})
			.from(implantOsseointegrationCheckpoints)
			.where(
				and(
					eq(implantOsseointegrationCheckpoints.organizationId, orgId),
					eq(implantOsseointegrationCheckpoints.passportId, passport.id),
				),
			)
			.orderBy(asc(implantOsseointegrationCheckpoints.dueDate));

		return {
			passportId: passport.id,
			toothNumber: passport.toothNumber,
			gtin: passport.gtin,
			lotNumber: passport.lotNumber,
			serialNumber: passport.serialNumber,
			catalogArticle: passport.catalogArticle,
			expiryDate: passport.expiryDate,
			manufacturerName: passport.manufacturerName,
			systemName: passport.systemName,
			diameterMm: toNullableNumber(passport.diameterMm),
			lengthMm: toNullableNumber(passport.lengthMm),
			installedAt: passport.installedAt.toISOString(),
			expectedLoadingDate: passport.expectedLoadingDate,
			loadedAt: passport.loadedAt ? passport.loadedAt.toISOString() : null,
			explantedAt: passport.explantedAt
				? passport.explantedAt.toISOString()
				: null,
			status: passport.status,
			clinicDisplayName: orgRow?.name ?? "Стоматологическая клиника",
			checkpoints: checkpoints.map((cp) => ({
				milestoneType: cp.milestoneType,
				dueDate: cp.dueDate,
				completedAt: cp.completedAt ? cp.completedAt.toISOString() : null,
				status: cp.status,
			})),
		};
	});
}
