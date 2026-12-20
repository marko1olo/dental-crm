/**
 * @file toothCardRecallAutonomy.test.tsx
 * @description WAVE 107: Verify 1-click treatment recall scheduling inside ToothCardModal
 * across clinical states (Healthy, Caries, Filled, Pulpitis, Periodontitis, Crown, Implant, Missing).
 */

import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToString } from "react-dom/server";

import {
	ToothContextDrawer as ToothCardModal,
	getSuggestedRecallForToothState,
} from "../../diagnostics/ToothContextDrawer";
import { executeToothRecallAction } from "../../diagnostics/toothDrawer/useToothDrawerState";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import type { ToothData } from "../ToothChart";

describe("WAVE 107: 1-Click Treatment Recall Scheduling from ToothCardModal", () => {
	describe("1. Clinical Cycle & Month Offset Calculation (DentalPin Parity)", () => {
		it("Healthy tooth suggests standard prophylaxis every 6 months", () => {
			const recall = getSuggestedRecallForToothState("Healthy");
			assert.strictEqual(recall.cycle, "standard_prophylaxis");
			assert.strictEqual(recall.months, 6);
			assert.strictEqual(recall.label, "Профгигиена 6 мес.");
		});

		it("Caries and Filled teeth suggest caries high-risk check every 6 months", () => {
			const cariesRecall = getSuggestedRecallForToothState("Caries");
			assert.strictEqual(cariesRecall.cycle, "caries_high_risk");
			assert.strictEqual(cariesRecall.months, 6);
			assert.strictEqual(cariesRecall.label, "Контроль пломбы 6 мес.");

			const filledRecall = getSuggestedRecallForToothState("Filled");
			assert.strictEqual(filledRecall.cycle, "caries_high_risk");
			assert.strictEqual(filledRecall.months, 6);
			assert.strictEqual(filledRecall.label, "Контроль пломбы 6 мес.");
		});

		it("Pulpitis and Periodontitis suggest periodontal maintenance every 3 months", () => {
			const pulpitisRecall = getSuggestedRecallForToothState("Pulpitis");
			assert.strictEqual(pulpitisRecall.cycle, "periodontal_maintenance");
			assert.strictEqual(pulpitisRecall.months, 3);
			assert.strictEqual(pulpitisRecall.label, "Контроль пародонта / рентген 3 мес.");

			const perioRecall = getSuggestedRecallForToothState("Periodontitis");
			assert.strictEqual(perioRecall.cycle, "periodontal_maintenance");
			assert.strictEqual(perioRecall.months, 3);
			assert.strictEqual(perioRecall.label, "Контроль пародонта / рентген 3 мес.");
		});

		it("Crown suggests prosthetic check every 6 months", () => {
			const recall = getSuggestedRecallForToothState("Crown");
			assert.strictEqual(recall.cycle, "prosthetic_check");
			assert.strictEqual(recall.months, 6);
			assert.strictEqual(recall.label, "Окклюзия / коронка 6 мес.");
		});

		it("Implant and Planned_Implant suggest osseointegration monitoring every 3 months", () => {
			const implantRecall = getSuggestedRecallForToothState("Implant");
			assert.strictEqual(implantRecall.cycle, "implant_monitoring");
			assert.strictEqual(implantRecall.months, 3);
			assert.strictEqual(implantRecall.label, "Остеоинтеграция 3 мес.");

			const plannedRecall = getSuggestedRecallForToothState("Planned_Implant");
			assert.strictEqual(plannedRecall.cycle, "implant_monitoring");
			assert.strictEqual(plannedRecall.months, 3);
			assert.strictEqual(plannedRecall.label, "Остеоинтеграция 3 мес.");
		});

		it("Missing tooth suggests standard prophylaxis every 6 months", () => {
			const recall = getSuggestedRecallForToothState("Missing");
			assert.strictEqual(recall.cycle, "standard_prophylaxis");
			assert.strictEqual(recall.months, 6);
			assert.strictEqual(recall.label, "Профосмотр 6 мес.");
		});
	});

	describe("2. ToothCardModal SSR Rendering & Label Verification", () => {
		it("renders data-testid=\"tooth-card-set-recall-btn\" with Healthy state label and omits markup when closed", () => {
			const closedHtml = renderToString(
				<ToothCardModal
					isOpen={false}
					onClose={() => {}}
					toothNumber={16}
					toothData={{ toothNumber: 16, state: "Healthy" }}
				/>,
			);
			assert.strictEqual(closedHtml, "", "Closed drawer must render empty markup");

			const toothData: ToothData = { toothNumber: 16, state: "Healthy" };
			const html = renderToString(
				<ToothCardModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={16}
					toothData={toothData}
				/>,
			);

			const cleanHtml = html.replace(/<!-- -->/g, "");
			assert.ok(cleanHtml.includes('data-testid="tooth-card-set-recall-btn"'));
			assert.ok(cleanHtml.includes("Вызов (Профгигиена 6 мес.)"));
		});

		it("renders data-testid=\"tooth-card-set-recall-btn\" with Implant state label", () => {
			const toothData: ToothData = { toothNumber: 21, state: "Implant" };
			const html = renderToString(
				<ToothCardModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={21}
					toothData={toothData}
				/>,
			);

			const cleanHtml = html.replace(/<!-- -->/g, "");
			assert.ok(cleanHtml.includes('data-testid="tooth-card-set-recall-btn"'));
			assert.ok(cleanHtml.includes("Вызов (Остеоинтеграция 3 мес.)"));
		});

		it("renders data-testid=\"tooth-card-set-recall-btn\" with Periodontitis state label", () => {
			const toothData: ToothData = { toothNumber: 46, state: "Periodontitis" };
			const html = renderToString(
				<ToothCardModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={46}
					toothData={toothData}
				/>,
			);

			const cleanHtml = html.replace(/<!-- -->/g, "");
			assert.ok(cleanHtml.includes('data-testid="tooth-card-set-recall-btn"'));
			assert.ok(cleanHtml.includes("Вызов (Контроль пародонта / рентген 3 мес.)"));
		});

		it("renders data-testid=\"tooth-card-set-recall-btn\" with Crown state label", () => {
			const toothData: ToothData = { toothNumber: 36, state: "Crown" };
			const html = renderToString(
				<ToothCardModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={36}
					toothData={toothData}
				/>,
			);

			const cleanHtml = html.replace(/<!-- -->/g, "");
			assert.ok(cleanHtml.includes('data-testid="tooth-card-set-recall-btn"'));
			assert.ok(cleanHtml.includes("Вызов (Окклюзия / коронка 6 мес.)"));
		});
	});

	describe("3. Recall Action Execution & Orchestrator Dispatch", () => {
		it("invokes onSetRecall with exact tooth, cycle, and months params", () => {
			let captured: { toothNumber: number; cycle: string; months: number } | null = null;

			const recall = executeToothRecallAction({
				toothNumber: 47,
				currentState: "Crown",
				onSetRecall: (toothNumber, cycle, months) => {
					captured = { toothNumber, cycle, months };
				},
			});

			assert.ok(captured, "onSetRecall must be invoked");
			assert.strictEqual(captured.toothNumber, 47);
			assert.strictEqual(captured.cycle, "prosthetic_check");
			assert.strictEqual(captured.months, 6);
			assert.strictEqual(recall.cycle, "prosthetic_check");
		});

		it("opens recalls studio in useModalOrchestratorStore when onSetRecall is not provided", () => {
			useModalOrchestratorStore.getState().closeAll();
			try {
				const recall = executeToothRecallAction({
					toothNumber: 26,
					currentState: "Implant",
				});

				assert.strictEqual(recall.cycle, "implant_monitoring");
				assert.strictEqual(
					useModalOrchestratorStore.getState().active?.kind,
					"recalls",
					"Must open recalls studio in modalOrchestratorStore",
				);
			} finally {
				useModalOrchestratorStore.getState().closeAll();
			}
		});

		it("updates recall cycle and button label when tooth state transitions from Healthy to Periodontitis", () => {
			const healthyHtml = renderToString(
				<ToothCardModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={16}
					toothData={{ toothNumber: 16, state: "Healthy" }}
				/>,
			).replace(/<!-- -->/g, "");
			assert.ok(healthyHtml.includes("Вызов (Профгигиена 6 мес.)"));

			const perioHtml = renderToString(
				<ToothCardModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={16}
					toothData={{ toothNumber: 16, state: "Periodontitis" }}
				/>,
			).replace(/<!-- -->/g, "");
			assert.ok(perioHtml.includes("Вызов (Контроль пародонта / рентген 3 мес.)"));

			let captured: { toothNumber: number; cycle: string; months: number } | null = null;
			executeToothRecallAction({
				toothNumber: 16,
				currentState: "Periodontitis",
				onSetRecall: (toothNumber, cycle, months) => {
					captured = { toothNumber, cycle, months };
				},
			});

			assert.ok(captured);
			assert.strictEqual(captured.toothNumber, 16);
			assert.strictEqual(captured.cycle, "periodontal_maintenance");
			assert.strictEqual(captured.months, 3);
		});
	});

	describe("4. 7 Deadly Sins & Mandate 8d Compliance", () => {
		it("guarantees 0 cartoon emojis in rendered ToothContextDrawer across clinical states (Mandate 8d & Apple HIG)", () => {
			const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
			const states: ToothData["state"][] = ["Healthy", "Caries", "Periodontitis", "Implant"];
			for (const state of states) {
				const html = renderToString(
					<ToothCardModal
						isOpen={true}
						onClose={() => {}}
						toothNumber={26}
						toothData={{ toothNumber: 26, state }}
					/>,
				);
				assert.strictEqual(
					emojiRegex.test(html.replace(/[✓✕]/g, "")),
					false,
					`Rendered ToothContextDrawer (${state}) must contain 0 cartoon emojis`,
				);
			}
		});
	});
});
