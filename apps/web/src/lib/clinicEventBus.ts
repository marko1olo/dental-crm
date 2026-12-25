/**
 * apps/web/src/lib/clinicEventBus.ts
 *
 * Типизированная шина клинических и системных событий (SSOT).
 * Полностью заменяет разрозненные legacy CustomEvent на шину событий
 * на типобезопасную in-memory шину с гарантированным cleanup и нулевым DOM-шумом.
 */

import { useEffect, useRef } from "react";
import type { PrimaryWorkspaceView, WorkspaceOverlayStudio } from "@dental/shared";
import type { ToastType } from "../components/GlobalToast.js";

export interface ToastActionPayload {
	readonly label: string;
	readonly onAction: () => void;
	readonly ariaLabel?: string | undefined;
}

export interface ToastPayload {
	readonly type: ToastType;
	readonly text: string;
	readonly duration?: number | undefined;
	readonly action?: ToastActionPayload | undefined;
}

export type ClinicEventDetail = unknown;

export interface ClinicEventMap {
	readonly "studio:open": {
		readonly studio: WorkspaceOverlayStudio;
		readonly pushBackStack?: WorkspaceOverlayStudio | undefined;
	};
	readonly "studio:close": { readonly kind?: WorkspaceOverlayStudio["kind"] | undefined };
	readonly "studio:opened": { readonly kind?: string | undefined; readonly id?: string | undefined } | ClinicEventDetail;
	readonly "studio:closed": { readonly kind?: string | undefined; readonly id?: string | undefined } | ClinicEventDetail;
	readonly "toast:show": ToastPayload;

	readonly "workspace:navigate": {
		readonly view: PrimaryWorkspaceView;
		readonly subTab?: string | undefined;
		readonly entityId?: string | undefined;
	};
	readonly "navigate:finance": ClinicEventDetail;
	readonly "navigate:schedule": ClinicEventDetail;
	readonly "soft-refresh": ClinicEventDetail;

	readonly "patient:select": {
		readonly patientId: string;
		readonly patientName?: string | undefined;
	};
	readonly "patient:updated": ClinicEventDetail;
	readonly "patient:balance-changed": ClinicEventDetail;
	readonly "patient:open-card-modal": ClinicEventDetail;
	readonly "patient:open-recalls-hub": ClinicEventDetail;
	readonly "patient:open-family-wallet": ClinicEventDetail;
	readonly "patient:open-photo-protocol": ClinicEventDetail;
	readonly "patient:open-archive-panel": { readonly patientId?: string | undefined } | ClinicEventDetail;
	readonly "family:data-changed": ClinicEventDetail;
	readonly "staff:switched": ClinicEventDetail;
	readonly "auth:changed": ClinicEventDetail;
	readonly "auth:session-expired": {
		readonly rawUrl?: string | undefined;
		readonly method?: string | undefined;
		readonly reason?: string | undefined;
	};
	readonly "lan:changed": ClinicEventDetail;
	readonly "lan:paired": ClinicEventDetail;
	readonly "branch:changed": ClinicEventDetail;

	readonly "cashbox:open": ClinicEventDetail;
	readonly "cashbox:apply-split": ClinicEventDetail;
	readonly "cashbox:add-service": ClinicEventDetail;
	readonly "cashbox:refresh": ClinicEventDetail;
	readonly "cashbox:updated": ClinicEventDetail;
	readonly "invoice:created": ClinicEventDetail;
	readonly "invoice:settled": ClinicEventDetail;
	readonly "invoices:updated": ClinicEventDetail;
	readonly "billing:add-item": ClinicEventDetail;
	readonly "billing:remove-items": ClinicEventDetail;
	readonly "billing:add-services-to-invoice": ClinicEventDetail;
	readonly "billing:refresh": ClinicEventDetail;
	readonly "payment:completed": ClinicEventDetail;
	readonly "pending-checkout:ready": ClinicEventDetail;
	readonly "service:storno": ClinicEventDetail;

