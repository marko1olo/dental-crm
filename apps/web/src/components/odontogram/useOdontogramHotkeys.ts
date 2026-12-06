import { useEffect } from "react";
import {
	useHotkeyScope,
	useRegisterHotkeys,
} from "../../lib/hotkeys/HotkeyScopeRegistry";
import type { RadialMenuAnchorData } from "./OdontogramViewModals";
import type { ToothActionMenuConfig } from "./toothActionMenuTypes";
import type { ToothState } from "./ToothChart";

export interface UseOdontogramHotkeysParams {
	readonly menuConfig?: ToothActionMenuConfig | null;
	readonly setMenuConfig?: React.Dispatch<
		React.SetStateAction<ToothActionMenuConfig | null>
	> | undefined;
	readonly radialMenuData?: RadialMenuAnchorData | null | undefined;
	readonly setRadialMenuData?: ((data: RadialMenuAnchorData | null) => void) | undefined;
	readonly handleApplyToothState: (state: ToothState) => void;
}

export function useOdontogramHotkeys({
	menuConfig,
	setMenuConfig,
	radialMenuData,
	setRadialMenuData,
	handleApplyToothState,
}: UseOdontogramHotkeysParams) {
	const isActive = Boolean(menuConfig || radialMenuData);
	useHotkeyScope("modal", isActive, "odontogram-tooth-menu");

	useRegisterHotkeys(
		[
			{
				id: "odontogram-menu-esc",
				combo: "escape",
				scope: "modal",
				allowInInputs: true,
				handler: () => {
					if (setMenuConfig) setMenuConfig(null);
					if (setRadialMenuData) setRadialMenuData(null);
				},
			},
			{
				id: "odontogram-caries",
				combo: "c",
				scope: "modal",
				title: "Отметить кариес",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["C"],
				handler: () => handleApplyToothState("Caries"),
			},
			{
				id: "odontogram-pulpitis",
				combo: "p",
				scope: "modal",
				title: "Отметить пульпит",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["P"],
				handler: () => handleApplyToothState("Pulpitis"),
			},
			{
				id: "odontogram-periodontitis",
				combo: "t",
				scope: "modal",
				title: "Отметить периодонтит",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["T"],
				handler: () => handleApplyToothState("Periodontitis"),
			},
			{
				id: "odontogram-filled",
				combo: "f",
				scope: "modal",
				title: "Отметить пломбу",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["F"],
				handler: () => handleApplyToothState("Filled"),
			},
			{
				id: "odontogram-crown",
				combo: "k",
				scope: "modal",
				title: "Отметить коронку",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["K"],
				handler: () => handleApplyToothState("Crown"),
			},
			{
				id: "odontogram-crown-r",
				combo: "r",
				scope: "modal",
				handler: () => handleApplyToothState("Crown"),
			},
			{
				id: "odontogram-implant",
				combo: "i",
				scope: "modal",
				title: "Отметить имплант",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["I"],
				handler: () => handleApplyToothState("Implant"),
			},
			{
				id: "odontogram-missing",
				combo: "x",
				scope: "modal",
				title: "Отметить удаление / отсутствие",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["X"],
				handler: () => handleApplyToothState("Missing"),
			},
			{
				id: "odontogram-healthy-0",
				combo: "0",
				scope: "modal",
				title: "Отметить норму (интактный)",
				category: "odontogram",
				context: "Меню зуба",
				displayKeys: ["0"],
				handler: () => handleApplyToothState("Healthy"),
			},
			{
				id: "odontogram-healthy-h",
				combo: "h",
				scope: "modal",
				handler: () => handleApplyToothState("Healthy"),
			},
		],
		isActive,
	);
}
