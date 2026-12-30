/**
 * batch102RolesCommit3BAndPatientsLeftovers6G.test.tsx
 *
 * Behavioral & SSR verification for Batch102:
 * 1. Roles SSOT Commit 3B:
 *    - `payrollStaffTypes` / `staffPayrollEngine` collision elimination (`PayrollStaffRole`,
 *      zero re-exported `StaffRole` colliding with `@dental/shared`).
 *    - `identityTypes.ts` canonical `StaffRole` union (`@dental/shared` `StaffRole | (string & {})`).
 *    - `ROLE_DISPLAY_NAMES` (`roleMatrixConstants.ts`) 1:1 parity with `ROLE_REGISTRY.labelRu`.
 *    - `staffRoleLabels` (`workspaceUiLabels.ts`) derived strictly from `ROLE_REGISTRY`
 *      (`shortLabelRu` for compact roles, `labelRu` for full roles including `admin`).
 *    - `CopilotContextActionButton` / `canRoleUseCopilotContext` fail-closed on `"admin"`,
 *      `"system_admin"`, `"superadmin"`, and unknown roles (zero silent escalation to owner/doctor).
 * 2. Patients leftovers from Batch88:
 *    - `mapApiRecordsToClinicalVisits` removes phantom `"Врач-стоматолог"` actor, preferring
 *      real `visit.doctorName` / `diary.doctorName` and falling back honestly to `"—"`.
 *    - `PatientCardTicketsSection` renders verb+object CTA label (`"Завершить задачу"`) instead
 *      of vague `"Выполнить"`.
 *    - `WhatsappStatusHeader` uses `text-[var(--primary-text)]` (not low-contrast `text-[var(--primary)]`).
 * 3. `MarketingSourceCard` 2FP proof: both components serve disjoint DTOs/UIs (`PatientGeneralInfo`
 *    chip selector vs `AdvertisingChannelMetric` ROMI card) and both stay live.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ROLE_REGISTRY, type StaffRole } from "@dental/shared";
import * as payrollEngine from "../components/payroll/staffPayrollEngine";
import type { PayrollStaffRole } from "../components/payroll/payrollStaffTypes";
import { ROLE_DISPLAY_NAMES } from "../components/settings/roleMatrix/roleMatrixConstants";
import { staffRoleLabels } from "../workspaceUiLabels";
import {
	CopilotContextActionButton,
	canRoleUseCopilotContext,
} from "../components/copilot/CopilotContextActionButton";
import { useAppSessionBridgeStore } from "../store/appSessionBridgeStore";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import { mapApiRecordsToClinicalVisits } from "../components/patients/patientHistory/patientRecordsApiMapper";
import {
	PatientCardTicketsSection,
	patientTicketToggleLabel,
} from "../components/patients/tabs/PatientCardTicketsSection";
import { WhatsappStatusHeader } from "../components/patients/whatsapp/WhatsappStatusHeader";
import { MarketingSourceCard as PatientMarketingSourceCard } from "../components/patients/tabs/generalInfo/MarketingSourceCard";
import { MarketingSourceCard as AnalyticsMarketingSourceCard } from "../components/marketing/MarketingSourceCard";

describe("Batch102 — Roles SSOT Commit 3B & Patients Leftovers (6G)", () => {
	it("1. ROLE_DISPLAY_NAMES derives every role strictly from @dental/shared ROLE_REGISTRY.labelRu", () => {
		const matrixRoles = Object.keys(ROLE_DISPLAY_NAMES) as Array<keyof typeof ROLE_DISPLAY_NAMES>;
		assert.equal(matrixRoles.length, 14);
		for (const role of matrixRoles) {
			assert.equal(
				ROLE_DISPLAY_NAMES[role],
				ROLE_REGISTRY[role].labelRu,
				`ROLE_DISPLAY_NAMES.${role} drifted from ROLE_REGISTRY.${role}.labelRu`,
			);
		}
		assert.equal(ROLE_DISPLAY_NAMES.owner, "Владелец клиники");
		assert.equal(ROLE_DISPLAY_NAMES.registrar, "Регистратор");
		assert.equal(ROLE_DISPLAY_NAMES.dental_technician, "Зубной техник");
		assert.equal(ROLE_DISPLAY_NAMES.lab_technician, "Зубной техник");
	});

	it("2. staffRoleLabels derives every canonical StaffRole strictly from ROLE_REGISTRY", () => {
		const shortRoles = new Set<StaffRole>(["owner", "administrator", "doctor", "assistant", "curator"]);
		const staffRoles = Object.keys(staffRoleLabels) as StaffRole[];
		assert.equal(staffRoles.length, 16);
		for (const role of staffRoles) {
			const expected = shortRoles.has(role)
				? ROLE_REGISTRY[role].shortLabelRu
				: ROLE_REGISTRY[role].labelRu;
			assert.equal(
				staffRoleLabels[role],
				expected,
				`staffRoleLabels.${role} drifted from ROLE_REGISTRY`,
			);
		}
		assert.equal(staffRoleLabels.admin, ROLE_REGISTRY.admin.labelRu);
		assert.equal(staffRoleLabels.system_admin, ROLE_REGISTRY.system_admin.labelRu);
		assert.equal(staffRoleLabels.doctor, "Врач");
		assert.equal(staffRoleLabels.owner, "Владелец");
	});

	it("3. payrollStaffTypes PayrollStaffRole calculates consolidated roleSummaries with 3 payroll roles", () => {
		const summary = payrollEngine.calculateConsolidatedStaffPayroll({
			clinicName: "Тестовая клиника",
			periodStartIso: "2026-12-01",
			periodEndIso: "2026-12-31",
			doctors: [],
			assistants: [],
			administrators: [],
		});
		const roles = Object.keys(summary.roleSummaries) as PayrollStaffRole[];
		assert.deepEqual(roles.sort(), ["administrator", "assistant", "doctor"]);
		assert.equal(summary.roleSummaries.doctor.role, "doctor");
		assert.equal(summary.roleSummaries.assistant.role, "assistant");
		assert.equal(summary.roleSummaries.administrator.role, "administrator");
	});

	it("4. CopilotContextActionButton fails closed on bare admin, system_admin, superadmin, and unknown roles", () => {
		const restrictedKinds = [
			"patient",
			"imaging",
			"treatment_plan",
			"lab_order",
			"inventory",
			"lead",
			"sanpin",
			"document",
			"it_ops",
		] as const;

		for (const role of ["admin", "ADMIN", "system_admin", "superadmin", "unknown_role", "", null, undefined]) {
			for (const kind of restrictedKinds) {
				assert.equal(
					canRoleUseCopilotContext({ kind, role, isSoloDoctor: false }),
					false,
					`Expected fail-closed false for role=${String(role)} kind=${kind}`,
				);
			}
			// Solo doctor flag must not elevate non-clinical admin/unknown strings
			assert.equal(canRoleUseCopilotContext({ kind: "patient", role, isSoloDoctor: true }), false);
			assert.equal(canRoleUseCopilotContext({ kind: "lab_order", role, isSoloDoctor: false }), false);
		}

		// Positive controls
		assert.equal(canRoleUseCopilotContext({ kind: "patient", role: "doctor", isSoloDoctor: false }), true);
		assert.equal(canRoleUseCopilotContext({ kind: "patient", role: "owner", isSoloDoctor: false }), true);
		assert.equal(canRoleUseCopilotContext({ kind: "task", role: "doctor", isSoloDoctor: false }), true);
		assert.equal(canRoleUseCopilotContext({ kind: "knowledge_article", role: "registrar", isSoloDoctor: false }), true);
		// Even task/knowledge_article remain strictly fail-closed on unmapped roles ("admin", "system_admin")
		assert.equal(canRoleUseCopilotContext({ kind: "task", role: "admin", isSoloDoctor: false }), false);
		assert.equal(canRoleUseCopilotContext({ kind: "knowledge_article", role: "admin", isSoloDoctor: false }), false);

		const prevSession = useAppSessionBridgeStore.getState().session;
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		const prevClinicMode = useSettingsStore.getState().clinicMode;
		try {
			useAppSessionBridgeStore.setState({ session: null });
			useAppStore.setState({ selectedWorkspaceRole: "admin" });
			useSettingsStore.setState({ clinicMode: "small_clinic" });
			const html = renderToStaticMarkup(
				React.createElement(CopilotContextActionButton, {
					prompt: "Проверь карту",
					focusedEntity: { kind: "patient", label: "Пациент" },
				}),
			);
			assert.equal(html, "", "admin role must render 0px for patient copilot trigger");
		} finally {
			useAppSessionBridgeStore.setState({ session: prevSession });
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
			useSettingsStore.setState({ clinicMode: prevClinicMode });
		}
	});

	it("5. mapApiRecordsToClinicalVisits eliminates phantom 'Врач-стоматолог' actor and respects real doctorName", () => {
		const mapped = mapApiRecordsToClinicalVisits(
			[
				{
					id: "v-empty-doc",
					patientId: "p-1",
					status: "completed",
					createdAt: "2026-12-10T09:00:00.000Z",
				},
				{
					id: "v-from-visit",
					patientId: "p-1",
					doctorName: "Орлов А.В.",
					status: "completed",
					createdAt: "2026-12-11T10:00:00.000Z",
				},
				{
					id: "v-from-diary",
					patientId: "p-1",
					doctorName: "   ",
					status: "completed",
					createdAt: "2026-12-12T11:00:00.000Z",
				},
			],
			[
				{
					id: "d-for-visit",
					visitId: "v-from-diary",
					doctorName: "Петрова М.И.",
					isLocked: true,
					createdAt: "2026-12-12T11:00:00.000Z",
				},
				{
					id: "d-orphan-no-doc",
					visitId: "v-missing",
					isLocked: false,
					createdAt: "2026-12-13T12:00:00.000Z",
				},
				{
					id: "d-orphan-with-doc",
					visitId: "v-missing-2",
					doctorName: "Соколов И.С.",
					isLocked: true,
					createdAt: "2026-12-14T13:00:00.000Z",
				},
			],
		);

		assert.equal(mapped.length, 5);
		assert.equal(mapped[0]?.doctorName, "—");
		assert.equal(mapped[1]?.doctorName, "Орлов А.В.");
		assert.equal(mapped[2]?.doctorName, "Петрова М.И.");
		assert.equal(mapped[3]?.doctorName, "—");
		assert.equal(mapped[4]?.doctorName, "Соколов И.С.");
		for (const item of mapped) {
			assert.equal(item.doctorName.includes("Врач-стоматолог"), false);
		}
	});

	it("6. WhatsappStatusHeader uses --primary-text (zero raw text-[var(--primary)])", () => {
		const html = renderToStaticMarkup(
			React.createElement(WhatsappStatusHeader, {
				phoneHint: "+79991234567",
				nameHint: "Тест",
				error: null,
				lastOk: null,
				channel: "whatsapp",
				onChannelChange: () => {},
			}),
		);
		assert.equal(html.includes("text-[var(--primary-text)]"), true);
		assert.equal(html.includes("text-[var(--primary)]"), false);
	});

	it("7. PatientCardTicketsSection renders verb+object CTA label ('Завершить задачу')", () => {
		assert.equal(patientTicketToggleLabel("pending"), "Завершить задачу");
		assert.equal(patientTicketToggleLabel("completed"), "Вернуть в работу");
		assert.equal(patientTicketToggleLabel("pending").includes("Выполнить"), false);

		const patientId = "01950000-0000-7000-8000-000000000102";
		const html = renderToStaticMarkup(
			React.createElement(PatientCardTicketsSection, { patientId }),
		);
		assert.equal(html.includes('data-testid="patient-card-tickets-section"'), true);
	});

	it("8. Both MarketingSourceCard components serve disjoint domain contracts (2FP keep-both proof)", () => {
		const patientCardHtml = renderToStaticMarkup(
			React.createElement(PatientMarketingSourceCard, {
				patient: { acquisitionSource: "Яндекс.Карты" },
			}),
		);
		assert.equal(patientCardHtml.includes("chip-marketing-"), true);
		assert.equal(patientCardHtml.includes("Выручка по кассовым чекам"), false);

		const analyticsCardHtml = renderToStaticMarkup(
			React.createElement(AnalyticsMarketingSourceCard, {
				metric: {
					id: "ch-yandex",
					channelKey: "yandex_maps",
					nameRu: "Яндекс.Карты",
					categoryRu: "Карты",
					spentKopecks: 100000,
					leadsCount: 4,
					primaryPatientsCount: 2,
					revenueKopecks: 500000,
					repeatVisitsCount: 1,
					repeatRatePercent: 50,
					ltvKopecks: 500000,
					romiPercent: 400,
					romiFormatted: "400%",
					romiStatus: "super_profitable",
					cacKopecks: 50000,
					cplKopecks: 25000,
					showUpRatePercent: 80,
					averageCheckKopecks: 250000,
				},
			}),
		);
		assert.equal(analyticsCardHtml.includes("source-card-ch-yandex"), true);
		assert.equal(analyticsCardHtml.includes("Выручка по кассовым чекам"), true);
		assert.equal(analyticsCardHtml.includes("chip-marketing-"), false);
	});
});
