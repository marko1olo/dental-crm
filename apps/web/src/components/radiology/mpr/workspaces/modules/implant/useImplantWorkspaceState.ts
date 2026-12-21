import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import type { ImplantWorkspaceProps } from "./implantWorkspaceTypes";
import {
	getAlveolarRidgeMeasurement,
	buildAlveolarRidgeSoapProtocol,
	type AlveolarRidgeMeasurement,
	type EdentulousToothFdi,
} from "../../../../alveolarRidgeMorphometry.js";
import {
	type ClinicalImplantBrandKey,
	type ClinicalImplantSpec,
	type ClinicalImplantPose,
	findClinicalImplant,
} from "../../implant/implantCatalog";
import { measureCrossSectionRidgeWidths2_4_6 } from "../../../../cbctRidgeCaliperMath";

export function resolveClinicalImplantBrandKey(brand: string): ClinicalImplantBrandKey | null {
	switch (brand) {
		case "osstem":
		case "straumann":
		case "nobel_biocare":
		case "dentium":
		case "mis":
			return brand;
		default:
			return null;
	}
}

export function buildImplantProtocolDraft(
	measurement: AlveolarRidgeMeasurement | null,
	patientName: string,
): string {
	if (!measurement) return "";
	const protocol = buildAlveolarRidgeSoapProtocol(measurement, patientName);
	return `${protocol.statusLocalis}\n\n${protocol.treatmentDescription}`;
}

export function computeNextProtocolDraft(params: {
	readonly currentText: string;
	readonly isDirty: boolean;
	readonly nextMeasurement: AlveolarRidgeMeasurement | null;
	readonly patientName: string;
}): string {
	if (params.isDirty) return params.currentText;
	return buildImplantProtocolDraft(params.nextMeasurement, params.patientName);
}

export interface ImplantRidgeWidthsSummary {
	readonly w2: number | null;
	readonly w4: number | null;
	readonly w6: number | null;
	readonly h: number | null;
	readonly isAdequate: boolean;
	readonly isDetected: boolean;
}

export function computeImplantRidgeWidths(params: {
	readonly volumeLoaded: boolean;
	readonly activeCrossSection?: ImplantWorkspaceProps["activeCrossSection"];
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly edentulousData: AlveolarRidgeMeasurement | null;
	readonly selectedDiameterMm: number;
	readonly selectedLengthMm: number;
}): ImplantRidgeWidthsSummary {
	const {
		volumeLoaded,
		activeCrossSection,
		jawType = "mandible",
		edentulousData,
		selectedDiameterMm,
		selectedLengthMm,
	} = params;

	if (!volumeLoaded) {
		return { w2: null, w4: null, w6: null, h: null, isAdequate: false, isDetected: false };
	}

	if (activeCrossSection?.pixelData && activeCrossSection.widthPx && activeCrossSection.heightPx) {
		const spacing =
			typeof activeCrossSection.pixelSpacingMm === "number" &&
			Number.isFinite(activeCrossSection.pixelSpacingMm) &&
			activeCrossSection.pixelSpacingMm > 0
				? activeCrossSection.pixelSpacingMm
				: undefined;
		if (spacing !== undefined) {
			const res = measureCrossSectionRidgeWidths2_4_6(
				activeCrossSection.pixelData,
				activeCrossSection.widthPx,
				activeCrossSection.heightPx,
				spacing,
				jawType,
				activeCrossSection.rawHuData,
			);
			if (res.isDetected && res.w2Valid && res.widthW2Mm > 0) {
				const w2 = res.widthW2Mm;
				const w4 = res.w4Valid && res.widthW4Mm > 0 ? res.widthW4Mm : null;
				const w6 = res.w6Valid && res.widthW6Mm > 0 ? res.widthW6Mm : null;
				const h = res.heightValid ? res.availableHeightMm : (edentulousData?.crestHeightH_Mm ?? null);
				return {
					w2,
					w4,
					w6,
					h,
					isAdequate: res.isAdequate,
					isDetected: true,
				};
			}
		}
	}

	if (!edentulousData) {
		return { w2: null, w4: null, w6: null, h: null, isAdequate: false, isDetected: false };
	}

	const w2 = edentulousData.crestWidthW2_Mm;
	const w6 = edentulousData.basalWidthW6_Mm;
	const w4 = w2 !== null && w6 !== null ? Number(((w2 + w6) / 2).toFixed(1)) : null;
	const h = edentulousData.crestHeightH_Mm;
	return {
		w2,
		w4,
		w6,
		h,
		isAdequate:
			w2 !== null && h !== null && w2 >= selectedDiameterMm + 3.0 && h >= selectedLengthMm + 2.0,
		isDetected: edentulousData.isMeasured,
	};
}

