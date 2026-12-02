import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import "../../../../testCssStub.mjs";
import { denteQueryClient } from "../../../lib/queryClient.js";
import { DocumentsStudioModal } from "../../documents/DocumentsStudioModal.js";
import { MedicalRecordStudioModal } from "../../emr/MedicalRecordStudioModal.js";
import { DEFAULT_MEDICAL_CARD_DATA } from "../../emr/medicalCardCatalogData.js";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

function sanitizeDocumentText(text: string): string {
	return text.replace(new RegExp(CARTOON_EMOJI_REGEX, "gu"), "").replace(/ {2,}/g, " ").trim();
}

describe("Form 043/u & Consent Emoji Cleanliness & Render (Mandates 8d & 8e)", () => {
	it("1.6. guarantees ZERO cartoon emojis in Medical Card defaults and DocumentsStudioModal render", () => {
		const cleanText = "Медицинская карта приёма. Диагноз: K02.1 Кариес дентина.";
		assert.strictEqual(hasCartoonEmojis(cleanText), false);
		assert.strictEqual(sanitizeDocumentText(cleanText), cleanText);

		const dirtyText = "Зуб 16 🦷 кариес 🎉🚀";
		assert.strictEqual(hasCartoonEmojis(dirtyText), true);
		assert.strictEqual(sanitizeDocumentText(dirtyText), "Зуб 16 кариес");

		assert.strictEqual(hasCartoonEmojis(JSON.stringify(DEFAULT_MEDICAL_CARD_DATA)), false);

		let docsHtml = "";
		try {
			docsHtml = renderToString(
				React.createElement(DocumentsStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Кузнецов Д. И.",
					doctorName: "Д-р Тестов",
					initialTemplate: "informed_consent",
				}),
			);
		} finally {
			denteQueryClient.clear();
		}
		assert.ok(docsHtml.includes("Кузнецов Д. И."));
		assert.strictEqual(hasCartoonEmojis(docsHtml), false);
	});

	it("1.7. renders MedicalRecordStudioModal with non-disabled print button, draft badge, and zero emojis", () => {
		const html = renderToString(
			React.createElement(MedicalRecordStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialData: {
					passport: {
						...DEFAULT_MEDICAL_CARD_DATA.passport,
						patientFullName: "Кузнецов Д. И.",
					},
				},
				isDraft: true,
				status: "draft",
			}),
		);
		assert.strictEqual(hasCartoonEmojis(html), false);
		assert.ok(
			html.includes("btn-print-043-card") || html.includes("btn-emr-print-card"),
			"Must include print button",
		);
		assert.ok(
			!html.includes('btn-emr-print-card" disabled') &&
				!html.includes('btn-print-043-card" disabled'),
		);
		assert.ok(html.includes("ЧЕРНОВИК"));
		assert.ok(
			html.includes("badge-043-draft-status") || html.includes("badge-emr-draft-status"),
			"Must include draft badge",
		);
	});

	it("1.8. renders MedicalRecordStudioModal with signed status badge when closed", () => {
		const html = renderToString(
			React.createElement(MedicalRecordStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialData: {
					passport: {
						...DEFAULT_MEDICAL_CARD_DATA.passport,
						patientFullName: "Кузнецов Д. И.",
					},
				},
				isDraft: false,
				status: "signed",
				isLocked: true,
			}),
		);
		assert.strictEqual(hasCartoonEmojis(html), false);
		assert.ok(
			html.includes("btn-print-043-card") || html.includes("btn-emr-print-card"),
			"Must include print button",
		);
		assert.ok(
			!html.includes('btn-emr-print-card" disabled') &&
				!html.includes('btn-print-043-card" disabled'),
		);
		assert.ok(html.includes("ПОДПИСАНО ВРАЧОМ"));
		assert.ok(
			html.includes("badge-043-draft-status") || html.includes("badge-emr-draft-status"),
			"Must include signed badge",
		);
	});
});
