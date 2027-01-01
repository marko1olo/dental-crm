/**
 * batch51PortalTelephonyBrandsTz.test.tsx
 *
 * Contract, edge-case & mutation-proof tests for Batch 51:
 * 1. Telephony confirmation builders & controllers (useDrawerConfirmationActions, useIncomingCallPopupController):
 *    - Propagate real dashboard.clinicSettings.profile.{timezone,clinicName,address}.
 *    - Shift UTC midnight border differently for Asia/Vladivostok vs Europe/Moscow.
 *    - Emit zero hardcoded "DENTE" brand (DEFAULT_CLINIC_BRAND_NAME === "").
 *    - handleSendWhatsAppConfirmation refuses to open wa.me with fake new Date() when upcomingAppointment is missing.
 * 2. Lab Ready-in-Clinic modal & hook (DentalLabReadyInClinicModal, useLabOrdersModals):
 *    - Zero "DENTE" / "https://dente.ru/book" defaults when clinicName/bookingUrl are unset.
 *    - Uses order.clinicName/clinicPhone/bookingUrl directly without positional args.
 *    - Component SSR falls back to real dashboard.clinicSettings.profile.{clinicName,phone}.
 *    - useLabOrdersModals reads real clinic profile instead of hardcoded "DENTE".
 * 3. patientPortalEngine.generateFnsTaxCertificateData:
 *    - Returns empty clinicName "" when clinic?.name is absent (zero fake ООО «Стоматологическая клиника ДЕНТЕ»).
 * 4. overviewDates.getAppointmentCalendarDates:
 *    - Uses clinicTimezone fallback instead of hardcoded "2026-09-01".
 *    - Rolls date forward when duration crosses midnight (23:30 + 60m -> next day 00:30).
 * 5. BookingConfirmationView / BookingConfirmationDetails / BookingCalendarExport:
 *    - Zero "Дежурный специалист", zero "10:00", zero calendar export buttons when startsAt/endsAt missing/invalid.
 *    - Keeps Maps/WhatsApp links when address/phone are present even without slot timestamps.
 *    - Renders all 3 calendar export actions when startsAt/endsAt form a valid interval.
 * 6. onboardingStore.parseOnboardingScheduleMinutes & finishWizard:
 *    - Strictly rejects malformed/non-positive defaultVisitMinutes (0, -10, 12.5, "abc", "", NaN) before fetch.
 *    - Strictly rejects malformed/negative appointmentBufferMinutes (-1, 2.5, "abc", "", NaN) before fetch.
 *    - Accepts appointmentBufferMinutes = 0 and string "45" without falling back to 5 / 30.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { BookingConfirmationView } from "../components/booking/BookingConfirmationView";
import {
	DentalLabReadyInClinicModal,
	generateReadyInClinicSmsTemplate,
	generateReadyInClinicWhatsAppTemplate,
	resolveReadyInClinicMessage,
} from "../components/lab/DentalLabReadyInClinicModal";
import {
	buildReadyInClinicLabOrderFromProfile,
} from "../components/lab/ordersView/hooks/useLabOrdersModals";
import { getAppointmentCalendarDates } from "../components/portal/patientCabinet/tabs/overview/overviewDates";
import { generateFnsTaxCertificateData } from "../components/portal/patientPortalEngine";
import { buildDrawerAppointmentConfirmationMessage } from "../components/telephony/drawerModules/useDrawerConfirmationActions";
import { DEFAULT_CLINIC_BRAND_NAME } from "../components/telephony/incomingCallPopupModules/incomingCallConstants";
import {
	buildIncomingCallConfirmationMessage,
	useIncomingCallPopupController,
} from "../components/telephony/incomingCallPopupModules/useIncomingCallPopupController";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { isPlainRecord } from "../lib/apiResponseHandler";
import { useAppStore } from "../store/appStore";
import {
	parseOnboardingScheduleMinutes,
	useOnboardingStore,
} from "../store/onboardingStore";
import { useTelephonyStore } from "../store/telephonyStore";

function makeMinimalDashboard(
	profileOverrides: Partial<NonNullable<Dashboard["clinicSettings"]>["profile"]>,
	extras?: {
		patients?: Dashboard["patients"];
		appointments?: Dashboard["appointments"];
		staff?: NonNullable<Dashboard["clinicSettings"]>["staff"];
		todayIso?: string;
	},
): Dashboard {
	const base: Pick<Dashboard, "todayIso" | "patients" | "appointments" | "clinicSettings"> = {
		todayIso: extras?.todayIso ?? "2026-12-31",
		patients: extras?.patients ?? [],
		appointments: extras?.appointments ?? [],
		clinicSettings: {
			profile: {
				organizationId: "org-test-51",
				phone: null,
				updatedAt: "2026-12-31T00:00:00.000Z",
				mode: "small_clinic",
				clinicName: "",
				legalName: null,
				inn: null,
				address: null,
				timezone: "Europe/Moscow",
				defaultVisitMinutes: 30,
				scheduleDefaults: {
					workdayStart: "09:00",
					workdayEnd: "18:00",
					workingDays: [1, 2, 3, 4, 5],
					appointmentBufferMinutes: 10,
				},
				networkEnabled: false,
				egiszEnabled: false,
				...profileOverrides,
			},
			staff: extras?.staff ?? [],
			chairs: [],
			integrationPresets: [],
			workspaceProfiles: [],
			roleAccessPolicies: [],
			modeHints: [],
		},
	};
	return Object.assign(
		{
			summary: {},
			invoices: [],
			payments: [],
			treatmentPlans: [],
			documents: [],
			tasks: [],
			labOrders: [],
			leads: [],
			recalls: [],
			clinicalNotes: [],
			inventory: [],
			notifications: [],
			activeDoctor: null,
			doctors: [],
			chairs: [],
		},
		base,
	) satisfies Partial<Dashboard> as Dashboard;
}

describe("Batch 51: Portal, Telephony, Lab, Booking & Onboarding Brand/Timezone Integrity", () => {
	afterEach(() => {
		useAppStore.setState({ dashboard: null });
		useTelephonyStore.setState({ activeCall: null, isCallDrawerOpen: false });
		useOnboardingStore.getState().resetWizard();
	});

	it("1. useDrawerConfirmationActions builder propagates clinicTimezone, clinicName, address and omits DENTE", () => {
		const utcBorder = "2026-12-31T20:30:00.000Z";
		const vvoDash = makeMinimalDashboard({
			clinicName: "Северный Берег",
			address: "ул. Светланская, 10",
			timezone: "Asia/Vladivostok",
		});
		const mskEmptyDash = makeMinimalDashboard({
			clinicName: "   ",
			address: null,
			timezone: "Europe/Moscow",
		});

		const vvoMsg = buildDrawerAppointmentConfirmationMessage({
			patientName: "Анна",
			doctorName: "Орлова",
			appointmentStartsAt: utcBorder,
			dashboard: vvoDash,
		});
		const mskMsg = buildDrawerAppointmentConfirmationMessage({
			patientName: "Анна",
			doctorName: "Орлова",
			appointmentStartsAt: utcBorder,
			dashboard: mskEmptyDash,
		});

		assert.ok(vvoMsg.includes("1 января"), `Vladivostok expected 1 января, got: ${vvoMsg}`);
		assert.ok(vvoMsg.includes("06:30"), `Vladivostok expected 06:30, got: ${vvoMsg}`);
		assert.ok(vvoMsg.includes("Северный Берег"));
		assert.ok(vvoMsg.includes("ул. Светланская, 10"));

		assert.ok(mskMsg.includes("31 декабря"), `Moscow expected 31 декабря, got: ${mskMsg}`);
		assert.ok(mskMsg.includes("23:30"), `Moscow expected 23:30, got: ${mskMsg}`);
		assert.equal(/DENTE/i.test(mskMsg), false);
		assert.equal(mskMsg.includes("  "), false);
		assert.equal(DEFAULT_CLINIC_BRAND_NAME, "");
	});

	it("2. useIncomingCallPopupController & builder block missing appointment and propagate clinicTimezone/brand", () => {
		const origWindow = globalThis.window;
		const openedUrls: string[] = [];
		const mockWin = {
			location: { hash: "#schedule", search: "" },
			open: (url: string) => {
				openedUrls.push(String(url));
				return null;
			},
			addEventListener: () => {},
			removeEventListener: () => {},
			setTimeout,
			clearTimeout,
		};

		try {
			Reflect.set(globalThis, "window", mockWin);
			const noApptMsg = buildIncomingCallConfirmationMessage({
				callerName: "Мария",
				upcomingAppointment: null,
				dashboard: makeMinimalDashboard({ clinicName: "", timezone: "Asia/Vladivostok" }),
			});
			assert.equal(noApptMsg, null, "Must return null instead of synthesizing new Date() when upcomingAppointment is missing");

			let ctrlNoAppt: ReturnType<typeof useIncomingCallPopupController> | null = null;
			function ProbeNoAppt() {
				ctrlNoAppt = useIncomingCallPopupController(true, false);
				return createElement("span", null, "probe");
			}
			renderToStaticMarkup(
				createElement(
					AppLogicProvider,
					{
						value: {
							dashboard: makeMinimalDashboard({ clinicName: "", timezone: "Asia/Vladivostok" }),
						},
					},
					createElement(ProbeNoAppt),
				),
			);
			assert.ok(ctrlNoAppt);
			ctrlNoAppt.handleSendWhatsAppConfirmation();
			assert.equal(openedUrls.length, 0, "Must NOT open wa.me with fake current time when no upcoming appointment exists");

			const vvoDash = makeMinimalDashboard({
				clinicName: "",
				address: "пр-т Океанский, 5",
				timezone: "Asia/Vladivostok",
			});
			const mskDash = makeMinimalDashboard({
				clinicName: "Поликлиника Центр",
				address: "ул. Арбат, 1",
				timezone: "Europe/Moscow",
			});
			const utcBorder = "2026-12-31T20:30:00.000Z";
			const vvoMsg = buildIncomingCallConfirmationMessage({
				callerName: "Мария Восток",
				upcomingAppointment: { doctorName: "Петрова Ольга", startsAt: utcBorder },
				dashboard: vvoDash,
			});
			const mskMsg = buildIncomingCallConfirmationMessage({
				callerName: "Мария Центр",
				upcomingAppointment: { doctorName: "Петрова Ольга", startsAt: utcBorder },
				dashboard: mskDash,
			});
			assert.ok(vvoMsg);
			assert.ok(mskMsg);
			assert.ok(vvoMsg.includes("1 января"), `Expected Vladivostok rollover date, got: ${vvoMsg}`);
			assert.ok(vvoMsg.includes("06:30"), `Expected Vladivostok rollover time, got: ${vvoMsg}`);
			assert.ok(vvoMsg.includes("пр-т Океанский, 5"));
			assert.equal(/DENTE/i.test(vvoMsg), false);
			assert.ok(mskMsg.includes("31 декабря"), `Expected Moscow date, got: ${mskMsg}`);
			assert.ok(mskMsg.includes("23:30"), `Expected Moscow time, got: ${mskMsg}`);
			assert.ok(mskMsg.includes("Поликлиника Центр"));
		} finally {
			Reflect.set(globalThis, "window", origWindow);
		}
	});

	it("3. DentalLabReadyInClinicModal and useLabOrdersModals use real clinic profile without DENTE/dente.ru defaults", () => {
		const order = {
			orderNumber: "ЗТЛ-51",
			patientName: "Сидоров Иван",
			toothFdi: "24",
		};
		assert.equal(/DENTE/i.test(generateReadyInClinicSmsTemplate(order)), false);
		const emptyWa = generateReadyInClinicWhatsAppTemplate(order);
		assert.equal(/DENTE/i.test(emptyWa), false);
		assert.equal(emptyWa.includes("dente.ru"), false);

		// Pure resolver: empty storeProfile -> zero DENTE / dente.ru; populated storeProfile -> pulls real values
		const emptyResolvedWa = resolveReadyInClinicMessage(order, "whatsapp", null);
		assert.equal(/DENTE/i.test(emptyResolvedWa), false);
		assert.equal(emptyResolvedWa.includes("dente.ru"), false);
		const storeResolvedWa = resolveReadyInClinicMessage(order, "whatsapp", {
			clinicName: "Амурская Стоматология",
			phone: "+7 (423) 900-11-22",
		});
		assert.ok(storeResolvedWa.includes("Амурская Стоматология"));
		assert.ok(storeResolvedWa.includes("+7 (423) 900-11-22"));
		assert.equal(storeResolvedWa.includes("dente.ru"), false);

		// Explicit order fields override storeProfile
		const overrideResolvedSms = resolveReadyInClinicMessage(
			{ ...order, clinicName: "Филиал Юг", clinicPhone: "+7 (861) 111-22-33" },
			"sms",
			{ clinicName: "Амурская Стоматология", phone: "+7 (423) 900-11-22" },
		);
		assert.ok(overrideResolvedSms.includes("Филиал Юг"));
		assert.ok(overrideResolvedSms.includes("+7 (861) 111-22-33"));
		assert.equal(overrideResolvedSms.includes("Амурская Стоматология"), false);

		// SSR with empty order -> zero DENTE / dente.ru in visible text
		const emptyHtml = renderToStaticMarkup(
			createElement(DentalLabReadyInClinicModal, {
				isOpen: true,
				onClose: () => {},
				order,
			}),
		);
		const emptyVisibleText = emptyHtml.replace(/<[^>]+>/g, " ");
		assert.equal(/DENTE/i.test(emptyVisibleText), false, `Visible text leaked DENTE: ${emptyVisibleText}`);
		assert.equal(emptyHtml.includes("dente.ru"), false);

		// SSR with order fields -> renders real clinic name & phone
		const orderHtml = renderToStaticMarkup(
			createElement(DentalLabReadyInClinicModal, {
				isOpen: true,
				onClose: () => {},
				order: { ...order, clinicName: "Амурская Стоматология", clinicPhone: "+7 (423) 900-11-22" },
			}),
		);
		assert.ok(orderHtml.includes("Амурская Стоматология"));
		assert.ok(orderHtml.includes("+7 (423) 900-11-22"));
		assert.equal(orderHtml.includes("dente.ru"), false);

		// buildReadyInClinicLabOrderFromProfile never injects hardcoded "DENTE"
		const builtEmpty = buildReadyInClinicLabOrderFromProfile(
			{ id: "lab-51", orderNumber: "ЗТЛ-51", patientName: "Сидоров Иван" },
			null,
		);
		assert.equal(builtEmpty.clinicName, undefined);
		assert.equal(builtEmpty.clinicPhone, undefined);
		const builtWithProfile = buildReadyInClinicLabOrderFromProfile(
			{ id: "lab-51", orderNumber: "ЗТЛ-51", patientName: "Сидоров Иван" },
			{ clinicName: "  Амурская Стоматология  ", phone: "  +7 (423) 900-11-22  " },
		);
		assert.equal(builtWithProfile.clinicName, "Амурская Стоматология");
		assert.equal(builtWithProfile.clinicPhone, "+7 (423) 900-11-22");
	});

	it("4. patientPortalEngine.generateFnsTaxCertificateData omits fake ООО «Стоматологическая клиника ДЕНТЕ»", () => {
		const profile = {
			patientId: "pat-51",
			fullName: "Иванова Анна",
			phone: "+79001112233",
			email: "anna@example.test",
			birthDate: "1992-03-04",
			cardNumber: "K-51",
			curatingDoctor: "Орлова",
			curatingDoctorSpecialty: "Терапевт",
			depositBalanceRub: 0,
			loyaltyBonusRub: 0,
			loyaltyTier: "Базовый",
			cashbackPercent: 0,
		};
		const emptyCert = generateFnsTaxCertificateData(profile, [], 2026);
		assert.equal(emptyCert.clinicName, "");
		assert.equal(emptyCert.clinicName.includes("ДЕНТЕ"), false);

		const namedCert = generateFnsTaxCertificateData(profile, [], 2026, { name: "  Клиника Амур  " });
		assert.equal(namedCert.clinicName, "Клиника Амур");
	});

	it("5. overviewDates.getAppointmentCalendarDates avoids 2026-09-01 and handles TZ + midnight rollover", () => {
		const borderUtc = "2026-12-31T20:30:00.000Z";
		const vvo = getAppointmentCalendarDates(undefined, undefined, 60, "Asia/Vladivostok", borderUtc);
		const msk = getAppointmentCalendarDates(undefined, undefined, 60, "Europe/Moscow", borderUtc);
		assert.equal(vvo.startCompact, "20270101T143000");
		assert.equal(msk.startCompact, "20261231T143000");
		assert.equal(vvo.startCompact.includes("20260901"), false);

		const overnight = getAppointmentCalendarDates("2026-12-31", "23:30", 60);
		assert.equal(overnight.startCompact, "20261231T233000");
		assert.equal(overnight.endCompact, "20270101T003000");
		assert.equal(overnight.endYandex, "2027-01-01T00:30:00");
	});

	it("6. BookingConfirmationView omits fake doctor/time and hides calendar export without valid timestamps", () => {
		const noSlotHtml = renderToStaticMarkup(
			createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "B-51-NOSLOT",
					date: "2026-12-30",
					time: "",
					patientName: "Анна",
					patientPhone: "+79001112233",
					branch: {
						id: "b-1",
						name: "Северный Берег",
						address: "ул. Мира, 10",
						phone: "+74231112233",
					},
				},
				showArtBackdrop: false,
				countryCode: "RU",
			}),
		);
		assert.equal(noSlotHtml.includes("Дежурный специалист"), false);
		assert.equal(noSlotHtml.includes("10:00"), false);
		assert.equal(noSlotHtml.includes("Скачать .ICS файл"), false);
		assert.equal(noSlotHtml.includes("Google Календарь"), false);
		assert.equal(noSlotHtml.includes("Яндекс Календарь"), false);
		assert.equal(noSlotHtml.includes("Лечащий специалист"), false);
		assert.ok(noSlotHtml.includes("yandex.ru/maps"), "Maps link stays available when branch address exists");
		assert.ok(noSlotHtml.includes("wa.me/74231112233"), "WhatsApp link stays available when branch phone exists");

		// Inverted range (endsAt <= startsAt) must also suppress calendar export
		const invertedHtml = renderToStaticMarkup(
			createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "B-51-INV",
					date: "2026-12-30",
					time: "14:00",
					startsAt: "2026-12-30T14:00:00.000Z",
					endsAt: "2026-12-30T13:00:00.000Z",
				},
				showArtBackdrop: false,
			}),
		);
		assert.equal(invertedHtml.includes("Скачать .ICS файл"), false);

		// Valid range renders all 3 calendar export actions
		const validHtml = renderToStaticMarkup(
			createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "B-51-OK",
					date: "2026-12-30",
					time: "14:00",
					startsAt: "2026-12-30T11:00:00.000Z",
					endsAt: "2026-12-30T11:45:00.000Z",
				},
				showArtBackdrop: false,
			}),
		);
		assert.ok(validHtml.includes("Скачать .ICS файл"));
		assert.ok(validHtml.includes("Google Календарь"));
		assert.ok(validHtml.includes("Яндекс Календарь"));
	});

	it("7. onboardingStore strictly parses defaultVisitMinutes (>0) & appointmentBufferMinutes (>=0) before fetch", async () => {
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: 0, appointmentBufferMinutes: 5 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: -15, appointmentBufferMinutes: 5 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: "abc", appointmentBufferMinutes: 5 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: 12.5, appointmentBufferMinutes: 5 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: "", appointmentBufferMinutes: 5 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: Number.NaN, appointmentBufferMinutes: 5 }).ok, false);

		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: 30, appointmentBufferMinutes: -1 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: 30, appointmentBufferMinutes: "abc" }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: 30, appointmentBufferMinutes: 2.5 }).ok, false);
		assert.equal(parseOnboardingScheduleMinutes({ defaultVisitMinutes: 30, appointmentBufferMinutes: "" }).ok, false);

		assert.deepEqual(
			parseOnboardingScheduleMinutes({ defaultVisitMinutes: "45", appointmentBufferMinutes: 0 }),
			{ ok: true, defaultVisitMinutes: 45, appointmentBufferMinutes: 0 },
		);

		const origFetch = globalThis.fetch;
		try {
			const calls: string[] = [];
			globalThis.fetch = (async (input) => {
				calls.push(String(input));
				return new Response(JSON.stringify({ success: true, data: { createdCount: 0 } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;

			// Invalid defaultVisitMinutes aborts before any fetch (seed or complete)
			useOnboardingStore.getState().resetWizard();
			useOnboardingStore.setState((s) => ({
				schedule: { ...s.schedule, defaultVisitMinutes: 0 },
			}));
			const badRes = await useOnboardingStore.getState().finishWizard();
			assert.equal(badRes, false);
			assert.equal(calls.length, 0, "Invalid defaultVisitMinutes must block before HTTP calls");
			assert.ok(useOnboardingStore.getState().submitError?.includes("длительность"));

			// Valid appointmentBufferMinutes = 0 MUST be forwarded as 0 (never silently coerced to 5!)
			let capturedCompleteBody: unknown = null;
			globalThis.fetch = (async (input, init) => {
				const url = String(input);
				if (url === "/api/onboarding/complete" && typeof init?.body === "string") {
					capturedCompleteBody = JSON.parse(init.body);
				}
				return new Response(JSON.stringify({ success: true, data: { createdCount: 1 } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;

			useOnboardingStore.getState().resetWizard();
			useOnboardingStore.setState((s) => ({
				schedule: { ...s.schedule, defaultVisitMinutes: 45, appointmentBufferMinutes: 0 },
			}));
			const okRes = await useOnboardingStore.getState().finishWizard();
			assert.equal(okRes, true);
			assert.ok(isPlainRecord(capturedCompleteBody));
			assert.ok(isPlainRecord(capturedCompleteBody.schedule));
			assert.equal(capturedCompleteBody.schedule.defaultVisitMinutes, 45);
			assert.equal(capturedCompleteBody.schedule.appointmentBufferMinutes, 0, "0 buffer minutes must NOT be overwritten with 5");
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
