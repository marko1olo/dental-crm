/**
 * crmCallDomainHandlers.ts — Domain-indexed UI sync side effects for Copilot `crm_call`
 * multiplexer mutations (Layer 2 of the uiActionExecutor DAG).
 */

import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { syncVisitStoreWithAction } from "../actionConfirm/actionConfirmStoreSync";
import {
	emitBillingRefreshEvents,
	invalidateKeys,
	invalidatePatientScopedKeys,
	syncOdontogramToothAction,
	type ToolSideEffectContext,
} from "./sharedHelpers";

interface CrmDomainCallContext {
	readonly action: string;
	readonly nestedArgs: Record<string, unknown>;
	readonly resultRec: Record<string, unknown> | null;
	readonly crmPatientId: string | undefined;
	readonly invalidatedKeys: string[];
	readonly emittedEvents: string[];
}

type CrmDomainHandler = (ctx: CrmDomainCallContext) => void;

const PURE_READ_CRM_ACTIONS: ReadonlySet<string> = new Set([
	"search",
	"search_settings",
	"find_duplicates",
	"day_confirmations",
	"insurance_registry",
	"test_connection",
	"read_skill_file",
	"offload_research",
]);

function isPureReadCrmAction(action: string): boolean {
	return action.startsWith("list_") || action.startsWith("get_") || PURE_READ_CRM_ACTIONS.has(action);
}

const handleBillingDomain: CrmDomainHandler = (ctx) => {
	emitBillingRefreshEvents(ctx.crmPatientId, ctx.action, ctx.invalidatedKeys, ctx.emittedEvents);
};

const CRM_DOMAIN_HANDLERS = new Map<string, CrmDomainHandler>([
	["patients", (ctx) => {
		emitClinicEvent("patient:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("patient:updated");
		if (ctx.action === "link_family") {
			emitClinicEvent("family:data-changed", { patientId: ctx.crmPatientId });
			ctx.emittedEvents.push("family:data-changed");
		}
		invalidateKeys(["patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["emk", (ctx) => {
		const mergedArgs: Record<string, unknown> = { ...ctx.nestedArgs, ...(ctx.resultRec ?? {}) };
		syncVisitStoreWithAction(ctx.action ? `emk.${ctx.action}` : "emk_diary", mergedArgs);
		emitClinicEvent("visit:updated", { patientId: ctx.crmPatientId });
		emitClinicEvent("emk:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("visit:updated", "emk:updated");
		invalidateKeys(["visits", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["odontogram", (ctx) => {
		syncOdontogramToothAction(
			ctx.nestedArgs,
			ctx.resultRec,
			ctx.action || "update_tooth_status",
			ctx.crmPatientId,
			ctx.invalidatedKeys,
			ctx.emittedEvents,
		);
	}],
	["schedule", (ctx) => {
		emitClinicEvent("schedule:refresh", { patientId: ctx.crmPatientId });
		emitClinicEvent("schedule:appointment-status-updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("schedule:refresh", "schedule:appointment-status-updated");
		invalidateKeys(["appointments", "visits"], ctx.invalidatedKeys);
	}],
	["plans", (ctx) => {
		emitClinicEvent("treatment-plan:updated", { patientId: ctx.crmPatientId });
		emitClinicEvent("treatment-plan:reload", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("treatment-plan:updated", "treatment-plan:reload");
		invalidateKeys(["treatment-plans", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["billing", handleBillingDomain],
	["cashbox", handleBillingDomain],
	["documents", (ctx) => {
		emitClinicEvent("emk:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("emk:updated");
		invalidateKeys(["documents", "documents-studio-patient", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["inventory", (ctx) => {
		emitClinicEvent("inventory:reload", undefined);
		emitClinicEvent("inventory:updated", undefined);
		ctx.emittedEvents.push("inventory:reload", "inventory:updated");
		invalidateKeys(["inventory"], ctx.invalidatedKeys);
	}],
	["lab", (ctx) => {
		emitClinicEvent("labOrder:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("labOrder:updated");
		invalidateKeys(["labOrders"], ctx.invalidatedKeys);
	}],
	["sanpin", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:sanpin:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(["sanpin", "inventory"], ctx.invalidatedKeys);
	}],
	["comms", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:comms:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(["communications", "tasks", "dashboard"], ctx.invalidatedKeys);
	}],
	["leads", (ctx) => {
		emitClinicEvent("schedule:refresh", { patientId: ctx.crmPatientId });
		emitClinicEvent("soft-refresh", { source: `crm_call:leads:${ctx.action}` });
		ctx.emittedEvents.push("schedule:refresh", "soft-refresh");
		invalidateKeys(["leads", "patients", "appointments"], ctx.invalidatedKeys);
	}],
	["imaging", (ctx) => {
		emitClinicEvent("radiology:xray-updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("radiology:xray-updated");
		invalidateKeys(["imaging", "patients"], ctx.invalidatedKeys);
	}],
	["specialties", (ctx) => {
		if (ctx.action.includes("perio")) {
			emitClinicEvent("perio:snapshot-saved", { patientId: ctx.crmPatientId });
			ctx.emittedEvents.push("perio:snapshot-saved");
		}
		emitClinicEvent("visit:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("visit:updated");
		invalidateKeys(["periodontogram", "visits", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["staff_payroll", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:staff_payroll:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(["staff", "payroll", "settings", "staffChat"], ctx.invalidatedKeys);
	}],
	["settings_ops", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:settings_ops:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(["settings", "pricelist", "documents", "loyalty", "dashboard"], ctx.invalidatedKeys);
	}],
]);

export function executeCrmCallSideEffects(ctx: ToolSideEffectContext): void {
	const domain = (
		readOptionalStringProp(ctx.args, "domain") ??
		(ctx.resultRec ? readOptionalStringProp(ctx.resultRec, "domain") : undefined) ??
		(ctx.resultRec ? readOptionalStringProp(ctx.resultRec, "uiSyncHint") : undefined) ??
		""
	).toLowerCase();
	const action = (
		readOptionalStringProp(ctx.args, "action") ??
		(ctx.resultRec ? readOptionalStringProp(ctx.resultRec, "action") : undefined) ??
		""
	).toLowerCase();
	const nestedArgs = isPlainRecord(ctx.args.args) ? ctx.args.args : ctx.args;
	const crmPatientId = readOptionalStringProp(nestedArgs, "patientId") ?? ctx.activePatientId;

	if (isPureReadCrmAction(action) || !domain) return;

	const handler = CRM_DOMAIN_HANDLERS.get(domain);
	if (!handler) return;

	handler({
		action,
		nestedArgs,
		resultRec: ctx.resultRec,
		crmPatientId,
		invalidatedKeys: ctx.invalidatedKeys,
		emittedEvents: ctx.emittedEvents,
	});
}
