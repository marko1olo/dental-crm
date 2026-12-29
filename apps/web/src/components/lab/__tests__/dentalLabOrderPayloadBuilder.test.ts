import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	buildLabOrderApiPayload,
	buildFittingAppointmentDraft,
	mapConstructionTypeToRestorationType,
	mapMaterialToRestorationMaterial,
	type BuildLabOrderPayloadParams,
	formatDisplayDate,
} from "@dental/shared";

describe("dentalLabOrderPayloadBuilder", () => {
	it("maps construction types to canonical restoration types", () => {
		assert.strictEqual(mapConstructionTypeToRestorationType("crown"), "crown_monolithic");
		assert.strictEqual(mapConstructionTypeToRestorationType("single_crown"), "crown_monolithic");
		assert.strictEqual(mapConstructionTypeToRestorationType("bridge"), "bridge_retainer");
		assert.strictEqual(mapConstructionTypeToRestorationType("veneer"), "veneer_laminate");
		assert.strictEqual(mapConstructionTypeToRestorationType("inlay"), "inlay");
		assert.strictEqual(mapConstructionTypeToRestorationType("all_on_4_6"), "screw_retained_crown");
		assert.strictEqual(mapConstructionTypeToRestorationType("surgical_guide"), "surgical_guide");
		assert.strictEqual(mapConstructionTypeToRestorationType("aligners"), "clear_aligner_stage");
	});

	it("maps material names to canonical restoration materials", () => {
		assert.strictEqual(mapMaterialToRestorationMaterial("zirconia"), "zirconia_multilayer_gradient");
		assert.strictEqual(mapMaterialToRestorationMaterial("emax_press"), "emax_lithium_disilicate_press");
		assert.strictEqual(mapMaterialToRestorationMaterial("metal_ceramic"), "cocr_milled_cast");
		assert.strictEqual(mapMaterialToRestorationMaterial("pmma"), "pmma_cad_provisional");
		assert.strictEqual(mapMaterialToRestorationMaterial("titanium"), "titanium_grade_5");
	});

	it("builds complete API payload with anonymization and QR payload", () => {
		const params: BuildLabOrderPayloadParams = {
			effectivePatientId: "pat-100",
			formPatientName: "Алексеев Владимир Сергеевич",
			formDoctorId: "doc-ivanov",
			formDoctorName: "Д-р Иванов А.И.",
			patientChartNumber: "МК-2026-442",
			selectedTeeth: [16, 17],
			jawScope: null,
			constructionType: "bridge",
			material: "zirconia",
			impressionType: "digital_intraoral_scan",
			finalShade: "A2",
			shadeStump: "ND3",
			translucency: "HT (High Translucency)",
			currentStage: "sent_to_lab",
			dueDate: "2026-10-20",
			clinicalNotes: "Уступ chamfer 0.5 мм",
			totalLabPriceRub: 14000,
			attachedImageUrl: null,
			gostOrderNumber: "ЗТЛ-2026-901",
		};

		const payload = buildLabOrderApiPayload(params);
		assert.strictEqual(payload.patientId, "pat-100");
		assert.strictEqual(payload.doctorId, "doc-ivanov");
		assert.strictEqual(payload.toothFdi, "16, 17");
		assert.strictEqual(payload.colorVita, "A2");
		assert.strictEqual(payload.priceRub, 14000);
		assert.ok(String(payload.clinicalNotes).includes("Культя: ND3"));
		assert.notStrictEqual(payload.tokenizedInitials, undefined);
		assert.ok(String(payload.qrPayload).includes("DNT-LAB:ЗТЛ-2026-901"));
	});

	it("builds fitting appointment draft and formats dates safely", () => {
		const draft = buildFittingAppointmentDraft({
			effectivePatientId: "pat-100",
			formPatientName: "Алексеев Владимир",
			formDoctorId: "doc-1",
			formDoctorName: "Д-р Иванов",
			effectiveFittingDate: "2026-10-22",
			material: "Диоксид циркония",
			selectedTeeth: [16, 17],
			gostOrderNumber: "ЗТЛ-2026-901",
			finalShade: "A2",
			dueDate: "2026-10-20",
		});

		assert.strictEqual(draft.patientId, "pat-100");
		assert.ok(String(draft.serviceTitle).includes("Примерка и фиксация"));
		assert.ok(String(draft.notes).includes("ЗТЛ-2026-901"));

		assert.strictEqual(formatDisplayDate("2026-10-12"), "12.10.2026");
		assert.strictEqual(formatDisplayDate(""), "");
	});
});
