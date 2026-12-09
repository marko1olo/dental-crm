import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicLocaleProvider } from "../../../i18n/ClinicLocaleContext";
import { createI18nStore, defaultClinicI18nStore } from "../../../i18n/i18nStore";
import { DocumentsA4Preview } from "../../documents/studio/DocumentsA4Preview";
import { DocumentsStudioHeader } from "../../documents/studio/DocumentsStudioHeader";
import { DocumentsA4PrintPreview } from "../../../documentsView/DocumentsA4PrintPreview";
import { DenteEstimatePrintPreview } from "../DenteEstimatePrintPreview";
import { buildTreatmentPlanPrintHtml } from "../DentePrintEngine";

const SAMPLE_STAGES = [
	{
		stageNumber: 1,
		stageTitle: "Терапевтическая санация",
		stageTiming: "1–2 визит",
		stageTotalKopecks: 1_250_000,
		services: [
			{
				index: "1.1",
				toothOrArea: "16",
				name: "Лечение глубокого кариеса",
				timing: "1 визит",
				quantity: 1,
				priceKopecks: 1_250_000,
			},
		],
	},
] as const;

const SAMPLE_PATIENT = {
	fullName: "Аль-Мансур Тарик",
	birthDate: "14.05.1989",
	passport: "P889911",
	address: "Dubai Marina, Tower 4",
	phone: "+971 50 555 0199",
};

const SAMPLE_CLINIC = {
	name: "Клиника DENTE",
	inn: "7701234567",
	license: "Л041-01137-77/005511",
	address: "г. Москва, ул. Сретенка, д. 12",
	phone: "+7 (495) 123-45-67",
};

test("DentePatientLocaleQuickSwitcher keeps staffUiLocale intact while switching A4 estimate preview to AR RTL and EN LTR", async () => {
	const store = createI18nStore({
		staffUiLocale: "ru-RU",
		patientPreferredLocale: "ru-RU",
		currencyCode: "RUB",
		patientCurrencyCode: "AED",
		dateFormatStyle: "dmy_dot",
		timeFormatStyle: "24h",
		clinicTimeZone: "Asia/Dubai",
	});
	await store.preloadNamespace("ru-RU", "print");
	await store.preloadNamespace("en-US", "print");
	await store.preloadNamespace("ar-AE", "print");

	// Switch ONLY patientPreferredLocale -> ar-AE
	await store.setPatientPreferredLocale("ar-AE", { syncFormatDefaults: false });
	assert.equal(store.getSnapshot().staffUiLocale, "ru-RU");
	assert.equal(store.getSnapshot().patientPreferredLocale, "ar-AE");
	assert.equal(store.getSnapshot().patientDirection, "rtl");

	const arHtml = renderToStaticMarkup(
		React.createElement(
			ClinicLocaleProvider,
			{ store },
			React.createElement(DenteEstimatePrintPreview, {
				clinicName: SAMPLE_CLINIC.name,
				clinicAddress: SAMPLE_CLINIC.address,
				clinicPhone: SAMPLE_CLINIC.phone,
				clinicInn: SAMPLE_CLINIC.inn,
				clinicLicense: SAMPLE_CLINIC.license,
				patientName: SAMPLE_PATIENT.fullName,
				patientCardNumber: "D-2048",
				patientBirthDate: SAMPLE_PATIENT.birthDate,
				patientPhone: SAMPLE_PATIENT.phone,
				doctorName: "Соколова А. В.",
				planDate: "08.12.2026",
				diagnosisSummary: "К02.1 Кариес дентина 16",
				stages: SAMPLE_STAGES,
				totalWithoutDiscountKopecks: 1_250_000,
				totalWithDiscountKopecks: 1_250_000,
				currencyCode: "AED",
			}),
		),
	);

	// Clinician wrapper stays in Russian while A4 sheet enters RTL Arabic
	assert.ok(arHtml.includes("Печатный предпросмотр сметы"));
	assert.ok(arHtml.includes('data-staff-locale="ru-RU"'));
	assert.ok(arHtml.includes('data-patient-locale="ar-AE"'));
	assert.ok(arHtml.includes('dir="rtl"'));
	assert.ok(arHtml.includes('data-patient-dir="rtl"'));
	assert.ok(arHtml.includes("الخطة والتقدير المالي للعلاج السني الشامل"));
	assert.ok(arHtml.includes("Язык бланка"));
	assert.ok(arHtml.includes("العربية"), "Selected native Arabic label must render in select trigger");
	assert.equal(/(?:043\/у|804н|54-ФЗ|\bUUID\b|\bAPI\b|1\s*клик)/i.test(arHtml), false);

	// Switch patientPreferredLocale -> en-US (staffUiLocale remains ru-RU)
	await store.setPatientPreferredLocale("en-US", { syncFormatDefaults: false });
	const enHtml = renderToStaticMarkup(
		React.createElement(
			ClinicLocaleProvider,
			{ store },
			React.createElement(DenteEstimatePrintPreview, {
				clinicName: SAMPLE_CLINIC.name,
				patientName: SAMPLE_PATIENT.fullName,
				doctorName: "Sokolova A.V.",
				planDate: "08.12.2026",
				stages: SAMPLE_STAGES,
				totalWithoutDiscountKopecks: 1_250_000,
				totalWithDiscountKopecks: 1_250_000,
				currencyCode: "AED",
			}),
		),
	);
	assert.ok(enHtml.includes('dir="ltr"'));
	assert.ok(enHtml.includes('data-staff-locale="ru-RU"'));
	assert.ok(enHtml.includes('data-patient-locale="en-US"'));
	assert.ok(enHtml.includes("Comprehensive Dental Treatment Estimate"));
	assert.ok(enHtml.includes("Печатный предпросмотр сметы"));
});

