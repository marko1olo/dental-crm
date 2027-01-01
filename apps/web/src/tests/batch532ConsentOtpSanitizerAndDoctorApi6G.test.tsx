/**
 * batch532ConsentOtpSanitizerAndDoctorApi6G.test.tsx
 *
 * Regression 6G suite for Batch532:
 * 1. Remote consent signing always routes through `sms_otp` and preserves drawn `signatureSvg` into `pepCode` submission.
 * 2. `portalApi` removes broken `signPortalConsentInCabinetApi` (no `portal_pep` without `pepCode`) and forwards `signatureSvg` via `signPortalConsentViaOtpApi`.
 * 3. `ConsentSigningSheet` renders honest SMS-code confirmation copy and attached-signature hint with zero disabled buttons.
 * 4. `sanitizeClinicalAiOutput` (source import from `packages/shared/src/ai/clinicalTriageEngine.ts`) strips `257/у` and `ФФД 1.2` with Unicode word boundaries.
 * 5. `doctorWorkbenchApi` removes dead `fetchDoctorShiftAppointments` compat wrapper; `fetchDoctorShiftAppointmentsPage` preserves pagination flags.
 * 6. Warranty `verificationUrl` uses relative `/portal/warranty?...` with `encodeURIComponent` (zero `dente-clinic.ru`).
 * 7. `SupplyEdoDocumentsSection` uses `DenteHiddenFileInput` preserving `edo-upd-file-input`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sanitizeClinicalAiOutput } from "../../../../packages/shared/src/ai/clinicalTriageEngine.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions.js";
import * as portalApi from "../services/portalApi.js";
import * as doctorWorkbenchApi from "../services/doctorWorkbenchApi.js";
import { useCabinetConsentSigning } from "../components/portal/patientCabinet/modal/hooks/useCabinetConsentSigning.js";
import { ConsentSigningSheet } from "../components/portal/patientCabinet/sheets/ConsentSigningSheet.js";
import { PATIENT_CABINET_PRESET_ELENA } from "../components/portal/patientCabinet/patientCabinetPresetData.js";
import {
	ALEXEY_WARRANTIES,
	fetchPatientWarranties,
} from "../components/portal/patientCabinet/presets/alexeyWarranties.js";
import type {
	PatientPersonalCabinetData,
	PatientStatutoryConsent,
} from "../components/portal/patientCabinet/patientCabinetEngine.js";
import { SupplyEdoDocumentsSection } from "../components/inventory/supplyTab/SupplyEdoDocumentsSection.js";

const originalFetch = globalThis.fetch;
const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M2 20 L80 18"/></svg>';

function makeConsent(signatureSvg?: string): PatientStatutoryConsent {
	return {
		id: "ids_treatment",
		code: "ИДС-ТЕР-01",
		titleRu: "Информированное согласие на лечение",
		categoryRu: "Терапия",
		statutoryBasis: "323-ФЗ",
		status: "pending_signature",
		summaryTextRu: "Осмотр и терапевтическое лечение.",
		fullTextContent: "Текст согласия.",
		...(signatureSvg
			? {
					signatureAudit: {
						verificationMethod: "touch_screen",
						phone: "+7 (999) 123-45-67",
						integrityHash: "",
						timestamp: 0,
						signedAtIso: "",
						legalBasis: "63-ФЗ ПЭП",
						signatureSvg,
					},
				}
			: {}),
	};
}

function makeCabinetData(consent: PatientStatutoryConsent): PatientPersonalCabinetData {
	return {
		organizationId: "org-b532",
		patientId: "pat-b532",
		fullName: "Тестов Пациент Сергеевич",
		phone: "+7 (999) 123-45-67",
		loyaltyBonusBalance: 0,
		invoices: [],
		appointments: [],
		treatmentPlans: [],
		warranties: [],
		consents: [consent],
	};
}

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("Batch532 — Consent OTP+SVG, AI Sanitizer, Doctor API, Warranty URLs & File Input (6G)", () => {
	it("1. useCabinetConsentSigning redirects remote cabinet_pep signing to sms_otp and preserves drawn signatureSvg through failed & successful OTP", async () => {
		assert.equal(
			"signPortalConsentInCabinetApi" in portalApi,
			false,
			"Broken portal_pep-without-pepCode API helper must be removed",
		);

		const recordedRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
		let failNextSign = true;

		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
			recordedRequests.push({ url, body });

			if (url.includes("/api/portal/auth/send-otp")) {
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/api/portal/consents/ids_treatment/sign")) {
				if (failNextSign) {
					return new Response(JSON.stringify({ message: "Неверный код из SMS." }), {
						status: 400,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
		};

		const initialConsent = makeConsent(SAMPLE_SVG);
		const signedEvents: PatientStatutoryConsent[] = [];

		const runner = createHookRunner((props: { consent: PatientStatutoryConsent }) => {
			const [cabinetData, setCabinetData] = useState<PatientPersonalCabinetData>(() =>
				makeCabinetData(props.consent),
			);
			const signing = useCabinetConsentSigning(
				cabinetData,
				setCabinetData,
				props.consent,
				"cabinet_pep",
				(c) => signedEvents.push(c),
				"portal-token-b532",
			);
			return { cabinetData, signing };
		});

		try {
			runner.render({ consent: initialConsent });
			assert.equal(runner.getResult().signing.consentSignMode, "cabinet_pep");
			assert.equal(runner.getResult().signing.pendingSignatureSvg, SAMPLE_SVG);

			// Clicking "Получить SMS-код и подписать" MUST switch to sms_otp, send OTP, NEVER call /sign without pepCode, and keep SVG!
			await runner.getResult().signing.handleSignConsentInCabinet();
			runner.rerender();
			await runner.flushAll();

			assert.equal(runner.getResult().signing.consentSignMode, "sms_otp");
			assert.equal(runner.getResult().signing.pendingSignatureSvg, SAMPLE_SVG);
			assert.ok(runner.getResult().signing.otpError?.includes("Подпись сохранена"));
			assert.equal(
				recordedRequests.some((r) => r.url.includes("/sign")),
				false,
				"Remote portal must NEVER POST /sign without pepCode",
			);
			assert.equal(
				recordedRequests.some((r) => r.url.includes("/auth/send-otp")),
				true,
				"Switching to sms_otp must trigger SMS OTP dispatch",
			);

			// Enter 6 digits and fail once -> SVG MUST stay preserved for retry
			for (const [idx, digit] of ["1", "2", "3", "4", "5", "6"].entries()) {
				runner.getResult().signing.handleOtpDigitChange(idx, digit);
			}
			runner.rerender();
			await runner.getResult().signing.handleConfirmConsentOtp();
			runner.rerender();

			const failedSignReq = recordedRequests.find((r) => r.url.includes("/sign"));
			assert.ok(failedSignReq);
			assert.equal(failedSignReq.body.signatureMethod, "sms_otp");
			assert.equal(failedSignReq.body.pepCode, "123456");
			assert.equal(failedSignReq.body.signatureSvg, SAMPLE_SVG);
			assert.equal(runner.getResult().signing.otpError, "Неверный код из SMS.");
			assert.equal(runner.getResult().signing.pendingSignatureSvg, SAMPLE_SVG);
			assert.equal(signedEvents.length, 0);

			// Retry succeeds -> sends both pepCode AND signatureSvg, persists SVG on signed consent, clears pending SVG
			failNextSign = false;
			await runner.getResult().signing.handleConfirmConsentOtp();
			runner.rerender();

			const signReqs = recordedRequests.filter((r) => r.url.includes("/sign"));
			assert.equal(signReqs.length, 2);
			assert.equal(signReqs[1]?.body.signatureMethod, "sms_otp");
			assert.equal(signReqs[1]?.body.pepCode, "123456");
			assert.equal(signReqs[1]?.body.signatureSvg, SAMPLE_SVG);
			assert.equal(signedEvents.length, 1);
			assert.equal(signedEvents[0]?.signatureAudit?.signatureSvg, SAMPLE_SVG);
			assert.equal(runner.getResult().signing.pendingSignatureSvg, null);
			assert.equal(runner.getResult().signing.signingConsent, null);
		} finally {
			runner.unmount();
		}
	});

	it("2. signPortalConsentViaOtpApi includes signatureSvg only when provided; ConsentSigningSheet copy is honest with zero disabled buttons", async () => {
		const bodies: Array<Record<string, unknown>> = [];
		globalThis.fetch = async (_input, init) => {
			bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
			return new Response(JSON.stringify({ success: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const withSvg = await portalApi.signPortalConsentViaOtpApi("c1", "654321", "tok", SAMPLE_SVG);
		assert.equal(withSvg.success, true);
		assert.equal(bodies[0]?.signatureSvg, SAMPLE_SVG);
		assert.equal(bodies[0]?.pepCode, "654321");

		const withoutSvg = await portalApi.signPortalConsentViaOtpApi("c1", "654321", "tok", "   ");
		assert.equal(withoutSvg.success, true);
		assert.equal("signatureSvg" in (bodies[1] ?? {}), false);

		const cabinetHtml = renderToStaticMarkup(
			React.createElement(ConsentSigningSheet, {
				isOpen: true,
				onClose: () => {},
				consent: makeConsent(SAMPLE_SVG),
				phone: "+7 (999) 123-45-67",
				patientName: "Тестов Пациент",
				consentSignMode: "cabinet_pep",
				onSetConsentSignMode: () => {},
				otpDigits: ["", "", "", "", "", ""],
				onOtpDigitChange: () => {},
				otpError: null,
				otpCountdown: 0,
				onResendOtp: () => {},
				onConfirmOtp: () => {},
				onSignCabinetPep: () => {},
				hasAttachedSignature: true,
			}),
		);
		assert.ok(cabinetHtml.includes("Получить SMS-код и подписать"));
		assert.ok(cabinetHtml.includes("Нарисованная подпись сохранена"));
		assert.equal(hasDisabledButtonAttr(cabinetHtml), false);

		const otpHtml = renderToStaticMarkup(
			React.createElement(ConsentSigningSheet, {
				isOpen: true,
				onClose: () => {},
				consent: makeConsent(),
				phone: "+7 (999) 123-45-67",
				patientName: "Тестов Пациент",
				consentSignMode: "sms_otp",
				onSetConsentSignMode: () => {},
				otpDigits: ["", "", "", "", "", ""],
				onOtpDigitChange: () => {},
				otpError: null,
				otpCountdown: 0,
				onResendOtp: () => {},
				onConfirmOtp: () => {},
				onSignCabinetPep: () => {},
				hasAttachedSignature: true,
			}),
		);
		assert.ok(otpHtml.includes("Ваша подпись сохранена и отправится вместе с кодом из SMS"));
		assert.equal(hasDisabledButtonAttr(otpHtml), false);
	});

	it("3. sanitizeClinicalAiOutput scrubs 257/у and ФФД 1.2 without corrupting neighboring tokens", () => {
		assert.equal(sanitizeClinicalAiOutput("Заполните 257/у."), "Заполните Журнал автоклавирования.");
		assert.equal(sanitizeClinicalAiOutput("форма № 257/у"), "Журнал автоклавирования");
		assert.equal(sanitizeClinicalAiOutput("журнал 257-у готов"), "Журнал автоклавирования готов");
		assert.equal(sanitizeClinicalAiOutput("форма 257/u"), "Журнал автоклавирования");
		assert.equal(sanitizeClinicalAiOutput("1257/у и 257/уп и 257ук"), "1257/у и 257/уп и 257ук");

		assert.equal(sanitizeClinicalAiOutput("Ошибка ФФД 1.2 на кассе"), "Ошибка Кассовый чек на кассе");
		assert.equal(sanitizeClinicalAiOutput("Тег ффд 1,2 и ФФД1.2"), "Тег Кассовый чек и Кассовый чек");
		assert.equal(sanitizeClinicalAiOutput("АФФД 1.2 и ФФД 1.20"), "АФФД 1.2 и ФФД 1.20");
	});

	it("4. doctorWorkbenchApi removes dead fetchDoctorShiftAppointments compat wrapper; warranty URLs stay relative; SupplyEdo uses DenteHiddenFileInput", async () => {
		assert.equal(
			"fetchDoctorShiftAppointments" in doctorWorkbenchApi,
			false,
			"Dead compat export fetchDoctorShiftAppointments must stay removed",
		);
		assert.equal(typeof doctorWorkbenchApi.fetchDoctorShiftAppointmentsPage, "function");

		for (const war of [...PATIENT_CABINET_PRESET_ELENA.warranties, ...ALEXEY_WARRANTIES]) {
			assert.ok(war.verificationUrl.startsWith("/portal/warranty?"), `Expected relative URL, got ${war.verificationUrl}`);
			assert.equal(war.verificationUrl.includes("dente-clinic.ru"), false);
		}

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					certificates: [
						{
							id: "cert-1",
							certificateNumber: "WAR 2026&evil=1",
							warrantyMonths: 24,
							status: "active",
							itemsJson: [],
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		const fetchedWarranties = await fetchPatientWarranties("01940000-0000-7000-8000-000000000011");
		assert.equal(fetchedWarranties.length, 1);
		assert.equal(
			fetchedWarranties[0]?.verificationUrl,
			"/portal/warranty?cert=WAR%202026%26evil%3D1",
		);

		const edoHtml = renderToStaticMarkup(React.createElement(SupplyEdoDocumentsSection, {}));
		assert.ok(edoHtml.includes('data-testid="edo-upd-file-input"'));
		assert.ok(edoHtml.includes('type="file"'));
		assert.ok(edoHtml.includes('accept=".xml,text/xml"'));
	});
});
