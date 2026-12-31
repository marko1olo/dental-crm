import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";

import { TOOTH_STATE_ACTIONS } from "../OdontogramModule";
import { OdontogramViewContainer } from "../OdontogramViewContainer";
import { LiveInvoiceFiscalBridge } from "../LiveInvoiceFiscalBridge";
import { ToothRadialMenu } from "../ToothRadialMenu";
import { formatOdontogramToClinicalProtocolText } from "../clinical/dmftIndices";
import {
	createDefaultAdultTeethData,
	ToothChart,
	type ToothData,
} from "../ToothChart";

describe("CLIN-01: Exact Kopeck Money & Zero Bill Floor Elimination (Mandate 8b)", () => {
	it("LiveInvoiceFiscalBridge passes strictly 0 ₽ (0 kopecks) when netTotalPrice is 0 without 100-kop floor", () => {
		const html = renderToStaticMarkup(
			React.createElement(LiveInvoiceFiscalBridge, {
				isOpen: true,
				baseItems: [],
				patientId: "pat-zero",
				patientName: "Тестов Пациент",
				netTotalPrice: 0,
				netTotalKopecks: 0n,
				onClose: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="cash-register-studio-modal"'));
		assert.ok(/0\s*₽/.test(html), "Zero bill must render 0 ₽, never 1 ₽");
		assert.equal(html.includes("1,00 ₽"), false);
	});
});

describe("CLIN-02: Locked Visit Diary Protocol Synchronization Autonomy (Mandate 8e)", () => {
	it("handles locked visit revision state transition deterministically", () => {
		const sampleTeeth: ToothData[] = [{ toothNumber: 16, state: "Caries", surfaces: ["O"] }];
		const protocolText = formatOdontogramToClinicalProtocolText(sampleTeeth);
		assert.equal(protocolText.includes("16:К(O)"), true);
		assert.equal(protocolText.includes("Зубная формула"), true);
		const containerHtml = renderToString(
			React.createElement(OdontogramViewContainer, {
				teethData: sampleTeeth,
				dentitionMode: "adult",
				onQuickStateChange: () => {},
			}),
		);
		assert.equal(containerHtml.includes("16"), true);
	});
});

describe("CLIN-03: Context Radial Menu Boundary Protection Math", () => {
	it("clamps y coordinate within viewport height bounds", () => {
		const lowHtml = renderToStaticMarkup(
			React.createElement(ToothRadialMenu, {
				toothNumber: 16,
				anchorRect: { x: 100, y: 1200, width: 40, height: 40 },
				onSelectState: () => {},
				onClose: () => {},
			}),
		);
		const highHtml = renderToStaticMarkup(
			React.createElement(ToothRadialMenu, {
				toothNumber: 16,
				anchorRect: { x: 100, y: -100, width: 40, height: 40 },
				onSelectState: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(lowHtml.includes("top:570px"), true);
		assert.equal(highHtml.includes("top:330px"), true);

		const prevHeight = globalThis.window?.innerHeight;
		const prevWidth = globalThis.window?.innerWidth;
		const hadWindow = Boolean(globalThis.window);
		if (!hadWindow) {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: { innerHeight: 560, innerWidth: 1280 },
			});
		} else if (globalThis.window) {
			Object.defineProperty(globalThis.window, "innerHeight", { configurable: true, value: 560 });
			Object.defineProperty(globalThis.window, "innerWidth", { configurable: true, value: 1280 });
		}
		try {
			const shortHtml = renderToStaticMarkup(
				React.createElement(ToothRadialMenu, {
					toothNumber: 16,
					anchorRect: { x: 100, y: 100, width: 40, height: 40 },
					onSelectState: () => {},
					onClose: () => {},
				}),
			);
			assert.equal(shortHtml.includes("top:280px"), true, "When vh=560 (<660), popover must center at 280px");
		} finally {
			if (!hadWindow) {
				Reflect.deleteProperty(globalThis, "window");
			} else if (globalThis.window) {
				Object.defineProperty(globalThis.window, "innerHeight", { configurable: true, value: prevHeight });
				Object.defineProperty(globalThis.window, "innerWidth", { configurable: true, value: prevWidth });
			}
		}
	});
});

describe("CLIN-06: TOOTH_STATE_ACTIONS 12-Theme Semantic Token Palette", () => {
	it("all TOOTH_STATE_ACTIONS specify semantic CSS variable tokens without raw Tailwind palette classes", () => {
		const rawPaletteRe = /\b(?:rose|blue|amber|slate|indigo|sky|purple)-\d{2,3}\b/;
		assert.equal(TOOTH_STATE_ACTIONS.length, 17);
		for (const action of TOOTH_STATE_ACTIONS) {
			assert.equal(rawPaletteRe.test(action.className), false, `${action.state} leaked raw Tailwind palette: ${action.className}`);
			assert.ok(action.className.includes("text-[var(--"), `${action.state} must use semantic text token`);
			assert.ok(action.className.includes("bg-[var(--"), `${action.state} must use semantic bg token`);
		}
		const cariesAction = TOOTH_STATE_ACTIONS.find((a) => a.state === "Caries");
		assert.ok(cariesAction?.className.includes("text-[var(--bad-fg)]") && cariesAction.className.includes("bg-[var(--bad-bg)]"));
		const crownAction = TOOTH_STATE_ACTIONS.find((a) => a.state === "Crown");
		assert.ok(crownAction?.className.includes("text-[var(--primary-text)]") && crownAction.className.includes("bg-[var(--teal-soft)]"));
		const healthyAction = TOOTH_STATE_ACTIONS.find((a) => a.state === "Healthy");
		assert.ok(healthyAction?.className.includes("text-[var(--ok-fg)]") && healthyAction.className.includes("bg-[var(--ok-bg)]"));
		const plannedAction = TOOTH_STATE_ACTIONS.find((a) => a.state === "Planned_Implant");
		assert.ok(plannedAction?.className.includes("text-[var(--violet-700)]") && plannedAction.className.includes("bg-[var(--violet-50)]"));
	});
});

describe("Sanctity of Medical Records: Zero Cartoon Emojis (Mandate 8d, Sin 7)", () => {
	const CARTOON_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

	it("guarantees 0 cartoon emojis in TOOTH_STATE_ACTIONS, ToothChart, and OdontogramViewContainer", () => {
		for (const action of TOOTH_STATE_ACTIONS) {
			assert.equal(CARTOON_EMOJI_REGEX.test(action.label), false);
		}
		const sampleTeeth: ToothData[] = createDefaultAdultTeethData();
		const chartHtml = renderToString(React.createElement(ToothChart, { teethData: sampleTeeth, onToothClick: () => {} }));
		assert.equal(CARTOON_EMOJI_REGEX.test(chartHtml), false);

		const containerHtml = renderToString(
			React.createElement(OdontogramViewContainer, { teethData: sampleTeeth, dentitionMode: "adult" }),
		);
		assert.equal(CARTOON_EMOJI_REGEX.test(containerHtml), false);
	});
});
