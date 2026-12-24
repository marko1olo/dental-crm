import { isValidOdontogramToothNumber, parseStrictInteger } from "@dental/shared";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { AnesthesiaQuickBar } from "../../anesthesia/AnesthesiaQuickBar";
import type { AnestheticDrugId } from "../../anesthesia/anesthesiaCatalog";
import type { DiaryState } from "../../../lib/protocols/protocolTypes";
import { extractPatientAnesthesiaProfile } from "./visitDiaryAnesthesiaSafety";

export interface VisitDiaryAnesthesiaBarProps {
	readonly fieldsDisabled: boolean;
	readonly activePatient?: unknown;
	readonly diary: Partial<DiaryState> | Record<string, unknown>;
	readonly doctorName: string;
	readonly isLocked: boolean;
	readonly isRevising: boolean;
	readonly beginRevise: () => void;
	readonly applyAnesthesiaPreset: (preset: string) => void;
	readonly onDisposalCarpules: (
		count: number,
		drugId: AnestheticDrugId | string,
	) => void;
	readonly onOpenEmergencyProtocol?: () => void;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
}

export function VisitDiaryAnesthesiaBar({
	fieldsDisabled: _fieldsDisabled,
	activePatient,
	diary,
	doctorName: _doctorName,
	isLocked,
	isRevising,
	beginRevise,
	applyAnesthesiaPreset,
	onDisposalCarpules,
	onOpenEmergencyProtocol,
	patientId,
	visitId,
}: VisitDiaryAnesthesiaBarProps) {
	const ensureRevisingIfLocked = () => {
		if (isLocked && !isRevising) beginRevise();
	};

	const safety = extractPatientAnesthesiaProfile(activePatient, diary);
	const resolvedTargetToothFdi = (() => {
		const rawTooth = diary.diagnosisTooth;
		if (typeof rawTooth === "number") {
			return isValidOdontogramToothNumber(rawTooth) ? rawTooth : undefined;
		}
		if (typeof rawTooth === "string") {
			const trimmed = rawTooth.trim();
			if (!trimmed) return undefined;
			const parsed = parseStrictInteger(trimmed);
			if (parsed !== null) {
				return isValidOdontogramToothNumber(parsed) ? parsed : undefined;
			}
			return trimmed;
		}
		return undefined;
	})();

	return (
		<div
			className="mb-3"
			data-testid="anesthesia-quick-logger-bar"
		>
			<AnesthesiaQuickBar
				patientWeightKg={safety.patientWeightKg}
				targetToothNumberFdi={resolvedTargetToothFdi}
				hasCardiovascularRisk={safety.hasCardiovascularRisk}
				hasSulfiteAllergy={safety.hasSulfiteAllergy}
				hasBronchialAsthma={safety.hasBronchialAsthma}
				isPregnantOrLactating={safety.isPregnantOrLactating}
				hasLidocaineAllergy={safety.hasLidocaineAllergy}
				hasArticaineAllergy={safety.hasArticaineAllergy}
				patientId={patientId}
				visitId={visitId}
				onApplyAnesthesia={(text) => {
					ensureRevisingIfLocked();
					applyAnesthesiaPreset(text);
				}}
				onDisposalCarpules={(count, drugId) => {
					onDisposalCarpules(count, drugId || "articaine_1_100k");
				}}
				onOpenEmergencyProtocol={
					onOpenEmergencyProtocol ||
					(() => {
						useUiSurfaceStore.getState().openPrimaryModal("emergency_rescue");
					})
				}
			/>
		</div>
	);
}
