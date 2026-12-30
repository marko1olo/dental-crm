/**
 * directToolHandlers.ts — Direct Copilot tool UI sync side-effect handlers
 * (Layer 2 of the uiActionExecutor DAG; sibling of crmCallDomainHandlers.ts).
 */

import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { readOptionalStringProp } from "../../../utils/typeGuards";
import { syncVisitStoreWithAction } from "../actionConfirm/actionConfirmStoreSync";
import {
	emitBillingRefreshEvents,
	invalidateKeys,
	invalidatePatientScopedKeys,
	syncOdontogramToothAction,
	type ToolSideEffectContext,
} from "./sharedHelpers";

type DirectToolHandler = (ctx: ToolSideEffectContext) => void;

const PATIENT_MUTATION_ACTIONS: ReadonlySet<string> = new Set([
	"create",
	"update",
	"merge_duplicates",
	"link_family",
	"convert_lead",
]);

const PATIENT_SCHEDULE_ACTIONS: ReadonlySet<string> = new Set([
	"add_waitlist",
	"create_recall",
	"create_lead",
	"update_lead_status",
]);

const BILLING_MUTATION_ACTIONS: ReadonlySet<string> = new Set([
	"open_shift",
	"close_shift",
	"record_payment",
	"refund_payment",
	"record_expense",
	"apply_discount",
	"issue_invoice",
]);

const INVENTORY_WRITE_ACTIONS: ReadonlySet<string> = new Set([
	"receive_batch",
	"writeoff_bom_batch",
	"create_purchase_order",
]);

const LAB_WRITE_ACTIONS: ReadonlySet<string> = new Set([
	"create_lab_order",
	"update_lab_order_status",
	"cancel_lab_order",
]);

const PERIO_WRITE_ACTIONS: ReadonlySet<string> = new Set([
	"create_perio_snapshot",
	"record_perio_measurement",
	"close_perio_snapshot",
]);

const CLINICAL_RECORD_ACTIONS: ReadonlySet<string> = new Set([
	"create_ortho_course",
	"create_implant_passport",
	"save_visit_diary",
]);

const COMMS_WRITE_ACTIONS: ReadonlySet<string> = new Set([
	"upsert_template",
	"queue_message",
	"create_campaign",
]);

const SETTINGS_CATALOG_WRITE_ACTIONS: ReadonlySet<string> = new Set([
	"upsert_service",
	"update_service_price",
	"update_clinic_capabilities",
	"update_discount_rules",
]);

const handleAppointmentMutation: DirectToolHandler = (ctx) => {
	emitClinicEvent("schedule:refresh", { patientId: ctx.activePatientId });
	emitClinicEvent("schedule:appointment-status-updated", { patientId: ctx.activePatientId });
	ctx.emittedEvents.push("schedule:refresh", "schedule:appointment-status-updated");
	invalidateKeys(["appointments", "visits"], ctx.invalidatedKeys);
	if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
};

const handleTreatmentEntry: DirectToolHandler = (ctx) => {
	const mergedArgs: Record<string, unknown> = { ...ctx.args, ...(ctx.resultRec ?? {}) };
	syncVisitStoreWithAction(ctx.toolName, mergedArgs);
	emitClinicEvent("visit:updated", { patientId: ctx.activePatientId });
	ctx.emittedEvents.push("visit:updated");
	invalidateKeys(["visits", "patients"], ctx.invalidatedKeys);
	if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
};

const handleSetupOrImport: DirectToolHandler = (ctx) => {
	emitClinicEvent("soft-refresh", { source: ctx.toolName });
	ctx.emittedEvents.push("soft-refresh");
	invalidateKeys(["patients", "appointments"], ctx.invalidatedKeys);
};

const handleSettingsBatch: DirectToolHandler = (ctx) => {
	emitClinicEvent("soft-refresh", { source: ctx.toolName });
	ctx.emittedEvents.push("soft-refresh");
	invalidateKeys(["settings", "dashboard", "pricelist"], ctx.invalidatedKeys);
};

