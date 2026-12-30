/**
 * batch148CopilotUiActionExecutorParity6G.test.ts — Behavioral parity & mutation-killed
 * coverage for all decomposed uiActionExecutor DAG modules:
 * - navigationExecutor (surface tabs, deep-link static/dynamic/invalid targets, refreshQueries)
 * - crmCallDomainHandlers (pure read skip, domain routing, patientId override, link_family, perio)
 * - directToolHandlers (direct tools, read-skip actions, billing/inventory/lab/sanpin/specialties/comms/settings)
 * - sharedHelpers (FDI tooth parsing boundaries, patient-scoped invalidation)
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { useAppStore } from "../../../store/appStore";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { usePatientStore } from "../../../store/patientStore";
import { useVisitStore } from "../../../store/visitStore";
import {
	executeCopilotDeepLink,
	executeCopilotToolSideEffects,
} from "../copilotUiActionExecutor";
import {
	buildDeepLinkNavigationPayload,
} from "../uiActionExecutor/navigationExecutor";
import { readOptionalToothNumber } from "../uiActionExecutor/sharedHelpers";

describe("Batch148: copilotUiActionExecutor decomposed DAG parity", () => {
	afterEach(() => {
		useModalOrchestratorStore.getState().closeAll();
		usePatientStore.getState().setSelectedPatientId(null);
		useAppStore.getState().setActivePatientId(null);
		useAppStore.getState().setActiveTooth(null);
		useVisitStore.getState().setActiveToothNumber(null);
		denteQueryClient.clear();
	});

	it("1. readOptionalToothNumber accepts permanent & primary FDI ranges and rejects invalid values", () => {
		assert.equal(readOptionalToothNumber(11), 11);
		assert.equal(readOptionalToothNumber(48), 48);
		assert.equal(readOptionalToothNumber(51), 51);
		assert.equal(readOptionalToothNumber(85), 85);
		assert.equal(readOptionalToothNumber(" 36 "), 36);
		assert.equal(readOptionalToothNumber(49), undefined);
		assert.equal(readOptionalToothNumber(50), undefined);
		assert.equal(readOptionalToothNumber(10), undefined);
		assert.equal(readOptionalToothNumber(86), undefined);
		assert.equal(readOptionalToothNumber(36.5), undefined);
		assert.equal(readOptionalToothNumber("abc"), undefined);
	});

	it("2. guards skip side effects on ok=false, success=false, confirmationRequired, and requiresConfirmation", () => {
		const failed = executeCopilotToolSideEffects({
			toolName: "manage_billing_and_cashbox",
			args: { action: "record_payment", patientId: "p-guard" },
			result: { success: true },
			ok: false,
		});
		assert.deepEqual(failed.emittedEvents, []);
		assert.deepEqual(failed.invalidatedKeys, []);

		for (const result of [
			{ success: false },
			{ confirmationRequired: true },
			{ requiresConfirmation: true },
		]) {
			const blocked = executeCopilotToolSideEffects({
				toolName: "manage_billing_and_cashbox",
				args: { action: "record_payment", patientId: "p-guard" },
				result,
				ok: true,
			});
			assert.deepEqual(blocked.emittedEvents, []);
			assert.deepEqual(blocked.invalidatedKeys, []);
		}
	});

	it("3. navigationExecutor handles deep-link payloads, refreshQueries events, and specialty surface tab narrowing", () => {
		assert.deepEqual(buildDeepLinkNavigationPayload("odontogram:36", "pat-1"), {
			patientId: "pat-1",
			targetView: "visit",
			toothNumber: 36,
		});
		assert.deepEqual(buildDeepLinkNavigationPayload("odontogram:99", "pat-1"), {
			patientId: "pat-1",
			targetView: "visit",
		});
		assert.deepEqual(buildDeepLinkNavigationPayload("schedule:2026-12-30", undefined), {
			targetView: "schedule",
			scheduleDate: "2026-12-30",
		});
		assert.deepEqual(buildDeepLinkNavigationPayload("schedule:bad-date", undefined), {
			targetView: "schedule",
		});
		assert.deepEqual(buildDeepLinkNavigationPayload("cashbox", "pat-2"), {
			patientId: "pat-2",
			targetView: "finance",
			openSurface: "cashbox",
		});
		assert.equal(buildDeepLinkNavigationPayload("   ", "pat-2"), null);
		assert.equal(buildDeepLinkNavigationPayload("unknown_target", "pat-2"), null);

		const jumpedCashbox = executeCopilotDeepLink("cashbox", { patientId: "pat-cb" });
		assert.equal(jumpedCashbox, true);
		assert.equal(useModalOrchestratorStore.getState().active?.kind, "cashbox");

		const orthoRes = executeCopilotToolSideEffects({
			toolName: "navigate_crm_ui",
			result: {
				uiAction: "navigate_crm_ui",
				openSurface: "orthodontics",
				patientId: "pat-ortho",
				initialTab: "aligners",
				refreshQueries: ["appointments", "invoices", "inventory", "labOrders"],
			},
			ok: true,
		});
		assert.equal(orthoRes.openedSurface, "orthodontics");
		assert.equal(orthoRes.emittedEvents.includes("studio:open:orthodontics"), true);
		assert.equal(orthoRes.emittedEvents.includes("schedule:refresh"), true);
		assert.equal(orthoRes.emittedEvents.includes("invoices:updated"), true);
		assert.equal(orthoRes.emittedEvents.includes("inventory:reload"), true);
		assert.equal(orthoRes.emittedEvents.includes("labOrder:updated"), true);
		assert.equal(useModalOrchestratorStore.getState().active?.kind, "orthodontics");
		const activeOrtho = useModalOrchestratorStore.getState().active;
		assert.equal(activeOrtho?.kind === "orthodontics" ? activeOrtho.initialTab : undefined, "aligners");

		// Unknown initialTab is dropped instead of leaking garbage
		executeCopilotToolSideEffects({
			toolName: "navigate_crm_ui",
			result: {
				uiAction: "navigate_crm_ui",
				openSurface: "sanpin",
				initialTab: "invalid_tab",
			},
			ok: true,
		});
		const activeSanpin = useModalOrchestratorStore.getState().active;
		assert.equal(activeSanpin?.kind, "sanpin");
		assert.equal(activeSanpin?.kind === "sanpin" ? activeSanpin.initialTab : "bad", undefined);
	});

	it("4. crmCallDomainHandlers routes link_family, plans, documents, inventory, lab, sanpin, leads, imaging, specialties, staff_payroll, settings_ops and skips pure reads", () => {
		const familyEvents: unknown[] = [];
		const unsubFamily = onClinicEvent("family:data-changed", (p) => familyEvents.push(p));

		try {
			const patFam = executeCopilotToolSideEffects({
				toolName: "crm_call",
				args: { domain: "patients", action: "link_family", args: { patientId: "pat-fam" } },
				result: { success: true },
				ok: true,
			});
			assert.equal(patFam.emittedEvents.includes("patient:updated"), true);
			assert.equal(patFam.emittedEvents.includes("family:data-changed"), true);
			assert.equal(patFam.invalidatedKeys.includes("odontogram:pat-fam"), true);
			assert.equal(familyEvents.length, 1);

			for (const [domain, action, expectedEvent, expectedKey] of [
				["schedule", "create_slot", "schedule:refresh", "appointments"],
				["plans", "add_stage", "treatment-plan:updated", "treatment-plans"],
				["documents", "issue_document", "emk:updated", "documents-studio-patient"],
				["inventory", "receive_batch", "inventory:reload", "inventory"],
				["lab", "create_order", "labOrder:updated", "labOrders"],
				["sanpin", "log_autoclave", "soft-refresh", "sanpin"],
				["leads", "convert", "schedule:refresh", "leads"],
				["imaging", "attach_study", "radiology:xray-updated", "imaging"],
				["specialties", "save_perio_chart", "perio:snapshot-saved", "periodontogram"],
				["staff_payroll", "update_rate", "soft-refresh", "payroll"],
				["settings_ops", "update_clinic", "soft-refresh", "pricelist"],
			] as const) {
				const out = executeCopilotToolSideEffects({
					toolName: "crm_call",
					args: { domain, action, args: { patientId: "pat-d" } },
					result: { success: true },
					ok: true,
				});
				assert.equal(
					out.emittedEvents.includes(expectedEvent),
					true,
					`Expected ${expectedEvent} for ${domain}.${action}, got ${out.emittedEvents.join(",")}`,
				);
				assert.equal(
					out.invalidatedKeys.includes(expectedKey),
					true,
					`Expected ${expectedKey} for ${domain}.${action}, got ${out.invalidatedKeys.join(",")}`,
				);
			}

			for (const readAction of [
				"list_items",
				"get_item",
				"search",
				"search_settings",
				"find_duplicates",
				"day_confirmations",
				"insurance_registry",
				"test_connection",
				"read_skill_file",
				"offload_research",
			]) {
				const out = executeCopilotToolSideEffects({
					toolName: "crm_call",
					args: { domain: "patients", action: readAction },
					result: { success: true },
					ok: true,
				});
				assert.deepEqual(out.emittedEvents, [], `Pure read ${readAction} must not emit events`);
				assert.deepEqual(out.invalidatedKeys, [], `Pure read ${readAction} must not invalidate keys`);
			}
		} finally {
			unsubFamily();
		}
	});

	it("5. directToolHandlers routes mutations accurately and skips read-only tool actions", () => {
		const readSkips: Array<[string, string]> = [
			["manage_treatment_plans", "list_plans"],
			["manage_treatment_plans", "get_plan"],
			["manage_treatment_plans", "list_bundles"],
			["manage_pricelist_ui_and_templates_tool", "list_services"],
			["manage_pricelist_ui_and_templates_tool", "list_document_templates"],
			["manage_loyalty_abonements_tool", "summary_abonements"],
			["manage_autopilot_sequences_tool", "list_sequences"],
			["manage_staff_and_rbac_tool", "list_staff"],
		];
		for (const [toolName, action] of readSkips) {
			const res = executeCopilotToolSideEffects({
				toolName,
				args: { action },
				result: { success: true },
				ok: true,
			});
			assert.deepEqual(res.emittedEvents, [], `${toolName}.${action} must be skipped`);
		}

		const directCases: Array<[string, Record<string, unknown>, string, string]> = [
			["update_tooth_status", { toothNumber: 36, state: "caries", patientId: "p-1" }, "odontogram:update", "patients"],
			["create_appointment", { patientId: "p-1" }, "schedule:refresh", "appointments"],
			["create_invoice_draft", { patientId: "p-1" }, "invoices:updated", "invoices"],
			["record_treatment", { patientId: "p-1" }, "visit:updated", "visits"],
			["configure_clinic_setup", {}, "soft-refresh", "appointments"],
			["manage_patient", { action: "link_family", patientId: "p-1" }, "family:data-changed", "patients"],
			["manage_patient", { action: "create_lead", patientId: "p-1" }, "schedule:refresh", "leads"],
			["manage_treatment_plans", { action: "create_plan", patientId: "p-1" }, "treatment-plan:updated", "treatment-plans"],
			["rollback_clinic_settings_batch", {}, "soft-refresh", "settings"],
			["manage_pricelist_ui_and_templates_tool", { action: "upsert_service" }, "soft-refresh", "pricelist"],
			["manage_loyalty_abonements_tool", { action: "create_abonement" }, "soft-refresh", "loyalty"],
			["manage_autopilot_sequences_tool", { action: "upsert_sequence" }, "soft-refresh", "communications"],
			["manage_staff_and_rbac_tool", { action: "update_role" }, "soft-refresh", "staff"],
			["mobile_ops", { action: "start_voice" }, "voice:open", ""],
			["manage_billing_and_cashbox", { action: "refund_payment", patientId: "p-1" }, "cashbox:refresh", "cashbox"],
			["manage_billing_and_cashbox", { action: "record_payment", patientId: "p-1" }, "payment:completed", "invoices"],
			["manage_documents_and_consents", { action: "issue_document", patientId: "p-1" }, "emk:updated", "documents"],
			["manage_inventory_and_lab", { action: "writeoff_bom_batch" }, "inventory:reload", "inventory"],
			["manage_inventory_and_lab", { action: "create_lab_order", patientId: "p-1" }, "labOrder:updated", "labOrders"],
			["manage_inventory_and_lab", { action: "log_autoclave_batch" }, "soft-refresh", "sanpin"],
			["manage_clinical_specialties", { action: "create_perio_snapshot", patientId: "p-1" }, "perio:snapshot-saved", "periodontogram"],
			["manage_clinical_specialties", { action: "save_visit_diary", patientId: "p-1" }, "emk:updated", "visits"],
			["manage_staff_and_analytics", { action: "send_staff_chat_message" }, "soft-refresh", "staffChat"],
			["manage_communications", { action: "bind_unmatched_imaging", patientId: "p-1" }, "radiology:xray-updated", "imaging"],
			["manage_communications", { action: "queue_message" }, "soft-refresh", "communications"],
			["manage_clinic_settings_and_catalog", { action: "update_discount_rules" }, "soft-refresh", "pricelist"],
		];
		for (const [toolName, args, expectedEvent, expectedKey] of directCases) {
			const res = executeCopilotToolSideEffects({
				toolName,
				args,
				result: { success: true },
				ok: true,
			});
			assert.equal(
				res.emittedEvents.includes(expectedEvent),
				true,
				`Expected ${expectedEvent} for ${toolName}, got ${res.emittedEvents.join(",")}`,
			);
			if (expectedKey) {
				assert.equal(
					res.invalidatedKeys.includes(expectedKey),
					true,
					`Expected ${expectedKey} for ${toolName}, got ${res.invalidatedKeys.join(",")}`,
				);
			}
		}

		const refundCheck = executeCopilotToolSideEffects({
			toolName: "manage_billing_and_cashbox",
			args: { action: "refund_payment", patientId: "p-1" },
			result: { success: true },
			ok: true,
		});
		assert.equal(refundCheck.emittedEvents.includes("payment:completed"), false);
		assert.equal(useAppStore.getState().activeTooth, 36);
		assert.equal(useVisitStore.getState().activeToothNumber, 36);
	});
});
