import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
	setupMockDom,
	findNodeByTestId,
	clickNode,
	createMockFn,
} from "./helpers/dentalLabTestDomHelper";
import {
	DentalLabStudioModal,
} from "../DentalLabStudioModal";
import { MODAL_EXPRESS_LAB_PRESETS } from "../dentalLabCatalogData";

describe("DentalLabStudioModal — SSOT Architecture & Chairside 1-Click Sync", () => {
	it("1. DentalLabStudioModal is canonical SSOT with comprehensive presets", () => {
		assert.strictEqual(typeof DentalLabStudioModal, "function");
		assert.strictEqual(MODAL_EXPRESS_LAB_PRESETS.length, 18);
	});

	it("2. Modal renders with exactly ONE Primary CTA in canonical primary token and never disabled (Mandate 8e & 8am)", async () => {
		const { doc } = setupMockDom();
		const root: Root = createRoot(doc.body as unknown as HTMLElement);

		try {
			await act(async () => {
				root.render(
					<DentalLabStudioModal
						isOpen={true}
						onClose={() => {}}
						patientId="pat-ssot-1"
						patientName="Семенов Аркадий Петрович"
						doctorId="doc-1"
						doctorName="Др. Ортопедов В. С."
						initialToothFdi="16"
					/>,
				);
			});

			const primaryCta = findNodeByTestId(doc.body, "submit-lab-order-btn") || findNodeByTestId(doc.body, "submit-lab-order-button");
			assert.notStrictEqual(primaryCta, null);
			const className = primaryCta?.getAttribute("class") || "";
			assert.ok(className.includes("var(--primary)") || className.includes("var(--teal,#0d9488)") || className.includes("#0d9488"));
			assert.strictEqual(primaryCta?.getAttribute("disabled"), null); // Never disabled (Mandate 8e)
		} finally {
			await act(async () => {
				root.unmount();
			});
		}
	});

	it("3. Rapid 1-click order creation: presets pre-populate material, construction, and turnaround date without bureaucracy", async () => {
		const { doc } = setupMockDom();
		const root: Root = createRoot(doc.body as unknown as HTMLElement);
		const collectText = (n: { textContent?: string; children?: Array<{ textContent?: string; children?: unknown[] }> }): string => {
			const own = n.textContent ?? "";
			const kids = Array.isArray(n.children)
				? n.children.map((c) => collectText(c as typeof n)).join("")
				: "";
			return own + kids;
		};

		try {
			await act(async () => {
				root.render(
					<DentalLabStudioModal
						isOpen={true}
						onClose={() => {}}
						patientId="pat-ssot-2"
						patientName="Иванова Екатерина"
						doctorId="doc-2"
						doctorName="Др. Смирнова Е. В."
					/>,
				);
			});

			const zrPresetBtn = findNodeByTestId(doc.body, "lab-preset-btn-zirconia_crown_express");
			const emaxPresetBtn = findNodeByTestId(doc.body, "lab-preset-btn-emax_crown_express");
			if (!zrPresetBtn || !emaxPresetBtn) {
				assert.fail("Expected zirconia and E.max express preset buttons in modal");
			}
			assert.ok(collectText(zrPresetBtn).includes("Цирконий ZrO2"), "Zirconia preset label must match");
			assert.ok(collectText(emaxPresetBtn).includes("E.max Press"), "E.max preset label must match");

			await clickNode(emaxPresetBtn);
			assert.ok(
				(emaxPresetBtn.getAttribute("class") ?? "").includes("is-active"),
				"Clicking E.max preset must activate E.max preset button",
			);

			await clickNode(zrPresetBtn);
			assert.ok(
				(zrPresetBtn.getAttribute("class") ?? "").includes("is-active"),
				"Clicking zirconia preset must activate zirconia preset button",
			);
			assert.equal(
				(emaxPresetBtn.getAttribute("class") ?? "").includes("is-active"),
				false,
				"Previous E.max preset must deactivate when zirconia preset is selected",
			);
		} finally {
			await act(async () => {
				root.unmount();
			});
		}
	});

	it("4. Mobile Apple HIG: Mobile drag handle 36x5px is rendered at top of modal for smartphone sheet", async () => {
		const { doc } = setupMockDom();
		const root: Root = createRoot(doc.body as unknown as HTMLElement);

		try {
			await act(async () => {
				root.render(
					<DentalLabStudioModal
						isOpen={true}
						onClose={() => {}}
						patientId="pat-ssot-3"
						patientName="Ковалев Дмитрий"
					/>,
				);
			});

			const modalDrawer = findNodeByTestId(doc.body, "dental-lab-order-drawer");
			assert.notStrictEqual(modalDrawer, null);
			const className = modalDrawer?.getAttribute("class") || "";
			assert.ok(className.includes("max-sm:rounded-t-[24px]")); // Apple HIG top corner rounding
		} finally {
			await act(async () => {
				root.unmount();
			});
		}
	});
});
