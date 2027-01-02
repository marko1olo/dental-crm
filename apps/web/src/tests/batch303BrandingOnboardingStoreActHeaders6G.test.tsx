/**
 * batch303BrandingOnboardingStoreActHeaders6G.test.tsx
 *
 * Batch303 6G behavioral tests (zero source-grep, zero phantom mocks):
 * 1. clinicBranches `clinic.brand.display_name` defaults to `""` and passes Zod validation.
 * 2. onboardingStore defaults/resets clinicName to `""`, never masks server `409 ClinicNameRequired`
 *    with "Кабинет доктора" / "Стоматологический кабинет", trims valid clinicName, and keeps
 *    skipWizard free of phantom clinic names.
 * 3. ClinicBrandingProvider defaults clinicName & clinicLegalName to `""`; PublicBudgetVerificationCard,
 *    PublicBudgetAcceptedCard, and MobileCheckinHeader avoid empty `<h1></h1>`, leading spaces, and empty pills.
 * 4. resolveActRequisites returns `""` instead of "Стоматологическая клиника".
 * 5. useDoctorPayrollTabData + generateDoctorPayslipHtml omit phantom clinic name and double bullet.
 * 6. TelephonyDrawerSomaticAlerts and IncomingCallQuickBookingSection omit `(Cito)` and `"Острая боль!"`.
 * 7. ActClinicHeader (`modern_split`, `classic_centered`, `minimal_clean`) omits dangling `•`, `·`, `/`,
 *    empty labels when requisites are empty, and joins present fields cleanly with ` · `.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getSettingDefinition } from "@dental/shared/settings";
import { calculateDoctorPeriodPayroll } from "@dental/shared/payroll";
import { generateDoctorPayslipHtml } from "../components/payroll/exports/doctorPayslipHtmlExporter";
import { DentePrintEngine } from "../components/print/DentePrintEngine";
import { MobileCheckinHeader } from "../components/portal/selfCheckin/MobileCheckinHeader";
import { TelephonyDrawerSomaticAlerts } from "../components/telephony/drawerModules/activeCallPanel/TelephonyDrawerSomaticAlerts";
import { IncomingCallQuickBookingSection } from "../components/telephony/incomingCallPopupModules/IncomingCallQuickBookingSection";
import { ActClinicHeader } from "../components/treatment-plans/actHeader/ActClinicHeader";
import { resolveActRequisites } from "../components/treatment-plans/completedActPrint/actRequisitesResolver";
import type { CompletedWorksActAndWriteOffData } from "../components/treatment-plans/types";
import { PublicBudgetAcceptedCard } from "../pages/public/budgetSign/PublicBudgetAcceptedCard";
import { PublicBudgetVerificationCard } from "../pages/public/budgetSign/PublicBudgetVerificationCard";
import type { PublicBudgetPayload } from "../pages/public/budgetSign/types";
import {
	ClinicBrandingProvider,
	DEFAULT_CLINIC_BRANDING,
	normalizeClinicBrandingConfig,
} from "../providers/ClinicBrandingProvider";
import { BRAND_COLOR_PALETTES, useDocumentBrandingStore } from "../store/documentBrandingStore";
import { useOnboardingStore } from "../store/onboardingStore";
import { useDoctorPayrollTabData } from "../views/financeView/payrollTabModules/useDoctorPayrollTabData";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const PHANTOM_CLINIC = "Стоматологическая клиника";
const PHANTOM_CABINET = "Стоматологический кабинет";
const PHANTOM_DOCTOR_CABINET = "Кабинет доктора";

function makeBaseAct(): CompletedWorksActAndWriteOffData {
	return {
		actNumber: "АКТ-303",
		actDate: "30.12.2026",
		contractNumber: "ДОГ-303",
		patientId: "PAT-303",
		patientName: "Тестовый Пациент",
		doctorFullName: "Орлова А. В.",
		clinicName: "",
		stageNumber: 1,
		stageTitle: "Терапия",
		completedProcedures: [],
		writtenOffMaterials: [],
		totalServiceRub: 1000,
		totalServiceKopecks: 100_000,
		totalMaterialCostRub: 0,
		totalMaterialCostKopecks: 0,
		marginRub: 1000,
		marginPercent: 100,
		status: "draft",
		createdAtIso: "2026-12-30T10:00:00.000Z",
	};
}

function makeBudget(clinicName: string): PublicBudgetPayload {
	return {
		token: "tok-303",
		status: "sent",
		clinicName,
		requiresVerification: true,
		isVerified: false,
		doctorName: "Орлова А. В.",
		patientFirstName: "Анна",
		items: [],
		beforeAfterPhotos: [],
		timelineVisits: [],
		timelineSummary: { totalVisits: 0, estimatedWeeks: 0, summaryText: "" },
		guarantees: [],
		totalPriceKopecks: 100_000,
		discountKopecks: 0,
		netTotalKopecks: 100_000,
		tiersSummary: [],
		selectedTierId: "optimum",
		branding: { clinicName },
	};
}

describe("Batch303: Shared defaults, OnboardingStore, Branding, Payroll, Telephony & Act headers (6G)", () => {
	const origFetch = globalThis.fetch;
	const origBrandingName = useDocumentBrandingStore.getState().clinicName;

	afterEach(() => {
		globalThis.fetch = origFetch;
		useOnboardingStore.getState().resetWizard();
		useDocumentBrandingStore.setState({ clinicName: origBrandingName });
	});

	it("1. clinic.brand.display_name defaults to empty string and passes Zod schema", () => {
		const def = getSettingDefinition("clinic.brand.display_name");
		assert.ok(def);
		assert.equal(def.defaultValue, "");
		assert.equal(def.schema.safeParse("").success, true);
		assert.equal(def.schema.safeParse("Клиника Восток").success, true);
		assert.equal(def.schema.safeParse("А".repeat(241)).success, false);
	});

	it("2. onboardingStore omits phantom names and surfaces server 409 ClinicNameRequired", async () => {
		useOnboardingStore.getState().resetWizard();
		assert.equal(useOnboardingStore.getState().profile.clinicName, "");

		const capturedBodies: Array<{ url: string; body: string }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const body = typeof init?.body === "string" ? init.body : "";
			capturedBodies.push({ url, body });
			if (url === "/api/pricelist/seed-standard-catalog") {
				return new Response(JSON.stringify({ success: true, data: { createdCount: 0 } }), { status: 200 });
			}
			if (url === "/api/onboarding/complete") {
				const parsed = JSON.parse(body) as { profile?: { clinicName?: string } };
				if (!parsed.profile?.clinicName?.trim()) {
					return new Response(
						JSON.stringify({
							error: "ClinicNameRequired",
							reason: "clinic_name_required",
							message: "Укажите название клиники или кабинета.",
						}),
						{ status: 409, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(JSON.stringify({ success: true }), { status: 200 });
			}
			return new Response(JSON.stringify({ success: true }), { status: 200 });
		}) as typeof fetch;

		const emptyOk = await useOnboardingStore.getState().finishWizard();
		assert.equal(emptyOk, false);
		assert.equal(useOnboardingStore.getState().isCompleted, false);
		assert.equal(useOnboardingStore.getState().profile.clinicName, "");
		assert.ok(useOnboardingStore.getState().submitError?.includes("Укажите название клиники или кабинета."));
		const completeCall = capturedBodies.find((c) => c.url === "/api/onboarding/complete");
		assert.ok(completeCall);
		assert.equal(completeCall.body.includes(PHANTOM_CABINET), false);
		assert.equal(completeCall.body.includes(PHANTOM_DOCTOR_CABINET), false);
		assert.equal((JSON.parse(completeCall.body) as { profile: { clinicName: string } }).profile.clinicName, "");

		// skipWizard must not inject phantom clinicName either
		const skipOk = await useOnboardingStore.getState().skipWizard();
		assert.equal(skipOk, true);
		assert.equal(useOnboardingStore.getState().profile.clinicName, "");

		// Valid trimmed name succeeds cleanly
		useOnboardingStore.getState().updateProfile({ clinicName: "  Клиника Луч  " });
		const namedOk = await useOnboardingStore.getState().finishWizard();
		assert.equal(namedOk, true);
		const namedCall = capturedBodies.filter((c) => c.url === "/api/onboarding/complete").at(-1);
		assert.ok(namedCall);
		assert.equal((JSON.parse(namedCall.body) as { profile: { clinicName: string } }).profile.clinicName, "Клиника Луч");
	});

	it("3. ClinicBrandingProvider defaults to empty strings and consumer headers avoid empty headings or leading spaces", () => {
		assert.equal(DEFAULT_CLINIC_BRANDING.clinicName, "");
		assert.equal(DEFAULT_CLINIC_BRANDING.clinicLegalName, "");
		const normalized = normalizeClinicBrandingConfig({});
		assert.equal(normalized.clinicName, "");
		assert.equal(normalized.clinicLegalName, "");

		const emptyVerifyHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{ mode: "standalone", initialBranding: { clinicName: "" } },
				React.createElement(PublicBudgetVerificationCard, {
					budget: makeBudget(""),
					codeInput: "",
					onCodeInputChange: () => {},
					isVerifying: false,
					verifyError: null,
					onSubmit: () => {},
				}),
			),
		);
		assert.equal(emptyVerifyHtml.includes("<h1"), false);
		assert.equal(emptyVerifyHtml.includes(PHANTOM_CLINIC), false);

		const emptyAcceptedHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{ mode: "standalone", initialBranding: { clinicName: "" } },
				React.createElement(PublicBudgetAcceptedCard, {
					budget: { ...makeBudget(""), status: "accepted" },
					selectedNetTotalKopecks: 100_000,
					onPrint: () => {},
				}),
			),
		);
		assert.ok(emptyAcceptedHtml.includes("Клиника получила ваше подтверждение"));
		assert.equal(emptyAcceptedHtml.includes("> получила ваше"), false);

		const emptyCheckinHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{ mode: "standalone", initialBranding: { clinicName: "", logoUrl: null } },
				React.createElement(MobileCheckinHeader, {
					clinicName: "",
					step: "phone_auth",
					onClose: () => {},
				}),
			),
		);
		assert.equal(emptyCheckinHtml.includes("selfcheckin-clinic-badge"), false);
	});

	it("4. resolveActRequisites returns empty string instead of phantom legal name", () => {
		const reqEmpty = resolveActRequisites(
			{ isOpen: true, actData: makeBaseAct(), onClose: () => {} },
			{ clinicLegalName: "" },
		);
		assert.equal(reqEmpty.legalName, "");
		assert.equal(reqEmpty.legalName.includes(PHANTOM_CLINIC), false);

		const reqNamed = resolveActRequisites(
			{ isOpen: true, actData: makeBaseAct(), clinicLegalName: "  ООО «Восток»  ", onClose: () => {} },
			{},
		);
		assert.equal(reqNamed.legalName, "ООО «Восток»");
	});

	it("5. useDoctorPayrollTabData + generateDoctorPayslipHtml omit phantom clinic name and double separators", () => {
		useDocumentBrandingStore.setState({ clinicName: "" });
		const origPrintHtml = DentePrintEngine.printHtml;
		const capturedHtml: string[] = [];
		DentePrintEngine.printHtml = (html: string) => {
			capturedHtml.push(html);
			return { printed: true, method: "ssr_noop", iframeId: "b303-payslip", cleanup: () => {} };
		};

		const emptyRunner = createHookRunner(() =>
			useDoctorPayrollTabData({
				doctorsList: [{ id: "d1", name: "Орлова А. В.", specialtyId: "therapist" }],
				services: [],
			}),
		);
		const wsRunner = createHookRunner(() =>
			useDoctorPayrollTabData({
				clinicName: "   ",
				doctorsList: [{ id: "d1", name: "Орлова А. В.", specialtyId: "therapist" }],
				services: [],
			}),
		);
		const namedRunner = createHookRunner(() =>
			useDoctorPayrollTabData({
				clinicName: "  Клиника <А>  ",
				doctorsList: [{ id: "d1", name: "Орлова А. В.", specialtyId: "therapist" }],
				services: [],
			}),
		);
		try {
			emptyRunner.render(undefined);
			emptyRunner.getResult().handlePrintPayslip();
			assert.equal(capturedHtml.length, 1);
			const emptyHtml = capturedHtml[0] ?? "";
			assert.equal(emptyHtml.includes(PHANTOM_CLINIC), false);
			assert.equal(emptyHtml.includes("•  •"), false);
			assert.equal(emptyHtml.includes("·  ·"), false);
			assert.ok(emptyHtml.includes("<p>РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД · Ст. 136 ТК РФ</p>"));

			// Whitespace clinicName must fall through to trimmed brandingClinicName
			useDocumentBrandingStore.setState({ clinicName: "  Филиал Юг  " });
			wsRunner.render(undefined);
			wsRunner.getResult().handlePrintPayslip();
			assert.equal(capturedHtml.length, 2);
			assert.ok((capturedHtml[1] ?? "").includes("РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД · Филиал Юг · Ст. 136 ТК РФ"));

			namedRunner.render(undefined);
			namedRunner.getResult().handlePrintPayslip();
			assert.equal(capturedHtml.length, 3);
			const namedHtml = capturedHtml[2] ?? "";
			assert.ok(namedHtml.includes("РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД · Клиника &lt;А&gt; · Ст. 136 ТК РФ"));

			// Also verify direct default-arg behavior of generateDoctorPayslipHtml
			const directHtml = generateDoctorPayslipHtml(
				calculateDoctorPeriodPayroll({
					doctorId: "d1",
					doctorName: "Орлова А. В.",
					specialtyId: "therapist",
					periodStartIso: "2026-12-01",
					periodEndIso: "2026-12-31",
					services: [],
				}),
			);
			assert.equal(directHtml.includes(PHANTOM_CLINIC), false);
			assert.ok(directHtml.includes("<p>РАСЧЕТНЫЙ ЛИСТОК ЗА ПЕРИОД · Ст. 136 ТК РФ</p>"));
		} finally {
			emptyRunner.unmount();
			wsRunner.unmount();
			namedRunner.unmount();
			DentePrintEngine.printHtml = origPrintHtml;
		}
	});

	it("6. TelephonyDrawerSomaticAlerts and IncomingCallQuickBookingSection render calm alerts without (Cito) or 'Острая боль!'", () => {
		const drawerHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerSomaticAlerts, {
				somaticAlerts: [{ id: "p-1", label: "Боль при накусывании", category: "pain", severity: "high", icon: "" }],
				onQuickBookUrgent: () => {},
			}),
		);
		assert.ok(drawerHtml.includes('data-testid="drawer-action-cito"'));
		assert.ok(drawerHtml.includes("Записать вне очереди (острая боль)"));
		assert.equal(drawerHtml.includes("(Cito)"), false);
		assert.equal(drawerHtml.includes("Cito)"), false);
		assert.equal(drawerHtml.includes("Острая боль!"), false);
		assert.equal(drawerHtml.includes("Медицинские предупреждения:"), false);

		const quickHtml = renderToStaticMarkup(
			React.createElement(IncomingCallQuickBookingSection, {
				ctrl: {
					somaticAlerts: [{ id: "p-1", label: "Пульсирующая боль", category: "pain", severity: "high", icon: "" }],
					quickSlots: [
						{
							type: "today_urgent",
							title: "Сегодня 15:30",
							subtitle: "Острая боль",
							time: "15:30",
							badgeClass: "",
							buttonClass: "",
						},
					],
					showQuickBooking: false,
					setShowQuickBooking: () => {},
					handleQuickBook: () => {},
				},
			}),
		);
		assert.ok(quickHtml.includes('data-testid="badge-action-cito-banner"'));
		assert.ok(quickHtml.includes("Острая боль — внеочередной приём"));
		assert.ok(quickHtml.includes("15:30"));
		assert.equal(quickHtml.includes("(Cito)"), false);
		assert.equal(quickHtml.includes("Острая боль!"), false);
	});

	it("7. ActClinicHeader omits dangling bullets/slashes/labels across all 3 styles when requisites are empty", () => {
		const palette = BRAND_COLOR_PALETTES.deep_teal;
		for (const headerStyle of ["modern_split", "classic_centered", "minimal_clean"] as const) {
			const emptyHtml = renderToStaticMarkup(
				React.createElement(ActClinicHeader, {
					headerStyle,
					palette,
					clinicName: "",
					showClinicLogo: true,
					logoUrl: "https://cdn.example.test/logo.png",
					showClinicRequisites: true,
					legalName: "",
					inn: "",
					kpp: "",
					ogrn: "",
					address: "",
					license: "",
					phone: "",
					website: "",
					email: "",
				}),
			);
			assert.equal(emptyHtml.includes("•"), false, `${headerStyle} leaked bullet`);
			assert.equal(emptyHtml.includes("·"), false, `${headerStyle} leaked middle dot`);
			assert.equal(emptyHtml.includes("ИНН:"), false, `${headerStyle} leaked empty ИНН`);
			assert.equal(emptyHtml.includes("КПП:"), false, `${headerStyle} leaked empty КПП`);
			assert.equal(emptyHtml.includes("ОГРН:"), false, `${headerStyle} leaked empty ОГРН`);
			assert.equal(emptyHtml.includes("Лицензия:"), false, `${headerStyle} leaked empty Лицензия`);
			assert.equal(emptyHtml.includes("Адрес:"), false, `${headerStyle} leaked empty Адрес`);
			assert.equal(emptyHtml.includes("Тел:"), false, `${headerStyle} leaked empty Тел`);
			assert.equal(emptyHtml.includes("doc-brand-title"), false, `${headerStyle} leaked empty title div`);
			assert.equal(emptyHtml.includes("doc-clinic-meta"), false, `${headerStyle} leaked empty meta div`);

			const partialHtml = renderToStaticMarkup(
				React.createElement(ActClinicHeader, {
					headerStyle,
					palette,
					clinicName: "Клиника Восток",
					showClinicLogo: false,
					showClinicRequisites: true,
					legalName: "ООО «Восток»",
					inn: "7701234567",
					kpp: "",
					ogrn: "1027700132195",
					address: "г. Москва, ул. Мира, 5",
					license: "",
					phone: "+7 495 111-22-33",
					website: "",
					email: "info@vostok.example",
				}),
			);
			assert.equal(partialHtml.includes("•"), false, `${headerStyle} partial leaked bullet`);
			assert.equal(partialHtml.includes("КПП:"), false, `${headerStyle} partial leaked КПП`);
			assert.equal(partialHtml.includes("Лицензия:"), false, `${headerStyle} partial leaked empty Лицензия`);
			assert.equal(partialHtml.includes("· ·"), false, `${headerStyle} partial leaked double dot`);
			assert.equal(/<(?:div|br)[^>]*>\s*·/.test(partialHtml), false, `${headerStyle} partial leaked leading separator`);
			assert.equal(/·\s*(?:<\/div>|<br\b)/.test(partialHtml), false, `${headerStyle} partial leaked trailing separator`);
			assert.equal(partialHtml.includes("/ "), false, `${headerStyle} partial leaked dangling slash`);
			assert.ok(partialHtml.includes("ИНН: 7701234567"));
			assert.ok(partialHtml.includes("+7 495 111-22-33"));
		}
	});
});
