import type { MedicalWasteLog } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore";
import { DentePrintEngine } from "../../print/DentePrintEngine";
import {
	generateWasteThermalStickerHtml,
	type MedicalWasteJournalRecord,
} from "./medicalWasteEngine";
import type {
	MedicalWasteClassId,
	MedicalWastePackagingTypeId,
} from "./medicalWastePresets";

function normalizeWasteClass(val: string | null | undefined): MedicalWasteClassId {
	if (val === "class_A" || val === "class_B" || val === "class_V" || val === "class_G") {
		return val;
	}
	return "class_B";
}

function normalizePackageType(val: string | null | undefined): MedicalWastePackagingTypeId {
	switch (val) {
		case "white_bag":
		case "white_bin":
		case "yellow_bag":
		case "yellow_puncture_proof_container":
		case "yellow_sharps_box_needle_remover":
		case "red_bag":
		case "red_puncture_proof_container":
		case "black_container_mercury":
		case "black_bag_g":
		case "marked_container_class_g":
			return val;
		default:
			return "yellow_bag";
	}
}

export function buildWasteStickerRecord(
	log: MedicalWasteLog,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
): MedicalWasteJournalRecord {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const refInstant = referenceDate ?? new Date();
	const clinicYear = getClinicTodayYmd(resolvedTz, refInstant).slice(0, 4);
	return {
		id: log.id,
		timestamp: log.logDate || formatInClinicTz(refInstant, resolvedTz, "ISO_LOCAL").slice(0, 16),
		wasteClass: normalizeWasteClass(log.wasteClass),
		departmentNameRu: "Стоматологическое отделение",
		packageType: normalizePackageType(log.packageType),
		packageCount: log.packageCount || 1,
		grossWeightKg: Number(((log.weightKg || 1) + 0.1).toFixed(2)),
		tareWeightKg: 0.1,
		netWeightKg: log.weightKg || 1,
		sealNumber: `ПЛ-Б-${clinicYear}-001`,
		barcode: `WASTE-${log.wasteClass?.toUpperCase() || "CLASS_B"}-DENT-${log.id.slice(0, 6)}`,
		decontaminationMethod: "physical_autoclave_134",
		storageLocation: "cabinet_room_temp",
		operatorStaffFullName: log.responsibleStaffName || "Старшая медсестра",
		operatorStaffPosition: "Медсестра",
		status: log.operationType === "transfer_to_disposal_company" ? "transferred_for_disposal" : "accumulating",
	};
}

export function printWasteStickerForLog(
	log: MedicalWasteLog,
	clinicTimezone?: string | null,
	referenceDate?: Date | string | number,
) {
	const rec = buildWasteStickerRecord(log, clinicTimezone, referenceDate);
	const branding = useDocumentBrandingStore.getState();
	const clinicName =
		branding.clinicLegalName.trim() ||
		branding.clinicName.trim() ||
		"Стоматологическая клиника";
	const html = generateWasteThermalStickerHtml(rec, {
		clinicName,
		disposalContractNo: log.contractNumber || "",
	});
	DentePrintEngine.printHtml(html, {
		title: "Термоэтикетка медицинских отходов",
		printDelayMs: 100,
	});
}
