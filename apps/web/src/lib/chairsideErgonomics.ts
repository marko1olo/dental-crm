/**
 * chairsideErgonomics.ts — Elite Clinical Ergonomics & Hardware Integration Suite.
 *
 * Implements 4 non-obvious chairside superpowers for desktop runtime and web app:
 * 1. Global Clipboard Image Interception ("Ctrl+V Paste Anywhere") [via chairsideClipboardAndBarcode]
 * 2. Privacy Shield Quick Toggle ("Alt+H / Ctrl+Shift+H / Alt+Р" Show Monitor to Patient)
 * 3. Hardware Barcode & DataMatrix Sniffer ("Честный Знак" Protection) [via chairsideClipboardAndBarcode]
 * 4. Procedural Tactile Acoustic Earcons (Web Audio API synthesis, 0 bytes assets)
 *
 * Constitution: THE_HAMMER_MASTER_PROMPT.md, AGENTS.md, DESIGNER_VISUAL_INQUISITION_BIBLE.md
 */

import { clientLogger } from "../services/logging/clientLogger";
import { emitClinicEvent } from "./clinicEventBus";
import {
	playTactileEarcon,
	type TactileEarconType,
} from "./intercomSound";

// ============================================================================
// 1. TACTILE ACOUSTIC EARCONS (SSOT re-export from intercomSound.ts)
// ============================================================================

export { playTactileEarcon, type TactileEarconType };

// ============================================================================
// 2. PRIVACY SHIELD QUICK TOGGLE ("Alt+H / Ctrl+Shift+H" Show Monitor to Patient)
// ============================================================================

export const DENTE_PRIVACY_SHIELD_STORAGE_KEY = "dente_patient_privacy_active";
export const DENTE_PRIVACY_SHIELD_LOCKED_KEY = "dente_privacy_shield_locked";
export const DENTE_PRIVACY_SHIELD_ATTR = "data-dente-privacy-shield";
export const PRIVACY_SHIELD_EXEMPT_SELECTOR =
	'button, input, textarea, select, #topbar-patient-privacy-btn, [data-testid="topbar-patient-privacy-btn"], [data-testid="privacy-shield-active-indicator"], [data-testid="global-toast"], .sa-toast';

/**
 * Matches concrete currency amounts (₽, $, €, ₸, £, руб./рублей/рубль, UZS, KZT, USD, EUR, RUB, BYN)
 * while avoiding clinical false positives like «рубец», «трубка», «грубый», bare column headers,
 * and JS/template variables like `$price`.
 */
export const CURRENCY_AMOUNT_RE =
	/(?:[₽$€₸£]\s*-?\d|\d[\s\u00a0\u202f]*[₽$€₸£](?![\p{L}_])|\d[\d\s.,\u00a0\u202f]*(?:руб(?:л(?:ь|я|ей|ю|ём|ями|ях)|\.?)|UZS|KZT|USD|EUR|RUB|BYN)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:UZS|KZT|USD|EUR|RUB|BYN)\s+-?\d)/iu;

export function isSensitiveCurrencyText(text: string): boolean {
	return CURRENCY_AMOUNT_RE.test(text);
}

/**
 * Synchronizes DOM privacy attributes and auto-masked currency leaf nodes
 * without touching storage or playing audio (safe for mount hydration).
 */
export function syncPatientPrivacyShieldDom(active: boolean): void {
	if (typeof document === "undefined") return;

	if (active) {
		document.documentElement.setAttribute(DENTE_PRIVACY_SHIELD_ATTR, "active");
		document.documentElement.setAttribute("data-patient-privacy", "true");
		if (typeof document.querySelectorAll !== "function") return;
		const candidateNodes = document.querySelectorAll("span, td, div, strong, b, p");
		candidateNodes.forEach((node) => {
			if (
				node.children.length === 0 &&
				node.textContent &&
				isSensitiveCurrencyText(node.textContent) &&
				!node.closest(PRIVACY_SHIELD_EXEMPT_SELECTOR)
			) {
				node.setAttribute("data-privacy-auto-masked", "true");
			}
		});
		return;
	}

	document.documentElement.removeAttribute(DENTE_PRIVACY_SHIELD_ATTR);
	document.documentElement.removeAttribute("data-patient-privacy");
	if (typeof document.querySelectorAll !== "function") return;
	document.querySelectorAll('[data-privacy-auto-masked="true"]').forEach((node) => {
		node.removeAttribute("data-privacy-auto-masked");
	});
}

