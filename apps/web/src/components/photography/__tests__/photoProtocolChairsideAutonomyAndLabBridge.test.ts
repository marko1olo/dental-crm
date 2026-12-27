import { test, describe } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { clamp } from "../photoProtocolMath";
import { transferVitaShadeToLab, VitaShadeSelector } from "../VitaShadeSelector";
import { getStratificationPreset } from "../../lab/labShadesData";
import { ClinicalPhotoProtocolModal } from "../ClinicalPhotoProtocolModal";
import { BeforeAfterComparisonView } from "../BeforeAfterComparisonView";
import { BeforeAfterSplitSlider } from "../BeforeAfterSplitSlider";
import { LabPhotoExportDrawer } from "../LabPhotoExportDrawer";
import { CLINICAL_PROTOCOLS_REGISTRY } from "../photoGridPresets";
import { onClinicEvent } from "../../../lib/clinicEventBus";

describe("Photo Protocol Chairside Autonomy & Dental Lab (ZTL) Bridge (6G Live SUT)", () => {
	test("1. VitaShadeSelector renders ZTL transfer CTA and transferVitaShadeToLab dispatches lab:apply-shade without leaking localStorage", async () => {
		const html = renderToStaticMarkup(
			React.createElement(VitaShadeSelector, {
				beforeShadeCode: "A3",
				afterShadeCode: "A1",
				onBeforeShadeChange: () => {},
				onAfterShadeChange: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="btn-transfer-vita-to-lab"'), "btn-transfer-vita-to-lab must render");
		assert.strictEqual(hasDisabledButtonAttr(html), false, "transfer CTA must stay enabled");

		const prevLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const storage = new Map<string, string>();
		const dispatched: Array<{ type: string; detail: unknown }> = [];
		const localStorageStub = {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => {
				storage.set(k, v);
			},
			removeItem: (k: string) => {
				storage.delete(k);
			},
			clear: () => {
				storage.clear();
			},
			key: () => null,
			length: 0,
		};

		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: localStorageStub,
		});
		const unsubShade = onClinicEvent("lab:apply-shade", (detail) => {
			dispatched.push({ type: "lab:apply-shade", detail });
		});
		try {
			const stratification = { ...getStratificationPreset("A1", "natural"), stump: "" };
			const emitted = transferVitaShadeToLab({
				beforeShadeCode: "A3",
				afterShadeCode: "A1",
				stratification,
			});
			assert.strictEqual(emitted.beforeShade, "A3");
			assert.strictEqual(emitted.afterShade, "A1");

			assert.strictEqual(
				storage.get("dente_active_lab_shade_preset"),
				undefined,
				"VITA preset must NOT leak into localStorage across patients/sessions",
			);

			const { consumePendingLabShadePreset } = await import("../../lab/labStorageKeys");
			const pending = consumePendingLabShadePreset();
			assert.strictEqual(pending?.beforeShade, "A3");
			assert.strictEqual(pending?.afterShade, "A1");
			assert.strictEqual(consumePendingLabShadePreset(), null, "handoff must be consume-once");

			const labEvent = dispatched.find((e) => e.type === "lab:apply-shade");
			assert.ok(labEvent, "lab:apply-shade event must be emitted via clinicEventBus");
		} finally {
			unsubShade();
			if (prevLocal) {
				Object.defineProperty(globalThis, "localStorage", prevLocal);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		}
	});

	test("2. ClinicalPhotoProtocolModal renders mobile tactile drag handle and zero disabled buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-bridge-1",
				patientName: "Тестов А.Б.",
			}),
		);
		assert.ok(html.includes('class="photo-mobile-drag-handle"'));
		assert.ok(html.includes('data-testid="clinical-photo-protocol-modal"'));
		assert.strictEqual(hasDisabledButtonAttr(html), false);
	});

	test("3. Comparison & Split Slider live rendering + clamp math boundaries", () => {
		const preset = CLINICAL_PROTOCOLS_REGISTRY[0];
		assert.ok(preset);

		const compHtml = renderToStaticMarkup(
			React.createElement(BeforeAfterComparisonView, {
				preset,
				slotsData: {},
				beforeSlotId: preset.slots[0]?.id ?? "slot_1",
				afterSlotId: preset.slots[1]?.id ?? "slot_2",
			}),
		);
		assert.ok(compHtml.includes('data-testid="before-after-split-slider"'));

		const splitHtml = renderToStaticMarkup(
			React.createElement(BeforeAfterSplitSlider, {
				beforeImageUrl: "https://example.local/before.jpg",
				afterImageUrl: "https://example.local/after.jpg",
				sliderPosition: 60,
			}),
		);
		assert.ok(splitHtml.includes("Сплит До/После: 60%"));
		assert.strictEqual(hasDisabledButtonAttr(splitHtml), false);

		assert.equal(clamp(0.2, 0.5, 4.0), 0.5);
		assert.equal(clamp(5.0, 0.5, 4.0), 4.0);
		assert.equal(clamp(1.25, 0.5, 4.0), 1.25);
	});

	test("4. LabPhotoExportDrawer renders PNG/PDF export and ZTL transfer actions with 0 disabled buttons", () => {
		const preset = CLINICAL_PROTOCOLS_REGISTRY[0];
		assert.ok(preset);
		const html = renderToStaticMarkup(
			React.createElement(LabPhotoExportDrawer, {
				preset,
				slotsData: {},
				patientName: "Петров И.И.",
			}),
		);
		assert.ok(html.includes('data-testid="btn-transfer-vita-to-lab"'));
		assert.ok(html.includes('data-testid="btn-export-lab-png"'));
		assert.ok(html.includes('data-testid="btn-export-lab-pdf"'));
		assert.strictEqual(hasDisabledButtonAttr(html), false);
	});
});
