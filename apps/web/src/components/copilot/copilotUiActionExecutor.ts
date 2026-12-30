/**
 * copilotUiActionExecutor.ts — Thin facade orchestrating live CRM UI navigation commands
 * and reactive store / React Query / clinicEventBus synchronization after Copilot tool calls.
 *
 * Guarantees zero manual F5 after agent mutations or navigation actions.
 */

import { denteQueryClient } from "../../lib/queryClient";
import { invalidateClinicDomainQueries } from "../../lib/query/clinicQueryKeys";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { useAppStore } from "../../store/appStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { usePatientStore } from "../../store/patientStore";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { clientLogger } from "../../services/logging/clientLogger";
import { executeCrmCallSideEffects } from "./uiActionExecutor/crmCallDomainHandlers";
import { executeDirectToolSideEffects } from "./uiActionExecutor/directToolHandlers";
import {
	buildDeepLinkNavigationPayload,
	executeNavigateCrmUiAction,
} from "./uiActionExecutor/navigationExecutor";
import type {
	CopilotToolSideEffectInput,
	CopilotToolSideEffectOutcome,
} from "./uiActionExecutor/sharedHelpers";

export type { CopilotToolSideEffectInput, CopilotToolSideEffectOutcome };

let copilotUiSyncBridgeRegistered = false;

/**
 * Registers global subscribers for clinicEventBus refresh/navigation events emitted by
 * Copilot tool side effects so zero events are dropped without subscribers (RT-AG-02).
 */
export function ensureCopilotUiSyncBridgeRegistered(): void {
	if (copilotUiSyncBridgeRegistered) return;
	copilotUiSyncBridgeRegistered = true;

	onClinicEvent("soft-refresh", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const source = typeof rec?.source === "string" ? rec.source.toLowerCase() : "";
		const domains: string[] = ["dashboard"];
		if (source.includes("billing") || source.includes("cashbox") || source.includes("payment")) {
			domains.push("invoices", "cashbox", "billing");
		}
		if (source.includes("document") || source.includes("consent")) {
			domains.push("documents", "documents-studio-patient");
		}
		if (source.includes("sanpin") || source.includes("inventory")) {
			domains.push("sanpin", "inventory");
		}
		if (source.includes("comms")) {
			domains.push("communications");
		}
		if (source.includes("lead")) {
			domains.push("leads", "appointments", "schedule");
		}
		if (source.includes("settings") || source.includes("catalog")) {
			domains.push("clinicSettings", "settings", "services", "catalog");
		}
		if (source.includes("staff") || source.includes("analytics")) {
			domains.push("staff", "staffSettings", "analytics");
		}
		invalidateClinicDomainQueries(denteQueryClient, domains);
	});

	onClinicEvent("patient:updated", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		invalidateClinicDomainQueries(
			denteQueryClient,
			["patients", "dashboard", "documents"],
			pid,
		);
	});

	onClinicEvent("emk:updated", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		invalidateClinicDomainQueries(
			denteQueryClient,
			["visits", "odontogram", "documents", "patients", "clinicalNotes"],
			pid,
		);
	});

	onClinicEvent("billing:refresh", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		invalidateClinicDomainQueries(
			denteQueryClient,
			["invoices", "cashbox", "billing", "patients"],
			pid,
		);
	});

	// desktop:new-appointment handled centrally in apps/web/src/appModules/clinicEventBusBridge.ts

	onClinicEvent("clinical:open-radiology-viewer", (detail) => {
		const rec = isPlainRecord(detail) ? detail : undefined;
		const pid = typeof rec?.patientId === "string" ? rec.patientId : undefined;
		useModalOrchestratorStore.getState().open({
			kind: "cbct_direct",
			...(pid ? { patientId: pid } : {}),
		});
	});
}

ensureCopilotUiSyncBridgeRegistered();

/**
 * Executes client-side UI navigation and reactive store/cache invalidation
 * for completed Copilot tool calls. Safe in Node/Vitest (zero hard window assumptions).
 */
export function executeCopilotToolSideEffects(
	input: CopilotToolSideEffectInput,
): CopilotToolSideEffectOutcome {
	const invalidatedKeys: string[] = [];
	const emittedEvents: string[] = [];

	if (input.ok === false) {
		return { invalidatedKeys, emittedEvents };
	}

	const toolName = input.toolName.trim().toLowerCase();
	const args = input.args ?? {};
	const resultRec = isPlainRecord(input.result) ? input.result : null;

	// Guard: do not fire mutation side effects on 2-phase confirmation prompts or explicit failures
	if (resultRec && (resultRec.success === false || resultRec.confirmationRequired === true || resultRec.requiresConfirmation === true)) {
		return { invalidatedKeys, emittedEvents };
	}

	try {
		if (
			toolName === "navigate_crm_ui" ||
			(resultRec && resultRec.uiAction === "navigate_crm_ui")
		) {
			if (resultRec) {
				const navOutcome = executeNavigateCrmUiAction(resultRec, invalidatedKeys, emittedEvents);
				return {
					...navOutcome,
					invalidatedKeys,
					emittedEvents,
				};
			}
			return { invalidatedKeys, emittedEvents };
		}

		const activePatientId =
			readOptionalStringProp(args, "patientId") ??
			(resultRec ? readOptionalStringProp(resultRec, "patientId") : undefined) ??
			usePatientStore.getState().selectedPatientId ??
			useAppStore.getState().activePatientId ??
			undefined;

		const ctx = { toolName, args, resultRec, activePatientId, invalidatedKeys, emittedEvents };
		if (toolName === "crm_call") {
			executeCrmCallSideEffects(ctx);
		} else {
			executeDirectToolSideEffects(ctx);
		}
	} catch (err) {
		clientLogger.warn("[copilotUiActionExecutor] Side effect sync failed", err, { toolName });
	}

	return { invalidatedKeys, emittedEvents };
}

/**
 * Navigates from a `stepOutcome.deepLink.target` string (e.g. `"odontogram:36"`,
 * `"schedule:2026-12-26"`, `"billing"`, `"cashbox"`, `"plans"`, `"emr"`, `"imaging"`)
 * directly into the live CRM view/surface using the canonical navigation pipeline.
 */
export function executeCopilotDeepLink(
	rawTarget: string,
	context?: { readonly patientId?: string | null | undefined },
): boolean {
	const resolvedPatientId =
		context?.patientId ??
		usePatientStore.getState().selectedPatientId ??
		useAppStore.getState().activePatientId ??
		undefined;

	const navPayload = buildDeepLinkNavigationPayload(rawTarget, resolvedPatientId);
	if (!navPayload) return false;

	const outcome = executeCopilotToolSideEffects({
		toolName: "navigate_crm_ui",
		args: navPayload,
		result: { uiAction: "navigate_crm_ui", ...navPayload },
		ok: true,
	});
	return Boolean(outcome.navigatedView || outcome.openedSurface || outcome.selectedTooth);
}
