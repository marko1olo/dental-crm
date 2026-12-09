import type { WorkspaceCommonProps } from "../../workspaceTypes";
import type { ImplantBrandKey } from "../../../../implantSafetyEngine";

export interface ImplantWorkspaceProps extends WorkspaceCommonProps {
	readonly implantSubLayout?: "mpr_plus_plan" | "pano_plus_cross" | undefined;
}

export const IMPLANT_BRANDS: readonly { key: ImplantBrandKey; label: string }[] = [
	{ key: "straumann", label: "Конус S1" },
	{ key: "nobel_biocare", label: "Актив N2" },
	{ key: "osstem", label: "Универсальный" },
	{ key: "dentium", label: "Классик D4" },
	{ key: "mis", label: "Гекс M5" },
];
