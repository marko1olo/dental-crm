import type { RestorativeMaterialKey } from "../anatomicalGeometriesTypes";
import type { ToothState } from "./toothChartTypes";
import { getFilledToothColors, getCrownToothColors, scopeToothGradientUrl } from "./colors/toothMaterialColors";
import { getPathologyToothColors } from "./colors/toothPathologyColors";

export interface ToothVisualProps {
	fill: string;
	crownFill: string;
	rootFill: string;
	stroke: string;
	opacity: string;
	isPulsing?: boolean | undefined;
	isMissing?: boolean | undefined;
	badgeColor: string;
	badgeBg: string;
	badgeText: string;
	collarFill?: string | undefined;
	canalFill?: string | undefined;
	canalGlow?: string | undefined;
}

export const getToothColors = (
	state: ToothState,
	material: RestorativeMaterialKey | undefined,
	idPrefix: string,
): ToothVisualProps => {
	const stateStr: string = state;

	if (stateStr === "Filled" || stateStr === "done") {
		return getFilledToothColors(material, idPrefix);
	}

	if (stateStr === "Crown" || stateStr === "crown") {
		return getCrownToothColors(material, idPrefix);
	}

	const pathologyColors = getPathologyToothColors(stateStr, idPrefix);
	if (pathologyColors) {
		return pathologyColors;
	}

	const enamelHealthy = scopeToothGradientUrl(idPrefix, "dente-enamel-healthy");
	const rootDentin = scopeToothGradientUrl(idPrefix, "dente-root-dentin");

	return {
		fill: enamelHealthy,
		crownFill: enamelHealthy,
		rootFill: rootDentin,
		stroke: "var(--tooth-root-stroke)",
		opacity: "1",
		badgeColor: "#10b981",
		badgeBg: "rgba(16, 185, 129, 0.12)",
		badgeText: "#059669",
	};
};
