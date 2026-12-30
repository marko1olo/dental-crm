import type React from "react";
import {
	deriveToothStateFromConcurrentLayers,
	extractConcurrentLayersFromTooth,
	removeConcurrentLayer,
	type CatalogItemLike,
} from "@dental/shared";
import { showToast } from "../GlobalToast";
import { dispatchOdontogramSoapAndBundle } from "./odontogramModuleConstants";
import type { RadialMenuAnchorData } from "./OdontogramViewModals";
import type { ToothData, ToothState } from "./ToothChart";
import { ToothRadialMenu } from "./ToothRadialMenu";
import { resolveNextIso3950ToothNumber } from "./radialMenu/ToothRadialLayersPanel";
import type { RadialMenuSelectStateOptions } from "./radialMenu/radialMenuTypes";

export interface OdontogramRadialMenuSlotProps {
	readonly radialMenuData: RadialMenuAnchorData | null;
	readonly setRadialMenuData: (data: RadialMenuAnchorData | null) => void;
	readonly teethData?: readonly ToothData[] | undefined;
	readonly selectedTeeth: readonly number[];
	readonly updateToothState: (
		targets: number[],
		state: ToothState,
		surfaces: readonly string[],
		options?: RadialMenuSelectStateOptions | undefined,
	) => Promise<void>;
	readonly patientId: string;
	readonly setActiveSurfaces: React.Dispatch<React.SetStateAction<string[]>>;
	readonly setEndoTooth: React.Dispatch<React.SetStateAction<number | null>>;
	readonly setContextDrawerTooth: (tooth: number | null) => void;
	readonly setIsFastCheckoutOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly catalog?: readonly CatalogItemLike[] | null | undefined;
}

export const OdontogramRadialMenuSlot: React.FC<
	OdontogramRadialMenuSlotProps
> = ({
	radialMenuData,
	setRadialMenuData,
	teethData = [],
	selectedTeeth,
	updateToothState,
	patientId,
	setActiveSurfaces,
	setEndoTooth,
	setContextDrawerTooth,
	setIsFastCheckoutOpen,
	catalog,
}) => {
	if (!radialMenuData) return null;

	const liveTooth = teethData.find((t) => t.toothNumber === radialMenuData.toothNumber);
	const liveLayers = liveTooth
		? extractConcurrentLayersFromTooth(liveTooth)
		: radialMenuData.concurrentLayers;

	return (
		<ToothRadialMenu
			toothNumber={radialMenuData.toothNumber}
			anchorRect={
				radialMenuData.anchorRect ??
				radialMenuData.rect ?? { x: 0, y: 0, width: 48, height: 90 }
			}
			currentState={liveTooth?.state ?? radialMenuData.currentState}
			concurrentLayers={liveLayers}
			surfaces={liveTooth?.surfaces ?? radialMenuData.surfaces}
			selectedTeeth={selectedTeeth}
			onSelectState={(state, surfs, optionsOrSubType) => {
				const opts = typeof optionsOrSubType === "object" && optionsOrSubType !== null ? optionsOrSubType : undefined;
				const num = radialMenuData.toothNumber;
				const targets =
					selectedTeeth.length > 0 && selectedTeeth.includes(num)
						? [...selectedTeeth]
						: [num];
				const toothSurfaces =
					surfs && surfs.length > 0 ? [...surfs] : undefined;
				void updateToothState(targets, state, toothSurfaces ?? [], opts);
				const findingPayload =
					toothSurfaces && toothSurfaces.length > 0
						? { toothNumber: num, state, surfaces: toothSurfaces }
						: { toothNumber: num, state };
				dispatchOdontogramSoapAndBundle({
					targets,
					state,
					findings: [findingPayload],
					patientId,
					...(catalog !== undefined ? { catalog } : {}),
				});
				if (!opts?.keepMenuOpen) {
					setRadialMenuData(null);
				}
			}}
			onRemoveLayer={(toothNumber, layerId) => {
				const target = teethData.find((t) => t.toothNumber === toothNumber);
				const current = target ? extractConcurrentLayersFromTooth(target) : (liveLayers ?? []);
				const nextLayers = removeConcurrentLayer(current, layerId);
				const summary = deriveToothStateFromConcurrentLayers(nextLayers);
				void updateToothState([toothNumber], summary.primaryState as ToothState, [], {
					layerMode: "stack",
					concurrentLayersOverride: nextLayers,
					keepMenuOpen: true,
				});
			}}
			onAddSupernumerary={(anchorTooth, position = "mesial") => {
				const supFdi = resolveNextIso3950ToothNumber(
					anchorTooth,
					teethData.map((t) => t.toothNumber),
				);
				void updateToothState([supFdi], "Retained", [], {
					supernumeraryAnchor: { adjacentToothFdi: anchorTooth, position },
					keepMenuOpen: true,
				});
				showToast(`Добавлен сверхкомплектный зуб ${supFdi} рядом с зубом ${anchorTooth}`, "success");
			}}
			onToggleDualPair={(primaryFdi, permanentFdi) => {
				const permTooth = teethData.find((t) => t.toothNumber === permanentFdi);
				void updateToothState([permanentFdi], permTooth?.state ?? "Healthy", permTooth?.surfaces ?? [], {
					dualPairActive: true,
					keepMenuOpen: true,
				});
				showToast(`Показана пара сменного прикуса ${primaryFdi} + ${permanentFdi}`, "info");
			}}
			onSelectSurfaces={(surfs) => setActiveSurfaces([...surfs])}
			onOpenEndo={() => {
				setEndoTooth(radialMenuData.toothNumber);
				setRadialMenuData(null);
			}}
			onOpenTherapy={() => {
				setContextDrawerTooth(radialMenuData.toothNumber);
				setRadialMenuData(null);
			}}
			onAddToInvoice={() => {
				setIsFastCheckoutOpen(true);
				setRadialMenuData(null);
			}}
			onClose={() => setRadialMenuData(null)}
		/>
	);
};
