/**
 * marketingAttributionSeparation.test.tsx — Unit & SSR tests for Feature #28 (Separation of Online Self-Booking and Administrator Telephony).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toExactKopecks } from "@dental/shared";
import { OnlineBookingConversionPanel } from "../components/analytics/OnlineBookingConversionPanel.js";
import { OnlineBookingChannelsTable } from "../components/analytics/OnlineBookingChannelsTable.js";
import { OnlineBookingAdminComparison } from "../components/analytics/OnlineBookingAdminComparison.js";
import {
	computeOnlineComparison,
	computeOnlineSummary,
} from "../components/analytics/onlineBookingModules/onlineBookingCalculators.js";
import {
	DEFAULT_ADMIN_PHONE_FUNNEL,
	DEFAULT_ONLINE_CHANNELS,
} from "../components/analytics/onlineBookingModules/onlineBookingDefaults.js";
import { MarketingAttributionDashboard } from "../components/analytics/MarketingAttributionDashboard.js";
import { PatientCreationModal } from "../components/patients/patientCreation/index.js";
import { DENTAL_ADVERTISING_SOURCES } from "../components/patients/patientFieldRequirementsConfig.js";
import { LeadConvertModal } from "../components/leads/LeadConvertModal.js";
import { validateRecallInviteSafety } from "../components/recalls/recallSafetyCheck.js";
import type { PatientRecallRecord } from "../components/recalls/recallRecordTypes.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";

// Mock AppLogicContext for isolated testing
// biome-ignore lint/suspicious/noExplicitAny: mock AppLogic value
const mockAppLogicValue: any = {
	dashboard: {
		clinicSettings: {
			name: "Стоматологический центр DENTE",
			staff: [{ id: "doc-1", fullName: "Д-р Ковалев", role: "doctor" }],
		},
		patients: [{ id: "p-1", fullName: "Иванов Сергей", phone: "+79001234567" }],
	},
	recalls: [],
	patientId: "p-1",
};

describe("Marketing Attribution Separation & Self-Booking Panel (Feature #28 & #35)", () => {
	it("1. Renders OnlineBookingConversionPanel honest empty state, solo_doctor isolation, 6 self-booking channels, and admin comparison", () => {
		const html = renderToStaticMarkup(createElement(OnlineBookingConversionPanel));

		// Root container and current sub-tabs (OnlineBookingHeader removed in H-71B 80622d5228)
		assert.ok(html.includes('data-testid="online-booking-conversion-panel"'));
		assert.ok(html.includes("Каналы (0)"));
		assert.ok(html.includes("Администраторы"));
		assert.ok(html.includes("Воронка виджета"));

		// KPI cards (renamed "Доходимость (Явка)" -> "Явка пациентов" per editorial copy)
		assert.ok(html.includes("Доля самозаписи"));
		assert.ok(html.includes("Конверсия виджета"));
		assert.ok(html.includes("Явка пациентов"));
		assert.ok(html.includes("Выручка от самозаписи"));

		// Honest non-demo SSR empty state (9bfd95ed1d removed fake DEFAULT_ONLINE_CHANNELS fallback outside demo mode)
		assert.ok(html.includes("Нет подключённых каналов онлайн-самозаписи"));
		assert.ok(!html.includes("Итого по онлайн-записи:"));

		// Mandate 8n: solo_doctor physically hides the Administrators comparison tab
		const soloHtml = renderToStaticMarkup(
			createElement(OnlineBookingConversionPanel, { clinicMode: "solo_doctor" }),
		);
		assert.ok(!soloHtml.includes("Администраторы"));

		// Populated channels table renders all 6 distinct self-booking channels and totals
		const populatedChannels = DEFAULT_ONLINE_CHANNELS.map((ch, idx) => ({
			...ch,
			viewsCount: 100 + idx * 10,
			slotSelectedCount: 25 + idx,
			bookingsCount: 10,
			attendedCount: 8,
			noShowCount: 2,
			paidPatientsCount: 5,
			revenueKopecks: toExactKopecks(250_000),
			spentKopecks: toExactKopecks(50_000),
		}));
		const onlineSummary = computeOnlineSummary(populatedChannels, "all");
		const comparison = computeOnlineComparison(onlineSummary, {
			...DEFAULT_ADMIN_PHONE_FUNNEL,
			incomingCallsCount: 40,
			answeredCallsCount: 35,
			bookedAppointmentsCount: 20,
			attendedCount: 16,
			noShowCount: 4,
			paidPatientsCount: 10,
			revenueKopecks: toExactKopecks(400_000),
			avgCallDurationSeconds: 150,
		});

		const tableHtml = renderToStaticMarkup(
			createElement(OnlineBookingChannelsTable, {
				channels: populatedChannels,
				selectedChannelKey: "all",
				onSelectChannelKey: () => {},
				savedHours: comparison.savedHours,
				onlineSummary,
			}),
		);
		assert.ok(tableHtml.includes("Сайт клиники (Виджет самозаписи)"));
		assert.ok(tableHtml.includes("Яндекс Карты (Кнопка «Записаться»)"));
		assert.ok(tableHtml.includes("2ГИС (Профиль клиники)"));
		assert.ok(tableHtml.includes("ПроДокторов / СберЗдоровье"));
		assert.ok(tableHtml.includes("Telegram-бот / Mini App"));
		assert.ok(tableHtml.includes("WhatsApp-чатбот / WABA"));
		assert.ok(tableHtml.includes("Итого по онлайн-записи:"));
		assert.ok(tableHtml.includes("+400%"));

		// Self-booking vs administrator telephony separation stays intact
		const comparisonHtml = renderToStaticMarkup(
			createElement(OnlineBookingAdminComparison, {
				comparison,
				onlineSummary,
				adminFunnel: {
					...DEFAULT_ADMIN_PHONE_FUNNEL,
					incomingCallsCount: 40,
					answeredCallsCount: 35,
					bookedAppointmentsCount: 20,
					attendedCount: 16,
					noShowCount: 4,
					paidPatientsCount: 10,
					revenueKopecks: toExactKopecks(400_000),
					avgCallDurationSeconds: 150,
				},
			}),
		);
		assert.ok(comparisonHtml.includes("Онлайн-самозапись (Авто)"));
		assert.ok(comparisonHtml.includes("Регистратура (АТС / Звонки)"));
		assert.ok(comparisonHtml.includes("75% потока"));
		assert.ok(comparisonHtml.includes("25% потока"));
	});

	it("2. MarketingAttributionDashboard integrates online analytics, ROMI table, period selector, and clinic field settings", () => {
		const html = renderToStaticMarkup(createElement(MarketingAttributionDashboard));

		assert.ok(html.includes('data-testid="marketing-attribution-dashboard"'));
		// Visual H2 folded into DenteSegmented aria-label in H-71B 80622d5228 to keep <=2 headers
		assert.ok(html.includes('aria-label="Аналитика маркетинга и каналов записи"'));
		assert.ok(html.includes('data-testid="tab-online-vs-admin"'));
		assert.ok(html.includes('data-testid="tab-romi-table"'));
		assert.ok(html.includes('data-testid="tab-field-requirements"'));
		assert.ok(html.includes("7 дней"));
		assert.ok(html.includes("30 дней"));
		assert.ok(html.includes("Квартал"));
		assert.ok(html.includes("Всё время"));
		assert.ok(html.includes('data-testid="open-autopilot-from-marketing-btn"'));
	});

	it("3. PatientCreationModal renders DenteSelect advertising source, requirement badges, and SSOT channel separation", () => {
		const modal = createElement(PatientCreationModal, {
			isOpen: true,
			onClose: () => {},
			createPatient: () => {},
			customRequirements: {
				requirePhone: true,
				requireAdvertisingSource: true,
				requireSnils: true,
				requireBirthDate: false,
				requireIdentityDocument: false,
			},
		});

		const html = renderToStaticMarkup(
			createElement(AppLogicProvider, { value: mockAppLogicValue, children: modal }),
		);

		assert.ok(html.includes('data-testid="patient-card-modal"'));
		assert.ok(html.includes("Первичная регистрация пациента") || html.includes("Новый пациент"));
		assert.ok(html.includes("Рекламный источник"));
		assert.ok(html.includes('data-testid="patient-create-advertising-source-select"'));
		// Migrated from native <select>/<optgroup> to portal-backed DenteSelect in 299d27fe2f
		assert.ok(html.includes('aria-haspopup="listbox"'));
		assert.ok(!/<select\b[^>]*data-testid="patient-create-advertising-source-select"/i.test(html));
		assert.ok(html.includes("Обязательно по настройке клиники"));
		assert.ok(html.includes("СНИЛС"));

		// Verify SSOT catalog still strictly separates automated self-booking from offline/admin channels
		const onlineSources = DENTAL_ADVERTISING_SOURCES.filter((s) => s.isOnlineSelfBooking);
		const offlineSources = DENTAL_ADVERTISING_SOURCES.filter((s) => !s.isOnlineSelfBooking);
		assert.equal(onlineSources.length, 6);
		assert.equal(offlineSources.length, 7);
		assert.ok(onlineSources.some((s) => s.category === "Онлайн-самозапись"));
		assert.ok(offlineSources.some((s) => s.key === "phone_call_admin"));
	});

	it("4. LeadConvertModal renders Zero Attribution Loss card with Russian channel badge, UTM indicator and primary inquiry", () => {
		const modal = createElement(LeadConvertModal, {
			isOpen: true,
			onClose: () => {},
			onSubmit: () => {},
			staff: [{ id: "doc-1", name: "Д-р Ковалев", specialty: "Хирург" }] as any,
			chairs: [{ id: "chair-1", name: "Кресло 1" }],
			effectiveStaff: [
				{ id: "doc-1", name: "Д-р Ковалев", specialty: "Хирург" },
			] as any,
			effectiveChairs: [{ id: "chair-1", name: "Кресло 1" }],
			selectedDoctorId: "doc-1",
			setSelectedDoctorId: () => {},
			selectedChairId: "chair-1",
			setSelectedChairId: () => {},
			appointmentDate: "2026-10-25",
			setAppointmentDate: () => {},
			appointmentTime: "10:00",
			setAppointmentTime: () => {},
			isBooking: false,
			lead: {
				id: "lead-401",
				name: "Елена Воронова",
				phone: "+7 999 888-77-66",
				source:
					"Яндекс.Директ ?utm_source=yandex&utm_campaign=whitening_autumn",
				notes: "Отбеливание зубов Zoom 4 и чистка",
				status: "new",
			},
			consentMedical: true,
			consentMarketing: false,
		});

		const html = renderToStaticMarkup(modal);

		// Zero Attribution Loss section
		assert.ok(
			html.includes('data-testid="lead-convert-attribution-card"'),
		);
		assert.ok(html.includes("Елена Воронова"));
		assert.ok(html.includes("+7 999 888-77-66"));

		// Russian channel badge and UTM tags
		assert.ok(html.includes('data-testid="lead-convert-channel-badge"'));
		assert.ok(html.includes("Канал: Яндекс.Директ"));
		assert.ok(html.includes('data-testid="lead-convert-utm-badge"'));
		assert.ok(html.includes("UTM сохранены"));

		// Primary inquiry
		assert.ok(
			html.includes('data-testid="lead-convert-primary-inquiry"'),
		);
		assert.ok(html.includes("Отбеливание зубов Zoom 4 и чистка"));
		assert.ok(html.includes("Источник обращения и первичные жалобы прикрепляются к карте"));
	});

	it("5. LeadConvertModal enforces consent separation with independent checkboxes without law numbers", () => {
		const modal = createElement(LeadConvertModal, {
			isOpen: true,
			onClose: () => {},
			onSubmit: () => {},
			staff: [],
			chairs: [],
			effectiveStaff: [
				{
					id: "doc-solo",
					name: "Дежурный врач",
					specialty: "Терапевт",
				},
			] as any,
			effectiveChairs: [{ id: "chair-solo", name: "Кресло 1" }],
			selectedDoctorId: "doc-solo",
			setSelectedDoctorId: () => {},
			selectedChairId: "chair-solo",
			setSelectedChairId: () => {},
			appointmentDate: "2026-10-25",
			setAppointmentDate: () => {},
			appointmentTime: "11:00",
			setAppointmentTime: () => {},
			isBooking: false,
			lead: {
				id: "lead-402",
				name: "Роман Кузнецов",
				source: "2ГИС Карты",
				status: "new",
			},
			consentMedical: true,
			consentMarketing: false,
		});

		const html = renderToStaticMarkup(modal);

		// Consent separation container
		assert.ok(
			html.includes('data-testid="lead-convert-consent-section"'),
		);
		assert.ok(
			html.includes(
				"Согласия и уведомления пациента",
			),
		);

		// Medical consent checkbox
		assert.ok(html.includes('data-testid="consent-medical-checkbox"'));
		assert.ok(
			html.includes("Согласие на ведение медицинской карты и обработку данных") ||
			html.includes("Медицинская карта и обслуживание"),
		);
		assert.ok(
			html.includes("Оформление амбулаторной карты приёма"),
		);

		// Marketing consent checkbox
		assert.ok(
			html.includes('data-testid="consent-marketing-checkbox"'),
		);
		assert.ok(
			html.includes("Сервисные напоминания о визитах") ||
			html.includes("Рекламные предложения и акции"),
		);
		assert.ok(
			html.includes(
				"Отключено: отправляются только сервисные напоминания",
			),
		);
	});

	it("6. validateRecallInviteSafety enforces 152-FZ consent and suppresses recalls when appointment is scheduled today", () => {
		const candidate = {
			patientId: "pat-rec-1",
			patientName: "Ольга Сергеева",
			phone: "+7 912 345-67-89",
			recallCycleType: "hygiene_6m",
			lastVisitDate: "2026-04-15",
			recommendedNextDate: "2026-10-15",
			daysOverdue: 10,
			urgency: "medium",
			status: "pending",
		} as unknown as PatientRecallRecord;

		// 1. Without marketing consent -> blocked with 152-FZ reason
		const noConsentResult = validateRecallInviteSafety(candidate, {
			consentMarketing: false,
		});
		assert.equal(noConsentResult.allowed, false);
		assert.equal(noConsentResult.suppressionType, "no_marketing_consent");
		assert.ok(noConsentResult.reason?.includes("согласие") || noConsentResult.reason?.includes("152-ФЗ"));

		// 2. With marketing consent, but has appointment today -> suppressed by service priority
		const visitCollisionResult = validateRecallInviteSafety(candidate, {
			consentMarketing: true,
			hasServiceAppointmentToday: true,
		});
		assert.equal(visitCollisionResult.allowed, false);
		assert.equal(
			visitCollisionResult.suppressionType,
			"service_priority_suppression",
		);
		assert.ok(visitCollisionResult.reason?.includes("запланирован приём"));

		// 3. With consent and no collision -> permitted
		const allowedResult = validateRecallInviteSafety(candidate, {
			consentMarketing: true,
			hasServiceAppointmentToday: false,
		});
		assert.equal(allowedResult.allowed, true);
	});
});
