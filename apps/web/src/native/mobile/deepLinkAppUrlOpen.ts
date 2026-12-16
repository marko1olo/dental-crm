/**
 * DENTE CRM — Capacitor appUrlOpen Deep-Link Router (Layer 2)
 *
 * Makes the `dente://` URL scheme (Android intent-filter in
 * android/app/src/main/AndroidManifest.xml) actually navigate. The listener
 * deliberately owns no hash parsing of its own: it translates a `dente://`
 * payload into the canonical `#token?params` hash and lets the existing
 * hashchange -> ModalOrchestrator.syncFromLocation pipeline route it through
 * the single codec (router/routeResolver.ts, part 18).
 *
 * Token map (verified against routeResolver.resolveStudioOverlay /
 * resolvePrimaryViewFromToken):
 * - open-visit    -> #visit?patientId&visitId            (primary view "visit")
 * - open-patient  -> #patient-card?patientId             (patient_card studio)
 * - open-invoice  -> #checkout?invoiceId&patientId       (cashbox/checkout studio)
 * - open-tax-cert -> #tax-certificate?patientId          (documents view, subTab tax_certificate)
 * - open-sanpin   -> #sanpin                             (sanpin studio)
 */

import { logger } from "../../utils/logger";
import { loadCapacitorApp } from "./capacitorPlugins";
import { isNativePlatform } from "./platform";
import { parseDenteDeepLink } from "./shareAndDeepLinkBridge";
import type { DenteDeepLinkPayload } from "./types";

function buildHash(token: string, params: Record<string, string>): string {
	const keys = Object.keys(params);
	if (keys.length === 0) return `#${token}`;
	const qs = new URLSearchParams(params).toString();
	return `#${token}?${qs}`;
}

/**
 * Pure dente:// payload -> canonical hash route. Returns null when the payload
 * carries no actionable target (unknown action, patient link without an id),
 * meaning "just bring the app to the foreground".
 */
export function denteDeepLinkToHash(payload: DenteDeepLinkPayload): string | null {
	const patientId = payload.patientId || payload.params.patientId || payload.params.patient_id || payload.params.pid;

	switch (payload.action) {
		case "open-visit": {
			const visitId = payload.visitId || payload.params.visitId || payload.params.visit_id || payload.params.vid;
			const params: Record<string, string> = {};
			if (patientId) params.patientId = patientId;
			if (visitId) params.visitId = visitId;
			return buildHash("visit", params);
		}
		case "open-patient":
			return patientId ? buildHash("patient-card", { patientId }) : null;
		case "open-invoice": {
			const invoiceId =
				payload.invoiceId || payload.params.invoiceId || payload.params.invoice_id || payload.params.iid;
			const params: Record<string, string> = {};
			if (invoiceId) params.invoiceId = invoiceId;
			if (patientId) params.patientId = patientId;
			return buildHash("checkout", params);
		}
		case "open-tax-cert":
			return buildHash("tax-certificate", patientId ? { patientId } : {});
		case "open-sanpin":
			return "#sanpin";
		default:
			return null;
	}
}

function applyDeepLinkHash(nextHash: string | null): void {
	if (!nextHash || typeof window === "undefined") return;
	if (window.location.hash === nextHash) return;
	// Assigning location.hash fires hashchange, which ModalOrchestrator forwards
	// to modalOrchestratorStore.syncFromLocation -> resolveClinicRoute.
	window.location.hash = nextHash;
}

/**
 * Registers the Capacitor App plugin listener on native platforms and handles
 * a cold-start launch url. Returns an unsubscribe function; on web/desktop
 * builds this is a no-op returning a no-op.
 */
export async function registerDenteDeepLinkListener(): Promise<() => void> {
	if (typeof window === "undefined" || !isNativePlatform()) return () => {};

	const App = await loadCapacitorApp();
	if (!App) return () => {};

	const handleUrl = (url: string | undefined | null): void => {
		if (!url) return;
		const payload = parseDenteDeepLink(url);
		if (!payload) {
			logger.warn("[DeepLink] ignored unparseable app url", { url });
			return;
		}
		const nextHash = denteDeepLinkToHash(payload);
		logger.info("[DeepLink] dente:// routed", { action: payload.action, nextHash });
		applyDeepLinkHash(nextHash);
	};

	try {
		const launch = await App.getLaunchUrl();
		handleUrl(launch?.url);
	} catch (err: unknown) {
		logger.warn("[DeepLink] getLaunchUrl failed", { error: String(err) });
	}

	const listener = await App.addListener("appUrlOpen", (event) => handleUrl(event.url));
	return () => {
		void listener.remove();
	};
}
