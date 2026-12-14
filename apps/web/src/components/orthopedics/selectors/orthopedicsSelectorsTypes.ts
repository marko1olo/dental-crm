import type { StandardZtlPreset } from "../orthopedicCatalogData.js";
import type { CanonicalManufacturing5StageItem } from "../../lab/labMath.js";

export interface OrthopedicsZtlSelectorsProps {
	readonly activeZtlPresetId: string;
	readonly onSelectZtlPreset: (preset: StandardZtlPreset) => void;
	readonly preparationMargin: string;
	readonly onSelectPreparationMargin: (marginId: string, marginLabel: string) => void;
	readonly selectedStageId: string;
	readonly onSelectStage: (stage: CanonicalManufacturing5StageItem) => void;
	readonly stumpShade?: string | undefined;
	readonly onSelectStumpShade?: ((shade: string) => void) | undefined;
	readonly fixationType?: "cement" | "screw" | "clasp" | undefined;
	readonly onSelectFixationType?: ((type: "cement" | "screw" | "clasp") => void) | undefined;
	readonly cementBrand?: string | undefined;
	readonly onSelectCementBrand?: ((brand: string) => void) | undefined;
	readonly hasAntagonists?: boolean | undefined;
	readonly onToggleAntagonists?: ((hasAntagonists: boolean) => void) | undefined;
	readonly grossPriceKopecks?: bigint | undefined;
	readonly ztlCostKopecks?: bigint | undefined;
	readonly materialsCostKopecks?: bigint | undefined;
	readonly netMarginKopecks?: bigint | undefined;
	readonly marginPercent?: number | undefined;
	readonly dueDate?: string | undefined;
	readonly onChangeDueDate?: ((date: string) => void) | undefined;
	readonly articulatorType?: "bio_art" | "kavo_protar" | "average_anatomical" | undefined;
	readonly onSelectArticulatorType?: ((type: "bio_art" | "kavo_protar" | "average_anatomical") => void) | undefined;
	readonly hasFacebow?: boolean | undefined;
	readonly onToggleFacebow?: ((hasFacebow: boolean) => void) | undefined;
	readonly guidanceType?: "canine_guidance" | "group_function" | "mutually_protected" | "balanced_articulation" | undefined;
	readonly onSelectGuidanceType?: ((type: "canine_guidance" | "group_function" | "mutually_protected" | "balanced_articulation") => void) | undefined;
	readonly sagittalCondylarAngleDeg?: number | undefined;
	readonly onChangeSagittalAngle?: ((deg: number) => void) | undefined;
	readonly bennettAngleDeg?: number | undefined;
	readonly onChangeBennettAngle?: ((deg: number) => void) | undefined;
}
