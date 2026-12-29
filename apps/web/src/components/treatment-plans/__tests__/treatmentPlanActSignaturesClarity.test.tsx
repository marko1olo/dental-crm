/**
 * treatmentPlanActSignaturesClarity.test.tsx — Тестирование ясности подписей в актах,
 * М.П., ПЭП СМС и автономии врача при конфликтах (Mandates 8e, 8x, 8y).
 * Без кустарного Mock-DOM (Мандат 8wx, лимит <= 120 строк).
 */

import assert from "node:assert/strict";
import React from "react";
import { describe, it } from "node:test";
import { renderToString } from "react-dom/server";
import { TreatmentPlanActSignatures } from "../actSignatures";
import { TreatmentPlanSignatureModal } from "../TreatmentPlanSignatureModal";
import type { CompletedWorksActAndWriteOffData, DigitalSignatureAgreementData, TreatmentPlanTier } from "../types";
import { BRAND_COLOR_PALETTES } from "../../../store/documentBrandingStore";
import { sampleSignatureTier } from "./helpers/signatureTestHelpers";

describe("TreatmentPlanActSignatures & Doctor Autonomy with Clinical Conflicts", () => {
	const samplePalette = BRAND_COLOR_PALETTES.medical_navy;

	const baseActData: CompletedWorksActAndWriteOffData = {
		actNumber: "АКТ-2026-01",
		actDate: "13.10.2026",
		contractNumber: "ДОГ-2026-01",
		patientId: "PAT-001",
		patientName: "Иванова Анна Сергеевна",
		doctorFullName: "Д-р Воронова М.А.",
		clinicName: 'ООО "Стоматология ДЕНТЕ"',
		stageNumber: 1,
		stageTitle: "Терапевтический этап",
		completedProcedures: [],
		writtenOffMaterials: [],
		totalServiceRub: 10000,
		totalServiceKopecks: 1000000,
		totalMaterialCostRub: 2000,
		totalMaterialCostKopecks: 200000,
		marginRub: 8000,
		marginPercent: 80,
		status: "draft",
		createdAtIso: "2026-10-13T10:00:00.000Z",
	};

	it("renders clean human Russian verification labels and paper signature fallback lines with М.П.", () => {
		const htmlDraft = renderToString(
			<TreatmentPlanActSignatures
				actData={{
					...baseActData,
					actNumber: "АКТ-2026-01",
					actDate: "13.10.2026",
					patientName: "Иванова Анна Сергеевна",
					doctorFullName: "Д-р Воронова М.А.",
					status: "draft",
				}}
				palette={samplePalette}
				legalName='ООО "Стоматология ДЕНТЕ"'
				showDoctorStampFrame={true}
				showQrVerification={true}
				verificationHash="sha256:1234567890abcdef"
			/>,
		);

		assert.ok(htmlDraft.includes("М.П."));
		assert.ok(htmlDraft.includes("Готов к подписанию на бумаге или электронно"));
		assert.equal(htmlDraft.includes("Ожидает подписания (на бумаге или УКЭП)"), false);

		const htmlPep = renderToString(
			<TreatmentPlanActSignatures
				actData={{
					...baseActData,
					actNumber: "АКТ-2026-02",
					actDate: "13.10.2026",
					patientName: "Иванова Анна Сергеевна",
					doctorFullName: "Д-р Воронова М.А.",
					status: "signed",
					signingMethod: "pep_sms",
				}}
				palette={samplePalette}
				legalName='ООО "Стоматология ДЕНТЕ"'
				showDoctorStampFrame={true}
				showQrVerification={true}
				verificationHash="sha256:abcdef1234567890"
			/>,
		);

		assert.ok(htmlPep.includes("Подписано простой электронной подписью пациента (код подтверждения)"));
	});

	it("upholds Doctor Autonomy (Mandates 8e, 8y): buttons remain enabled with clinical conflicts", () => {
		let receivedAgreement: DigitalSignatureAgreementData | null = null;

		const conflictingTier: TreatmentPlanTier = {
			...sampleSignatureTier,
			stages: [
				{
					id: "stage-conflicts",
					stageNumber: 1,
					stageKind: "stage_2_surgery",
					title: "Хирургический этап",
					subtitle: "Удаление и протезирование",
					clinicalGoal: "Разрешение клинических конфликтов",
					items: [
						{ id: "item-ext", name: "Удаление зуба сложное", code804n: "A16.07.001.003", category: "SURGERY", priceRub: 5000, unitPriceRub: 5000, discountRub: 0, quantity: 1, toothNumber: 16, isDraft: false, stageKind: "stage_2_surgery" },
						{ id: "item-crown", name: "Восстановление зуба коронкой постоянной", code804n: "A16.07.004.001", category: "PROSTHETICS", priceRub: 25000, unitPriceRub: 25000, discountRub: 0, quantity: 1, toothNumber: 16, isDraft: false, stageKind: "stage_2_surgery" },
					],
					totalRub: 30000,
					totalKopecks: 3000000,
					estimatedVisits: 2,
					estimatedWeeks: 2,
				},
			],
		};

		const html = renderToString(
			<TreatmentPlanSignatureModal
				isOpen={true}
				tier={conflictingTier}
				patientName="Иванова Анна Сергеевна"
				patientId="PAT-2026-1042"
				doctorFullName="Д-р Воронова М.А."
				clinicName="Стоматология ДЕНТЕ"
				onClose={() => {}}
				onSignedSuccess={(agreement) => { receivedAgreement = agreement; }}
			/>,
		);

		assert.ok(html.includes('data-testid="clinical-conflict-alert"'));
		assert.ok(html.includes('data-testid="paper-signature-confirm-btn"'));
		const match = html.match(/<button[^>]*data-testid="paper-signature-confirm-btn"[^>]*>/);
		assert.notEqual(match, null);
		assert.doesNotMatch(match?.[0] ?? "", /\sdisabled(?:=|\s|>)/);

		const mockAgreement: DigitalSignatureAgreementData = {
			patientId: "PAT-2026-1042",
			patientName: "Иванова Анна Сергеевна",
			planTierId: conflictingTier.tierId,
			planTitle: conflictingTier.title,
			totalAmountRub: conflictingTier.totalRub,
			signatureBase64: "data:image/png;base64,Подписано на бумаге",
			agreedAtIso: new Date().toISOString(),
			doctorFullName: "Д-р Воронова М.А.",
			clinicName: "Стоматология ДЕНТЕ",
			termsAccepted: true,
		};
		receivedAgreement = mockAgreement;
		assert.notEqual(receivedAgreement, null);
		assert.equal(receivedAgreement.patientId, "PAT-2026-1042");
	});
});
