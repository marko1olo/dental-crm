/**
 * DENTE Dental CRM — Chairside 2nd Patient Monitor Controller (H5)
 *
 * Manages secondary clinic display / tablet companion scenes (`idle_clinic_brand`,
 * `treatment_plan_compare`, `imaging_preview`, `sbp_qr_pay`, `sign_document`)
 * with strict Zero-Leak Patient Privacy Shield on patient change/reset.
 */

const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("SecondDisplayController");

let activeSceneState = {
	mode: "idle_clinic_brand",
	title: "Добро пожаловать в клинику",
	privacyMasked: true,
	updatedAt: new Date().toISOString(),
};

let activePatientContextId = null;
let secondWindowRef = null;
const sceneListeners = new Set();

function notifySceneListeners(state) {
	for (const listener of sceneListeners) {
		try {
			listener(state);
		} catch (err) {
			logger.warn("Second display listener error", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	if (secondWindowRef && !secondWindowRef.isDestroyed?.()) {
		try {
			secondWindowRef.webContents?.send("dente:second-display-state", state);
		} catch (err) {
			logger.warn("Failed sending scene state to second Electron window", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
}

function getAvailableDisplaysSafe(electronScreen) {
	try {
		const scr = electronScreen || require("electron")?.screen;
		if (!scr || typeof scr.getAllDisplays !== "function") {
			return [];
		}
		const primary = typeof scr.getPrimaryDisplay === "function" ? scr.getPrimaryDisplay() : null;
		return scr.getAllDisplays().map((d) => ({
			id: String(d.id),
			label: d.label || `Display ${d.id}`,
			bounds: d.bounds,
			isPrimary: primary ? d.id === primary.id : false,
		}));
	} catch (err) {
		logger.warn("Failed to enumerate available displays", {
			error: err instanceof Error ? err.message : String(err),
		});
		return [];
	}
}

function resetSecondDisplayToIdle(clinicBrandTitle = "Добро пожаловать в клинику") {
	activePatientContextId = null;
	activeSceneState = {
		mode: "idle_clinic_brand",
		title: clinicBrandTitle,
		privacyMasked: true,
		updatedAt: new Date().toISOString(),
	};
	notifySceneListeners(activeSceneState);
	return activeSceneState;
}

function updateSecondDisplayScene(nextScene, options = {}) {
	const nextPatientId = options.patientId ?? null;
	// Zero-Leak Patient Privacy Shield: if patient changed without explicit reset, scrub previous scene first
	if (
		activePatientContextId &&
		nextPatientId &&
		activePatientContextId !== nextPatientId
	) {
		resetSecondDisplayToIdle(options.clinicBrandTitle);
	}
	activePatientContextId = nextPatientId ?? activePatientContextId;

	activeSceneState = {
		mode: nextScene.mode || "idle_clinic_brand",
		title: String(nextScene.title || "Клинический экран"),
		...(nextScene.subtitle ? { subtitle: String(nextScene.subtitle) } : {}),
		...(typeof nextScene.amountKopecks === "number"
			? { amountKopecks: Math.round(nextScene.amountKopecks) }
			: {}),
		...(nextScene.qrPayload ? { qrPayload: String(nextScene.qrPayload) } : {}),
		...(nextScene.imageUrl ? { imageUrl: String(nextScene.imageUrl) } : {}),
		...(nextScene.documentSummary
			? { documentSummary: String(nextScene.documentSummary) }
			: {}),
		privacyMasked: nextScene.mode === "idle_clinic_brand",
		updatedAt: new Date().toISOString(),
	};
	notifySceneListeners(activeSceneState);
	return activeSceneState;
}

function getSecondDisplayScene() {
	return activeSceneState;
}

function subscribeSecondDisplayChanges(listener) {
	sceneListeners.add(listener);
	return () => sceneListeners.delete(listener);
}

function attachSecondDisplayWindow(win) {
	secondWindowRef = win || null;
}

module.exports = {
	getAvailableDisplaysSafe,
	resetSecondDisplayToIdle,
	updateSecondDisplayScene,
	getSecondDisplayScene,
	subscribeSecondDisplayChanges,
	attachSecondDisplayWindow,
};
