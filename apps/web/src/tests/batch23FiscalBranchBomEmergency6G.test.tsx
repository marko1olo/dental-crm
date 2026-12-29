import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildQuickSurgeryWriteoffPayload,
} from "../components/inventory/writeoff/useConsumablesBatchWriteoff.js";
import {
	MaterialBomItemRow,
	computeMaterialBomRuleMetrics,
} from "../components/inventory/bomModules/MaterialBomItemRow.js";
import { MaterialBomServiceCard } from "../components/inventory/bomModules/MaterialBomServiceCard.js";
import { PatientEmergencyIntakeCard } from "../components/patients/patientCreation/PatientEmergencyIntakeCard.js";
import {
	checkProcedureSafety,
	formatSafetyProfileToDiaryText,
} from "../components/patients/safetyMath.js";
import {
	createTestClinicProfile,
	createTestQuickBookingSubmitParams,
} from "../components/schedule/__tests__/scheduleTestFixtures.js";

const BRANCH_UUID = "01945000-0000-7000-8000-00000000b111";

describe("Batch23: Branch surgery writeoff, BOM SSOT metrics, Emergency card, Safety copy, and Schedule fixtures", () => {
	it("1. buildQuickSurgeryWriteoffPayload forwards valid branch clinicId UUID and omits blank/invalid values", () => {
		assert.deepEqual(buildQuickSurgeryWriteoffPayload(BRANCH_UUID), { clinicId: BRANCH_UUID });
		assert.deepEqual(buildQuickSurgeryWriteoffPayload(`  ${BRANCH_UUID}  `), { clinicId: BRANCH_UUID });
		assert.deepEqual(buildQuickSurgeryWriteoffPayload(null), {});
		assert.deepEqual(buildQuickSurgeryWriteoffPayload(undefined), {});
		assert.deepEqual(buildQuickSurgeryWriteoffPayload(""), {});
		assert.deepEqual(buildQuickSurgeryWriteoffPayload("all"), {});
		assert.deepEqual(buildQuickSurgeryWriteoffPayload("not-a-uuid"), {});
	});

	it("2. computeMaterialBomRuleMetrics parses strictly without ?? 0 coercion and SSR renders — for unknown values", () => {
		const normal = computeMaterialBomRuleMetrics({
			id: "r1",
			serviceId: "s1",
			inventoryItemId: "i1",
			itemName: "Композит",
			unit: "г",
			stockQuantity: "1 200",
			unitCostRub: "1 250,50",
			criticalThreshold: "1 250,50",
			quantityToDeduct: "2,5",
		});
		assert.equal(normal.qty, 2.5);
		assert.equal(normal.unitKopecks, 125050);
		assert.equal(normal.lineKopecks, 312625);
		assert.equal(normal.stock, 1200);
		assert.equal(normal.isDeficit, false);
		assert.equal(normal.isLow, true);

		const explicitZero = computeMaterialBomRuleMetrics({
			id: "r3",
			serviceId: "s1",
			inventoryItemId: "i3",
			itemName: "Физраствор",
			unit: "мл",
			stockQuantity: "0",
			unitCostRub: "0",
			criticalThreshold: "0",
			quantityToDeduct: "0,5",
		});
		assert.equal(explicitZero.unitKopecks, 0, "explicit 0 ₽ must stay 0 (distinct from blank/invalid null)");
		assert.equal(explicitZero.lineKopecks, 0);
		assert.equal(explicitZero.stock, 0);
		assert.equal(explicitZero.qty, 0.5);
		assert.equal(explicitZero.isDeficit, true);

		const zeroRowHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<MaterialBomItemRow
						rule={{
							id: "r3",
							serviceId: "s1",
							inventoryItemId: "i3",
							itemName: "Физраствор",
							unit: "мл",
							stockQuantity: "0",
							unitCostRub: "0",
							criticalThreshold: "0",
							quantityToDeduct: "0,5",
						}}
						onEdit={() => {}}
						onDelete={() => {}}
					/>
				</tbody>
			</table>,
		);
		assert.ok(zeroRowHtml.includes("0,00"), "explicit 0 ₽ must render 0,00");

		const badInputs: readonly (string | number | null | undefined)[] = [
			"",
			"   ",
			"-1",
			"NaN",
			"Infinity",
			"abc",
			null,
			undefined,
		];
		for (const blankOrBad of badInputs) {
			const res = computeMaterialBomRuleMetrics({
				id: `r-bad-${String(blankOrBad)}`,
				serviceId: "s1",
				inventoryItemId: "i-bad",
				itemName: "Позиция",
				unit: "шт",
				stockQuantity: blankOrBad === "-1" ? "abc" : (blankOrBad as string | number),
				unitCostRub: blankOrBad,
				criticalThreshold: blankOrBad,
				quantityToDeduct: blankOrBad as string | number,
			});
			assert.equal(res.qty, null, `quantityToDeduct=${String(blankOrBad)} must resolve to null (—), never 0`);
			assert.equal(res.stock, null, `stockQuantity=${String(blankOrBad)} must resolve to null (—), never 0`);
			assert.equal(res.unitKopecks, null, `unitCostRub=${String(blankOrBad)} must resolve to null (—), never 0`);
			assert.equal(res.lineKopecks, null);
			assert.equal(res.isDeficit, false, `unknown stock/qty must not trigger false deficit for ${String(blankOrBad)}`);
			assert.equal(res.isLow, false, `unknown stock/threshold must not invent warning for ${String(blankOrBad)}`);
		}

		const corruptRule = {
			id: "r-corrupt",
			serviceId: "s1",
			inventoryItemId: "i-corrupt",
			itemName: "Губка",
			unit: "шт",
			stockQuantity: "abc",
			unitCostRub: "abc",
			criticalThreshold: "bad",
			quantityToDeduct: "abc",
		};
		const corruptMetrics = computeMaterialBomRuleMetrics(corruptRule);
		assert.equal(corruptMetrics.qty, null);
		assert.equal(corruptMetrics.stock, null);
		assert.equal(corruptMetrics.unitKopecks, null);
		assert.equal(corruptMetrics.lineKopecks, null);
		assert.equal(corruptMetrics.isDeficit, false);
		assert.equal(corruptMetrics.isLow, false);

		const hasNonHoverBadgeBg = (html: string, token: "--bad-bg" | "--warn-bg"): boolean =>
			new RegExp(`(?<!hover:)bg-\\[var\\(${token}\\)\\]`).test(html);
		assert.equal(
			hasNonHoverBadgeBg(zeroRowHtml, "--bad-bg"),
			true,
			"explicit 0 stock with qty 0.5 must render danger deficit badge (distinguished from destructive-ghost hover)",
		);

		const corruptRowHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<MaterialBomItemRow rule={corruptRule} onEdit={() => {}} onDelete={() => {}} />
				</tbody>
			</table>,
		);
		assert.ok(corruptRowHtml.includes(">—<"), "corrupt row must render em-dash placeholder");
		assert.ok(
			corruptRowHtml.includes("bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)]"),
			"corrupt row stock must render neutral badge",
		);
		assert.equal(corruptRowHtml.includes("0,00"), false, "corrupt unit/line cost must not render 0,00");
		assert.equal(
			hasNonHoverBadgeBg(corruptRowHtml, "--bad-bg"),
			false,
			"corrupt stock must not render danger deficit badge",
		);
		assert.equal(
			hasNonHoverBadgeBg(corruptRowHtml, "--warn-bg"),
			false,
			"corrupt stock must not render warning badge",
		);

		const corruptCardHtml = renderToStaticMarkup(
			<MaterialBomServiceCard
				serviceGroup={{
					serviceId: "s1",
					serviceCode: "A16.07.002",
					serviceTitle: "Пломба",
					serviceCategory: "therapy",
					specialty: "therapist",
					rules: [corruptRule],
					totalCostRub: 0,
					hasDeficit: false,
				}}
				onAddMaterialToService={() => {}}
				onEditRule={() => {}}
				onDeleteRule={() => {}}
			/>,
		);
		assert.ok(corruptCardHtml.includes(">—<"), "corrupt card must render em-dash placeholder");
		assert.ok(
			corruptCardHtml.includes("bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)]"),
			"corrupt card stock must render neutral badge",
		);
		assert.equal(
			hasNonHoverBadgeBg(corruptCardHtml, "--bad-bg"),
			false,
			"corrupt card must not render false deficit badge",
		);
		assert.equal(
			hasNonHoverBadgeBg(corruptCardHtml, "--warn-bg"),
			false,
			"corrupt card must not render false warning badge",
		);
	});

	it("3. PatientEmergencyIntakeCard renders sentence-case Активен badge and Lucide Zap icon without emoji", () => {
		const activeHtml = renderToStaticMarkup(
			<PatientEmergencyIntakeCard isEmergencyOrPrimary={true} onToggleEmergency={() => {}} />,
		);
		assert.ok(activeHtml.includes("Активен"));
		assert.equal(activeHtml.includes("АКТИВЕН"), false);
		assert.equal(activeHtml.includes("⚡"), false);
		assert.ok(activeHtml.includes("Срочный приём (острая боль)"));
		assert.ok(activeHtml.includes("lucide-zap"));
		assert.ok(activeHtml.includes("w-4 h-4 shrink-0"));

		const inactiveHtml = renderToStaticMarkup(
			<PatientEmergencyIntakeCard isEmergencyOrPrimary={false} onToggleEmergency={() => {}} />,
		);
		assert.equal(inactiveHtml.includes("Активен"), false);
		assert.equal(inactiveHtml.includes("⚡"), false);
	});

	it("4. safetyEvaluation removes Альвожил brand from warning and diary output while keeping clinical contraindication", () => {
		const check = checkProcedureSafety("Повязка йодоформная", { hasIodineAllergy: true });
		assert.equal(check.isAllowed, false);
		assert.equal(check.severity, "critical");
		const warning = check.warnings.join(" ");
		assert.ok(warning.includes("антисептические альвеолярные повязки"));
		assert.equal(/Альвожил/i.test(warning), false);
		assert.equal(/Бетадин|Metapex/i.test(warning), false);

		const diary = formatSafetyProfileToDiaryText({
			pregnancyTrimester: "none",
			hasIodineAllergy: true,
		});
		assert.ok(diary.includes("антисептическую альвеолярную повязку"));
		assert.equal(/Альвожил/i.test(diary), false);
		assert.equal(/Бетадин|Метапекс/i.test(diary), false);
	});

	it("5. scheduleTestFixtures aligns with canonical ClinicProfile and collision contracts", () => {
		const profile = createTestClinicProfile();
		assert.deepEqual(profile.scheduleDefaults.workingDays, [1, 2, 3, 4, 5]);
		assert.equal(profile.scheduleDefaults.appointmentBufferMinutes, 0);
		assert.equal("slotStepMinutes" in profile.scheduleDefaults, false);

		const params = createTestQuickBookingSubmitParams();
		assert.equal(params.collision.hasCollision, false);
		assert.equal(params.collision.conflictType, null);
		assert.equal(params.collision.conflictingAppointment, null);
		assert.equal(params.collision.message, null);
		assert.equal(params.collision.suggestedSlot, null);
		assert.equal("hasDoubleBooking" in params.collision, false);
	});
});
