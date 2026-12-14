import { showToast } from "../GlobalToast";
import type { RadialMenuAnchorData, OpgToothSlot } from "./OdontogramViewModals";
import type { ToothState } from "./ToothChart";
import type { RadialMenuSelectStateOptions } from "./radialMenu/radialMenuTypes";

export function applyOpgOdontogramAction(
	teethMap: Record<number, OpgToothSlot>,
	onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
		  ) => void)
		| undefined,
) {
	if (!onQuickStateChange) {
		showToast("Ошибка: нет доступа к сохранению формулы", "error");
		return;
	}
	const grouped = new Map<ToothState, number[]>();
	for (const [fdiStr, slot] of Object.entries(teethMap)) {
		const fdi = Number(fdiStr);
		if (Number.isNaN(fdi)) continue;
		const existing = grouped.get(slot.status);
		if (existing) existing.push(fdi);
		else grouped.set(slot.status, [fdi]);
	}
	for (const [state, targets] of grouped.entries()) {
		if (targets.length > 0) onQuickStateChange(targets, state, []);
	}
	showToast("Зубная формула обновлена по результатам анализа ОПТГ", "success");
}

export function radialSelectStateAction(
	radialMenuData: RadialMenuAnchorData | null,
	setRadialMenuData: (data: RadialMenuAnchorData | null) => void,
	state: ToothState,
	surfaces?: readonly string[] | undefined,
	onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
				options?: RadialMenuSelectStateOptions | undefined,
		  ) => void)
		| undefined,
	optionsOrSubType?: string | RadialMenuSelectStateOptions,
) {
	if (!radialMenuData) return;
	const opts = typeof optionsOrSubType === "object" && optionsOrSubType !== null ? optionsOrSubType : undefined;
	const finalSurfaces =
		surfaces !== undefined
			? surfaces
			: state !== "Healthy" && state !== "Missing"
				? radialMenuData.surfaces
				: undefined;
	onQuickStateChange?.(
		[radialMenuData.toothNumber],
		state,
		finalSurfaces ? [...finalSurfaces] : undefined,
		opts,
	);
	if (!opts?.keepMenuOpen) {
		setRadialMenuData(null);
	}
}
