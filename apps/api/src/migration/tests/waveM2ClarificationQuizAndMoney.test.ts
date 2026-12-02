import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyClarificationAnswerAndDeduce,
	buildClarificationSession,
} from "../humanClarificationEngine.js";
import { transformRow } from "../rowTransform.js";
import { normalizeSignedMoneyKopecks } from "../valueNormalize.js";

describe("Wave M2 — Adaptive Clarification Quiz, ZeroLossUnmappedPolicy & Signed Money (D-11)", () => {
	it("routes >= 0.92 to autopilot, builds impact-sorted quiz, and deductively prunes dependent questions", async () => {
		const session = await buildClarificationSession({
			allowLlm: false,
			signals: [
				{
					id: "high_conf_phone",
					kind: "column_mapping",
					sourceTable: "patients",
					sourceColumn: "TEL",
					confidence: 0.96,
					impactRowsCount: 500,
					suggestedOptions: [
						{
							optionId: "map_phone",
							labelRu: "Телефон",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { targetField: "patient.phone" },
						},
					],
				},
				{
					id: "q_tooth_primary",
					kind: "tooth_notation",
					sourceTable: "tooth_chart",
					sourceColumn: "TOOTH_NUM",
					confidence: 0.72,
					impactRowsCount: 400,
					isCriticalTrigger: true,
					localSamples: ["16", "28"],
					suggestedOptions: [
						{
							optionId: "universal_1_32",
							labelRu: "Американская 1–32 (Universal)",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: {
								toothNotation: "universal_1_32",
								deducesQuestionKinds: ["tooth_notation"],
							},
						},
						{
							optionId: "fdi",
							labelRu: "Международная FDI (11–48)",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { toothNotation: "fdi" },
						},
					],
				},
				{
					id: "q_tooth_secondary",
					kind: "tooth_notation",
					sourceTable: "visits",
					sourceColumn: "ZUB_CODE",
					confidence: 0.65,
					impactRowsCount: 250,
					localSamples: ["14", "19"],
					suggestedOptions: [
						{
							optionId: "universal_1_32",
							labelRu: "Американская 1–32 (Universal)",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { toothNotation: "universal_1_32" },
						},
						{
							optionId: "fdi",
							labelRu: "FDI",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { toothNotation: "fdi" },
						},
					],
				},
				{
					id: "q_money_unit",
					kind: "money_unit",
					sourceTable: "payments",
					sourceColumn: "SUMMA",
					confidence: 0.75,
					impactRowsCount: 300,
					isCriticalTrigger: true,
					localSamples: ["4500", "12000"],
					suggestedOptions: [
						{
							optionId: "rubles_decimal",
							labelRu: "В рублях (например, 4500 ₽)",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { moneyUnit: "rubles_decimal" },
						},
						{
							optionId: "kopecks",
							labelRu: "В копейках (например, 450000)",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { moneyUnit: "kopecks" },
						},
					],
				},
				{
					id: "q_money_neg",
					kind: "negative_amount_semantics",
					sourceTable: "payments",
					sourceColumn: "SUMMA",
					confidence: 0.68,
					impactRowsCount: 40,
					isCriticalTrigger: true,
					localSamples: ["-3500.00"],
					suggestedOptions: [
						{
							optionId: "refund",
							labelRu: "Возврат оплаты пациенту",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { negativeAmountSemantics: "refund" },
						},
						{
							optionId: "debt",
							labelRu: "Долг пациента",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { negativeAmountSemantics: "debt" },
						},
					],
				},
				{
					id: "q_mystery_col",
					kind: "unmapped_column_disposition",
					sourceTable: "patients",
					sourceColumn: "CUSTOM_BADGE_99",
					confidence: 0.3,
					impactRowsCount: 150,
					localSamples: ["VIP-GOLD", "OLD-CARD"],
					suggestedOptions: [
						{
							optionId: "map_notes",
							labelRu: "В примечание карты",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { targetField: "patient.notes" },
						},
					],
				},
			],
		});

		assert.equal(session.state.autoApprovedCount, 1);
		assert.equal(session.state.pendingQuestions.length, 5);

		// Answer 1: tooth_notation -> deductively prunes q_tooth_secondary!
		let next = applyClarificationAnswerAndDeduce(session.state, {
			questionId: "q_tooth_primary",
			selectedOptionId: "universal_1_32",
		});
		assert.equal(
			next.pendingQuestions.some((q) => q.questionId === "q_tooth_secondary"),
			false,
		);
		assert.equal(next.deductionLog.length, 1);
		assert.equal(next.deductionLog[0]?.autoResolvedQuestionId, "q_tooth_secondary");

		// Answer 2: "Don't know" on mystery column preserves it in legacyMetadataColumns
		next = applyClarificationAnswerAndDeduce(next, {
			questionId: "q_mystery_col",
			selectedOptionId: "dont_know_safe_archive",
		});
		assert.ok(
			next.legacyMetadataColumns.includes("patients.CUSTOM_BADGE_99"),
		);

		// Answer 3: negative_amount_semantics = refund
		next = applyClarificationAnswerAndDeduce(next, {
			questionId: "q_money_neg",
			selectedOptionId: "refund",
		});
		assert.equal(
			next.resolvedQuestions.find((r) => r.questionId === "q_money_neg")?.selectedOptionId,
			"refund",
		);
	});

	it("preserves ignored and unmapped columns in values.legacyMetadata (ZeroLossUnmappedPolicy)", () => {
		const res = transformRow({
			entityKind: "patient",
			columns: ["ID", "FIO", "CUSTOM_BADGE_99", "SECRET_TAG"],
			row: ["101", "Иванов Сергей Петрович", "VIP-GOLD", "АВТО-ТЕГ"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [
				{
					sourceColumn: "ID",
					targetField: "patient.externalId",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "id",
					sampleValues: [],
				},
				{
					sourceColumn: "FIO",
					targetField: "patient.fullName",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "fio",
					sampleValues: [],
				},
				{
					sourceColumn: "CUSTOM_BADGE_99",
					targetField: "ignore",
					decidedBy: "manual",
					confidence: 1,
					rationale: "dont_know_safe_archive",
					sampleValues: [],
				},
			],
		});

		assert.equal(res.issues.filter((i) => i.blocking).length, 0);
		assert.equal(res.values.fullName, "Иванов Сергей Петрович");
		assert.deepEqual(res.values.legacyMetadata, {
			CUSTOM_BADGE_99: "VIP-GOLD",
			SECRET_TAG: "АВТО-ТЕГ",
		});
	});

	it("handles signed kopecks refunds, advances, debts, and blocking quarantine mode (D-11)", () => {
		assert.equal(normalizeSignedMoneyKopecks("-12 500,50 ₽").value, -1250050);
		assert.equal(normalizeSignedMoneyKopecks("(3500.00)").value, -350000);
		assert.equal(normalizeSignedMoneyKopecks("+4 000").value, 400000);

		const refundRow = transformRow({
			entityKind: "payment",
			columns: ["PAT_ID", "SUMMA"],
			row: ["P-77", "-12 500,50 ₽"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			negativeAmountSemantics: "refund",
			mapping: [
				{
					sourceColumn: "PAT_ID",
					targetField: "payment.patientRef",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "ref",
					sampleValues: [],
				},
				{
					sourceColumn: "SUMMA",
					targetField: "payment.amountKopecks",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "money",
					sampleValues: [],
				},
			],
		});

		assert.equal(refundRow.issues.filter((i) => i.blocking).length, 0);
		assert.equal(refundRow.values.status, "refunded");
		assert.equal(refundRow.values.paymentKind, "refund");
		assert.equal(refundRow.values.signedAmountKopecks, -1250050);
		assert.equal(refundRow.values.amountKopecks, 1250050);

		const blockedRow = transformRow({
			entityKind: "payment",
			columns: ["PAT_ID", "SUMMA"],
			row: ["P-77", "-500"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			negativeAmountSemantics: "error_blocking",
			mapping: [
				{
					sourceColumn: "PAT_ID",
					targetField: "payment.patientRef",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "ref",
					sampleValues: [],
				},
				{
					sourceColumn: "SUMMA",
					targetField: "payment.amountKopecks",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "money",
					sampleValues: [],
				},
			],
		});
		assert.equal(blockedRow.issues.some((i) => i.blocking), true);

		const patientWithBalances = transformRow({
			entityKind: "patient",
			columns: ["ID", "FIO", "ADVANCE", "DEBT"],
			row: ["P-88", "Орлов Иван Игоревич", "1500.25", "400"],
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [
				{
					sourceColumn: "ID",
					targetField: "patient.externalId",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "id",
					sampleValues: [],
				},
				{
					sourceColumn: "FIO",
					targetField: "patient.fullName",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "fio",
					sampleValues: [],
				},
				{
					sourceColumn: "ADVANCE",
					targetField: "patient.advanceBalanceKopecks",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "advance",
					sampleValues: [],
				},
				{
					sourceColumn: "DEBT",
					targetField: "patient.debtBalanceKopecks",
					decidedBy: "deterministic",
					confidence: 1,
					rationale: "debt",
					sampleValues: [],
				},
			],
		});
		assert.equal(patientWithBalances.values.advanceBalanceKopecks, 150025);
		assert.equal(patientWithBalances.values.debtBalanceKopecks, 40000);
	});
});
