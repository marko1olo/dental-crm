/**
 * apps/web/src/components/odontogram/__tests__/odontogramFrictionKillerWave43.test.tsx
 *
 * Wave 43: Odontogram, Dental Chart & Clinical Presets Autonomy Test Suite (Honest 6G SUT Edition)
 * Mandates 8e (Doctor Autonomy), 8k (Friction-Killer Law), 8i (Outpatient Clinical Domain), 8d (1-Row Toolbar & Zero Emojis)
 */

import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup, renderToString } from "react-dom/server";

import { FRONTAL_HYGIENE_SECTOR_ADULT } from "@dental/shared";
import { OdontogramViewContainer } from "../OdontogramViewContainer";
import {
	markFrontalHygieneAction,
	markIntactDentitionAction,
	markWisdomTeethMissingAction,
} from "../batchSanitationActions";
import {
	batchSelectGroupAction,
	triggerQuickStateAction,
} from "../batchSelectionActions";
import { useOdontogramToothClickIntercept } from "../useOdontogramToothClickIntercept";
import {
	ToothChart,
	executeWisdomMissingAction,
	executeProHygieneAction,
	executeFastCariesAction,
	type ToothData,
	type ToothState,
	ALL_ADULT_TEETH_NUMBERS,
	ADULT_FIRST_MOLARS,
	ADULT_WISDOM_TEETH,
	ADULT_FRONT_TEETH,
	createDefaultAdultTeethData,
} from "../ToothChart";

