import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeWcagContrastRatio } from "@dental/shared";
import { clinicBranchesSettings } from "../../../../packages/shared/src/settings/domains/clinicBranches.js";
import {
	ClinicMobileAppConfigSchema,
	ClinicMobileAppUpsertInputSchema,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
} from "../../../../packages/shared/src/whitelabel/contracts.js";
import { PrescriptionPrintSheet } from "../components/prescriptions/PrescriptionPrintSheet.js";
import {
	generateWarrantyCertificateHtml,
	generateWarrantyRemediationActHtml,
} from "../components/warranty/warrantyCertificateHtml.js";
import { createWarrantyRemediationOrder } from "../components/warranty/warrantyRemediation.js";
import { useWarrantyCertificateBuild } from "../components/warranty/warrantyPassport/hooks/useWarrantyCertificateBuild.js";
import { PresentationHeader } from "../components/photography/presentation/PresentationHeader.js";
import { usePresentationState } from "../components/photography/presentation/usePresentationState.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const PHANTOM_NAMES = [
	"Стоматологическая клиника",
	"ООО «Стоматологическая клиника ДЕНТЕ»",
	"ООО «Стоматологическая клиника»",
] as const;

describe("Batch162: honest clinic name defaults & WCAG AA #0f766e Layer-0 defaults (6G)", () => {
	it("1. PrescriptionPrintSheet collapses empty/whitespace clinicName without phantom header", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(PrescriptionPrintSheet, {
				clinicName: "   ",
				items: [],
			}),
		);
		for (const phantom of PHANTOM_NAMES) {
			assert.equal(emptyHtml.includes(phantom), false, `Unexpected phantom: ${phantom}`);
		}
		assert.equal(emptyHtml.includes("<h3"), false, "Empty clinicName must not emit an empty <h3> header");
		assert.ok(emptyHtml.includes("ml-auto"), "Right metadata block must stay right-aligned when clinic info is absent");

		const realHtml = renderToStaticMarkup(
			React.createElement(PrescriptionPrintSheet, {
				clinicName: "  Клиника Север  ",
				clinicAddress: "ул. Мира, д. 5",
				items: [],
			}),
		);
		assert.ok(realHtml.includes("Клиника Север"));
		assert.ok(realHtml.includes("ул. Мира, д. 5"));
		assert.ok(realHtml.includes("<h3"));
	});

	it("2. Warranty remediation order, act HTML, certificate HTML & build hook omit phantom clinic names", () => {
		const blankOrder = createWarrantyRemediationOrder({
			certificateId: "WAR-2026-162",
			toothNumber: "16",
			defectType: "filling_loss",
			doctorName: "Орлова М.С.",
			patientFullName: "Пациент Тест",
			patientCardNumber: "МК-162",
			clinicName: "   ",
			referenceDate: "2026-10-15T10:00:00.000Z",
		});
		assert.equal(blankOrder.clinicName, "");

		const blankActHtml = generateWarrantyRemediationActHtml(blankOrder);
		for (const phantom of PHANTOM_NAMES) {
			assert.equal(blankActHtml.includes(phantom), false, `Act HTML leaked phantom: ${phantom}`);
		}
		assert.equal(blankActHtml.includes("> • Закон РФ"), false, "Empty clinicName must not emit leading bullet separator");

		const realOrder = createWarrantyRemediationOrder({
			certificateId: "WAR-2026-163",
			toothNumber: "26",
			defectType: "filling_loss",
			doctorName: "Орлова М.С.",
			patientFullName: "Пациент Тест",
			patientCardNumber: "МК-163",
			clinicName: "Клиника Восток",
			referenceDate: "2026-10-15T10:00:00.000Z",
		});
		assert.equal(realOrder.clinicName, "Клиника Восток");
		const realActHtml = generateWarrantyRemediationActHtml(realOrder);
		assert.ok(realActHtml.includes("Клиника Восток • Закон РФ"));

		const certBuildRunner = createHookRunner(() =>
			useWarrantyCertificateBuild({
				clinicName: "   ",
				clinicLegalName: "   ",
				items: [],
				attachedStatus: false,
				remediations: [],
			}),
		);
		try {
			const built = certBuildRunner.render({});
			assert.equal(built.certificateData.clinic.name, "");
			assert.equal(built.certificateData.clinic.legalName, "");
			for (const phantom of PHANTOM_NAMES) {
				assert.equal(built.certificateHtml.includes(phantom), false, `Certificate HTML leaked phantom: ${phantom}`);
			}
			assert.equal(built.certificateHtml.includes("<h1></h1>"), false);
		} finally {
			certBuildRunner.unmount();
		}

		const populatedCertHtml = generateWarrantyCertificateHtml({
			certificateId: "WAR-2026-164",
			issueDate: "2026-10-15",
			patient: { fullName: "Тест Пациент", cardNumber: "МК-164" },
			doctor: { fullName: "Орлова М.С.", specialty: "Терапевт" },
			clinic: {
				name: "Клиника Юг",
				legalName: "ООО «Клиника Юг»",
				licenseNumber: "ЛО-77-01-123456",
				address: "ул. Ленина, д. 1",
				phone: "+7 495 100-00-00",
			},
			items: [],
			calculation: {
				baseWarrantyMonths: 12,
				baseServiceLifeMonths: 36,
				adjustedWarrantyMonths: 12,
				adjustedServiceLifeMonths: 36,
				totalRiskMultiplier: 1,
				riskLevel: "low",
				warrantyStatus: "full",
				checkupIntervalMonths: 6,
				issueDate: "2026-10-15",
				warrantyExpirationDate: "2027-10-15",
				serviceLifeExpirationDate: "2029-10-15",
				nextCheckupDueDate: "2027-04-15",
				checkupSchedule: [],
				riskFactorsApplied: [],
				clinicalRationale: [],
				specialProvisions: [],
			},
			verificationUrl: "/portal/warranty?cert=WAR-2026-164",
			qrCodeSvg: "",
			integrityHash: "abc123",
			signedByDoctor: true,
			signedByChief: false,
			attachedToMedicalRecord: false,
		});
		assert.ok(populatedCertHtml.includes("<h1>Клиника Юг</h1>"));
		assert.ok(populatedCertHtml.includes("ООО «Клиника Юг» • Лицензия № ЛО-77-01-123456"));
	});

	it("3. usePresentationState & PresentationHeader never fabricate clinicName and avoid empty <h1>", async () => {
		const prevBC = globalThis.BroadcastChannel;
		const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
		const prevMatchMedia = Object.getOwnPropertyDescriptor(globalThis, "matchMedia");
		const listeners: Array<(e: MessageEvent<unknown>) => void> = [];
		class FakeBroadcastChannel {
			addEventListener(_type: string, fn: (e: MessageEvent<unknown>) => void) {
				listeners.push(fn);
			}
			postMessage() {}
			close() {}
		}
		Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: FakeBroadcastChannel });
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: { getItem: () => JSON.stringify({ clinicName: "   " }), setItem: () => {} },
		});
		Object.defineProperty(globalThis, "matchMedia", {
			configurable: true,
			value: () => ({ matches: false }),
		});

		const emptyRunner = createHookRunner(() => usePresentationState({ initialClinicName: "   " }));
		try {
			const emptyState = emptyRunner.render({});
			await emptyRunner.flushAll();
			assert.equal(emptyState.state.clinicName, "");
			for (const phantom of PHANTOM_NAMES) {
				assert.equal(emptyState.state.clinicName.includes(phantom), false);
			}

			const headerEmptyHtml = renderToStaticMarkup(
				React.createElement(PresentationHeader, {
					state: emptyState.state,
					onModeChange: () => {},
					onThemeToggle: () => {},
					onFullscreenToggle: () => {},
					onClose: () => {},
				}),
			);
			assert.ok(headerEmptyHtml.includes(">Презентация улыбки</h1>"));
			assert.equal(headerEmptyHtml.includes("></h1>"), false);
			assert.equal(headerEmptyHtml.includes("Стоматологическая клиника"), false);

			const headerWithClinicHtml = renderToStaticMarkup(
				React.createElement(PresentationHeader, {
					state: { ...emptyState.state, clinicName: "Клиника Аврора", patientName: "Петров И.И." },
					onModeChange: () => {},
					onThemeToggle: () => {},
					onFullscreenToggle: () => {},
					onClose: () => {},
				}),
			);
			assert.ok(headerWithClinicHtml.includes(">Клиника Аврора</h1>"));
			assert.ok(headerWithClinicHtml.includes("Презентация улыбки"));
			assert.ok(headerWithClinicHtml.includes("Петров И.И."));
		} finally {
			emptyRunner.unmount();
			Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: prevBC });
			if (prevSessionStorage) Object.defineProperty(globalThis, "sessionStorage", prevSessionStorage);
			else Reflect.deleteProperty(globalThis, "sessionStorage");
			if (prevMatchMedia) Object.defineProperty(globalThis, "matchMedia", prevMatchMedia);
			else Reflect.deleteProperty(globalThis, "matchMedia");
		}
	});

	it("4. Layer-0 clinicBranches & whitelabel theme color defaults use WCAG AA #0f766e (>= 4.5:1 with #ffffff)", () => {
		const accentSetting = clinicBranchesSettings.find((s) => s.key === "clinic.brand.portal_accent_hex");
		assert.ok(accentSetting, "clinic.brand.portal_accent_hex must exist");
		assert.equal(accentSetting.defaultValue, "#0f766e");
		assert.ok(computeWcagContrastRatio("#ffffff", String(accentSetting.defaultValue)) >= 4.5);
		assert.ok(computeWcagContrastRatio("#ffffff", "#0d9488") < 4.5, "Legacy #0d9488 fails WCAG AA with white");

		const invalidHex = accentSetting.schema.safeParse("not-a-color");
		assert.equal(invalidHex.success, false);
		const errMsg = invalidHex.success ? "" : invalidHex.error.issues[0]?.message ?? "";
		assert.ok(errMsg.includes("#0f766e"), `Expected #0f766e example in validation message, got: ${errMsg}`);
		assert.equal(errMsg.includes("#0d9488"), false);

		assert.equal(DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR, "#0F766E");
		assert.ok(computeWcagContrastRatio("#ffffff", DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR) >= 4.5);

		const upsertParsed = ClinicMobileAppUpsertInputSchema.parse({
			appName: "Клиника Тест",
			shortName: "Тест",
		});
		assert.equal(upsertParsed.themeColor, "#0F766E");

		const configParsed = ClinicMobileAppConfigSchema.parse({
			organizationId: "01950000-0000-7000-8000-000000000162",
			clinicSlug: "clinic-test",
			appName: "Клиника Тест",
			shortName: "Тест",
		});
		assert.equal(configParsed.themeColor, "#0F766E");
	});
});
