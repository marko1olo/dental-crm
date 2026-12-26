import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildSelfCheckinSomaticProfile } from "../components/portal/selfCheckin/useMobileSelfCheckinState";
import { mapSelfCheckinSomaticToCabinet } from "../components/portal/patientCabinet/modal/index";
import {
	calculateCabinetSummary,
	formatKopecksToRub,
	formatRubles,
	generateSbpQrPayload,
	type PatientPersonalCabinetData,
	type TreatmentPlanStage,
} from "../components/portal/patientCabinet/patientCabinetEngine";
import { PATIENT_CABINET_PRESET_ALEXEY } from "../components/portal/patientCabinet/patientCabinetPresets";

describe("Self-Checkin Compact 2-Field Health Profile (Mandate 8y)", () => {
	test("buildSelfCheckinSomaticProfile captures allergies & chronic notes cleanly and drops isNorm when filled", () => {
		const norm = buildSelfCheckinSomaticProfile("", "", true);
		assert.equal(norm.isNorm, true);
		assert.equal(norm.allergies.hasAllergies, false);
		assert.equal(norm.allergies.details, "");
		assert.equal(norm.chronicConditions, "");

		const filled = buildSelfCheckinSomaticProfile("  Пенициллин  ", "  Гипертония  ", true);
		assert.equal(filled.isNorm, false);
		assert.equal(filled.allergies.hasAllergies, true);
		assert.equal(filled.allergies.details, "Пенициллин");
		assert.equal(filled.chronicConditions, "Гипертония");
	});

	test("mapSelfCheckinSomaticToCabinet maps real entered fields honestly without inventing risk flags or riskLevel", () => {
		const normMapped = mapSelfCheckinSomaticToCabinet(buildSelfCheckinSomaticProfile("", "", true));
		assert.equal(normMapped.somaticAlerts, undefined);
		assert.equal(normMapped.somaticRiskLevel, undefined);
		assert.equal(normMapped.somaticRiskProfile, undefined);

		const filledMapped = mapSelfCheckinSomaticToCabinet(
			buildSelfCheckinSomaticProfile("Пенициллин", "Гипертония", false),
		);
		assert.equal(filledMapped.somaticRiskLevel, undefined);
		assert.equal(filledMapped.somaticRiskProfile?.customNotes, "Аллергии: Пенициллин · Гипертония");
		assert.equal(filledMapped.somaticRiskProfile?.hasCardiovascularRisk, undefined);
		assert.equal(filledMapped.somaticRiskProfile?.hasLocalAnestheticsAllergy, undefined);
		assert.equal(filledMapped.somaticAlerts?.length, 2);
		assert.equal(filledMapped.somaticAlerts?.[0]?.message, "Пенициллин");
		assert.equal(filledMapped.somaticAlerts?.[1]?.message, "Гипертония");

		const uncheckedAllergy = mapSelfCheckinSomaticToCabinet({
			allergies: { hasAllergies: false, details: "Случайный черновик" },
			chronicConditions: "",
			isNorm: false,
		});
		assert.equal(uncheckedAllergy.somaticAlerts, undefined);
		assert.equal(uncheckedAllergy.somaticRiskProfile, undefined);
	});
});

describe("3-Tier Treatment Plans & SBP QR Payments Engine", () => {
	test("PATIENT_CABINET_PRESET_ALEXEY contains complete 3-Tier model and somatic risks", () => {
		const preset = PATIENT_CABINET_PRESET_ALEXEY;

		assert.ok(preset.threeTierModel);
		assert.equal(preset.threeTierModel?.tiers.length, 3);

		const basicTier = preset.threeTierModel?.tiers.find((t) => t.tierId === "basic");
		const standardTier = preset.threeTierModel?.tiers.find((t) => t.tierId === "standard");
		const premiumTier = preset.threeTierModel?.tiers.find((t) => t.tierId === "premium");

		assert.ok(basicTier);
		assert.ok(standardTier);
		assert.ok(premiumTier);

		assert.equal(basicTier?.totalCostRub, 195000);
		assert.equal(standardTier?.totalCostRub, 340000);
		assert.equal(premiumTier?.totalCostRub, 580000);

		assert.ok(standardTier?.stages.length === 5);
		assert.ok(standardTier?.stages.some((s) => s.status === "in_progress" && s.costRub === 35000));

		assert.equal(preset.somaticRiskLevel, "moderate");
		assert.equal(preset.somaticRiskProfile?.hasCardiovascularRisk, true);
	});

	test("calculateCabinetSummary calculates accurate financial and appointment aggregates", () => {
		const summary = calculateCabinetSummary(PATIENT_CABINET_PRESET_ALEXEY);

		assert.equal(summary.totalInvoicesCount, 3);
		assert.equal(summary.unpaidInvoicesCount, 1);
		assert.equal(summary.totalUnpaidAmountRub, 35000);
		assert.equal(summary.totalPaidAmountRub, 199000);
		assert.ok(summary.upcomingAppointmentsCount >= 1);
		assert.equal(summary.pendingConsentsCount, 1);
		assert.equal(summary.activeWarrantiesCount, 2);
	});

	test("generateSbpQrPayload produces valid NSPK ГОСТ Р 56042-2014 string and bank links", () => {
		const invoice = PATIENT_CABINET_PRESET_ALEXEY.invoices[0];
		assert.ok(invoice);

		assert.throws(
			() => generateSbpQrPayload(invoice),
			/Банковские реквизиты клиники для СБП не настроены/,
		);

		const clinicRequisites = {
			legalName: "Стоматологическая клиника ДЕНТЕ",
			inn: "7841098765",
			account: "40702810938000123456",
			bic: "044525225",
		};
		const sbp = generateSbpQrPayload(invoice, clinicRequisites);

		assert.equal(sbp.amountRub, 35000);
		assert.equal(sbp.amountKopecks, 3500000);
		assert.match(sbp.sbpNspkPayloadString, /https:\/\/qr\.nspk\.ru\/SBPA/);
		assert.ok(sbp.qrSvg.startsWith("<svg"));
		assert.ok(sbp.availableBanks.length >= 4);

		const sber = sbp.availableBanks.find((b) => b.id === "sber");
		assert.ok(sber?.schemaPrefix.startsWith("sberpay://"));

		const tbank = sbp.availableBanks.find((b) => b.id === "tbank");
		assert.ok(tbank?.schemaPrefix.startsWith("tinkoffbank://"));
	});
});