describe("Wave 43: Odontogram Clinical Presets & Friction-Killer Stamp Workflow", () => {
	describe("1. Real Clinical Macro-Preset SUT Actions (Mandates 8e, 8k)", () => {
		it("markIntactDentitionAction: marks non-surgical teeth Healthy while preserving Implants/Crowns/Missing", () => {
			const teethData: ToothData[] = [
				{ toothNumber: 16, state: "Implant", surfaces: [] },
				{ toothNumber: 15, state: "Caries", surfaces: ["MOD"] },
				{ toothNumber: 14, state: "Crown", surfaces: [] },
				{ toothNumber: 13, state: "Missing", surfaces: [] },
				{ toothNumber: 11, state: "Pulpitis", surfaces: ["M"] },
			];
			let updatedTargets: number[] = [];
			let updatedState: ToothState | null = null;

			markIntactDentitionAction(
				() => [16, 15, 14, 13, 11],
				(targets, state) => {
					updatedTargets = targets;
					updatedState = state;
				},
				undefined,
				teethData,
			);

			assert.strictEqual(
				updatedState,
				"Healthy",
				"[ЧТО ПРОВЕРЕНО: санация зубного ряда markIntactDentitionAction -> РИСК В КЛИНИКЕ: врач нажимает «Физиологическая норма» на осмотре -> ЧТО ПОШЛО НЕ ТАК: выставлено состояние отличное от Healthy -> КАК ИСПРАВИТЬ: передавать 'Healthy' в onQuickStateChange]",
			);
			assert.deepStrictEqual(
				updatedTargets,
				[15, 11],
				"[ЧТО ПРОВЕРЕНО: защита хирургических/ортопедических зубов при пакетной санации -> РИСК В КЛИНИКЕ: перезапись импланта 16, коронки 14 или отсутствующего зуба 13 нормой уничтожит анамнез -> ЧТО ПОШЛО НЕ ТАК: целевой список не сохранил протезированные/удалённые зубы -> КАК ИСПРАВИТЬ: проверьте resolveSafeSanitationTargets]",
			);
		});

		it("executeWisdomMissingAction + markWisdomTeethMissingAction: marks 18, 28, 38, 48 Missing without touching other teeth", () => {
			const adultTeeth = createDefaultAdultTeethData();
			let actionTargets: number[] = [];
			let actionState: ToothState | null = null;

			const handled = executeWisdomMissingAction({
				dentitionMode: "adult",
				teethData: adultTeeth,
				onQuickStateChange: (targets, state) => {
					actionTargets = targets;
					actionState = state;
				},
			});

			assert.strictEqual(handled, true);
			assert.strictEqual(actionState, "Missing");
			assert.deepStrictEqual(actionTargets, [18, 28, 38, 48]);

			let batchTargets: number[] = [];
			let batchState: ToothState | null = null;
			markWisdomTeethMissingAction((targets, state) => {
				batchTargets = targets;
				batchState = state;
			});
			assert.strictEqual(batchState, "Missing");
			assert.deepStrictEqual(batchTargets, [18, 28, 38, 48]);

			let pediatricNotice = "";
			const blocked = executeWisdomMissingAction({
				dentitionMode: "pediatric",
				teethData: adultTeeth,
				onQuickStateChange: () => {
					assert.fail("Молочный прикус не должен обновлять 18/28/38/48");
				},
				notify: (msg) => {
					pediatricNotice = msg;
				},
			});
			assert.strictEqual(blocked, false);
			assert.ok(pediatricNotice.includes("молочном прикусе"));
		});

		it("executeProHygieneAction + markFrontalHygieneAction: updates intact teeth without overwriting existing Caries/Filled", () => {
			const teethData: ToothData[] = [
				{ toothNumber: 11, state: "Healthy", surfaces: [] },
				{ toothNumber: 12, state: "Caries", surfaces: ["O"] },
				{ toothNumber: 21, state: "Filled", surfaces: ["M"] },
				{ toothNumber: 22, state: "Healthy", surfaces: [] },
			];
			let updatedTargets: number[] = [];
			const notifications: string[] = [];

			const affected = executeProHygieneAction({
				teethData,
				onQuickStateChange: (targets) => {
					updatedTargets = targets;
				},
				notify: (msg) => notifications.push(msg),
			});

			assert.deepStrictEqual(affected, [11, 22]);
			assert.deepStrictEqual(updatedTargets, [11, 22]);
			assert.ok(notifications.some((m) => m.includes("Профессиональная гигиена")));

			let frontalTargets: number[] = [];
			markFrontalHygieneAction(false, (targets) => {
				frontalTargets = targets;
			});
			assert.deepStrictEqual(frontalTargets, [...FRONTAL_HYGIENE_SECTOR_ADULT]);
		});

		it("executeFastCariesAction + batchSelectGroupAction: applies pathology stamps to selected teeth cleanly", () => {
			let cariesTargets: number[] = [];
			let cariesState: ToothState | null = null;
			let cariesSurfaces: readonly string[] | undefined;

			const applied = executeFastCariesAction({
				selectedTeeth: [16, 26],
				activeSurface: "MOD",
				onQuickStateChange: (targets, state, surfaces) => {
					cariesTargets = targets;
					cariesState = state;
					cariesSurfaces = surfaces;
				},
			});
			assert.strictEqual(applied, true);
			assert.deepStrictEqual(cariesTargets, [16, 26]);
			assert.strictEqual(cariesState, "Caries");
			assert.ok(Array.isArray(cariesSurfaces) && cariesSurfaces.length === 1);

			let noticeWhenEmpty = "";
			const missingSelection = executeFastCariesAction({
				selectedTeeth: [],
				onQuickStateChange: () => {
					assert.fail("Без выделенных зубов быстрый кариес не должен стрелять мутацией");
				},
				notify: (msg) => {
					noticeWhenEmpty = msg;
				},
			});
			assert.strictEqual(missingSelection, false);
			assert.strictEqual(noticeWhenEmpty, "Выберите зуб на схеме");

			const stamps: ToothState[] = [
				"Caries",
				"Pulpitis",
				"Periodontitis",
				"Filled",
				"Crown",
				"Implant",
				"Healthy",
				"Missing",
			];
			for (const stamp of stamps) {
				let stampedTargets: number[] = [];
				let stampedState: ToothState | null = null;
				batchSelectGroupAction(
					[16],
					stamp,
					(targets, state) => {
						stampedTargets = targets;
						stampedState = state;
					},
				);
				assert.deepStrictEqual(stampedTargets, [16]);
				assert.strictEqual(stampedState, stamp);
			}
		});
	});

	describe("2. FDI Arch Constants Parity", () => {
		it("ADULT_FIRST_MOLARS contains exactly [16, 26, 36, 46]", () => {
			assert.deepStrictEqual([...ADULT_FIRST_MOLARS], [16, 26, 36, 46]);
		});

		it("ADULT_WISDOM_TEETH contains exactly [18, 28, 38, 48]", () => {
			assert.deepStrictEqual([...ADULT_WISDOM_TEETH], [18, 28, 38, 48]);
		});

		it("ADULT_FRONT_TEETH contains exactly the 12 anterior teeth (13–23, 33–43)", () => {
			assert.strictEqual(ADULT_FRONT_TEETH.length, 12);
			const expected = [13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33];
			for (const num of expected) {
				assert.ok(ADULT_FRONT_TEETH.includes(num), `ADULT_FRONT_TEETH must include tooth ${num}`);
			}
		});

		it("ALL_ADULT_TEETH_NUMBERS contains 32 unique FDI adult teeth", () => {
			assert.strictEqual(ALL_ADULT_TEETH_NUMBERS.length, 32);
		});
	});

	describe("3. OdontogramViewContainer Ergonomics (Hick's Law & Mandate 8d)", () => {
		it("Renders OdontogramViewContainer with dentition controls and zero cartoon emojis", () => {
			const teeth = createDefaultAdultTeethData();
			const html = renderToString(
				<OdontogramViewContainer
					teethData={teeth}
					dentitionMode="adult"
					onDentitionModeChange={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="toolbar-dentition-adult"'));
			assert.ok(html.includes('data-testid="toolbar-dentition-pediatric"'));
			assert.ok(html.includes('data-testid="toolbar-dentition-mixed"'));
			assert.strictEqual(html.includes("⚡"), false, "Container HTML must contain zero cartoon emojis");
		});
	});

	describe("4. ToothChart Express Bar & Autonomy Invariants", () => {
		it("Renders ToothChart express bar with flex-nowrap and 34-36px height constraint", () => {
			const sampleTeeth = createDefaultAdultTeethData();
			const html = renderToString(
				<ToothChart
					teethData={sampleTeeth}
					onToothClick={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="tooth-chart-express-actions"'), "Express bar must exist");
			assert.ok(html.includes("flex-nowrap"), "Express bar must be flex-nowrap");
			assert.ok(html.includes("overflow-x-auto"), "Express bar must have overflow-x-auto for small screens");
			assert.ok(html.includes("h-[36px]"), "Express bar must enforce h-[36px]");
		});

		it("Renders all 4 macro-preset buttons in ToothChart express bar", () => {
			const sampleTeeth = createDefaultAdultTeethData();
			const html = renderToString(
				<ToothChart
					teethData={sampleTeeth}
					onToothClick={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="mark-intact-dentition-btn"'));
			assert.ok(html.includes('data-testid="mark-wisdom-missing-btn"'));
			assert.ok(html.includes('data-testid="tooth-chart-apply-fast-caries-btn"'));
			assert.ok(html.includes('data-testid="mark-front-intact-btn"'));
		});

		it("Guarantees ZERO cartoon emojis (⚡) in ToothChart express bar", () => {
			const sampleTeeth = createDefaultAdultTeethData();
			const html = renderToString(
				<ToothChart
					teethData={sampleTeeth}
					onToothClick={() => {}}
				/>,
			);

			assert.strictEqual(html.includes("⚡"), false, "ToothChart HTML must contain zero ⚡ cartoon emojis");
		});
	});

	describe("5. Real Hook Interception: Active Stamp & Quick Trigger (Friction-Killer Law)", () => {
		it("useOdontogramToothClickIntercept calls onQuickStateChange([24], 'Pulpitis', []) without opening radial menu/modal", () => {
			let quickTargets: number[] = [];
			let quickState = "";
			let modalOpened = false;
			let radialMenuOpened = false;
			let capturedHandler: ((arg1: number | React.MouseEvent) => void) | null = null;

			const HookHarness: React.FC = () => {
				const { handleToothClickIntercept } = useOdontogramToothClickIntercept({
					teethData: createDefaultAdultTeethData(),
					onToothClick: () => {
						modalOpened = true;
					},
					onQuickStateChange: (targets, state) => {
						quickTargets = targets;
						quickState = state;
					},
					activeStampTool: "Pulpitis",
					isFastExtractMode: false,
					useSurfaces: true,
					setRadialMenuData: () => {
						radialMenuOpened = true;
					},
				});
				capturedHandler = handleToothClickIntercept;
				return <div data-testid="intercept-harness" />;
			};

			renderToStaticMarkup(<HookHarness />);
			assert.ok(capturedHandler, "Реальный хук useOdontogramToothClickIntercept обязан вернуть обработчик клика");
			capturedHandler(24);

			assert.deepStrictEqual(
				quickTargets,
				[24],
				"[ЧТО ПРОВЕРЕНО: перехват клика по зубу 24 при активном штампе в useOdontogramToothClickIntercept -> РИСК В КЛИНИКЕ: при активном штампе врач хочет отмечать зубы в 1 касание без всплывающих меню -> ЧТО ПОШЛО НЕ ТАК: onQuickStateChange не получил зуб [24] -> КАК ИСПРАВИТЬ: проверить ветку activeStampToolRef.current в useOdontogramToothClickIntercept.ts]",
			);
			assert.strictEqual(quickState, "Pulpitis");
			assert.strictEqual(
				modalOpened,
				false,
				"[ЧТО ПРОВЕРЕНО: подавление модалки при активном штампе -> ЧТО ПОШЛО НЕ ТАК: открылась карточка зуба поверх штампа -> КАК ИСПРАВИТЬ: делать return после onQuickStateChangeRef.current]",
			);
			assert.strictEqual(radialMenuOpened, false);

			let toggledStamp: ToothState | null = null;
			triggerQuickStateAction(
				"Pulpitis",
				[],
				null,
				(updater) => {
					toggledStamp = typeof updater === "function" ? updater(null) : updater;
				},
			);
			assert.strictEqual(toggledStamp, "Pulpitis");
		});
	});
});
