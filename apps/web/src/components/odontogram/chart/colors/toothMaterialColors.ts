import type { RestorativeMaterialKey } from "../../anatomicalGeometriesTypes";
import type { ToothVisualProps } from "../ToothColors";

/**
 * Resolves a scoped SVG gradient URL (`url(#<idPrefix>-<id>)`).
 * Never emits an unisolated bare `url(#dente-...)` reference (Mandate 8ar).
 */
export function scopeToothGradientUrl(idPrefix: string, id: string): string {
	const normalized = typeof idPrefix === "string" ? idPrefix.trim() : "";
	if (!normalized) {
		throw new Error(
			`SVG gradient "#${id}" requires a non-empty idPrefix (Mandate 8ar: isolate every SVG #id / url(#...))`,
		);
	}
	return `url(#${normalized}-${id})`;
}

export function getFilledToothColors(material: RestorativeMaterialKey | undefined, idPrefix: string): ToothVisualProps {
	const rootDentin = scopeToothGradientUrl(idPrefix, "dente-root-dentin");
	if (material === "amalgam") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "amalgam-metal-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#334155",
			opacity: "1",
			badgeColor: "#64748b",
			badgeBg: "rgba(100, 116, 139, 0.15)",
			badgeText: "#475569",
		};
	}
	if (material === "ceramic_emax") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "ceramic-emax-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#0284c7",
			opacity: "1",
			badgeColor: "#38bdf8",
			badgeBg: "rgba(56, 189, 248, 0.15)",
			badgeText: "#0284c7",
		};
	}
	if (material === "gold") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "gold-crown-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#b45309",
			opacity: "1",
			badgeColor: "#f59e0b",
			badgeBg: "rgba(245, 158, 11, 0.15)",
			badgeText: "#b45309",
		};
	}
	const fillUrl = scopeToothGradientUrl(idPrefix, "composite-fill-gradient");
	return {
		fill: fillUrl,
		crownFill: fillUrl,
		rootFill: rootDentin,
		stroke: "#0d9488",
		opacity: "1",
		badgeColor: "#10b981",
		badgeBg: "rgba(16, 185, 129, 0.15)",
		badgeText: "#0f766e",
	};
}

export function getCrownToothColors(material: RestorativeMaterialKey | undefined, idPrefix: string): ToothVisualProps {
	const rootDentin = scopeToothGradientUrl(idPrefix, "dente-root-dentin");
	if (material === "gold") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "gold-crown-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#d97706",
			collarFill: scopeToothGradientUrl(idPrefix, "gold-ridge-burnish"),
			opacity: "1",
			badgeColor: "#f59e0b",
			badgeBg: "rgba(245, 158, 11, 0.15)",
			badgeText: "#b45309",
		};
	}
	if (material === "pfm_crown") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "pfm-crown-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#3b82f6",
			collarFill: scopeToothGradientUrl(idPrefix, "pfm-metal-collar"),
			opacity: "1",
			badgeColor: "#2563eb",
			badgeBg: "rgba(37, 99, 235, 0.15)",
			badgeText: "#1d4ed8",
		};
	}
	if (material === "ceramic_emax") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "ceramic-emax-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#38bdf8",
			collarFill: fillUrl,
			opacity: "1",
			badgeColor: "#38bdf8",
			badgeBg: "rgba(56, 189, 248, 0.15)",
			badgeText: "#0284c7",
		};
	}
	if (material === "zirconia") {
		const fillUrl = scopeToothGradientUrl(idPrefix, "zirconia-crown-gradient");
		return {
			fill: fillUrl,
			crownFill: fillUrl,
			rootFill: rootDentin,
			stroke: "#10b981",
			collarFill: scopeToothGradientUrl(idPrefix, "dente-cervical-collar"),
			opacity: "1",
			badgeColor: "#10b981",
			badgeBg: "rgba(16, 185, 129, 0.15)",
			badgeText: "#059669",
		};
	}
	const fillUrl = scopeToothGradientUrl(idPrefix, "gold-crown-gradient");
	return {
		fill: fillUrl,
		crownFill: fillUrl,
		rootFill: rootDentin,
		stroke: "#d97706",
		collarFill: scopeToothGradientUrl(idPrefix, "gold-ridge-burnish"),
		opacity: "1",
		badgeColor: "#f59e0b",
		badgeBg: "rgba(245, 158, 11, 0.15)",
		badgeText: "#b45309",
	};
}
