import React, { useState, useMemo, useEffect } from "react";
import type { ImplantWorkspaceProps } from "./implantWorkspaceTypes";
import {
	getAlveolarRidgeMeasurement,
	buildAlveolarRidgeSoapProtocol,
	type EdentulousToothFdi,
} from "../../../../alveolarRidgeMorphometry.js";
import {
	type ClinicalImplantBrandKey,
	type ClinicalImplantSpec,
	type ClinicalImplantPose,
	findClinicalImplant,
} from "../../implant/implantCatalog";
import { measureCrossSectionRidgeWidths2_4_6 } from "../../../../cbctRidgeCaliperMath";

function resolveClinicalImplantBrandKey(brand: string): ClinicalImplantBrandKey {
	switch (brand) {
		case "osstem":
		case "straumann":
		case "nobel_biocare":
		case "dentium":
		case "mis":
			return brand;
		default:
			return "osstem";
	}
}

export function useImplantWorkspaceState(props: ImplantWorkspaceProps) {
	const {
		volume, archCurve, patientDisplayName, activeCrossSection,
		jawType = "mandible", selectedBrand = "osstem",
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

	const clinicalImplant: ClinicalImplantSpec = useMemo(() => {
		return findClinicalImplant(resolveClinicalImplantBrandKey(selectedBrand), selectedDiameterMm, selectedLengthMm);
	}, [selectedBrand, selectedDiameterMm, selectedLengthMm]);

	const clinicalPose: ClinicalImplantPose = useMemo(() => ({
		depthMm: currentDepthMm, xOffsetMm: currentXOffsetMm, angulationDeg: currentAngulationDeg,
	}), [currentDepthMm, currentXOffsetMm, currentAngulationDeg]);

	const [edentulousTooth, setEdentulousTooth] = useState<EdentulousToothFdi>(26);
	const edentulousData = useMemo(() => getAlveolarRidgeMeasurement(edentulousTooth, volume ?? undefined, archCurve), [edentulousTooth, volume, archCurve]);
	const resolvedPatient = patientDisplayName || "Пациент КЛКТ";

	const [isEditing043, setIsEditing043] = useState<boolean>(false);
	const [edited043Text, setEdited043Text] = useState<string>(() => {
		const soap = buildAlveolarRidgeSoapProtocol(edentulousData, resolvedPatient);
		return `${soap.statusLocalis}\n\n${soap.treatmentDescription}`;
	});

	useEffect(() => {
		const soap = buildAlveolarRidgeSoapProtocol(edentulousData, resolvedPatient);
		setEdited043Text(`${soap.statusLocalis}\n\n${soap.treatmentDescription}`);
	}, [edentulousData, resolvedPatient]);

	const ridgeWidths = useMemo(() => {
		if (activeCrossSection?.pixelData && activeCrossSection.widthPx && activeCrossSection.heightPx) {
			const res = measureCrossSectionRidgeWidths2_4_6(
				activeCrossSection.pixelData, activeCrossSection.widthPx, activeCrossSection.heightPx,
				activeCrossSection.pixelSpacingMm || 0.25, jawType || "mandible", activeCrossSection.rawHuData,
			);
			if (res.isDetected && res.w2Valid && res.widthW2Mm > 0) {
				const w2 = res.widthW2Mm;
				const w4 = res.w4Valid && res.widthW4Mm > 0 ? res.widthW4Mm : null;
				const w6 = res.w6Valid && res.widthW6Mm > 0 ? res.widthW6Mm : null;
				const h = res.heightValid ? res.availableHeightMm : edentulousData.crestHeightH_Mm;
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
	}, [activeCrossSection, jawType, edentulousData, selectedDiameterMm, selectedLengthMm]);

	return {
		viewMode, setViewMode, currentXOffsetMm, currentDepthMm, currentAngulationDeg,
		handleUpdateXOffset, handleUpdateDepth, handleUpdateAngulation, handleResetPose,
		clinicalImplant, clinicalPose, edentulousTooth, setEdentulousTooth, edentulousData,
		resolvedPatient, isEditing043, setIsEditing043, edited043Text, setEdited043Text, ridgeWidths,
	};
}