test("DocumentsStudioHeader, DocumentsA4Preview, and DocumentsA4PrintPreview embed quick patient locale switcher and RTL sheet", async () => {
	const store = createI18nStore({
		staffUiLocale: "ru-RU",
		patientPreferredLocale: "ar-AE",
	});
	await store.preloadNamespace("ru-RU", "print");
	await store.preloadNamespace("ar-AE", "print");

	const studioHtml = renderToStaticMarkup(
		React.createElement(
			ClinicLocaleProvider,
			{ store },
			React.createElement(
				"div",
				null,
				React.createElement(DocumentsStudioHeader, {
					patientFullName: SAMPLE_PATIENT.fullName,
					onDownloadTxt: () => {},
					onSendMessenger: () => {},
					onClose: () => {},
					activePackage: "informed_consent",
				}),
				React.createElement(DocumentsA4Preview, {
					clinic: SAMPLE_CLINIC,
					patient: SAMPLE_PATIENT,
					effectiveDoctorName: "Соколова А. В.",
					currentDate: "08.12.2026",
					totalDisplayAmountKopecks: 1_250_000,
					renderedDocumentText: "План лечения согласован с пациентом.",
					effectiveHasSigned: false,
				}),
				React.createElement(DocumentsA4PrintPreview, {
					isEditingInFocus: true,
					patient: { fullName: SAMPLE_PATIENT.fullName },
					doctorName: "Соколова А. В.",
					clinicName: SAMPLE_CLINIC.name,
					selectedDocumentKind: "treatment_plan",
				}),
			),
		),
	);

	assert.ok(studioHtml.includes("studio-header-patient-locale-select"));
	assert.ok(studioHtml.includes("studio-preview-patient-locale-select"));
	assert.ok(studioHtml.includes("focus-preview-patient-locale-select"));
	assert.ok(studioHtml.includes("العربية"));
	assert.ok(studioHtml.includes('data-testid="dente-a4-paper-sheet"'));
	assert.ok(studioHtml.includes('data-testid="documents-focus-a4-summary"'));
	assert.ok(studioHtml.includes("Согласия и договоры"));
	assert.ok(studioHtml.includes("المريض"));
	assert.ok(studioHtml.includes("الإجمالي"));
});

test("buildTreatmentPlanPrintHtml renders localized RTL HTML when patientPreferredLocale is ar-AE and restores RU cleanly", async () => {
	await defaultClinicI18nStore.preloadNamespace("ru-RU", "print");
	await defaultClinicI18nStore.preloadNamespace("ar-AE", "print");
	const prevLocale = defaultClinicI18nStore.getSnapshot().patientPreferredLocale;

	try {
		await defaultClinicI18nStore.setPatientPreferredLocale("ar-AE", {
			syncFormatDefaults: false,
		});
		const arPrintHtml = buildTreatmentPlanPrintHtml({
			clinicName: SAMPLE_CLINIC.name,
			patientName: SAMPLE_PATIENT.fullName,
			doctorName: "Соколова А. В.",
			stages: SAMPLE_STAGES,
			totalWithoutDiscountKopecks: 1_250_000,
			totalWithDiscountKopecks: 1_250_000,
			isDraft: true,
			currencyCode: "AED",
		});

		assert.ok(arPrintHtml.includes('<html lang="ar" dir="rtl"'));
		assert.ok(arPrintHtml.includes("الخطة والتقدير المالي للعلاج السني الشامل"));
		assert.ok(arPrintHtml.includes("مسودة"));
		assert.ok(arPrintHtml.includes("direction: ltr"));
	} finally {
		await defaultClinicI18nStore.setPatientPreferredLocale(prevLocale, {
			syncFormatDefaults: false,
		});
	}
});