	readonly "emk:insert-protocol": {
		readonly text: string;
		readonly target?: "notes" | "statusLocalis" | "treatment" | undefined;
	};
	readonly "emk:updated": ClinicEventDetail;
	readonly "emk:entry-added": ClinicEventDetail;
	readonly "emk:attachment": ClinicEventDetail;
	readonly "emk:export-snapshot": ClinicEventDetail;
	readonly "protocol:applied": ClinicEventDetail;
	readonly "soap:apply-protocol": ClinicEventDetail;
	readonly "diary:saved": ClinicEventDetail;
	readonly "visit:updated": ClinicEventDetail;
	readonly "visit:tab-change": ClinicEventDetail;
	readonly "visit:completed": ClinicEventDetail;
	readonly "visit:status-changed": ClinicEventDetail;
	readonly "visit:trigger-complete": ClinicEventDetail;
	readonly "visit:undo-restored": ClinicEventDetail;
	readonly "visit:attach-photo": ClinicEventDetail;
	readonly "visit:perspective-changed": ClinicEventDetail;
	readonly "visit:open-informed-consent-modal": ClinicEventDetail;
	readonly "visit:open-endo-modal": ClinicEventDetail;
	readonly "visit:open-warranty-passport": ClinicEventDetail;
	readonly "visit:open-dsd": ClinicEventDetail;
	readonly "visit:open-cito-intake": ClinicEventDetail;

	readonly "odontogram:update": ClinicEventDetail;
	readonly "odontogram:update-tooth": ClinicEventDetail;
	readonly "odontogram:batch-update-tooth": ClinicEventDetail;
	readonly "odontogram:select-tooth": ClinicEventDetail;
	readonly "odontogram:quick-tooth-apply": ClinicEventDetail;
	readonly "odontogram:scan-bound": ClinicEventDetail;
	readonly "odontogram:photo-captured": ClinicEventDetail;
	readonly "photo-protocol:saved": ClinicEventDetail;
	readonly "odontogram:open-orthopedics-panel": ClinicEventDetail;
	readonly "odontogram:open-tooth-clinical-modal": ClinicEventDetail;
	readonly "endo:canals-updated": ClinicEventDetail;
	readonly "endo:continue-stage": ClinicEventDetail;
	readonly "perio:snapshot-saved": ClinicEventDetail;
	readonly "perio:measurements-applied": ClinicEventDetail;
	readonly "perio:toggle": ClinicEventDetail;

	readonly "treatment-plan:reload": ClinicEventDetail;
	readonly "treatment-plan:add-item": ClinicEventDetail;
	readonly "treatment-plan:attachment-added": ClinicEventDetail;
	readonly "treatment-plan:stage-status": ClinicEventDetail;
	readonly "treatment-plan:apply-dsd": ClinicEventDetail;
	readonly "treatment-plan:take-stage-to-visit": ClinicEventDetail;
	readonly "treatment-plan:status-changed": ClinicEventDetail;
	readonly "treatment-plan:approved": ClinicEventDetail;
	readonly "treatment-plan:updated": ClinicEventDetail;
	readonly "treatment-plan:dms-split-applied": ClinicEventDetail;
	readonly "estimate:add-service": ClinicEventDetail;
	readonly "estimate:stage-add": ClinicEventDetail;
	readonly "estimator:toggle": ClinicEventDetail;
	readonly "cart:add-items": ClinicEventDetail;

	readonly "lab:order-created": ClinicEventDetail;
	readonly "labOrder:updated": ClinicEventDetail;
	readonly "lab:order-status-changed": ClinicEventDetail;
	readonly "lab:order-ready": ClinicEventDetail;
	readonly "lab:orders-batch-updated": ClinicEventDetail;
	readonly "lab:order-fitting-confirmed": ClinicEventDetail;
	readonly "lab:apply-shade": ClinicEventDetail;
	readonly "lab:open-order-drawer": ClinicEventDetail;
	readonly "lab:open-order": ClinicEventDetail;