const DIRECT_TOOL_HANDLERS = new Map<string, DirectToolHandler>([
	["update_tooth_status", (ctx) => {
		syncOdontogramToothAction(
			ctx.args,
			ctx.resultRec,
			ctx.toolName,
			ctx.activePatientId,
			ctx.invalidatedKeys,
			ctx.emittedEvents,
		);
	}],
	["create_appointment", handleAppointmentMutation],
	["update_appointment_status_or_reschedule", handleAppointmentMutation],
	["create_invoice_draft", (ctx) => {
		emitClinicEvent("invoices:updated", { patientId: ctx.activePatientId });
		emitClinicEvent("billing:refresh", { patientId: ctx.activePatientId });
		ctx.emittedEvents.push("invoices:updated", "billing:refresh");
		invalidateKeys(["invoices", "patients"], ctx.invalidatedKeys);
		if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
	}],
	["record_treatment", handleTreatmentEntry],
	["generate_clinical_protocol_entry", handleTreatmentEntry],
	["generate_clinical_protocol", handleTreatmentEntry],
	["create_clinic_follow_up_task", (ctx) => {
		emitClinicEvent("soft-refresh", { source: "copilot_task", patientId: ctx.activePatientId });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(["patients", "tasks", "dashboard"], ctx.invalidatedKeys);
	}],
	["configure_clinic_setup", handleSetupOrImport],
	["import_clinic_data_file", handleSetupOrImport],
	["manage_patient", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (PATIENT_MUTATION_ACTIONS.has(action)) {
			emitClinicEvent("patient:updated", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("patient:updated");
			invalidateKeys(["patients"], ctx.invalidatedKeys);
			if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
		}
		if (action === "link_family") {
			emitClinicEvent("family:data-changed", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("family:data-changed");
		}
		if (PATIENT_SCHEDULE_ACTIONS.has(action)) {
			emitClinicEvent("schedule:refresh", { patientId: ctx.activePatientId });
			emitClinicEvent("soft-refresh", { source: `manage_patient:${action}` });
			ctx.emittedEvents.push("schedule:refresh", "soft-refresh");
			invalidateKeys(["appointments", "patients", "leads"], ctx.invalidatedKeys);
		}
	}],
	["manage_treatment_plans", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action !== "list_plans" && action !== "get_plan" && action !== "list_bundles") {
			emitClinicEvent("treatment-plan:updated", { patientId: ctx.activePatientId });
			emitClinicEvent("treatment-plan:reload", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("treatment-plan:updated", "treatment-plan:reload");
			invalidateKeys(["treatment-plans", "patients"], ctx.invalidatedKeys);
			if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
		}
	}],
	["apply_clinic_settings_batch", handleSettingsBatch],
	["rollback_clinic_settings_batch", handleSettingsBatch],
	["manage_pricelist_ui_and_templates_tool", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action !== "list_services" && action !== "list_document_templates") {
			emitClinicEvent("soft-refresh", { source: ctx.toolName });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["pricelist", "documents", "settings"], ctx.invalidatedKeys);
		}
	}],
	["manage_loyalty_abonements_tool", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action !== "summary_abonements") {
			emitClinicEvent("soft-refresh", { source: ctx.toolName });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["loyalty", "settings", "patients"], ctx.invalidatedKeys);
		}
	}],
	["manage_autopilot_sequences_tool", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action !== "list_sequences") {
			emitClinicEvent("soft-refresh", { source: ctx.toolName });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["communications", "settings"], ctx.invalidatedKeys);
		}
	}],
	["manage_staff_and_rbac_tool", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action !== "list_staff") {
			emitClinicEvent("soft-refresh", { source: ctx.toolName });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["staff", "payroll", "settings"], ctx.invalidatedKeys);
		}
	}],
	["mobile_ops", (ctx) => {
		const clientAction =
			readOptionalStringProp(ctx.args, "action") ??
			(ctx.resultRec ? readOptionalStringProp(ctx.resultRec, "clientAction") : undefined);
		if (clientAction === "start_voice") {
			emitClinicEvent("voice:open", undefined);
			ctx.emittedEvents.push("voice:open");
		} else if (clientAction === "capture_photo") {
			emitClinicEvent("radiology:xray-updated", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("radiology:xray-updated");
			invalidateKeys(["imaging", "patients"], ctx.invalidatedKeys);
		} else if (clientAction) {
			emitClinicEvent("soft-refresh", { source: `mobile_ops:${clientAction}` });
			ctx.emittedEvents.push("soft-refresh");
		}
	}],
	["manage_billing_and_cashbox", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (BILLING_MUTATION_ACTIONS.has(action)) {
			emitBillingRefreshEvents(ctx.activePatientId, action, ctx.invalidatedKeys, ctx.emittedEvents);
		}
	}],
	["manage_documents_and_consents", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action === "create_document" || action === "issue_document" || action === "create_warranty_passport") {
			emitClinicEvent("emk:updated", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("emk:updated");
			invalidateKeys(["documents", "patients"], ctx.invalidatedKeys);
			if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
		}
	}],
	["manage_inventory_and_lab", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (INVENTORY_WRITE_ACTIONS.has(action)) {
			emitClinicEvent("inventory:reload", undefined);
			emitClinicEvent("inventory:updated", undefined);
			ctx.emittedEvents.push("inventory:reload", "inventory:updated");
			invalidateKeys(["inventory"], ctx.invalidatedKeys);
		} else if (LAB_WRITE_ACTIONS.has(action)) {
			emitClinicEvent("labOrder:updated", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("labOrder:updated");
			invalidateKeys(["labOrders"], ctx.invalidatedKeys);
		} else if (action === "log_autoclave_batch") {
			emitClinicEvent("soft-refresh", { source: `manage_inventory_and_lab:${action}` });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["sanpin", "inventory"], ctx.invalidatedKeys);
		}
	}],
	["manage_clinical_specialties", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (PERIO_WRITE_ACTIONS.has(action)) {
			emitClinicEvent("perio:snapshot-saved", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("perio:snapshot-saved");
			invalidateKeys(["periodontogram", "visits"], ctx.invalidatedKeys);
		} else if (CLINICAL_RECORD_ACTIONS.has(action)) {
			emitClinicEvent("visit:updated", { patientId: ctx.activePatientId });
			emitClinicEvent("emk:updated", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("visit:updated", "emk:updated");
			invalidateKeys(["visits", "patients"], ctx.invalidatedKeys);
			if (ctx.activePatientId) invalidatePatientScopedKeys(ctx.activePatientId, ctx.invalidatedKeys);
		}
	}],
	["manage_staff_and_analytics", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action === "send_staff_chat_message") {
			emitClinicEvent("soft-refresh", { source: "staff_chat" });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["staffChat"], ctx.invalidatedKeys);
		}
	}],
	["manage_communications", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (action === "bind_unmatched_imaging") {
			emitClinicEvent("radiology:xray-updated", { patientId: ctx.activePatientId });
			ctx.emittedEvents.push("radiology:xray-updated");
			invalidateKeys(["imaging", "patients"], ctx.invalidatedKeys);
		} else if (COMMS_WRITE_ACTIONS.has(action)) {
			emitClinicEvent("soft-refresh", { source: `manage_communications:${action}` });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["communications"], ctx.invalidatedKeys);
		}
	}],
	["manage_clinic_settings_and_catalog", (ctx) => {
		const action = readOptionalStringProp(ctx.args, "action") ?? "";
		if (SETTINGS_CATALOG_WRITE_ACTIONS.has(action)) {
			emitClinicEvent("soft-refresh", { source: `manage_clinic_settings_and_catalog:${action}` });
			ctx.emittedEvents.push("soft-refresh");
			invalidateKeys(["settings", "pricelist", "dashboard"], ctx.invalidatedKeys);
		}
	}],
]);

export function executeDirectToolSideEffects(ctx: ToolSideEffectContext): void {
	const handler = DIRECT_TOOL_HANDLERS.get(ctx.toolName);
	if (handler) {
		handler(ctx);
	}
}
