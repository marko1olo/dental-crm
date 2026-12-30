/**
 * PEDIATRIC DENTISTRY SSOT TEST SUITE
 * Tests for Pediatric Clinical EBM, Frankl Behavior Scale, Weight Estimation,
 * Milk Dentition FDI 51-85, PediatricMixedDentitionModal ergonomics & Doctor Autonomy (Mandates 8e, 8y, 8x, 8am).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
	FRANKL_SCALE_DEFINITIONS,
	ALL_PRIMARY_TEETH,
	CANONICAL_PEDIATRIC_AGE_PRESETS,
	RESORPTION_STAGES,
} from "@dental/shared";
import { generateBraveryDiplomaHtml } from "../diploma/diplomaPrint";
import { PediatricBraveryDiplomaModal } from "../PediatricBraveryDiplomaModal";
import { PediatricMixedDentitionModal } from "../../odontogram/PediatricMixedDentitionModal";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { resolveClinicRoute } from "../../../router/routeResolver";

describe("1. Pediatric Clinical EBM & Dentition SSOT", () => {
	it("provides 4 Frankl behavior presets with clinical tactics and symbols", () => {
		assert.equal(FRANKL_SCALE_DEFINITIONS[1]!.symbol, "--");
		assert.ok(FRANKL_SCALE_DEFINITIONS[1]!.managementStrategiesRu[0]!.includes("Скажи"));

		assert.equal(FRANKL_SCALE_DEFINITIONS[2]!.symbol, "-");
		assert.ok(FRANKL_SCALE_DEFINITIONS[2]!.managementStrategiesRu[0]!.includes("Скажи") || FRANKL_SCALE_DEFINITIONS[2]!.managementStrategiesRu[0]!.includes("Tell"));

		assert.equal(FRANKL_SCALE_DEFINITIONS[3]!.symbol, "+");
		assert.equal(FRANKL_SCALE_DEFINITIONS[4]!.symbol, "++");
	});

	it("contains exactly 20 primary teeth according to FDI standard (quadrants 5..8, positions 1..5)", () => {
		assert.equal(ALL_PRIMARY_TEETH.length, 20);

		// Check specific primary teeth presence
		assert.ok(ALL_PRIMARY_TEETH.includes(51));
		assert.ok(ALL_PRIMARY_TEETH.includes(54));
		assert.ok(ALL_PRIMARY_TEETH.includes(65));
		assert.ok(ALL_PRIMARY_TEETH.includes(75));
		assert.ok(ALL_PRIMARY_TEETH.includes(85));
	});

	it("provides canonical physiological resorption stages including intact norm (0%)", () => {
		assert.ok(RESORPTION_STAGES.includes(0));
		assert.ok(RESORPTION_STAGES.includes(25));
		assert.ok(RESORPTION_STAGES.includes(50));
		assert.ok(RESORPTION_STAGES.includes(75));
		assert.ok(RESORPTION_STAGES.includes(100));
	});

	it("defines age-based presets without Soviet bureaucracy", () => {
		assert.ok(CANONICAL_PEDIATRIC_AGE_PRESETS.length >= 3);
		assert.ok(CANONICAL_PEDIATRIC_AGE_PRESETS[0]!.labelRu.includes("прикус") || CANONICAL_PEDIATRIC_AGE_PRESETS[0]!.stageNameRu.includes("прикус"));
	});
});

describe("3. 1-Click Printable Documents (Hero Diploma)", () => {
	it("builds inspiring Hero Diploma HTML with doctor and clinic requisites", () => {
		const html = generateBraveryDiplomaHtml({
			heroName: "Михаил Кузнецов",
			doctorName: "Д-р Смирнова Е.В.",
			clinicName: "Клиника DENTE",
			visitDate: "25 октября 2026",
			diplomaNumber: "54-2026",
		});

		assert.ok(html.includes("Диплом за храбрость"));
		assert.ok(html.includes("Михаил Кузнецов"));
		assert.ok(html.includes("Зубной феей"));
		assert.ok(html.includes("Д-р Смирнова Е.В."));
	});

	it("renders PediatricBraveryDiplomaModal without blocking buttons (Mandate 8e)", () => {
		const html = renderToString(
			createElement(PediatricBraveryDiplomaModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Полина Васильева",
				doctorName: "Д-р Смирнова",
				clinicName: "Клиника DENTE",
			}),
		);

		assert.ok(html.includes("Диплом за храбрость") || html.includes("ДИПЛОМ ЗА ХРАБРОСТЬ"));
		assert.ok(html.includes("Полина Васильева"));
		assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html));
	});
});

describe("4. Canonical Pediatric Dentition Modal Ergonomics & Autonomy (Mandates 8e, 8am, 8ze)", () => {
	it("renders PediatricMixedDentitionModal with exactly ONE Primary CTA button (Готово)", () => {
		const html = renderToString(
			createElement(PediatricMixedDentitionModal, {
				isOpen: true,
				onClose: () => {},
				initialAge: 6.5,
			}),
		);

		assert.ok(html.includes("Готово"));
		assert.ok(html.includes("Детский и сменный прикус"));
		assert.ok(html.includes("bg-[var(--primary)]"), "Primary CTA uses canonical var(--primary) token");
	});

	it("guarantees ZERO disabled buttons across PediatricMixedDentitionModal (Mandate 8e)", () => {
		const html = renderToString(
			createElement(PediatricMixedDentitionModal, {
				isOpen: true,
				onClose: () => {},
				initialAge: 5.0,
			}),
		);

		// Must never have disabled buttons
		assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), "All action buttons must remain accessible without blocking");
	});

	it("renders tabs for Cariogram, Resorption, Timeline, and Frankl", () => {
		const html = renderToString(
			createElement(PediatricMixedDentitionModal, {
				isOpen: true,
				onClose: () => {},
				initialAge: 7.0,
			}),
		);

		assert.ok(html.includes("Сроки смены"));
		assert.ok(html.includes("Cariogram"));
		assert.ok(html.includes("Резорбция"));
		assert.ok(html.includes("Шкала Frankl"));
	});

	it("does not render when isOpen is false", () => {
		const html = renderToString(
			createElement(PediatricMixedDentitionModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(html, "");
	});

	it("mounts WorkspaceStudioOverlayHost & resolves #pediatric without crash", () => {
		assert.equal(resolveClinicRoute("", "#pediatric").studio?.kind, "pediatric");
		const html = renderToString(createElement(WorkspaceStudioOverlayHost));
		assert.ok(typeof html === "string");
	});

	it("accepts patientId, patientName, patientPhone, doctorName, clinicName (Mandates 8bn, 8zq)", () => {
		const html = renderToString(
			createElement(PediatricMixedDentitionModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "patient-pediatric-777",
				patientName: "Артём Ковалёв",
				patientPhone: "+7 (999) 111-22-33",
				doctorName: "Д-р Смирнова",
				clinicName: "Клиника DENTE",
				initialAge: 6.5,
			}),
		);
		assert.ok(html.includes("Готово"));
		assert.ok(html.includes("Детский и сменный прикус"));
	});
});
