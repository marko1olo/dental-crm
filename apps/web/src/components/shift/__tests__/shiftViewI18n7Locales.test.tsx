import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicWorkingHoursBlock } from "../../../components/settings/clinic/scheduleModules/ClinicWorkingHoursBlock";
import { DoctorShiftControlBar } from "../../../components/shift/DoctorShiftControlBar";
import { DoctorShiftHeroCard } from "../../../components/shift/DoctorShiftHeroCard";
import { DoctorShiftVisitsKpiSection } from "../../../components/shift/DoctorShiftVisitsKpiSection";
import { DoctorShiftCashSection } from "../../../components/shift/DoctorShiftCashSection";
import { PatientCockpit } from "../../../shiftViewModules/PatientCockpit";
import { localizeCabinetName } from "../../../shiftViewModules/shiftViewTypes";
import { ShiftSecondaryAccordion } from "../../../shiftViewModules/ShiftSecondaryAccordion";
import { MobileShiftCockpit } from "../../../components/shift/mobileCockpit/MobileShiftCockpitFacade";
import {
	ClinicLocaleProvider,
	createI18nStore,
	defaultClinicI18nStore,
	loadLocaleDictionary,
	type SupportedUiLocale,
} from "../../../i18n";

const CYRILLIC_RE = /[А-Яа-яЁё]/;
const LOCALES: readonly SupportedUiLocale[] = [
	"ru-RU",
	"en-US",
	"kk-KZ",
	"uz-Latn-UZ",
	"de-DE",
	"es-ES",
	"ar-AE",
];