/**
 * Checks whether Patient Privacy Shield is currently active.
 */
export function isPatientPrivacyShieldActive(): boolean {
	if (typeof document === "undefined") return false;
	const isAttrActive =
		document.documentElement.getAttribute(DENTE_PRIVACY_SHIELD_ATTR) === "active" ||
		document.documentElement.getAttribute("data-patient-privacy") === "true";
	if (isAttrActive) return true;
	try {
		return typeof localStorage !== "undefined" && localStorage.getItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY) === "true";
	} catch (err: unknown) {
		clientLogger.warn("chairsideErgonomics", "Failed to read privacy shield storage", {
			error: err instanceof Error ? err.message : String(err),
		});
		return false;
	}
}

/**
 * Toggles Patient Privacy Shield state.
 * When active, masks financial debts, wholesale cost prices, and private notes.
 */
export function togglePatientPrivacyShield(forceState?: boolean): boolean {
	if (typeof document === "undefined") return false;

	const currentState = isPatientPrivacyShieldActive();
	const nextState = typeof forceState === "boolean" ? forceState : !currentState;

	if (nextState) {
		syncPatientPrivacyShieldDom(true);
		try {
			localStorage.setItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY, "true");
			sessionStorage.setItem(DENTE_PRIVACY_SHIELD_STORAGE_KEY, "true");
		} catch (err: unknown) {
			clientLogger.warn("chairsideErgonomics", "Failed to persist privacy shield active state", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	} else {
		syncPatientPrivacyShieldDom(false);
		try {
			localStorage.removeItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
			sessionStorage.removeItem(DENTE_PRIVACY_SHIELD_STORAGE_KEY);
		} catch (err: unknown) {
			clientLogger.warn("chairsideErgonomics", "Failed to clear privacy shield storage state", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	playTactileEarcon("privacy");

	if (typeof window !== "undefined") {
		emitClinicEvent("ui:privacy-shield-toggled", { active: nextState, timestamp: Date.now() });
	}

	return nextState;
}

export interface PrivacyShieldHotkeyOptions {
	onToggle?: (active: boolean) => void;
}

/**
 * Global keyboard listener for Alt+H, Alt+Р, Ctrl+Shift+H.
 * Doctor can flip monitor towards patient with 1 hotkey without exposing sensitive figures.
 */
export function setupPrivacyShieldHotkey(options: PrivacyShieldHotkeyOptions = {}): () => void {
	if (typeof window === "undefined") return () => {};

	const handleKeyDown = (e: KeyboardEvent): void => {
		if (e.repeat) return;

		const keyLower = e.key.toLowerCase();
		// Alt+H or Alt+Р (Russian layout) or Ctrl+Shift+H
		const isAltH =
			e.altKey && !e.ctrlKey && !e.metaKey && (keyLower === "h" || keyLower === "р" || e.code === "KeyH");
		const isCtrlShiftH =
			(e.ctrlKey || e.metaKey) && e.shiftKey && (keyLower === "h" || keyLower === "р" || e.code === "KeyH");

		if (isAltH || isCtrlShiftH) {
			e.preventDefault();
			e.stopPropagation();
			const newState = togglePatientPrivacyShield();
			if (options.onToggle) {
				options.onToggle(newState);
			}
		}
	};

	window.addEventListener("keydown", handleKeyDown, { capture: true });
	return () => {
		window.removeEventListener("keydown", handleKeyDown, { capture: true });
	};
}

// ============================================================================
// 3. RE-EXPORTS FROM CLIPBOARD & BARCODE SUBMODULE
// ============================================================================

export {
	MAX_CLIPBOARD_IMAGE_BYTES,
	classifyBarcode,
	setupClipboardImagePaste,
	setupHardwareBarcodeSniffer,
	type BarcodeKind,
	type BarcodeSnifferOptions,
	type ClipboardPasteOptions,
	type PastedImageDetail,
	type ScannedBarcodeDetail,
} from "./chairsideClipboardAndBarcode";
