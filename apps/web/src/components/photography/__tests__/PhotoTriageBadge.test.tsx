/**
 * @file apps/web/src/components/photography/__tests__/PhotoTriageBadge.test.tsx
 * @description 6G UI test for W05 PhotoTriageBadge & Mandate 8e non-blocking Save CTA:
 * - Verifies all 3 clinical states ("Снимок чёткий", "Немного размыто — при желании переснимите", "Сильный блик")
 * - Verifies primary Save button in ClinicalPhotoProtocolHeader is NEVER disabled even when photo triage flags blur/glare
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PhotoTriageResult } from "@dental/shared";
import { PhotoTriageBadge, resolvePhotoTriageVisualState } from "../PhotoTriageBadge";
import { ClinicalPhotoProtocolHeader } from "../ClinicalPhotoProtocolHeader";
import { PhotoSlotCard } from "../PhotoSlotCard";
import { DENTAL_PHOTO_SLOTS } from "../photoGridPresets";

function makeTriage(overrides: Partial<PhotoTriageResult>): PhotoTriageResult {
	return {
		attachmentId: "11111111-1111-4111-8111-111111111111",
		organizationId: "22222222-2222-4222-8222-222222222222",
		patientId: "33333333-3333-4333-8333-333333333333",
		category: "frontal_smile",
		protocolSlotId: "intraoral_front",
		confidence: 0.94,
		decision: "auto_assigned",
		isMirroredThroughMirror: false,
		blurScore: 0.12,
		suggestedCaption: "Фронтальный снимок улыбки",
		modelUsed: "gemini-3.6-flash",
		providerUsed: "gemini",
		processedAt: "2026-12-09T12:00:00.000Z",
		warnings: [],
		...overrides,
	};
}

describe("W05 — PhotoTriageBadge & Non-Blocking Save CTA (Mandate 8e / 8zg)", () => {
	it("1. Renders clear green badge for sharp auto_assigned photo without leaking model/provider names", () => {
		const triage = makeTriage({ decision: "auto_assigned", blurScore: 0.15 });
		assert.equal(resolvePhotoTriageVisualState(triage), "clear");

		const html = renderToStaticMarkup(React.createElement(PhotoTriageBadge, { triage }));
		assert.ok(html.includes("Снимок чёткий"));
		assert.ok(html.includes('data-triage-state="clear"'));
		assert.equal(html.toLowerCase().includes("gemini"), false);
		assert.equal(html.toLowerCase().includes("laplacian"), false);
	});

	it("2. Renders calm amber warning for blurry photo and glare photo", () => {
		const blurry = makeTriage({
			category: "blur_reject",
			decision: "rejected_quality",
			blurScore: 0.89,
			suggestedCaption: "Снимок нечёткий",
		});
		assert.equal(resolvePhotoTriageVisualState(blurry), "blurry");
		const blurryHtml = renderToStaticMarkup(React.createElement(PhotoTriageBadge, { triage: blurry }));
		assert.ok(blurryHtml.includes("Немного размыто — при желании переснимите"));
		assert.ok(blurryHtml.includes('data-triage-state="blurry"'));

		const glare = makeTriage({
			category: "blur_reject",
			decision: "rejected_quality",
			blurScore: 0.4,
			suggestedCaption: "Замечен сильный блик вспышки на эмали",
		});
		assert.equal(resolvePhotoTriageVisualState(glare), "glare");
		const glareHtml = renderToStaticMarkup(React.createElement(PhotoTriageBadge, { triage: glare }));
		assert.ok(glareHtml.includes("Сильный блик"));
		assert.ok(glareHtml.includes('data-triage-state="glare"'));
	});

	it("3. Renders triage badge inside PhotoSlotCard and keeps primary Save CTA strictly enabled (Mandate 8e)", () => {
		const slotDef = DENTAL_PHOTO_SLOTS.portrait_smile;
		assert.ok(slotDef, "Expected portrait_smile slot definition");
		const blurryTriage = makeTriage({
			category: "blur_reject",
			decision: "rejected_quality",
			blurScore: 0.91,
		});

		const cardHtml = renderToStaticMarkup(
			React.createElement(PhotoSlotCard, {
				slotDef,
				record: {
					slotId: slotDef.id,
					imageUrl: "data:image/png;base64,iVBORw0KGgo=",
					triage: blurryTriage,
				},
				isDragActive: false,
				onUploadClick: () => {},
				onEditClick: () => {},
				onDeleteClick: () => {},
				onDragOver: () => {},
				onDragLeave: () => {},
				onDrop: () => {},
			}),
		);
		assert.ok(cardHtml.includes("Немного размыто — при желании переснимите"));

		const headerHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolHeader, {
				patientName: "Смирнова Анна",
				patientCardNumber: "К-1042",
				doctorName: "Петров И.А.",
				clinicName: "DENTE",
				activeViewMode: "grid",
				setActiveViewMode: () => {},
				slotsData: {
					portrait_smile: {
						slotId: "portrait_smile",
						imageUrl: "data:image/png;base64,iVBORw0KGgo=",
						triage: blurryTriage,
					},
				},
				activePresetId: "express_6_slots",
				onSaveProtocol: () => {},
				onClose: () => {},
			}),
		);

		const saveBtnMatch = /<button[^>]*data-testid="btn-save-photo-protocol"[^>]*>/i.exec(headerHtml);
		assert.ok(saveBtnMatch, "Primary Save CTA must be rendered");
		const tagWithoutClass = saveBtnMatch[0].replace(/\sclass="[^"]*"/gi, "");
		assert.equal(
			/\sdisabled(?:\s|=|>)/i.test(tagWithoutClass),
			false,
			"Mandate 8e: Primary Save button must NEVER have disabled attribute when photo triage shows blur warning",
		);
	});

	it("4. Strictly prevents clear <-> blurry inversion across blurScore threshold boundary (0.64 clear vs 0.65 blurry)", () => {
		const sharpShot = makeTriage({
			category: "portrait",
			decision: "auto_assigned",
			blurScore: 0.14,
			suggestedCaption: "Чёткий портретный снимок",
		});
		const borderlineSharp = makeTriage({
			category: "frontal_smile",
			decision: "auto_assigned",
			blurScore: 0.64,
		});
		const borderlineBlurry = makeTriage({
			category: "frontal_smile",
			decision: "auto_assigned",
			blurScore: 0.65,
		});
		const severeBlur = makeTriage({
			category: "blur_reject",
			decision: "rejected_quality",
			blurScore: 0.86,
		});

		assert.equal(resolvePhotoTriageVisualState(sharpShot), "clear");
		assert.equal(resolvePhotoTriageVisualState(borderlineSharp), "clear");
		assert.equal(resolvePhotoTriageVisualState(borderlineBlurry), "blurry");
		assert.equal(resolvePhotoTriageVisualState(severeBlur), "blurry");
	});
});