function stripNonTextHtml(html: string): string {
	return html
		.replace(/<svg[\s\S]*?<\/svg>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

async function createLoadedStore(locale: SupportedUiLocale) {
	const [ruDict, targetDict] = await Promise.all([
		loadLocaleDictionary("ru-RU"),
		loadLocaleDictionary(locale),
	]);
	const countryByLocale: Record<SupportedUiLocale, "RU" | "US" | "KZ" | "UZ" | "DE" | "ES" | "AE"> = {
		"ru-RU": "RU",
		"en-US": "US",
		"kk-KZ": "KZ",
		"uz-Latn-UZ": "UZ",
		"de-DE": "DE",
		"es-ES": "ES",
		"ar-AE": "AE",
	};
	const currencyByLocale: Record<SupportedUiLocale, "RUB" | "USD" | "KZT" | "UZS" | "EUR" | "AED"> = {
		"ru-RU": "RUB",
		"en-US": "USD",
		"kk-KZ": "KZT",
		"uz-Latn-UZ": "UZS",
		"de-DE": "EUR",
		"es-ES": "EUR",
		"ar-AE": "AED",
	};
	return createI18nStore({
		staffUiLocale: locale,
		clinicDefaultLocale: locale,
		patientPreferredLocale: locale,
		countryCode: countryByLocale[locale],
		currencyCode: currencyByLocale[locale],
		initialDictionaries: {
			"ru-RU": ruDict,
			[locale]: targetDict,
		},
	});
}

describe("ShiftView 7-locale i18n, RTL BiDi & ClinicWorkingHoursBlock 24h", () => {
	it("1. Renders desktop + mobile ShiftView surfaces cleanly across all 7 locales with 0 Cyrillic leaks and LTR time ranges in RTL", async () => {
		const expectedTokens: Record<SupportedUiLocale, readonly string[]> = {
			"ru-RU": ["Пациенты за смену", "Сводка приёмов за день", "Касса смены и инкассация", "Смена врача"],
			"en-US": ["Shift patients", "Today&#x27;s visits", "Shift cashbox &amp; cash drop", "Doctor shift"],
			"kk-KZ": ["Ауысым пациенттері", "Күндік қабылдау жиынтығы", "Ауысым кассасы және инкассация", "Дәрігер ауысымы"],
			"uz-Latn-UZ": ["Smena bemorlari", "Kunlik qabullar xulosasi", "Smena kassasi va inkassatsiya", "Shifokor smenasi"],
			"de-DE": ["Schichtpatienten", "Heutige Termine", "Schichtkasse und Abschöpfung", "Behandlerschicht"],
			"es-ES": ["Pacientes del turno", "Resumen de citas de hoy", "Caja del turno y retirada", "Turno doctor"],
			"ar-AE": ["مرضى المناوبة", "ملخص زيارات اليوم", "صندوق المناوبة وتوريد النقد", "مناوبة الطبيب"],
		};

		const sampleAppt = {
			id: "apt-1",
			patientId: "pat-1",
			startsAt: "2026-12-27T09:00:00Z",
			endsAt: "2026-12-27T09:35:00Z",
			status: "in_chair",
			reason: "Checkup",
		};
		const patientsById = new Map([["pat-1", { id: "pat-1", fullName: "Alex Rivera", phone: "+971501234567" }]]);
		const staffById = new Map([["doc-1", { id: "doc-1", fullName: "Dr. Sam" }]]);

		try {
			for (const locale of LOCALES) {
				const store = await createLoadedStore(locale);
				const dir = store.getSnapshot().direction;
				const html = renderToStaticMarkup(
					<div dir={dir} data-locale={locale}>
						<ClinicLocaleProvider store={store} syncDocumentDir={false}>
							<DoctorShiftControlBar
								isShiftOpen={true}
								onToggleShift={() => {}}
								onOpenPayrollModal={() => {}}
								doctorName="Dr. Sam"
								cabinetName="Room 1"
								chairStatus="in_treatment"
								onChangeChairStatus={() => {}}
								shiftStats={{
									totalAppointments: 3,
									completedCount: 1,
									inProgressCount: 1,
									totalRevenueRub: 12000,
									doctorCommissionPct: 30,
									estimatedDoctorPayoutRub: 3600,
									hasActiveOvertime: false,
									shiftDurationSeconds: 1800,
								}}
							/>
							<DoctorShiftHeroCard
								isShiftOpen={false}
								isActuallyInChair={false}
								currentPatient={{ id: "pat-1", fullName: "Alex Rivera", phone: "+79162345678" }}
								currentPatientHasCallablePhone={true}
								currentPatientCallablePhone="+79162345678"
								currentAppointmentReason="Checkup"
								nextAppointment={{ startsAt: "2026-12-27T09:00:00Z", reason: "Checkup" }}
								nextAppointmentPatient={{ id: "pat-1", fullName: "Alex Rivera", phone: "+79162345678" }}
								todayAppointmentsCount={1}
								formatClockTime={() => "09:00"}
								onOpenVisit={() => {}}
								onOpenImaging={() => {}}
								onStartNextAppointment={() => {}}
								onOpenSchedule={() => {}}
							/>
							<PatientCockpit
								activePatient={{
									id: "pat-1",
									fullName: "Alex Rivera",
									birthDate: "1990-05-10",
									phone: "+79162345678",
									notes: "Note",
								}}
								activePatientInsight={{
									patientId: "pat-1",
									riskLevel: "watch",
									nextBestAction: "Follow up",
									balanceDueRub: 500,
									openTasks: 1,
									missingDocumentKinds: ["consent"],
									recallDueAt: "2026-12-30T10:00:00Z",
								}}
								activeCommunicationTasks={[]}
								activeImagingStudies={[]}
								activeUsableDocuments={[]}
							/>
							<DoctorShiftVisitsKpiSection
								todayAppointments={[sampleAppt]}
								inChairAppointments={[sampleAppt]}
								waitingAppointments={[]}
								awaitingPaymentAppointments={[]}
								patientsById={patientsById}
								staffById={staffById}
								currentPatient={{ id: "pat-1", fullName: "Alex Rivera", phone: "+971501234567" }}
								inChairAppointment={sampleAppt}
								canOpenCashier={true}
								onOpenAppointmentEmk={() => {}}
								onOpenCashier={() => {}}
								onOpenQueueBoardModal={() => {}}
								onOpenSchedule={() => {}}
							/>
							<DoctorShiftCashSection
								userRole="administrator"
								totalRevenueRub={12000}
								estimatedDoctorPayoutRub={3600}
								cashSummary={{
									cashRub: 5000,
									cardRub: 4000,
									sbpRub: 3000,
									depositRub: 0,
									totalRevenueRub: 12000,
								}}
							/>
							<ShiftSecondaryAccordion initialExpanded={false} />
							<MobileShiftCockpit
								isShiftOpen={true}
								onToggleShift={() => {}}
								doctorName="Dr. Sam"
								cabinetName="Room 1"
								userRole="doctor"
								totalAppointmentsCount={1}
								completedCount={0}
								inChairCount={1}
								totalRevenueRub={12000}
								estimatedDoctorPayoutRub={3600}
								appointments={[
									{
										id: "apt-1",
										patientId: "pat-1",
										patientName: "Alex Rivera",
										timeStart: "09:00",
										timeEnd: "09:35",
										serviceTitle: "Checkup",
										statusKey: "in_chair",
										statusLabel: "In chair",
										priceRub: 4000,
									},
								]}
							/>
						</ClinicLocaleProvider>
					</div>,
				);

				for (const token of expectedTokens[locale]) {
					assert.ok(html.includes(token), `[${locale}] Expected ShiftView HTML to include "${token}"`);
				}
				assert.equal(html.includes("rtl:rotate-180"), false, `[${locale}] Forbidden Tailwind v4 rtl:rotate-180`);
				assert.equal(html.includes("rtl:-scale-x-100"), false, `[${locale}] Forbidden Tailwind v4 rtl:-scale-x-100`);

				if (locale === "ar-AE") {
					assert.ok(html.includes('dir="rtl"'), "ar-AE wrapper must be RTL");
					assert.ok(html.includes("dente-rtl-mirror-icon"), "RTL arrows must use .dente-rtl-mirror-icon");
					assert.ok(
						/today-schedule-time[^"]*self-start text-start"><bdi dir="ltr">\d{2}:\d{2}–\d{2}:\d{2}<\/bdi>/.test(html) &&
							html.includes("09:00–09:35"),
						"Time range must stay wrapped in bdi dir=ltr and start-aligned inside ar-AE RTL",
					);
					assert.ok(
						html.includes('<bdi dir="ltr">+7 (916) 234-56-78</bdi>'),
						"Phone number in closed shift hero & PatientCockpit must stay wrapped in bdi dir=ltr inside ar-AE RTL",
					);
					assert.ok(html.includes("ملف المريض"), "PatientCockpit eyebrow must be translated in ar-AE");
					assert.ok(html.includes("الملف / السجل"), "PatientCockpitFeatureGrid tiles must be translated in ar-AE");
					assert.equal(
						localizeCabinetName("Кабинет №1", store.t),
						"غرفة رقم 1",
						"Cabinet name must localize cleanly in ar-AE",
					);
					assert.ok(
						html.includes('<bdi dir="ltr">Dr. Sam</bdi>') || html.includes('<bdi dir="ltr">Sam</bdi>'),
						"Doctor name inside RTL prefix must be isolated with bdi dir=ltr",
					);
				}

				if (locale === "en-US" || locale === "uz-Latn-UZ" || locale === "de-DE" || locale === "es-ES" || locale === "ar-AE") {
					const visibleText = stripNonTextHtml(html);
					assert.equal(
						CYRILLIC_RE.test(visibleText),
						false,
						`[${locale}] Raw Cyrillic leaked in ShiftView: ${visibleText.match(/[А-Яа-яЁё][^ ]*/g)?.slice(0, 8)}`,
					);
					assert.equal(html.includes("₽"), false, `[${locale}] Hardcoded ₽ leaked in ShiftView`);
				}
			}
		} finally {
			defaultClinicI18nStore.resetToDefaults();
		}
	});

	it("2. ClinicWorkingHoursBlock uses 24h DenteSelect instead of native type=time and preserves custom HH:mm values", () => {
		const html = renderToStaticMarkup(
			<ClinicWorkingHoursBlock
				start="08:15"
				end="20:45"
				onStartChange={() => {}}
				onEndChange={() => {}}
				onApplyPreset={() => {}}
			/>,
		);
		assert.equal(html.includes('type="time"'), false, "Native type=time must be replaced to prevent AM/PM in EN locales");
		assert.ok(html.includes('data-testid="clinic-working-hours-start"'), "Must expose start DenteSelect");
		assert.ok(html.includes('data-testid="clinic-working-hours-end"'), "Must expose end DenteSelect");
		assert.ok(html.includes("08:15"), "Custom start HH:mm must be preserved");
		assert.ok(html.includes("20:45"), "Custom end HH:mm must be preserved");
	});
});
