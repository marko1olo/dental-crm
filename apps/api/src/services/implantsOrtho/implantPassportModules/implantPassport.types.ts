import type {
	ManufacturerClaimBody,
	ParsedGs1UdiResult,
	ScanInstallImplantBody,
	UpdateImplantCheckpointBody,
} from "@dental/shared";
import type {
	ImplantManufacturerClaimPayload,
	ImplantOsseointegrationCheckpoint,
	PatientImplantPassport,
} from "../../../db/schema.js";

export interface ScanInstallImplantParams {
	organizationId: string;
	actorUserId: string | null;
	body: ScanInstallImplantBody;
}

export interface UpdateOsseointegrationCheckpointParams {
	organizationId: string;
	actorUserId: string | null;
	checkpointId: string;
	body: UpdateImplantCheckpointBody;
}

export interface CreateManufacturerClaimParams {
	organizationId: string;
	actorUserId: string | null;
	passportId: string;
	body: ManufacturerClaimBody;
}

export interface ResolvedImplantUdiFields {
	parsedUdi: ParsedGs1UdiResult | null;
	resolvedGtin: string;
	resolvedLot: string;
	resolvedSerial: string | null;
	resolvedArticle: string | null;
	resolvedExpiry: string | null;
}

export interface WarrantyCertificateSpec {
	certificateNumber: string;
	itemsJson: {
		kind: "implant_passport";
		toothNumber: number;
		gtin: string;
		lotNumber: string;
		serialNumber: string | null;
	};
	warrantyMonths: number;
	serviceLifeMonths: number;
	issuedAt: Date;
	expiresAt: Date;
	integritySha256: string;
}

export interface SerializedImplantPassport {
	id: string;
	organizationId: string;
	patientId: string;
	visitId: string | null;
	installedByDoctorId: string | null;
	toothNumber: number;
	stockItemId: string | null;
	stockBatchId: string | null;
	gtin: string;
	lotNumber: string;
	serialNumber: string | null;
	catalogArticle: string | null;
	expiryDate: string | null;
	manufacturerName: string | null;
	systemName: string | null;
	diameterMm: number | null;
	lengthMm: number | null;
	boneDensityType: string | null;
	sinusLiftPerformed: boolean;
	primaryTorqueNcm: number | null;
	primaryIsq: number | null;
	secondaryIsq: number | null;
	installedAt: string;
	expectedLoadingDate: string | null;
	loadedAt: string | null;
	explantedAt: string | null;
	explantationReason: string | null;
	status: PatientImplantPassport["status"];
	warrantyCertificateId: string | null;
	manufacturerClaimJson: ImplantManufacturerClaimPayload | null;
	createdAt: string;
	updatedAt: string;
}

export interface SerializedImplantCheckpoint {
	id: string;
	passportId: string;
	milestoneType: ImplantOsseointegrationCheckpoint["milestoneType"];
	dueDate: string;
	completedAt: string | null;
	isqValue: number | null;
	torqueNcm: number | null;
	clinicalNotes: string | null;
	status: ImplantOsseointegrationCheckpoint["status"];
	completedByUserId: string | null;
	createdAt: string;
	updatedAt: string;
}