	readonly "schedule:refresh": ClinicEventDetail;
	readonly "schedule:refresh-appointments": ClinicEventDetail;
	readonly "schedule:date-change": ClinicEventDetail;
	readonly "schedule:reservations-updated": ClinicEventDetail;
	readonly "schedule:booking-completed": ClinicEventDetail;
	readonly "schedule:book-stage-appointment": ClinicEventDetail;
	readonly "schedule:stage-appointment-booked": ClinicEventDetail;
	readonly "schedule:quick-appointment-draft": ClinicEventDetail;
	readonly "schedule:quick-booking-overbook": ClinicEventDetail;
	readonly "schedule:book-waitlist-candidate": ClinicEventDetail;
	readonly "schedule:appointment-status-updated": ClinicEventDetail;
	readonly "schedule:chair-doctor-assignments-updated": ClinicEventDetail;
	readonly "schedule:toggle-doctor-presence": ClinicEventDetail;
	readonly "schedule:open-waitlist-for-slot": ClinicEventDetail;
	readonly "schedule:open-doctor-shift-drawer": ClinicEventDetail;
	readonly "schedule:open-chair-range-modal": ClinicEventDetail;
	readonly "schedule:open-cito-intake": ClinicEventDetail;
	readonly "schedule:open-free-slots": ClinicEventDetail;

	readonly "inventory:reload": ClinicEventDetail;
	readonly "inventory:updated": ClinicEventDetail;
	readonly "inventory:writeoff": ClinicEventDetail;
	readonly "inventory:writeoff-batch": ClinicEventDetail;
	readonly "warehouse:material-deducted": ClinicEventDetail;
	readonly "mdlp:background-disposal-queued": ClinicEventDetail;

	readonly "radiology:xray-updated": ClinicEventDetail;
	readonly "radiology:rvg-scan-saved": ClinicEventDetail;
	readonly "radiology:add-imaging-study": ClinicEventDetail;
	readonly "radiology:file-dropped": ClinicEventDetail;
	readonly "radiology:sensor-file-dropped": ClinicEventDetail;
	readonly "radiology:hotfolder-scan-simulated": ClinicEventDetail;
	readonly "radiology:copy-cbct-snapshot": ClinicEventDetail;
	readonly "radiology:load-cbct-volume": ClinicEventDetail;
	readonly "radiology:cbct-defaults-updated": ClinicEventDetail;
	readonly "radiology:webgl-dispose-warn": ClinicEventDetail;
	readonly "radiology:ct-active-changed": ClinicEventDetail;
	readonly "radiology:apply-findings-to-diary": ClinicEventDetail;
	readonly "radiology:open-rvg": ClinicEventDetail;
	readonly "radiology:open-backoffice-modal": ClinicEventDetail;

	readonly "copilot:toggle": ClinicEventDetail;
	readonly "copilot:open": ClinicEventDetail;
	readonly "copilot:close": ClinicEventDetail;
	readonly "copilot:fill-input": ClinicEventDetail;
	readonly "copilot:agent-action-confirmed": ClinicEventDetail;
	readonly "copilot:toggle-chairside-hud": ClinicEventDetail;
	readonly "copilot:open-chairside-hud": ClinicEventDetail;
	readonly "copilot:close-chairside-hud": ClinicEventDetail;
	readonly "copilot:open-protocols-catalog": ClinicEventDetail;
	readonly "copilot:toggle-tp": ClinicEventDetail;
	readonly "copilot:open-tp": ClinicEventDetail;
	readonly "copilot:close-tp": ClinicEventDetail;
	readonly "voice:open": ClinicEventDetail;
	readonly "voice:close": ClinicEventDetail;
	readonly "voice:toggle": ClinicEventDetail;
	readonly "prescription:insert-to-diary": ClinicEventDetail;

	readonly "telephony:incoming-call": ClinicEventDetail;
	readonly "telephony:mock-incoming": ClinicEventDetail;

