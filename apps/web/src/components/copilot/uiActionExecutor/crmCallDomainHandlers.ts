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

export const CRM_DOMAIN_QUERY_KEYS: Readonly<Record<string, readonly string[]>> = {
	patients: ["patients"],
	emk: ["visits", "patients"],
	odontogram: ["odontogram", "patients", "visits"],
	schedule: ["appointments", "schedule", "visits"],
	plans: ["treatment-plans", "treatmentPlans", "patients"],
	billing: ["billing", "invoices", "cashbox", "patients"],
	cashbox: ["cashbox", "billing", "invoices", "patients"],
	documents: ["documents", "documents-studio-patient", "patients"],
	inventory: ["inventory"],
	lab: ["labOrders"],
	sanpin: ["sanpin", "inventory"],
	comms: ["communications", "tasks", "dashboard"],
	leads: ["leads", "patients", "appointments"],
	imaging: ["imaging", "patients"],
	specialties: ["periodontogram", "visits", "patients"],
	staff_payroll: ["staff", "payroll", "settings", "staffChat"],
	settings_ops: ["settings", "pricelist", "documents", "loyalty", "dashboard"],
};

export const ALL_CRM_UNDO_INVALIDATION_KEYS: readonly string[] = Array.from(
	new Set(Object.values(CRM_DOMAIN_QUERY_KEYS).flat()),
);

const CRM_DOMAIN_HANDLERS = new Map<string, CrmDomainHandler>([
	["patients", (ctx) => {
		emitClinicEvent("patient:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("patient:updated");
		if (ctx.action === "link_family") {
			emitClinicEvent("family:data-changed", { patientId: ctx.crmPatientId });
			ctx.emittedEvents.push("family:data-changed");
		}
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.patients ?? ["patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["emk", (ctx) => {
		const mergedArgs: Record<string, unknown> = { ...ctx.nestedArgs, ...(ctx.resultRec ?? {}) };
		syncVisitStoreWithAction(ctx.action ? `emk.${ctx.action}` : "emk_diary", mergedArgs);
		emitClinicEvent("visit:updated", { patientId: ctx.crmPatientId });
		emitClinicEvent("emk:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("visit:updated", "emk:updated");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.emk ?? ["visits", "patients"], ctx.invalidatedKeys);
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
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.schedule ?? ["appointments", "schedule", "visits"], ctx.invalidatedKeys);
	}],
	["plans", (ctx) => {
		emitClinicEvent("treatment-plan:updated", { patientId: ctx.crmPatientId });
		emitClinicEvent("treatment-plan:reload", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("treatment-plan:updated", "treatment-plan:reload");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.plans ?? ["treatment-plans", "treatmentPlans", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["billing", handleBillingDomain],
	["cashbox", handleBillingDomain],
	["documents", (ctx) => {
		emitClinicEvent("emk:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("emk:updated");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.documents ?? ["documents", "documents-studio-patient", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["inventory", (ctx) => {
		emitClinicEvent("inventory:reload", undefined);
		emitClinicEvent("inventory:updated", undefined);
		ctx.emittedEvents.push("inventory:reload", "inventory:updated");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.inventory ?? ["inventory"], ctx.invalidatedKeys);
	}],
	["lab", (ctx) => {
		emitClinicEvent("labOrder:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("labOrder:updated");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.lab ?? ["labOrders"], ctx.invalidatedKeys);
	}],
	["sanpin", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:sanpin:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.sanpin ?? ["sanpin", "inventory"], ctx.invalidatedKeys);
	}],
	["comms", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:comms:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.comms ?? ["communications", "tasks", "dashboard"], ctx.invalidatedKeys);
	}],
	["leads", (ctx) => {
		emitClinicEvent("schedule:refresh", { patientId: ctx.crmPatientId });
		emitClinicEvent("soft-refresh", { source: `crm_call:leads:${ctx.action}` });
		ctx.emittedEvents.push("schedule:refresh", "soft-refresh");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.leads ?? ["leads", "patients", "appointments"], ctx.invalidatedKeys);
	}],
	["imaging", (ctx) => {
		emitClinicEvent("radiology:xray-updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("radiology:xray-updated");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.imaging ?? ["imaging", "patients"], ctx.invalidatedKeys);
	}],
	["specialties", (ctx) => {
		if (ctx.action.includes("perio")) {
			emitClinicEvent("perio:snapshot-saved", { patientId: ctx.crmPatientId });
			ctx.emittedEvents.push("perio:snapshot-saved");
		}
		emitClinicEvent("visit:updated", { patientId: ctx.crmPatientId });
		ctx.emittedEvents.push("visit:updated");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.specialties ?? ["periodontogram", "visits", "patients"], ctx.invalidatedKeys);
		if (ctx.crmPatientId) invalidatePatientScopedKeys(ctx.crmPatientId, ctx.invalidatedKeys);
	}],
	["staff_payroll", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:staff_payroll:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.staff_payroll ?? ["staff", "payroll", "settings", "staffChat"], ctx.invalidatedKeys);
	}],
	["settings_ops", (ctx) => {
		emitClinicEvent("soft-refresh", { source: `crm_call:settings_ops:${ctx.action}` });
		ctx.emittedEvents.push("soft-refresh");
		invalidateKeys(CRM_DOMAIN_QUERY_KEYS.settings_ops ?? ["settings", "pricelist", "documents", "loyalty", "dashboard"], ctx.invalidatedKeys);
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
