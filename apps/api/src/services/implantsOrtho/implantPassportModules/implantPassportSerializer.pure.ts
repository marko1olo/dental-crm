import type { PublicImplantPassportDto } from "@dental/shared";
import type {
	ImplantManufacturerClaimPayload,
	ImplantOsseointegrationCheckpoint,
	PatientImplantPassport,
} from "../../../db/schema.js";
import type {
	SerializedImplantCheckpoint,
	SerializedImplantPassport,
} from "./implantPassport.types.js";

export function toNullableNumber(val: unknown): number | null {
	if (val === null || val === undefined) return null;
	if (typeof val === "number") return Number.isFinite(val) ? val : null;
	if (typeof val === "string" && val.trim() !== "") {
		const parsed = Number(val);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

export function escapeXml(raw: string): string {
	return raw
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

export function buildClaimXmlDocument(
	claim: Omit<ImplantManufacturerClaimPayload, "xmlDocument">,
): string {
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

export function serializePassport(row: PatientImplantPassport): SerializedImplantPassport {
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

export function serializeCheckpoint(
	row: ImplantOsseointegrationCheckpoint,
): SerializedImplantCheckpoint {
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

export function buildManufacturerClaimPayload(
	passport: PatientImplantPassport,
	explantationReason: string,
	now: Date,
): ImplantManufacturerClaimPayload {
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
		explantationReason,
		boneDensityType: passport.boneDensityType,
		sinusLiftPerformed: passport.sinusLiftPerformed,
		primaryTorqueNcm: toNullableNumber(passport.primaryTorqueNcm),
		primaryIsq: toNullableNumber(passport.primaryIsq),
		secondaryIsq: toNullableNumber(passport.secondaryIsq),
	};
	return {
		...baseClaim,
		xmlDocument: buildClaimXmlDocument(baseClaim),
	};
}

export function serializePublicImplantPassport(params: {
	passport: {
		id: string;
		toothNumber: number;
		gtin: string;
		lotNumber: string;
		serialNumber: string | null;
		catalogArticle: string | null;
		expiryDate: string | null;
		manufacturerName: string | null;
		systemName: string | null;
		diameterMm: string | null;
		lengthMm: string | null;
		installedAt: Date;
		expectedLoadingDate: string | null;
		loadedAt: Date | null;
		explantedAt: Date | null;
		status: PatientImplantPassport["status"];
	};
	clinicDisplayName: string;
	checkpoints: Array<{
		milestoneType: ImplantOsseointegrationCheckpoint["milestoneType"];
		dueDate: string;
		completedAt: Date | null;
		status: ImplantOsseointegrationCheckpoint["status"];
	}>;
}): PublicImplantPassportDto {
	const { passport, clinicDisplayName, checkpoints } = params;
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
		explantedAt: passport.explantedAt ? passport.explantedAt.toISOString() : null,
		status: passport.status,
		clinicDisplayName,
		checkpoints: checkpoints.map((cp) => ({
			milestoneType: cp.milestoneType,
			dueDate: cp.dueDate,
			completedAt: cp.completedAt ? cp.completedAt.toISOString() : null,
			status: cp.status,
		})),
	};
}
