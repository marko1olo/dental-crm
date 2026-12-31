/**
 * batch351PatientCabinetResidualBrandsAndPcTokens6G.test.tsx
 *
 * Verifies all Batch351 patientCabinet cleanup fixes:
 * 1. Non-demo clinicName fallbacks remove "Стоматологическая клиника" without dangling separators.
 * 2. Stray UI "DENTE" brands removed in DocumentsWarrantiesSection & TreatmentPlanPassportAccordion
 *    while preserving protocol QR prefixes (DENTE:CHECKIN:v1| and DENTE:RX:v1|).
 * 3. All edited cabinetStyles/*.css files (excluding stop-zones) parse cleanly via PostCSS,
 *    contain zero var(--pc-*, #hex|rgba|var(--pc-...)) or var(--*, #hex|rgba) fallbacks,
 *    resolve every referenced custom property across all 11 themes, and pass WCAG 2.1 AA (>= 4.5:1).
 * 4. All edited TSX views render cleanly with zero legacy hex/rgba/ghost-token fallbacks and
 *    keep text-current shrink-0 on semantic badge icons.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateQrCodeSvg } from "@dental/shared";
import type { ThemeMode } from "../lib/themeClasses.js";
import { mapServerPortalMeToCabinetData } from "../components/portal/patientCabinet/patientCabinetMapper.js";
import {
	generateFriendlyBillingWhatsAppMessage,
	groupServicesIntoFriendlyBlocks,
} from "../components/portal/patientCabinet/patientFriendlyBilling.js";
import { resolvePortalPwaClinicName } from "../components/portal/patientCabinet/pwa/usePortalPwaPush.js";
import { IosInstallGuideSheet } from "../components/portal/patientCabinet/pwa/IosInstallGuideSheet.js";
import { PushOptInBanner } from "../components/portal/patientCabinet/pwa/PushOptInBanner.js";
import { DocumentsWarrantiesSection } from "../components/portal/patientCabinet/tabs/documents/DocumentsWarrantiesSection.js";
import { TreatmentPlanPassportAccordion } from "../components/portal/patientCabinet/tabs/treatmentPlan/TreatmentPlanPassportAccordion.js";
import { PatientCabinetTreatmentPlansTab } from "../components/portal/patientCabinet/modal/PatientCabinetTreatmentPlansTab.js";
import { CareMemoSheet } from "../components/portal/patientCabinet/sheets/CareMemoSheet.js";
import { ReceptionQrSheet } from "../components/portal/patientCabinet/sheets/ReceptionQrSheet.js";
import { AppointmentsTab } from "../components/portal/patientCabinet/tabs/AppointmentsTab.js";
import { OverviewNextAppointmentCard } from "../components/portal/patientCabinet/tabs/overview/OverviewNextAppointmentCard.js";
import { FamilyMemberCard } from "../components/portal/patientCabinet/tabs/family/FamilyMemberCard.js";
import { TreatmentPlanTierSelector } from "../components/portal/patientCabinet/tabs/treatmentPlan/TreatmentPlanTierSelector.js";
import { generateCareMemo } from "../components/portal/patientCabinet/patientCareInstructionsEngine.js";
import {
	calculateCabinetSummary,
	generatePatientDentalPassport,
	generatePrescription107PrintHtml,
	generateReceptionCheckinQrPayload,
	type PatientCabinetFamilyMember,
	type PatientPersonalCabinetData,
	type PatientPrescriptionItem,
} from "../components/portal/patientCabinet/patientCabinetEngine.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CABINET_ROOT = path.join(WEB_SRC, "components/portal/patientCabinet");
const CABINET_STYLES = path.join(CABINET_ROOT, "cabinetStyles");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);
const THEME_VARS_CSS = readFileSync(path.join(CABINET_STYLES, "cabinetThemeVariables.css"), "utf8");
const OVERRIDES_CSS = readFileSync(path.join(CABINET_STYLES, "cabinetThemeOverrides.css"), "utf8");
const DARK_THEME_CSS = readFileSync(path.join(CABINET_STYLES, "cabinetDarkTheme.css"), "utf8");

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const EDITED_CSS_FILES: readonly string[] = [
	"cabinetAppointments.css",
	"cabinetBottomSheets.css",
	"cabinetConsentsAndHotline.css",
	"cabinetDarkTheme.css",
	"cabinetHeader.css",
	"cabinetInterventions.css",
	"cabinetInvoices.css",
	"cabinetMobile.css",
	"cabinetNav.css",
	"cabinetPlansHeroFinancials.css",
	"cabinetPlansStagesList.css",
	"cabinetPlansTaxDeduction.css",
	"cabinetReceptionAndNextVisit.css",
	"cabinetTaxWidget.css",
];

const EDITED_CSS_SOURCES: readonly (readonly [string, string])[] = EDITED_CSS_FILES.map((fileName) => [
	fileName,
	readFileSync(path.join(CABINET_STYLES, fileName), "utf8"),
]);

function collectDeclaredCustomProps(cssFiles: readonly string[]): ReadonlySet<string> {
	const declared = new Set<string>(Object.keys(PARSED_TOKENS.rootVars));
	for (const theme of Object.values(PARSED_TOKENS.themeVars)) {
		for (const key of Object.keys(theme)) declared.add(key);
	}
	for (const cssText of cssFiles) {
		const root = postcss.parse(cssText);
		root.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) declared.add(decl.prop);
		});
	}
	return declared;
}

function makeCabinetData(overrides?: Partial<PatientPersonalCabinetData>): PatientPersonalCabinetData {
	return {
		patientId: "pat-351",
		fullName: "Тестова Анна Сергеевна",
		phone: "+7 999 000-35-10",
		cardNumber: "КРТ-351",
		curatingDoctor: "Д-р Орлова М. В.",
		loyaltyBonusBalance: 0,
		loyaltyTierRu: "Базовый",
		cashbackEarnedRub: 0,
		invoices: [
			{
				id: "inv-351",
				invoiceNumber: "СЧ-351",
				issueDateIso: "2026-12-20",
				titleRu: "Осмотр и пломба",
				totalAmountRub: 5000,
				paidAmountRub: 5000,
				remainingAmountRub: 0,
				status: "paid",
				items: [
					{
						id: "it-351",
						code: "A16.07.002",
						titleRu: "Лечение кариеса",
						toothFdi: "16",
						quantity: 1,
						priceRub: 5000,
						totalRub: 5000,
					},
				],
			},
		],
		appointments: [
			{
				id: "apt-351",
				dateIso: "2099-06-15",
				timeRu: "10:30",
				doctorId: "doc-351",
				doctorName: "Д-р Орлова М. В.",
				doctorSpecialtyRu: "Стоматолог-терапевт",
				roomNumber: "Кабинет 2",
				clinicName: "",
				clinicAddressRu: "г. Казань, ул. Баумана, д. 5",
				titleRu: "Контрольный осмотр",
				status: "confirmed",
				preparationInstructionsRu: ["Прийти за 10 минут до приёма"],
			},
		],
		treatmentPlans: [
			{
				id: "plan-351",
				planNumber: "ПЛ-351",
				titleRu: "План санации",
				curatingDoctor: "Д-р Орлова М. В.",
				createdAtIso: "2026-12-20",
				totalCostRub: 20000,
				paidCostRub: 5000,
				remainingDueRub: 15000,
				progressPercent: 25,
				status: "in_progress",
				stages: [
					{
						id: "st-351",
						orderIndex: 1,
						titleRu: "Терапия",
						categoryRu: "Терапия",
						teethFdi: ["16"],
						costRub: 20000,
						status: "in_progress",
						procedures: ["Пломба"],
					},
				],
			},
		],
		warranties: [
			{
				certificateId: "WAR-351",
				issueDateIso: "2026-06-01",
				expirationDateIso: "2029-06-01",
				adjustedWarrantyMonths: 36,
				doctorName: "Д-р Орлова М. В.",
				status: "active",
				nextCheckupDueDateIso: "2027-06-01",
				checkupIntervalMonths: 12,
				checkupScheduleCount: 3,
				items: [
					{
						toothFdi: "16",
						workTitleRu: "Световая пломба",
						materialName: "Композит",
						manufacturer: "Без бренда",
					},
				],
				verificationUrl: "https://example.invalid/warranty/WAR-351",
			},
		],
		consents: [],
		scans: [
			{
				id: "scan-351",
				titleRu: "Прицельный снимок",
				modality: "rvg",
				modalityRu: "Прицельный снимок RVG",
				dateRu: "20.12.2026",
				conclusionRu: "Без патологии",
			},
		],
		threeTierModel: {
			selectedTier: "standard",
			tiers: [
				{
					tierId: "basic",
					titleRu: "Эконом",
					totalCostRub: 15000,
					advantagesRu: ["Базовая реставрация"],
					stages: [],
				},
				{
					tierId: "standard",
					titleRu: "Оптимум",
					totalCostRub: 20000,
					advantagesRu: ["Керамика"],
					stages: [],
				},
				{
					tierId: "premium",
					titleRu: "Премиум",
					totalCostRub: 30000,
					advantagesRu: ["Полная реабилитация"],
					stages: [],
				},
			],
		},
		...overrides,
	};
}

describe("Batch351: patientCabinet residual phantoms, DENTE brands & --pc-* tokens", () => {
	it("1. Removes 'Стоматологическая клиника' phantom from mapper, billing message & PWA components with zero dangling separators", () => {
		const mappedEmpty = mapServerPortalMeToCabinetData({
			patient: { id: "p-empty", fullName: "Тест" },
			appointments: [{ id: "a-empty", startsAt: "2099-01-10T10:00:00.000Z", status: "scheduled" }],
		});
		assert.equal(mappedEmpty.appointments[0]?.clinicName, "");
		assert.equal(mappedEmpty.appointments[0]?.clinicName.includes("Стоматологическая клиника"), false);

		const mappedWhitespace = mapServerPortalMeToCabinetData({
			patient: { id: "p-ws", fullName: "Тест" },
			clinicInfo: { nameRu: "   ", legalName: "  " },
			visits: [{ id: "v-ws", visitDate: "2026-01-10T10:00:00.000Z", status: "completed" }],
		});
		assert.equal(mappedWhitespace.appointments[0]?.clinicName, "");

		const mappedReal = mapServerPortalMeToCabinetData({
			patient: { id: "p-real", fullName: "Тест" },
			clinicInfo: { legalName: "  ООО «Север Дент»  ", nameRu: "Север Дент" },
			appointments: [{ id: "a-real", startsAt: "2099-01-10T10:00:00.000Z", status: "scheduled" }],
		});
		assert.equal(mappedReal.appointments[0]?.clinicName, "ООО «Север Дент»");

		// AppointmentsTab & OverviewNextAppointmentCard with empty clinicName must not emit leading bullets
		const emptyApptHtml = renderToStaticMarkup(
			React.createElement(AppointmentsTab, {
				data: makeCabinetData(),
			}),
		);
		assert.equal(emptyApptHtml.includes("Стоматологическая клиника"), false);
		assert.equal(emptyApptHtml.includes(" • Кабинет 2"), false);
		assert.ok(emptyApptHtml.includes("Кабинет 2"));

		const overviewCardHtml = renderToStaticMarkup(
			React.createElement(OverviewNextAppointmentCard, {
				appt: makeCabinetData().appointments[0]!,
				countdown: "2 дня",
				onOpenSelfCheckin: () => {},
				onOpenReceptionQr: () => {},
			}),
		);
		assert.equal(overviewCardHtml.includes(" • г. Казань"), false);
		assert.ok(overviewCardHtml.includes("г. Казань, ул. Баумана, д. 5"));

		// Friendly billing message: default, empty, whitespace, real clinic
		const breakdown = groupServicesIntoFriendlyBlocks([
			{ id: "s1", titleRu: "Лечение кариеса", priceRub: 4500, quantity: 1 },
		]);
		const defaultMsg = generateFriendlyBillingWhatsAppMessage("Анна", breakdown);
		assert.equal(defaultMsg.includes("Стоматологическая клиника"), false);
		assert.ok(defaultMsg.includes("Детализация вашего счета:\n"));
		assert.equal(defaultMsg.includes("в клинике :"), false);

		const wsMsg = generateFriendlyBillingWhatsAppMessage("Анна", breakdown, "   ");
		assert.ok(wsMsg.includes("Детализация вашего счета:\n"));
		assert.equal(wsMsg.includes("в клинике"), false);

		const namedMsg = generateFriendlyBillingWhatsAppMessage("Анна", breakdown, "  Альфа Дент  ");
		assert.ok(namedMsg.includes("Детализация вашего счета в клинике Альфа Дент:"));

		// PWA helper + IosInstallGuideSheet + PushOptInBanner
		assert.equal(resolvePortalPwaClinicName(null, undefined), "");
		assert.equal(resolvePortalPwaClinicName({ appName: "   " }, "  "), "");
		assert.equal(resolvePortalPwaClinicName(null, "  Клиника Веста  "), "Клиника Веста");
		assert.equal(resolvePortalPwaClinicName({ appName: "Веста Плюс" }, "Клиника Веста"), "Веста Плюс");

		const iosEmptyHtml = renderToStaticMarkup(
			React.createElement(IosInstallGuideSheet, {
				isOpen: true,
				onClose: () => {},
				clinicName: "   ",
				iconUrl: "https://example.invalid/icon.png",
			}),
		);
		assert.equal(iosEmptyHtml.includes("Стоматологическая клиника"), false);
		assert.equal(iosEmptyHtml.includes("«»"), false);
		assert.equal(iosEmptyHtml.includes(" · Быстрый доступ"), false);
		assert.ok(iosEmptyHtml.includes('aria-label="Установка приложения клиники"'));
		assert.ok(iosEmptyHtml.includes('alt="Логотип клиники"'));

		const iosNamedHtml = renderToStaticMarkup(
			React.createElement(IosInstallGuideSheet, {
				isOpen: true,
				onClose: () => {},
				clinicName: "Веста Плюс",
			}),
		);
		assert.ok(iosNamedHtml.includes('aria-label="Установка приложения «Веста Плюс»"'));
		assert.ok(iosNamedHtml.includes("Веста Плюс · Быстрый доступ к визитам и планам лечения"));

		const iosEnv = {
			isIosSafari: true,
			isAndroid: false,
			isStandalone: false,
			pushSupported: false,
			notificationPermission: "default" as const,
		};
		const pushEmptyHtml = renderToStaticMarkup(
			React.createElement(PushOptInBanner, {
				clinicName: "",
				appInfo: null,
				env: iosEnv,
				isSubscribed: false,
				isBusy: false,
				isDismissed: false,
				statusError: null,
				onEnablePush: () => {},
				onDisablePush: () => {},
				onOpenInstallGuide: () => {},
				onDismiss: () => {},
			}),
		);
		assert.equal(pushEmptyHtml.includes("«»"), false);
		assert.equal(pushEmptyHtml.includes("Стоматологическая клиника"), false);
		assert.ok(pushEmptyHtml.includes("Установите приложение клиники на экран"));

		const pushNamedHtml = renderToStaticMarkup(
			React.createElement(PushOptInBanner, {
				clinicName: "Веста Плюс",
				appInfo: null,
				env: iosEnv,
				isSubscribed: false,
				isBusy: false,
				isDismissed: false,
				statusError: null,
				onEnablePush: () => {},
				onDisablePush: () => {},
				onOpenInstallGuide: () => {},
				onDismiss: () => {},
			}),
		);
		assert.ok(pushNamedHtml.includes("Установите приложение «Веста Плюс» на экран"));
	});

	it("2. Removes stray DENTE UI brands while preserving QR protocol prefixes DENTE:CHECKIN:v1| and DENTE:RX:v1|", () => {
		const data = makeCabinetData();
		const warrantiesHtml = renderToStaticMarkup(
			React.createElement(DocumentsWarrantiesSection, {
				warranties: data.warranties,
			}),
		);
		assert.ok(warrantiesHtml.includes("Электронные гарантийные паспорта"));
		assert.equal(warrantiesHtml.includes("DENTE"), false);
		assert.ok(warrantiesHtml.includes("text-current shrink-0"));

		const passport = generatePatientDentalPassport(data);
		const accordionHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanPassportAccordion, {
				dentalPassport: passport,
				isPassportExpanded: true,
				onTogglePassport: () => {},
			}),
		);
		assert.ok(accordionHtml.includes("Зубной паспорт пациента • Гарантии"));
		assert.equal(accordionHtml.includes("DENTE"), false);

		// Protected QR protocol prefixes MUST remain intact
		const checkinQr = generateReceptionCheckinQrPayload(data);
		assert.ok(checkinQr.qrPayload.startsWith("DENTE:CHECKIN:v1|"));
		assert.ok(checkinQr.qrPayload.includes("pid=pat-351"));

		const rx: PatientPrescriptionItem = {
			id: "rx-351",
			medicationName: "Амоксициллин",
			dosageRu: "500 мг",
			instructionRu: "По схеме врача",
			durationRu: "7 дней",
			dateIso: "2026-12-20",
			doctorName: "Д-р Орлова М. В.",
			validityDays: 60,
			status: "active",
		};
		const rxHtml = generatePrescription107PrintHtml(rx, data);
		const expectedRxQr = generateQrCodeSvg(
			`DENTE:RX:v1|id=${rx.id}|card=${data.cardNumber}|sig=63fz`,
			{ size: 90 },
		);
		assert.ok(rxHtml.includes(expectedRxQr), "Prescription QR must preserve DENTE:RX:v1| protocol payload");
	});

	it("3. Edited TSX components emit zero var(--pc-*, #hex|rgba) or ghost --pc-bg-subtle tokens", () => {
		const data = makeCabinetData();
		const summary = calculateCabinetSummary(data);
		const passport = generatePatientDentalPassport(data);
		const careMemo = generateCareMemo({
			patientName: data.fullName,
			toothFdi: "16",
			interventionType: "caries",
			clinicName: "Альфа Дент",
		});
		const member: PatientCabinetFamilyMember = {
			id: "fam-351",
			fullName: "Тестов Иван",
			relationshipRu: "Супруг",
			birthDate: "1990-05-15",
			allowSpendFamilyBalance: true,
			nextAppointmentDateIso: "2099-06-20",
			nextAppointmentTimeRu: "11:00",
			nextAppointmentTitleRu: "Гигиена",
			nextAppointmentDoctor: "Д-р Орлова М. В.",
		};

		const htmlChunks: readonly (readonly [string, string])[] = [
			[
				"PatientCabinetTreatmentPlansTab",
				renderToStaticMarkup(
					React.createElement(PatientCabinetTreatmentPlansTab, {
						data,
						dentalPassport: passport,
						summary,
						onPayStageWithSbp: () => {},
						onBookAppointment: () => {},
						onApproveTreatmentPlan: () => {},
						onShowToast: () => {},
						onOpenClinicalScans: () => {},
						isClinicalScansOpen: true,
						onCloseClinicalScans: () => {},
					}),
				),
			],
			[
				"CareMemoSheet",
				renderToStaticMarkup(
					React.createElement(CareMemoSheet, {
						isOpen: true,
						mode: "print",
						onClose: () => {},
						careMemo,
						onSendWhatsApp: () => {},
						onPrint: () => {},
					}),
				),
			],
			[
				"ReceptionQrSheet",
				renderToStaticMarkup(
					React.createElement(ReceptionQrSheet, {
						isOpen: true,
						onClose: () => {},
						data,
						nextAppointment: data.appointments[0] ?? null,
					}),
				),
			],
			[
				"AppointmentsTab",
				renderToStaticMarkup(
					React.createElement(AppointmentsTab, {
						data,
					}),
				),
			],
			[
				"FamilyMemberCard",
				renderToStaticMarkup(
					React.createElement(FamilyMemberCard, {
						member,
						onToggleBalancePermission: () => {},
					}),
				),
			],
			[
				"TreatmentPlanTierSelector",
				renderToStaticMarkup(
					React.createElement(TreatmentPlanTierSelector, {
						threeTierModel: data.threeTierModel!,
						selectedTier: "standard",
						onSelectTier: () => {},
					}),
				),
			],
		];

		const badVarFallbackRe = /var\(--[^,)]*,\s*(?:#[0-9a-f]{3,8}|rgba?\()/i;
		const badPcFallbackRe = /var\(--pc-[^,)]*,\s*var\(--pc-/i;
		for (const [name, html] of htmlChunks) {
			assert.equal(badVarFallbackRe.test(html), false, `${name} leaked hex/rgba fallback inside var()`);
			assert.equal(badPcFallbackRe.test(html), false, `${name} leaked nested var(--pc-*, var(--pc-*))`);
			assert.equal(html.includes("--pc-bg-subtle"), false, `${name} leaked ghost --pc-bg-subtle`);
		}
		assert.ok(htmlChunks[3][1].includes("text-current shrink-0"), "AppointmentsTab status badge icon must use text-current shrink-0");
		assert.ok(htmlChunks[2][1].includes("text-current shrink-0"), "ReceptionQrSheet icons must use text-current shrink-0");
	});

	it("4. All 14 edited cabinetStyles/*.css files parse via PostCSS, contain zero hex/rgba fallbacks, resolve every var() token, and pass 11-theme WCAG AA", () => {
		const declaredProps = collectDeclaredCustomProps([THEME_VARS_CSS, OVERRIDES_CSS, DARK_THEME_CSS]);

		const hexRgbaFallbackRe = /var\(--[^,)]*,\s*(?:#[0-9a-f]{3,8}|rgba?\()/i;
		const nestedPcFallbackRe = /var\(--pc-[^,)]*,\s*var\(--pc-/i;
		const issues: string[] = [];

		for (const [fileName, cssText] of EDITED_CSS_SOURCES) {
			const root = postcss.parse(cssText, { from: fileName });
			root.walkDecls((decl) => {
				if (hexRgbaFallbackRe.test(decl.value)) {
					issues.push(`${fileName}:${decl.source?.start?.line ?? 0} hex/rgba fallback: ${decl.prop}: ${decl.value}`);
				}
				if (nestedPcFallbackRe.test(decl.value)) {
					issues.push(`${fileName}:${decl.source?.start?.line ?? 0} nested --pc-* fallback: ${decl.prop}: ${decl.value}`);
				}
				for (const match of decl.value.matchAll(/var\(\s*(--[\w-]+)/g)) {
					const token = match[1];
					if (!token) continue;
					if (!token.startsWith("--pc-")) {
						for (const theme of ALL_11_THEMES) {
							if (!resolveToken(PARSED_TOKENS, token, theme)) {
								issues.push(`${fileName}:${decl.source?.start?.line ?? 0} undefined ${token} in ${theme}`);
							}
						}
					} else if (!declaredProps.has(token)) {
						issues.push(`${fileName}:${decl.source?.start?.line ?? 0} undeclared ${token}`);
					}
				}
			});
		}

		assert.deepEqual(issues, [], `cabinetStyles violations: ${issues.join("; ")}`);

		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ink", "--paper"],
					["--muted", "--paper"],
					["--muted", "--paper-soft"],
					["--teal-text", "--paper"],
					["--teal-text", "--paper-soft"],
					["--teal-text", "--teal-soft"],
					["--warn-fg", "--paper"],
					["--warn-fg", "--paper-soft"],
					["--ok-fg", "--ok-bg"],
					["--bad-fg", "--bad-bg"],
					["--info-fg", "--info-bg"],
					["--ink-2", "--paper-soft"],
				],
				["--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `${theme} WCAG failures: ${failures.join("; ")}`);
		}
	});
});
