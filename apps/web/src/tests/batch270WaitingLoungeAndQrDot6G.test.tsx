import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LoungeHeader } from "../components/lounge/LoungeHeader";
import { WaitingLoungeSignage } from "../components/lounge/WaitingLoungeSignage";
import {
	ClinicBrandingProvider,
	DEFAULT_CLINIC_BRANDING,
	normalizeClinicBrandingConfig,
} from "../providers/ClinicBrandingProvider";

const PHANTOM_CLINIC = "Стоматологическая клиника";

describe("Batch270 P1: WaitingLoungeSignage, LoungeHeader & ClinicBrandingProvider zero phantom", () => {
	test("1. WaitingLoungeSignage omits phantom clinic name and dangling footer colon when name is omitted or blank", () => {
		for (const clinicName of [undefined, "", "   "] as const) {
			const html = renderToStaticMarkup(
				React.createElement(WaitingLoungeSignage, {
					clinicName,
					initialItems: [],
				}),
			);
			assert.equal(html.includes(PHANTOM_CLINIC), false, `Phantom leaked for clinicName=${String(clinicName)}`);
			assert.equal(html.includes("Табло ожидания"), true);
			assert.equal(html.includes("lounge-footer-accent"), false, "Must not render dangling footer ':' without clinic name");
			assert.equal(html.includes("В данный момент"), false, "Editorial slop must stay cleaned");
			assert.equal(html.includes("Сейчас приём завершён или ожидающих пациентов нет"), true);
		}
	});

	test("2. WaitingLoungeSignage renders trimmed real clinic name in header and footer when provided", () => {
		const html = renderToStaticMarkup(
			React.createElement(WaitingLoungeSignage, {
				clinicName: "  Клиника «Орбита»  ",
				initialItems: [],
			}),
		);
		assert.equal(html.includes(PHANTOM_CLINIC), false);
		assert.equal(html.includes('<span class="lounge-brand-name">Клиника «Орбита»</span>'), true);
		assert.equal(html.includes('<span class="lounge-footer-accent">Клиника «Орбита»:</span>'), true);
	});

	test("3. LoungeHeader renders 'Табло ожидания' fallback when branding.clinicName and prop are empty", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{
					initialBranding: { clinicName: "" },
					mode: "standalone",
					scopeToContainer: true,
				},
				React.createElement(LoungeHeader, {
					clinicName: "",
					isSoundEnabled: false,
					isFullscreen: false,
					onToggleSound: () => {},
					onToggleFullscreen: () => {},
					onExit: () => {},
				}),
			),
		);
		assert.equal(html.includes(PHANTOM_CLINIC), false);
		assert.equal(html.includes('<span class="lounge-brand-name">Табло ожидания</span>'), true);
	});

	test("4. normalizeClinicBrandingConfig preserves explicit empty clinicName without resurrecting phantom", () => {
		const emptyExplicit = normalizeClinicBrandingConfig({ clinicName: "" });
		assert.equal(emptyExplicit.clinicName, "");
		assert.equal(emptyExplicit.clinicLegalName, "");

		const whitespaceExplicit = normalizeClinicBrandingConfig({ clinicName: "   " });
		assert.equal(whitespaceExplicit.clinicName, "");
		assert.equal(whitespaceExplicit.clinicLegalName, "");

		const withFallback = normalizeClinicBrandingConfig({ clinicName: "   " }, "Филиал Юг");
		assert.equal(withFallback.clinicName, "Филиал Юг");

		const omittedLegacy = normalizeClinicBrandingConfig({});
		assert.equal(omittedLegacy.clinicName, DEFAULT_CLINIC_BRANDING.clinicName);
	});
});
