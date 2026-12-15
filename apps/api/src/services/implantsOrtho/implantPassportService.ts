/**
 * implantPassportService.ts — Thin facade for GS1 UDI implant installation,
 * osseointegration checkpoints, manufacturer claims, and public QR passports.
 */

export type {
	CreateManufacturerClaimParams,
	ResolvedImplantUdiFields,
	ScanInstallImplantParams,
	SerializedImplantCheckpoint,
	SerializedImplantPassport,
	UpdateOsseointegrationCheckpointParams,
	WarrantyCertificateSpec,
} from "./implantPassportModules/implantPassport.types.js";

export {
	createManufacturerClaimInTx,
	getPublicImplantPassportByToken,
	listPatientImplantPassportsInTx,
	scanInstallImplantInTx,
	updateOsseointegrationCheckpointInTx,
} from "./implantPassportModules/implantPassportOrchestrator.js";