	readonly "ui:search-patient": ClinicEventDetail;
	readonly "ui:open-omnibar": ClinicEventDetail;
	readonly "ui:close-omnibar": ClinicEventDetail;
	readonly "ui:open-command-hud": ClinicEventDetail;
	readonly "ui:open-command-hub": ClinicEventDetail;
	readonly "ui:open-command-palette": ClinicEventDetail;
	readonly "ui:open-shortcuts": ClinicEventDetail;
	readonly "ui:open-help": ClinicEventDetail;
	readonly "ui:open-welcome-slideshow": {
		readonly role?: string | undefined;
		readonly clinicMode?: string | undefined;
	} | undefined;
	readonly "ui:soft-screen-beacon": {
		readonly id: string;
		readonly title: string;
		readonly description: string;
		readonly targetSelector?: string | undefined;
		readonly articleId?: string | undefined;
	} | null;
	readonly "ui:open-theme-switcher": ClinicEventDetail;
	readonly "ui:open-analytics-studio": ClinicEventDetail;
	readonly "ui:open-lan-qr": ClinicEventDetail;
	readonly "ui:close-modals": ClinicEventDetail;
	readonly "ui:close-all-surfaces": ClinicEventDetail;
	readonly "ui:close-drawers": ClinicEventDetail;
	readonly "ui:close-drawer": ClinicEventDetail;
	readonly "ui:privacy-shield-toggled": ClinicEventDetail;
	readonly "ui:start-doctor-tour": ClinicEventDetail;
	readonly "ui:quest-action-completed": ClinicEventDetail;
	readonly "ui:quest-progress-updated": ClinicEventDetail;
	readonly "ui:print-active-document": ClinicEventDetail;
	readonly "ui:save-card": ClinicEventDetail;
	readonly "ui:escape-pressed": ClinicEventDetail;
	readonly "ui:perf-state-changed": ClinicEventDetail;
	readonly "ui:clipboard-image-pasted": ClinicEventDetail;
	readonly "ui:dms-letter-attached": ClinicEventDetail;

	readonly "clinical:entity-sync": ClinicEventDetail;
	readonly "clinical:toggle-estimator": ClinicEventDetail;
	readonly "clinical:toggle-perio": ClinicEventDetail;
	readonly "clinical:open-dropzone-folder": ClinicEventDetail;
	readonly "clinical:open-radiology-viewer": ClinicEventDetail;
	readonly "clinical:open-radiology": ClinicEventDetail;
	readonly "clinical:open-radiology-referral": ClinicEventDetail;
	readonly "clinical:open-clinical-templates": ClinicEventDetail;
	readonly "clinical:open-pricelist": ClinicEventDetail;

	readonly "desktop:soft-refresh": ClinicEventDetail;
	readonly "desktop:print-request": ClinicEventDetail;
	readonly "desktop:save-request": ClinicEventDetail;
	readonly "desktop:search-request": ClinicEventDetail;
	readonly "desktop:escape-request": ClinicEventDetail;
	readonly "desktop:hardware-back": ClinicEventDetail;
	readonly "desktop:shortcut": ClinicEventDetail;
	readonly "desktop:api-base-url-changed": ClinicEventDetail;
	readonly "desktop:media-synced": ClinicEventDetail;
	readonly "desktop:emergency-flush": ClinicEventDetail;
	readonly "desktop:fcm-wake-up": ClinicEventDetail;
	readonly "desktop:barcode-scanned": ClinicEventDetail;
	readonly "desktop:usb-barcode-scanned": ClinicEventDetail;
	readonly "desktop:procedural-audio-played": ClinicEventDetail;
	readonly "desktop:network-online": ClinicEventDetail;
	readonly "desktop:demo-role-switched": ClinicEventDetail;
	readonly "desktop:new-appointment": ClinicEventDetail;
	readonly "desktop:open-odontogram": ClinicEventDetail;
	readonly "desktop:clinical-rules": ClinicEventDetail;
	readonly "desktop:open-visiograph": ClinicEventDetail;
	readonly "desktop:open-treatment-plan": ClinicEventDetail;
	readonly "desktop:open-checkout": ClinicEventDetail;
	readonly "desktop:open-documents": ClinicEventDetail;
	readonly "desktop:print-active-diary": ClinicEventDetail;