export function useImplantWorkspaceState(props: ImplantWorkspaceProps) {
	const {
		volume, archCurve, patientDisplayName, activeCrossSection,
		jawType = "mandible", selectedBrand = "",
		selectedDiameterMm = 4.0, selectedLengthMm = 10.0,
		implantEntryXOffsetMm, onChangeImplantEntryXOffsetMm,
		implantEntryDepthMm, onChangeImplantEntryDepthMm,
		implantAngulationDeg, onChangeImplantAngulationDeg,
	} = props;

	const [viewMode, setViewMode] = useState<"mpr_mode" | "pano_cross_mode" | "pano_grid_mode">("pano_grid_mode");
	const [localXOffsetMm, setLocalXOffsetMm] = useState<number>(0.0);
	const [localDepthMm, setLocalDepthMm] = useState<number>(0.5);
	const [localAngulationDeg, setLocalAngulationDeg] = useState<number>(0.0);

	const currentXOffsetMm = implantEntryXOffsetMm !== undefined ? implantEntryXOffsetMm : localXOffsetMm;
	const currentDepthMm = implantEntryDepthMm !== undefined ? implantEntryDepthMm : localDepthMm;
	const currentAngulationDeg = implantAngulationDeg !== undefined ? implantAngulationDeg : localAngulationDeg;

	const handleUpdateXOffset = (val: number) => {
		const clamped = Math.max(-6.0, Math.min(6.0, Number(val.toFixed(1))));
		if (onChangeImplantEntryXOffsetMm) onChangeImplantEntryXOffsetMm(clamped);
		else setLocalXOffsetMm(clamped);
	};

	const handleUpdateDepth = (val: number) => {
		const clamped = Math.max(-2.0, Math.min(8.0, Number(val.toFixed(1))));
		if (onChangeImplantEntryDepthMm) onChangeImplantEntryDepthMm(clamped);
		else setLocalDepthMm(clamped);
	};

	const handleUpdateAngulation = (val: number) => {
		const clamped = Math.max(-45.0, Math.min(45.0, Math.round(val * 4) / 4));
		if (onChangeImplantAngulationDeg) onChangeImplantAngulationDeg(clamped);
		else setLocalAngulationDeg(clamped);
	};

	const handleResetPose = () => {
		handleUpdateXOffset(0.0);
		handleUpdateDepth(0.5);
		handleUpdateAngulation(0.0);
	};

	const clinicalImplant: ClinicalImplantSpec | null = useMemo(() => {
		const brandKey = resolveClinicalImplantBrandKey(selectedBrand);
		if (!brandKey) return null;
		return findClinicalImplant(brandKey, selectedDiameterMm, selectedLengthMm);
	}, [selectedBrand, selectedDiameterMm, selectedLengthMm]);

	const clinicalPose: ClinicalImplantPose = useMemo(() => ({
		depthMm: currentDepthMm, xOffsetMm: currentXOffsetMm, angulationDeg: currentAngulationDeg,
	}), [currentDepthMm, currentXOffsetMm, currentAngulationDeg]);

	const hasLoadedVolume = Boolean(volume && !volume.isDisposed && volume.data);
	const volumeId = hasLoadedVolume ? (volume?.id ?? null) : null;
	const [edentulousTooth, setEdentulousTooth] = useState<EdentulousToothFdi | null>(null);
	const edentulousData: AlveolarRidgeMeasurement | null = useMemo(() => {
		if (!hasLoadedVolume || !volume || edentulousTooth === null) return null;
		return getAlveolarRidgeMeasurement(edentulousTooth, volume, archCurve);
	}, [hasLoadedVolume, edentulousTooth, volume, archCurve]);
	const resolvedPatient = patientDisplayName?.trim() || "Пациент";

	const [isEditing043, setIsEditing043] = useState<boolean>(false);
	const [isProtocolDirty, setIsProtocolDirty] = useState<boolean>(false);
	const [edited043Text, setEdited043TextState] = useState<string>(() =>
		buildImplantProtocolDraft(edentulousData, resolvedPatient),
	);

	const setEdited043Text = useCallback((nextText: string) => {
		setEdited043TextState(nextText);
		setIsProtocolDirty(true);
	}, []);

	const resetProtocolDraft = useCallback(() => {
		setIsProtocolDirty(false);
		setEdited043TextState(buildImplantProtocolDraft(edentulousData, resolvedPatient));
	}, [edentulousData, resolvedPatient]);

	const prevVolumeIdRef = useRef<string | null>(volumeId);
	useEffect(() => {
		if (prevVolumeIdRef.current !== volumeId) {
			prevVolumeIdRef.current = volumeId;
			setIsProtocolDirty(false);
			setIsEditing043(false);
			if (volumeId === null) {
				setEdentulousTooth(null);
				setEdited043TextState("");
			} else {
				setEdited043TextState(buildImplantProtocolDraft(edentulousData, resolvedPatient));
			}
		}
	}, [volumeId, edentulousData, resolvedPatient]);

	useEffect(() => {
		setEdited043TextState((prev) =>
			computeNextProtocolDraft({
				currentText: prev,
				isDirty: isProtocolDirty,
				nextMeasurement: edentulousData,
				patientName: resolvedPatient,
			}),
		);
	}, [edentulousData, resolvedPatient, isProtocolDirty]);

	const ridgeWidths = useMemo(
		() =>
			computeImplantRidgeWidths({
				volumeLoaded: hasLoadedVolume,
				activeCrossSection,
				jawType,
				edentulousData,
				selectedDiameterMm,
				selectedLengthMm,
			}),
		[hasLoadedVolume, activeCrossSection, jawType, edentulousData, selectedDiameterMm, selectedLengthMm],
	);

	return {
		viewMode, setViewMode, currentXOffsetMm, currentDepthMm, currentAngulationDeg,
		handleUpdateXOffset, handleUpdateDepth, handleUpdateAngulation, handleResetPose,
		clinicalImplant, clinicalPose, edentulousTooth, setEdentulousTooth, edentulousData,
		resolvedPatient, isEditing043, setIsEditing043, edited043Text, setEdited043Text,
		isProtocolDirty, resetProtocolDraft, ridgeWidths,
	};
}
