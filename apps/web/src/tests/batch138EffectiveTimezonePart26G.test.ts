/**
 * Batch138 (Part 2) — Honest 6G Regression Suite for `effectiveClinicTimezone` rollout
 * across communications, documents, finance, patients, settings, shift, lab, marketing,
 * loyalty, radiology, medlegal, and IT admin.
 *
 * Covers:
 * - Strict priority: explicit -> activeBranch -> dashboard.clinicSettings.profile -> clinicProfileDraft (Day 1 only) -> DEFAULT_CLINIC_TIMEZONE
 * - Midnight & New Year rollovers across Europe/Moscow, Europe/Samara, Asia/Vladivostok
 * - Stale draft MUST NOT shadow live organization or active branch timezone
 * - Invalid IANA timezones degrade safely to next valid source / DEFAULT_CLINIC_TIMEZONE
 * - Real SSR output for Part 2 UI components (zero raw ISO leaks, zero local-OS timezone drift)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_CLINIC_TIMEZONE,
	type Dashboard,
	type StaffChatMessage,
} from "@dental/shared";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useAppStore } from "../store/appStore.js";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage.js";
import { resolveDocumentsClinicTimezone } from "../documentsView/useDocumentsViewController.js";
import { getDatesForPnlPreset } from "../components/finance/pnl/useManagerialPnl.js";
import { resolveMedLegalClinicTimeZone } from "../features/medlegal/medlegalW40bHelpers.js";
import { resolvePayrollExpenseDate } from "../components/payroll/DoctorPayrollTabPanel.js";
import { resolveLoyaltyClinicTimezone } from "../components/loyalty/loyaltyStudioActions.js";
import { resolveDoseYearInClinicTz } from "../components/radiology/doseSheet/radiationDoseRecord.js";
import {
	FamilyWalletHistoryRow,
	formatFamilyTransactionDate,
} from "../components/patients/family/familyWalletModal/FamilyWalletHistoryRow.js";
import {
	MobilePatientHistoryTab,
	type MobileHistoryAppointment,
} from "../components/patients/mobileProfile/MobilePatientHistoryTab.js";
import { PatientHeaderDocBadges } from "../components/patients/headerModules/PatientHeaderDocBadges.js";
import { LabOrderCardItem } from "../components/patients/LabOrderCardItem.js";
import { MobilePatientScansTab } from "../components/patients/mobileProfile/MobilePatientScansTab.js";
import { HistoryTimelineCard } from "../components/patients/patientHistory/HistoryTimelineCard.js";
import { ClinicGeneralInfoSection } from "../components/settings/clinicTabModules/ClinicGeneralInfoSection.js";
import { DeliveryAutomaticSendingAlert } from "../components/communications/deliveryConsole/DeliveryAutomaticSendingAlert.js";
import { MessageBubbleList } from "../components/communications/mobileMessenger/MessageBubbleList.js";
import { StaffChatMessageItem } from "../components/communications/staffMessenger/StaffChatMessageItem.js";
import { MobilePatientHeaderCard } from "../components/patients/mobileProfile/MobilePatientHeaderCard.js";
import { resolveActiveBranchTimeZone } from "../features/network-hq/useNetworkHqApi.js";
import type { ClinicCapabilities } from "../hooks/useClinicCapabilities.js";
import type { LabOrder } from "../components/patients/labOrdersTypes.js";
import type { ClinicalVisitItem } from "../components/patients/patientHistory/types.js";

const ORG_ID = "01960f00-1234-7000-8000-000000000138";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b138";
const BRANCH_SAMARA_ID = "01960f00-1234-7000-8000-00000000b139";

const INSTANT_SAMARA_MIDNIGHT = new Date("2026-12-31T20:30:00.000Z");
// 2026-12-31T20:30:00Z -> Europe/Moscow: 2026-12-31 23:30 | Europe/Samara: 2027-01-01 00:30 | Asia/Vladivostok: 2027-01-01 06:30
const INSTANT_VLAD_MIDNIGHT = new Date("2026-12-31T14:30:00.000Z");
// 2026-12-31T14:30:00Z -> Europe/Moscow: 2026-12-31 17:30 | Europe/Samara: 2026-12-31 18:30 | Asia/Vladivostok: 2027-01-01 00:30

const initialStoreState = useAppStore.getState();

function buildDashboardWithTimezone(timezone: string, organizationId = ORG_ID): Dashboard {
	const base = createOfflineFallbackDashboard();
	const currentSettings = base.clinicSettings;
	const currentProfile = currentSettings?.profile;
	return {
		...base,
		clinicSettings: {
			...currentSettings,
			profile: {
				...currentProfile,
				organizationId,
				clinicName: currentProfile?.clinicName ?? "Тестовая клиника",
				timezone,
			},
		},
	};
}

function buildCapabilitiesFixture(): ClinicCapabilities {
	return {
		mode: "small_clinic",
		scalePreset: "standard_clinic",
		presetLabel: "Стандартная клиника (1–3 кресла)",
		capabilities: [],
		hasCapability: () => true,
		hiddenCapabilities: [],
		isSoloDoctor: false,
		isOneChair: false,
		isSmallClinic: true,
		isNetworkClinic: false,
	};
}

function makeQueryClientWithBranches(organizationId = ORG_ID): QueryClient {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	qc.setQueryData(clinicQueryKeys.network.branches(organizationId), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
		{ id: BRANCH_SAMARA_ID, name: "Самара", timezone: "Europe/Samara" },
	]);
	return qc;
}

describe("Batch138 Part 2: effectiveClinicTimezone across documents, patients, finance, comms, settings", () => {
	beforeEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: DEFAULT_CLINIC_TIMEZONE,
			},
		});
	});

	afterEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState(initialStoreState, true);
	});

	it("1. resolveDocumentsClinicTimezone: live dashboard beats stale draft; Day-1 draft fallback; invalid IANA ignored", () => {
		assert.equal(
			resolveDocumentsClinicTimezone(
				{ timezone: "Asia/Vladivostok" },
				{ clinicSettings: { profile: { timezone: "Europe/Samara" } } },
			),
			"Europe/Samara",
		);
		assert.equal(
			resolveDocumentsClinicTimezone(
				{ timezone: "Asia/Vladivostok" },
				{ clinicSettings: { profile: { timezone: "   " } } },
			),
			"Asia/Vladivostok",
		);
		assert.equal(
			resolveDocumentsClinicTimezone(
				{ timezone: "Mars/Olympus" },
				undefined,
			),
			DEFAULT_CLINIC_TIMEZONE,
		);
		assert.equal(resolveDocumentsClinicTimezone(undefined, undefined), DEFAULT_CLINIC_TIMEZONE);
	});

	it("2. getDatesForPnlPreset honors 3 timezones at New Year midnight and rejects stale draft shadowing", () => {
		denteQueryClient.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
			{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
			{ id: BRANCH_SAMARA_ID, name: "Самара", timezone: "Europe/Samara" },
		]);

		const cases = [
			{
				label: "Moscow live ignores Vladivostok draft",
				activeClinicId: null,
				liveTz: "Europe/Moscow",
				draftTz: "Asia/Vladivostok",
				instant: INSTANT_SAMARA_MIDNIGHT,
				expected: { from: "2026-12-01", to: "2026-12-31" },
			},
			{
				label: "Samara live ignores Moscow draft",
				activeClinicId: null,
				liveTz: "Europe/Samara",
				draftTz: "Europe/Moscow",
				instant: INSTANT_SAMARA_MIDNIGHT,
				expected: { from: "2027-01-01", to: "2027-01-31" },
			},
			{
				label: "Vladivostok live ignores Moscow draft",
				activeClinicId: null,
				liveTz: "Asia/Vladivostok",
				draftTz: "Europe/Moscow",
				instant: INSTANT_VLAD_MIDNIGHT,
				expected: { from: "2027-01-01", to: "2027-01-31" },
			},
			{
				label: "Vladivostok activeBranch overrides Samara live & Moscow draft",
				activeClinicId: BRANCH_VLAD_ID,
				liveTz: "Europe/Samara",
				draftTz: "Europe/Moscow",
				instant: INSTANT_VLAD_MIDNIGHT,
				expected: { from: "2027-01-01", to: "2027-01-31" },
			},
		] as const;

		for (const c of cases) {
			useAppStore.setState({
				activeClinicId: c.activeClinicId,
				dashboard: buildDashboardWithTimezone(c.liveTz),
				clinicProfileDraft: {
					...initialStoreState.clinicProfileDraft,
					timezone: c.draftTz,
				},
			});
			assert.deepEqual(
				getDatesForPnlPreset("current_month", c.instant),
				c.expected,
				c.label,
			);
		}

		// Explicit timezone beats activeBranch; invalid explicit falls back to activeBranch
		assert.deepEqual(
			getDatesForPnlPreset("current_month", INSTANT_VLAD_MIDNIGHT, "Europe/Moscow"),
			{ from: "2026-12-01", to: "2026-12-31" },
		);
		assert.deepEqual(
			getDatesForPnlPreset("current_month", INSTANT_VLAD_MIDNIGHT, "Bad/Zone-b138"),
			{ from: "2027-01-01", to: "2027-01-31" },
		);
	});

	it("3. resolveMedLegalClinicTimeZone, resolveLoyaltyClinicTimezone, resolvePayrollExpenseDate & resolveDoseYearInClinicTz share SSOT priority", () => {
		denteQueryClient.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
			{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
			{ id: BRANCH_SAMARA_ID, name: "Самара", timezone: "Europe/Samara" },
		]);

		// Live Samara beats stale Vladivostok draft
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboardWithTimezone("Europe/Samara"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(resolveMedLegalClinicTimeZone(), "Europe/Samara");
		assert.equal(resolveLoyaltyClinicTimezone(), "Europe/Samara");
		assert.equal(resolvePayrollExpenseDate(undefined, INSTANT_SAMARA_MIDNIGHT), "2027-01-01");
		assert.equal(resolveDoseYearInClinicTz(undefined, INSTANT_SAMARA_MIDNIGHT), 2027);

		// Live Moscow beats stale Vladivostok draft
		useAppStore.setState({
			activeClinicId: null,
			dashboard: buildDashboardWithTimezone("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(resolvePayrollExpenseDate(undefined, INSTANT_SAMARA_MIDNIGHT), "2026-12-31");
		assert.equal(resolveDoseYearInClinicTz(undefined, INSTANT_SAMARA_MIDNIGHT), 2026);

		// Active Vladivostok branch beats live Moscow & stale Moscow draft
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboardWithTimezone("Europe/Moscow"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Moscow",
			},
		});
		assert.equal(resolveMedLegalClinicTimeZone(), "Asia/Vladivostok");
		assert.equal(resolveLoyaltyClinicTimezone(), "Asia/Vladivostok");
		assert.equal(resolvePayrollExpenseDate(undefined, INSTANT_VLAD_MIDNIGHT), "2027-01-01");
		assert.equal(resolveDoseYearInClinicTz(undefined, INSTANT_VLAD_MIDNIGHT), 2027);

		// Invalid explicit falls back cleanly without throwing
		assert.equal(resolveMedLegalClinicTimeZone("Not/A_Zone-b138"), "Asia/Vladivostok");
		assert.equal(resolvePayrollExpenseDate("Not/A_Zone-b138", INSTANT_VLAD_MIDNIGHT), "2027-01-01");
		assert.equal(resolveDoseYearInClinicTz("Not/A_Zone-b138", INSTANT_VLAD_MIDNIGHT), 2027);
	});

	it("4. formatFamilyTransactionDate converts UTC ISO timestamps in clinicTimezone and preserves human strings", () => {
		const iso = INSTANT_SAMARA_MIDNIGHT.toISOString();
		assert.equal(formatFamilyTransactionDate(iso, "Europe/Moscow"), "31.12.2026 23:30");
		assert.equal(formatFamilyTransactionDate(iso, "Europe/Samara"), "01.01.2027 00:30");
		assert.equal(formatFamilyTransactionDate(iso, "Asia/Vladivostok"), "01.01.2027 06:30");
		assert.equal(formatFamilyTransactionDate("2026-12-31", "Europe/Moscow"), "31.12.2026");
		assert.equal(formatFamilyTransactionDate("15 мая 2026", "Asia/Vladivostok"), "15 мая 2026");
		assert.equal(formatFamilyTransactionDate("   ", "Europe/Moscow"), "—");
	});

	it("5. Day-1 fallback: empty live profile falls back to clinicProfileDraft.timezone across Part 2 helpers", () => {
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Samara",
			},
		});
		assert.equal(resolveMedLegalClinicTimeZone(), "Europe/Samara");
		assert.equal(resolveLoyaltyClinicTimezone(), "Europe/Samara");
		assert.equal(resolvePayrollExpenseDate(undefined, INSTANT_SAMARA_MIDNIGHT), "2027-01-01");
		assert.equal(resolveDoseYearInClinicTz(undefined, INSTANT_SAMARA_MIDNIGHT), 2027);
		assert.deepEqual(
			getDatesForPnlPreset("current_month", INSTANT_SAMARA_MIDNIGHT),
			{ from: "2027-01-01", to: "2027-01-31" },
		);
	});

	it("6. Patients UI SSR renders activeBranch Vladivostok time instead of stale Moscow draft", () => {
		const qc = makeQueryClientWithBranches();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboardWithTimezone("Europe/Samara"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Moscow",
			},
		});

		const iso = INSTANT_SAMARA_MIDNIGHT.toISOString();
		const appt: MobileHistoryAppointment = {
			id: "01960f00-1234-7000-8000-00000000a001",
			organizationId: ORG_ID,
			patientId: "01960f00-1234-7000-8000-00000000a002",
			doctorUserId: "01960f00-1234-7000-8000-00000000a003",
			chairId: "01960f00-1234-7000-8000-00000000a004",
			status: "planned",
			startsAt: iso,
			endsAt: "2026-12-31T21:00:00.000Z",
			reason: "Консультация",
			comment: null,
		};

		const historyHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(MobilePatientHistoryTab, {
					patientAppointments: [appt],
					onBookAppointment: () => {},
					onStartVisit: () => {},
				}),
			),
		);
		assert.ok(historyHtml.includes("06:30"), `Expected 06:30 in MobilePatientHistoryTab, got: ${historyHtml}`);
		assert.ok(historyHtml.includes("1 янв"), `Expected 1 янв in MobilePatientHistoryTab, got: ${historyHtml}`);
		assert.equal(historyHtml.includes("23:30"), false);

		const badgesHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(PatientHeaderDocBadges, {
					contractStatus: "issued",
					consentStatus: "issued",
					nextAppointment: { startsAt: iso },
				}),
			),
		);
		assert.ok(badgesHtml.includes("06:30"), `Expected 06:30 in PatientHeaderDocBadges, got: ${badgesHtml}`);
		assert.ok(badgesHtml.includes("1 янв"), `Expected 1 янв in PatientHeaderDocBadges, got: ${badgesHtml}`);
		assert.equal(badgesHtml.includes("23:30"), false);

		const labOrder: LabOrder = {
			id: "ord-b138",
			patientId: "01960f00-1234-7000-8000-00000000a002",
			secureToken: "tok-b138",
			status: "sent",
			dueDate: iso,
			createdAt: iso,
		};
		const labHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(LabOrderCardItem, { order: labOrder }),
			),
		);
		assert.ok(labHtml.includes("01.01.2027"), `Expected 01.01.2027 in LabOrderCardItem, got: ${labHtml}`);
		assert.equal(labHtml.includes("31.12.2026"), false);

		const scansHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(MobilePatientScansTab, {
					patientStudies: [{ id: "st-1", title: "ОПТГ", capturedAt: iso }],
				}),
			),
		);
		assert.ok(scansHtml.includes("01.01.2027"), `Expected 01.01.2027 in MobilePatientScansTab, got: ${scansHtml}`);
		assert.equal(scansHtml.includes("31.12.2026"), false);

		const walletRowHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(FamilyWalletHistoryRow, {
					tx: {
						id: "tx-b138",
						date: iso,
						operationType: "topup",
						amountRub: 5000,
					},
				}),
			),
		);
		assert.ok(walletRowHtml.includes("01.01.2027 06:30"), `Expected 01.01.2027 06:30 in FamilyWalletHistoryRow, got: ${walletRowHtml}`);
		assert.equal(walletRowHtml.includes("2026-12-31T20:30:00.000Z"), false);

		const visit: ClinicalVisitItem = {
			id: "vis-b138",
			date: iso,
			year: 2027,
			monthNumber: 1,
			monthNameRu: "Январь",
			diagnosisCode: "K02.1",
			diagnosisTitle: "Кариес дентина",
			doctorName: "Врач",
			specialty: "therapy",
			specialtyLabelRu: "Терапия",
			amountRub: 4500,
			isPaid: true,
			paymentStatus: "paid",
		};
		const timelineHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(HistoryTimelineCard, {
					visit,
					isExpanded: false,
					onToggle: () => {},
					onAddToTreatmentPlan: () => {},
				}),
			),
		);
		assert.ok(timelineHtml.includes("01.01.2027"), `Expected 01.01.2027 in HistoryTimelineCard, got: ${timelineHtml}`);
		assert.equal(timelineHtml.includes("31.12.2026"), false);

		qc.clear();
	});

	it("7. Communications & Settings UI SSR ignore stale draft timezone and reject invalid IANA", () => {
		const qc = makeQueryClientWithBranches();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboardWithTimezone("Europe/Samara"),
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: "Europe/Moscow",
			},
		});

		const iso = INSTANT_SAMARA_MIDNIGHT.toISOString();
		const deliveryHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(DeliveryAutomaticSendingAlert, {
					gateways: {
						automaticSending: {
							enabled: false,
							waiting: 3,
							oldestWaitingAt: iso,
							enableWith: "QUEUE_WORKER",
						},
					},
					configuredChannels: ["sms"],
				}),
			),
		);
		assert.ok(
			deliveryHtml.includes("01.01.2027 06:30"),
			`Expected 01.01.2027 06:30 in DeliveryAutomaticSendingAlert, got: ${deliveryHtml}`,
		);
		assert.equal(deliveryHtml.includes("31.12.2026"), false);

		const chatMsg: StaffChatMessage = {
			id: "01960f00-1234-7000-8000-00000000c001",
			organizationId: ORG_ID,
			channelId: "01960f00-1234-7000-8000-00000000c002",
			senderName: "Администратор",
			senderRole: "admin",
			messageType: "text",
			content: "Пациент в холле",
			urgency: "normal",
			pinned: false,
			intercomAcks: [],
			readByStaffIds: [],
			createdAt: iso,
		};
		const staffMsgHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(StaffChatMessageItem, {
					message: chatMsg,
					onIntercomAck: () => {},
				}),
			),
		);
		assert.ok(staffMsgHtml.includes("06:30"), `Expected 06:30 in StaffChatMessageItem, got: ${staffMsgHtml}`);
		assert.equal(staffMsgHtml.includes("23:30"), false);

		const bubbleHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(MessageBubbleList, {
					chatMessages: [
						{
							id: "01960f00-1234-7000-8000-00000000c009",
							patientId: "01960f00-1234-7000-8000-00000000a002",
							text: "Подтверждаю визит",
							direction: "inbound",
							channel: "telegram",
							timestamp: iso,
						},
					],
					isCurrentMobileIntercepted: true,
					onTakeover: () => {},
					messagesEndRef: { current: null },
				}),
			),
		);
		assert.ok(bubbleHtml.includes("06:30"), `Expected 06:30 in MessageBubbleList, got: ${bubbleHtml}`);
		assert.equal(bubbleHtml.includes("23:30"), false);

		assert.equal(
			resolveActiveBranchTimeZone({
				activeBranchTimezone: "Mars/Olympus",
				dashboardProfileTimezone: "Europe/Samara",
				draftProfileTimezone: "Asia/Vladivostok",
			}),
			"Europe/Samara",
		);
		assert.equal(
			resolveActiveBranchTimeZone({
				activeBranchTimezone: "Bad/Zone-b138",
				dashboardProfileTimezone: "Invalid/Org-b138",
				draftProfileTimezone: null,
			}),
			DEFAULT_CLINIC_TIMEZONE,
		);

		const capabilities = buildCapabilitiesFixture();
		const settingsLiveHtml = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				dashboard: { clinicSettings: { profile: { clinicName: "Клиника", timezone: "Europe/Samara" } } },
				clinicProfileDraft: { timezone: "Asia/Vladivostok" },
				capabilities,
			}),
		);
		assert.ok(settingsLiveHtml.includes('data-timezone="Europe/Samara"'));
		assert.match(settingsLiveHtml, /Самарское стандартное время.*UTC\+4/);
		assert.equal(settingsLiveHtml.includes("Asia/Vladivostok"), false);

		const settingsInvalidHtml = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				dashboard: { clinicSettings: { profile: { clinicName: "Клиника", timezone: "Mars/Olympus" } } },
				clinicProfileDraft: { timezone: "Bad/Zone-b138" },
				capabilities,
			}),
		);
		assert.ok(settingsInvalidHtml.includes('data-timezone="Europe/Moscow"'));
		assert.match(settingsInvalidHtml, /Москва.*UTC\+3/);

		const mobileHeaderHtml = renderToStaticMarkup(
			React.createElement(MobilePatientHeaderCard, {
				patient: {
					id: "01960f00-1234-7000-8000-00000000a002",
					organizationId: ORG_ID,
					status: "active",
					fullName: "Тестовый Пациент",
					birthDate: null,
					gender: null,
					phone: "+79001112233",
					email: null,
					notes: null,
					administrativeProfile: null,
					balanceRub: 0,
					balanceKopecks: 0,
					createdAt: iso,
					updatedAt: iso,
				},
				dashboard: {
					...buildDashboardWithTimezone("Asia/Vladivostok"),
					appointments: [
						{
							id: "01960f00-1234-7000-8000-00000000a010",
							organizationId: ORG_ID,
							patientId: "01960f00-1234-7000-8000-00000000a002",
							doctorUserId: "01960f00-1234-7000-8000-00000000a003",
							chairId: "01960f00-1234-7000-8000-00000000a004",
							status: "planned",
							startsAt: "2099-12-31T20:30:00.000Z",
							endsAt: "2099-12-31T21:00:00.000Z",
							reason: "Осмотр",
							comment: null,
						},
					],
				},
				onBack: () => {},
				money: (rub) => `${rub} ₽`,
			}),
		);
		assert.ok(mobileHeaderHtml.includes("06:30"), `Expected 06:30 in MobilePatientHeaderCard, got: ${mobileHeaderHtml}`);
		assert.equal(mobileHeaderHtml.includes("23:30"), false);

		qc.clear();
	});
});