	readonly "cross-tab:visit-status-changed": ClinicEventDetail;
	readonly "cross-tab:patient-balance-changed": ClinicEventDetail;
	readonly "cross-tab:clinical-entity-changed": ClinicEventDetail;
	readonly "cross-tab:auth-logout": ClinicEventDetail;
	readonly "cross-tab:staff-switched": ClinicEventDetail;
	readonly "cross-tab:branch-switched": ClinicEventDetail;
	readonly "shortcuts:open": undefined;
}

type BusHandler = (payload: unknown) => void;
const listenersByEvent = new Map<keyof ClinicEventMap, Set<BusHandler>>();
const wildcardListeners = new Set<(eventName: keyof ClinicEventMap, payload: unknown) => void>();

export function emitClinicEvent<K extends keyof ClinicEventMap>(
	eventName: K,
	...args: undefined extends ClinicEventMap[K] ? [detail?: ClinicEventMap[K]] : [detail: ClinicEventMap[K]]
): void {
	const detail = (args[0] ?? undefined) as ClinicEventMap[K];
	const handlers = listenersByEvent.get(eventName);
	if (handlers && handlers.size > 0) {
		for (const handler of Array.from(handlers)) {
			handler(detail);
		}
	}
	if (wildcardListeners.size > 0) {
		for (const listener of Array.from(wildcardListeners)) {
			listener(eventName, detail);
		}
	}
}

export function onClinicEvent<K extends keyof ClinicEventMap>(
	eventName: K,
	handler: (payload: ClinicEventMap[K]) => void,
): () => void {
	let handlers = listenersByEvent.get(eventName);
	if (!handlers) {
		handlers = new Set<BusHandler>();
		listenersByEvent.set(eventName, handlers);
	}
	const wrapped: BusHandler = (payload) => {
		handler(payload as ClinicEventMap[K]);
	};
	handlers.add(wrapped);
	return () => {
		const current = listenersByEvent.get(eventName);
		if (!current) return;
		current.delete(wrapped);
		if (current.size === 0) {
			listenersByEvent.delete(eventName);
		}
	};
}

export function onAnyClinicEvent(
	handler: (eventName: keyof ClinicEventMap, payload: unknown) => void,
): () => void {
	wildcardListeners.add(handler);
	return () => {
		wildcardListeners.delete(handler);
	};
}

let pendingStudioNavigation: {
	studio: WorkspaceOverlayStudio;
	pushBackStack?: WorkspaceOverlayStudio | undefined;
} | null = null;

export function consumePendingStudioNavigation(): {
	studio: WorkspaceOverlayStudio;
	pushBackStack?: WorkspaceOverlayStudio | undefined;
} | null {
	const next = pendingStudioNavigation;
	pendingStudioNavigation = null;
	return next;
}

/**
 * Плоский переход в студию (Max Modal Depth = 1) с опциональной записью в стек возврата.
 */
export function navigateToStudio(
	studio: WorkspaceOverlayStudio,
	pushBackStack?: WorkspaceOverlayStudio,
): void {
	pendingStudioNavigation = { studio, pushBackStack };
	emitClinicEvent("studio:open", {
		studio,
		...(pushBackStack !== undefined ? { pushBackStack } : {}),
	});
}

export function useClinicEvent<K extends keyof ClinicEventMap>(
	eventName: K,
	handler: (payload: ClinicEventMap[K]) => void,
): void {
	const handlerRef = useRef(handler);
	handlerRef.current = handler;

	useEffect(() => {
		return onClinicEvent(eventName, (payload) => {
			handlerRef.current(payload);
		});
	}, [eventName]);
}
