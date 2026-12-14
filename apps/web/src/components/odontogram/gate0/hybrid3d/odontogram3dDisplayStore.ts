/**
 * DENTE Dental CRM — Reactive Display Preferences Store for Hybrid 3D Odontogram
 * Synchronizes renderMode ("raster3d" | "vector25d") and showGingivalMargin across
 * DisplayModesToggles and WheelerToothArch without breaking existing toolbar prop contracts.
 */

import { create } from "zustand";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import type { OdontogramRenderMode } from "./tooth3dAnchorManifest";

const STORAGE_KEY = "dente_odontogram_3d_display_prefs_v1";

interface StoredDisplayPrefs {
	readonly renderMode: OdontogramRenderMode;
	readonly showGingivalMargin: boolean;
}

function readInitialPrefs(): StoredDisplayPrefs {
	const defaults: StoredDisplayPrefs = {
		renderMode: "raster3d",
		showGingivalMargin: true,
	};
	if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
		return defaults;
	}
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return defaults;
		const parsed: unknown = JSON.parse(raw);
		if (!isPlainRecord(parsed)) return defaults;
		const renderMode: OdontogramRenderMode =
			parsed.renderMode === "vector25d" || parsed.renderMode === "raster3d"
				? parsed.renderMode
				: "raster3d";
		const showGingivalMargin =
			typeof parsed.showGingivalMargin === "boolean" ? parsed.showGingivalMargin : true;
		return { renderMode, showGingivalMargin };
	} catch (err) {
		if (typeof console !== "undefined") {
			console.warn("[odontogram3dDisplayStore] Failed to parse stored display prefs:", err);
		}
		return defaults;
	}
}

function persistPrefs(prefs: StoredDisplayPrefs): void {
	if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
		return;
	}
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
	} catch (err) {
		if (typeof console !== "undefined") {
			console.warn("[odontogram3dDisplayStore] Failed to persist display prefs:", err);
		}
	}
}

export interface Odontogram3dDisplayState {
	readonly renderMode: OdontogramRenderMode;
	readonly showGingivalMargin: boolean;
	readonly setRenderMode: (mode: OdontogramRenderMode) => void;
	readonly toggleRenderMode: () => void;
	readonly setShowGingivalMargin: (show: boolean) => void;
	readonly toggleGingivalMargin: () => void;
}

const initial = readInitialPrefs();

export const useOdontogram3dDisplayStore = create<Odontogram3dDisplayState>((set, get) => ({
	renderMode: initial.renderMode,
	showGingivalMargin: initial.showGingivalMargin,
	setRenderMode: (renderMode) => {
		set({ renderMode });
		persistPrefs({ renderMode, showGingivalMargin: get().showGingivalMargin });
	},
	toggleRenderMode: () => {
		const next: OdontogramRenderMode = get().renderMode === "raster3d" ? "vector25d" : "raster3d";
		set({ renderMode: next });
		persistPrefs({ renderMode: next, showGingivalMargin: get().showGingivalMargin });
	},
	setShowGingivalMargin: (showGingivalMargin) => {
		set({ showGingivalMargin });
		persistPrefs({ renderMode: get().renderMode, showGingivalMargin });
	},
	toggleGingivalMargin: () => {
		const next = !get().showGingivalMargin;
		set({ showGingivalMargin: next });
		persistPrefs({ renderMode: get().renderMode, showGingivalMargin: next });
	},
}));
