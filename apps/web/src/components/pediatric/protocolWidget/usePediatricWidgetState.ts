import { useEffect, useMemo, useState } from "react";
import { estimatePediatricWeightKg, type FranklRating, type ResorptionStagePercent } from "@dental/shared";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchPediatricPresetsApi,
	isAbortError,
	mergePediatricPresetsWithServer,
} from "../../../services/pediatric/pediatricApi";
import type { PediatricDentitionMode, ToothClinicalFinding } from "../PediatricTeethChart";
import { DEFAULT_LEGAL_REPRESENTATIVE, DEFAULT_PEDIATRIC_SOMATIC_NORM, type LegalRepresentativeData, type PediatricSomaticStatus } from "../PediatricSomaticAndLegalRep";
import type { PediatricAnesthesiaCalculationResult } from "../PediatricAnesthesiaCalculator";
import { DEFAULT_SEDATION_STATE, FRANKL_EXPRESS_ITEMS, PEDIATRIC_PROTOCOL_PRESETS, PEDIATRIC_TEETH_NAMES, isValidFdiTooth } from "./constants";
import type { FranklExpressItem, PediatricProtocolDefinition, PediatricProtocolId, PediatricSedationState, VisitPediatricProtocolWidgetProps } from "./types";

const VALID_LEGAL_REP_ROLES: readonly LegalRepresentativeData["role"][] = [
	"Мать",
	"Отец",
	"Опекун",
	"Усыновитель",
	"Родитель",
];

function isLegalRepresentativeRole(role: string): role is LegalRepresentativeData["role"] {
	return VALID_LEGAL_REP_ROLES.some((item) => item === role);
}

export function usePediatricWidgetState(props: VisitPediatricProtocolWidgetProps) {
	const { activeTooth = 54, activeSurfaces, initialFranklRating = 3, patientAgeYears = 6, patientWeightKg, representativeFullName, representativePhone, patientPhone, representativeRole, initialShowDetails = false } = props;

	const effectiveWeightKg = useMemo(() => (typeof patientWeightKg === "number" && patientWeightKg > 0 ? patientWeightKg : estimatePediatricWeightKg(patientAgeYears)), [patientWeightKg, patientAgeYears]);
	const effectiveTooth = useMemo(() => (activeTooth && isValidFdiTooth(activeTooth) ? (patientAgeYears < 6 && (activeTooth < 51 || activeTooth > 85) ? 54 : activeTooth) : 54), [activeTooth, patientAgeYears]);
	const anatomicalToothName = useMemo(() => PEDIATRIC_TEETH_NAMES[effectiveTooth] ?? `Зуб ${effectiveTooth}`, [effectiveTooth]);

	const [currentTooth, setCurrentTooth] = useState<number>(effectiveTooth);
	useEffect(() => { setCurrentTooth(effectiveTooth); }, [effectiveTooth]);

	const [dentitionMode, setDentitionMode] = useState<PediatricDentitionMode>(patientAgeYears >= 12 ? "permanent" : patientAgeYears >= 6 ? "mixed" : "primary");
	useEffect(() => { setDentitionMode(patientAgeYears >= 12 ? "permanent" : patientAgeYears >= 6 ? "mixed" : "primary"); }, [patientAgeYears]);

	const [toothFindings, setToothFindings] = useState<Record<number, ToothClinicalFinding>>({});
	const [resorptionStages, setResorptionStages] = useState<Record<number, ResorptionStagePercent>>({});
	const [somaticStatus, setSomaticStatus] = useState<PediatricSomaticStatus>(DEFAULT_PEDIATRIC_SOMATIC_NORM);
	const [somaticText, setSomaticText] = useState<string>("");

	const [representative, setRepresentative] = useState<LegalRepresentativeData>(() => ({
		...DEFAULT_LEGAL_REPRESENTATIVE,
		fullName: representativeFullName || "",
		phone: representativePhone || patientPhone || "",
		...(representativeRole && isLegalRepresentativeRole(representativeRole) ? { role: representativeRole } : {}),
	}));
	const [representativeText, setRepresentativeText] = useState<string>("");

	useEffect(() => {
		if (!props.patientId || representativeFullName) return;
		let isMounted = true;
		fetch(`/api/patients/${props.patientId}/pediatric/legal-representative`, {
			credentials: "include",
			headers: denteClinicalReadHeaders(),
		})
			.then((res) => (res.ok ? res.json() : null))
			.then((json: { data?: { representative?: { fullName?: string; phone?: string; role?: string; consentSigned?: boolean; statutoryDocument?: string } | null } | null; representative?: { fullName?: string; phone?: string; role?: string; consentSigned?: boolean; statutoryDocument?: string } | null } | null) => {
				const payload = json?.data ?? json;
				if (!isMounted || !payload?.representative?.fullName) return;
				const rep = payload.representative;
				setRepresentative((prev) => ({
					...prev,
					fullName: rep.fullName ?? prev.fullName,
					phone: rep.phone ?? prev.phone,
					role: rep.role && isLegalRepresentativeRole(rep.role) ? rep.role : prev.role,
					consentSigned: rep.consentSigned ?? prev.consentSigned,
					...(rep.statutoryDocument ? { statutoryDocument: rep.statutoryDocument } : {}),
				}));
			})
			.catch((err) => {
				clientLogger.warn("Could not prefetch legal representative", err, { module: "usePediatricWidgetState" });
			});
		return () => {
			isMounted = false;
		};
	}, [props.patientId, representativeFullName]);

	const [anesthesiaCalculation, setAnesthesiaCalculation] = useState<PediatricAnesthesiaCalculationResult | null>(null);
	const [anesthesiaText, setAnesthesiaText] = useState<string>("");
	const [sedation, setSedation] = useState<PediatricSedationState>(DEFAULT_SEDATION_STATE);
	const [isDiplomaModalOpen, setIsDiplomaModalOpen] = useState<boolean>(false);
	const [activePresetId, setActivePresetId] = useState<PediatricProtocolId>("caries_primary");
	const [protocolPresets, setProtocolPresets] = useState<readonly PediatricProtocolDefinition[]>(PEDIATRIC_PROTOCOL_PRESETS);

	useEffect(() => {
		const controller = new AbortController();
		fetchPediatricPresetsApi(controller.signal)
			.then((remotePresets) => {
				if (controller.signal.aborted || remotePresets.length === 0) return;
				setProtocolPresets((prev) => mergePediatricPresetsWithServer(prev, remotePresets));
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || isAbortError(err)) return;
				clientLogger.warn("Could not refresh pediatric presets catalog", err, { module: "usePediatricWidgetState" });
			});
		return () => {
			controller.abort();
		};
	}, []);

	const isInvasiveProtocol = useMemo(() => ["caries_primary", "pulpotomy_primary", "extraction_primary_exfoliation", "standard_crown"].includes(activePresetId), [activePresetId]);
	const activePreset = useMemo<PediatricProtocolDefinition>(() => protocolPresets.find((p) => p.id === activePresetId) ?? PEDIATRIC_PROTOCOL_PRESETS[0], [protocolPresets, activePresetId]);

	const [franklRating, setFranklRating] = useState<FranklRating>(initialFranklRating);
	const activeFrankl = useMemo<FranklExpressItem>(() => FRANKL_EXPRESS_ITEMS.find((f) => f.rating === franklRating) ?? FRANKL_EXPRESS_ITEMS[2], [franklRating]);

	const [selectedSurfaces, setSelectedSurfaces] = useState<string[]>(() => (activeSurfaces && activeSurfaces.length > 0 ? [...activeSurfaces] : ["O"]));
	useEffect(() => { if (activeSurfaces && activeSurfaces.length > 0) setSelectedSurfaces([...activeSurfaces]); }, [activeSurfaces]);

	const [selectedMaterial, setSelectedMaterial] = useState<string>(activePreset.defaultMaterial);
	const [showDetailsAccordion, setShowDetailsAccordion] = useState<boolean>(initialShowDetails);
	const [isMemoModalOpen, setIsMemoModalOpen] = useState<boolean>(false);

	const [orthoFrenulumNormal, setOrthoFrenulumNormal] = useState<boolean>(true);
	const [orthoNasalBreathing, setOrthoNasalBreathing] = useState<boolean>(true);
	const [orthoNoHarmfulHabits, setOrthoNoHarmfulHabits] = useState<boolean>(true);

	return {
		effectiveWeightKg, effectiveTooth, anatomicalToothName,
		currentTooth, setCurrentTooth,
		dentitionMode, setDentitionMode,
		toothFindings, setToothFindings,
		resorptionStages, setResorptionStages,
		somaticStatus, setSomaticStatus, somaticText, setSomaticText,
		representative, setRepresentative, representativeText, setRepresentativeText,
		anesthesiaCalculation, setAnesthesiaCalculation, anesthesiaText, setAnesthesiaText,
		sedation, setSedation, isDiplomaModalOpen, setIsDiplomaModalOpen,
		protocolPresets, activePresetId, setActivePresetId, isInvasiveProtocol, activePreset,
		franklRating, setFranklRating, activeFrankl,
		selectedSurfaces, setSelectedSurfaces, selectedMaterial, setSelectedMaterial,
		showDetailsAccordion, setShowDetailsAccordion, isMemoModalOpen, setIsMemoModalOpen,
		orthoFrenulumNormal, setOrthoFrenulumNormal, orthoNasalBreathing, setOrthoNasalBreathing, orthoNoHarmfulHabits, setOrthoNoHarmfulHabits,
	};
}
