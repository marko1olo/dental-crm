import React, { useEffect, useMemo, useRef, useState } from "react";
import type { EndoRootLabel } from "@dental/shared/radiology";
import { CheckCircle2, ScanSearch } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect, DenteSlider } from "../../../../ui";
import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import { buildEndoCriticCollage } from "../../../endoCritic/cbctEndoCriticSliceEngine";
import { buildSinusGbrAssessmentAndCollage } from "../../../sinusGbr/cbctSinusGbrVolumeEngine";
import {
	radiology3dApiClient,
	type V33dCriticVerdictResponse,
} from "./radiology3dApiClient";

interface CbctV33dSinusSubpanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly crosshairMm: Point3D;
	readonly jawType?: "maxilla" | "mandible" | undefined;
	readonly onSwitchJaw?: ((jaw: "maxilla" | "mandible") => void) | undefined;
	readonly onSelectTooth?: ((fdi: number) => void) | undefined;
	readonly hidePrimaryButton?: boolean | undefined;
	readonly onRegisterPrimaryAction?: ((fn: () => void) => void) | undefined;
}

export const CbctV33dSinusSubpanel: React.FC<CbctV33dSinusSubpanelProps> = ({
	volume,
	studyId,
	patientId,
	crosshairMm,
	jawType,
	onSwitchJaw,
	onSelectTooth,
	hidePrimaryButton = false,
	onRegisterPrimaryAction,
}) => {
	const [side, setSide] = useState<"right" | "left" | "anterior">("left");
	const [liftMm, setLiftMm] = useState(9);
	const [isSaving, setIsSaving] = useState(false);
	const [verdict, setVerdict] = useState<V33dCriticVerdictResponse | null>(null);
	const [statusMsg, setStatusMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const onSwitchJawRef = useRef(onSwitchJaw);
	onSwitchJawRef.current = onSwitchJaw;
	const onSelectToothRef = useRef(onSelectTooth);
	onSelectToothRef.current = onSelectTooth;

	useEffect(() => {
		if (jawType && jawType !== "maxilla") {
			onSwitchJawRef.current?.("maxilla");
			return;
		}
		const targetFdi = side === "right" ? 16 : side === "left" ? 26 : 11;
		onSelectToothRef.current?.(targetFdi);
	}, [jawType, side]);

	const computed = useMemo(() => {
		if (!volume?.data) return null;
		return buildSinusGbrAssessmentAndCollage({
			volume,
			side,
			procedureType:
				side === "anterior" ? "horizontal_gbr" : "lateral_sinus_lift",
			seedWorldMm: [crosshairMm.x, crosshairMm.y, crosshairMm.z],
			plannedLiftHeightMm: liftMm,
		});
	}, [volume, side, crosshairMm, liftMm]);

	const handleRunSinusSaveAndReview = async (withReview: boolean) => {
		if (!computed || !studyId) {
			setErrorMsg("Загрузите КЛКТ-снимок, привязанный к исследованию.");
			return;
		}
		setErrorMsg(null);
		setIsSaving(true);
		try {
			await radiology3dApiClient.saveSinusGbrAssessment({
				imagingStudyId: studyId,
				...(patientId ? { patientId } : {}),
				side: computed.assessment.side,
				procedureType: computed.assessment.procedureType,
				residualBoneHeightMm: computed.assessment.residualBoneHeightMm,
				plannedLiftHeightMm: computed.assessment.plannedLiftHeightMm,
				schneiderianMembraneMm: computed.assessment.schneiderianMembraneMm,
				membraneStatus: computed.assessment.membraneStatus,
				septaDetected: computed.assessment.septaDetected,
				septaCount: computed.assessment.septaCount,
				psaArteryDetected: computed.assessment.psaArteryDetected,
				psaDiameterMm: computed.assessment.psaDiameterMm,
				psaHeightFromCrestMm: computed.assessment.psaHeightFromCrestMm,
				estimatedGraftVolumeCm3: computed.assessment.estimatedGraftVolumeCm3,
				recommendedMaterialVolumeCm3:
					computed.assessment.recommendedMaterialVolumeCm3,
				voxelCount: computed.assessment.voxelCount,
			});
			if (withReview) {
				const res = await radiology3dApiClient.runSinusGbrCritic({
					imagingStudyId: studyId,
					...(patientId ? { patientId } : {}),
					side: computed.assessment.side,
					procedureType: computed.assessment.procedureType,
					collageImageBase64: computed.collageImageBase64,
					collageMimeType: "image/png",
					residualBoneHeightMm: computed.assessment.residualBoneHeightMm,
					plannedLiftHeightMm: computed.assessment.plannedLiftHeightMm,
					estimatedGraftVolumeCm3: computed.assessment.estimatedGraftVolumeCm3,
					schneiderianMembraneMm: computed.assessment.schneiderianMembraneMm,
					septaDetected: computed.assessment.septaDetected,
					psaArteryDetected: computed.assessment.psaArteryDetected,
				});
				setVerdict(res);
			}
			setStatusMsg("Расчёт объёма пазухи сохранён.");
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error ? err.message : "Ошибка сохранения расчёта пазухи.",
			);
		} finally {
			setIsSaving(false);
		}
	};

	useEffect(() => {
		onRegisterPrimaryAction?.(() => {
			void handleRunSinusSaveAndReview(false);
		});
	});

	return (
		<div className="flex flex-col gap-2.5" data-testid="cbct-v33d-sinus-panel">
			<DenteSegmented<"right" | "left" | "anterior">
				size="sm"
				fullWidth
				className="[&_button]:max-md:min-h-[44px]"
				ariaLabel="Сторона пазухи"
				value={side}
				onChange={setSide}
				options={[
					{ value: "right", label: "Правая" },
					{ value: "left", label: "Левая" },
					{ value: "anterior", label: "Фронт НКР" },
				]}
			/>

			<DenteSlider
				label="Высота подъёма дна"
				min={3}
				max={18}
				step={1}
				value={liftMm}
				unit="мм"
				onChange={setLiftMm}
			/>

			{computed && (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-1.5 text-xs">
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-[var(--ink-muted)]">Остаточная кость</span>
						<span className="font-mono font-semibold text-[var(--ink)] tabular-nums shrink-0 text-right">
							{computed.assessment.residualBoneHeightMm.toFixed(1)} мм
						</span>
					</div>
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-[var(--ink-muted)]">Графт (+15%)</span>
						<span className="font-mono font-semibold text-[var(--palette-teal-200)] tabular-nums shrink-0 text-right">
							{computed.assessment.estimatedGraftVolumeCm3.toFixed(2)} /{" "}
							{computed.assessment.recommendedMaterialVolumeCm3.toFixed(2)} см³
						</span>
					</div>
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-[var(--ink-muted)]">Слизистая пазухи</span>
						<span className="font-mono text-[var(--ink)] tabular-nums shrink-0 text-right">
							{computed.assessment.schneiderianMembraneMm !== null
								? `${computed.assessment.schneiderianMembraneMm.toFixed(1)} мм`
								: "Норма"}
						</span>
					</div>
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-[var(--ink-muted)]">Перегородки</span>
						<span className="font-mono text-[var(--ink)] shrink-0 text-right">
							{computed.assessment.septaDetected
								? `Есть (${computed.assessment.septaCount})`
								: "Нет"}
						</span>
					</div>
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-[var(--ink-muted)]">Сосуд лат. стенки</span>
						<span className="font-mono text-[var(--ink)] shrink-0 text-right">
							{computed.assessment.psaArteryDetected ? "Визуализирован" : "Норма"}
						</span>
					</div>
				</div>
			)}

			{verdict && (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2 text-xs flex flex-col gap-1">
					<div className="font-semibold text-[var(--ink)]">
						{verdict.verdict.summaryRu}
					</div>
					<div className="text-[10px] text-[var(--ink-muted)]">
						{verdict.advisoryDisclaimer}
					</div>
				</div>
			)}

			{statusMsg && (
				<div className="flex items-center gap-1.5 text-xs text-[var(--success)] bg-[var(--success-soft)] border border-[var(--success)]/30 px-2.5 py-1.5 rounded-lg">
					<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
					<span>{statusMsg}</span>
				</div>
			)}
			{errorMsg && (
				<div className="text-xs text-[var(--danger)] bg-[var(--danger-soft)] border border-[var(--danger)]/30 px-2.5 py-1.5 rounded-lg">
					{errorMsg}
				</div>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => handleRunSinusSaveAndReview(true)}
				disabled={isSaving}
				className="w-full max-md:min-h-[44px]"
				leftIcon={<ScanSearch className="w-3.5 h-3.5 text-current shrink-0" />}
			>
				<span>Разбор пазухи по срезам</span>
			</DenteButton>

			{!hidePrimaryButton && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => handleRunSinusSaveAndReview(false)}
					loading={isSaving}
					className="w-full max-md:min-h-[44px]"
				>
					<span>Сохранить расчёт графта</span>
				</DenteButton>
			)}
		</div>
	);
};

interface CbctV33dEndoSubpanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly activeToothFdi: number;
	readonly crosshairMm: Point3D;
	readonly onJumpCrosshairMm?: ((next: Point3D) => void) | undefined;
	readonly hidePrimaryButton?: boolean | undefined;
	readonly hideToothHeader?: boolean | undefined;
	readonly onRegisterPrimaryAction?: ((fn: () => void) => void) | undefined;
}

export interface RootCanalOption {
	readonly value: EndoRootLabel;
	readonly label: string;
}

const ENDO_SLICE_ZONE_LABELS = [
	"Устье",
	"Верх. 1/3",
	"Сред. 1/3",
	"Ниж. 1/3",
	"Апик. 1/3",
	"Апекс",
] as const;

export function getRootCanalOptionsForFdi(
	toothFdi: number,
): readonly RootCanalOption[] {
	const fdi = Math.abs(Math.round(toothFdi));
	const quad = Math.floor(fdi / 10);
	const pos = fdi % 10;

	if ((quad === 3 || quad === 4) && pos >= 6 && pos <= 8) {
		return [
			{ value: "single", label: "Единый" },
			{ value: "MB", label: "MB" },
			{ value: "ML", label: "ML" },
			{ value: "D", label: "D" },
		];
	}
	if ((quad === 1 || quad === 2) && pos >= 6 && pos <= 8) {
		return [
			{ value: "single", label: "Единый" },
			{ value: "MB", label: "MB" },
			{ value: "DB", label: "DB" },
			{ value: "P", label: "P" },
		];
	}
	if ((quad === 1 || quad === 2) && pos === 4) {
		return [
			{ value: "single", label: "Единый" },
			{ value: "B", label: "Щёчный" },
			{ value: "P", label: "Нёбный" },
		];
	}
	return [{ value: "single", label: "Единый" }];
}

export const CbctV33dEndoSubpanel: React.FC<CbctV33dEndoSubpanelProps> = ({
	volume,
	studyId,
	patientId,
	activeToothFdi,
	crosshairMm,
	onJumpCrosshairMm,
	hidePrimaryButton = false,
	hideToothHeader = false,
	onRegisterPrimaryAction,
}) => {
	const rootOptions = useMemo(
		() => getRootCanalOptionsForFdi(activeToothFdi),
		[activeToothFdi],
	);
	const [rootLabel, setRootLabel] = useState<EndoRootLabel>(
		() => rootOptions[1]?.value ?? rootOptions[0]?.value ?? "single",
	);
	const [isRunning, setIsRunning] = useState(false);
	const [verdict, setVerdict] = useState<V33dCriticVerdictResponse | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	useEffect(() => {
		if (!rootOptions.some((opt) => opt.value === rootLabel)) {
			setRootLabel(rootOptions[1]?.value ?? rootOptions[0]?.value ?? "single");
		}
	}, [rootOptions, rootLabel]);

	const collage = useMemo(() => {
		if (!volume?.data || !Number.isFinite(activeToothFdi) || activeToothFdi <= 0) return null;
		return buildEndoCriticCollage({
			volume,
			toothFdi: activeToothFdi,
			rootLabel,
			rootCenterWorldMm: [crosshairMm.x, crosshairMm.y, crosshairMm.z],
		});
	}, [volume, activeToothFdi, rootLabel, crosshairMm]);

	const hasSelectedTooth = Number.isFinite(activeToothFdi) && activeToothFdi > 0;
	const handleRunEndoCritic = async () => {
		if (!hasSelectedTooth) {
			setErrorMsg("Выберите зуб на срезе перед разбором корня.");
			return;
		}
		if (!collage || !studyId) {
			setErrorMsg("Загрузите КЛКТ-исследование для разбора корня.");
			return;
		}
		setErrorMsg(null);
		setIsRunning(true);
		try {
			const res = await radiology3dApiClient.runEndoCritic({
				imagingStudyId: studyId,
				...(patientId ? { patientId } : {}),
				toothFdi: activeToothFdi,
				rootLabel,
				collageImageBase64: collage.collageImageBase64,
				collageMimeType: "image/png",
				beamHardeningFlag: collage.pcaFrame.beamHardeningFlag,
				roiSizeMm: 12,
				axialSliceOffsetsMm: [...collage.axialSliceOffsetsMm],
			});
			setVerdict(res);
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error ? err.message : "Не удалось выполнить разбор корня.",
			);
		} finally {
			setIsRunning(false);
		}
	};

	useEffect(() => {
		onRegisterPrimaryAction?.(() => {
			void handleRunEndoCritic();
		});
	});

	const [selectedZoneIdx, setSelectedZoneIdx] = useState<string>("0");

	return (
		<div className="flex flex-col gap-2.5" data-testid="cbct-v33d-endo-panel">
			{!hideToothHeader && (
				<div className="flex items-center justify-between text-xs">
					<span className="text-[var(--ink-muted)]">Исследуемый зуб</span>
					<span className="font-mono font-semibold text-[var(--ink)]">
						{hasSelectedTooth ? `#${activeToothFdi}` : "Не выбран"}
					</span>
				</div>
			)}

			{!hasSelectedTooth ? (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs text-[var(--ink-muted)]">
					Выберите зуб на срезе для разбора корневых каналов.
				</div>
			) : rootOptions.length > 1 ? (
				<DenteSegmented<EndoRootLabel>
					size="sm"
					fullWidth
					className="[&_button]:max-md:min-h-[44px]"
					ariaLabel="Корень зуба"
					value={rootLabel}
					onChange={setRootLabel}
					options={rootOptions}
				/>
			) : (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs text-[var(--ink-muted)]">
					Один корневой канал
				</div>
			)}

			{collage && (
				<div className="flex flex-col gap-1.5">
					<DenteSelect
						label="Срез по оси корня"
						testId="cbct-v33d-endo-zone-select"
						value={selectedZoneIdx}
						onChange={(val) => {
							setSelectedZoneIdx(val);
							const idx = Number.parseInt(val, 10);
							const sl = collage.pcaFrame.axialSlices[idx];
							if (sl && volume && onJumpCrosshairMm) {
								onJumpCrosshairMm({
									x: sl.centerMm[0] + volume.originMm.x,
									y: sl.centerMm[1] + volume.originMm.y,
									z: sl.centerMm[2] + volume.originMm.z,
								});
							}
						}}
						className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs"
						options={collage.pcaFrame.axialSlices.map((sl, idx) => {
							const zoneLabel = ENDO_SLICE_ZONE_LABELS[idx] ?? sl.label;
							return {
								value: String(idx),
								label: `${zoneLabel} (+${sl.offsetFromFurcationMm.toFixed(1)} мм)`,
							};
						})}
					/>
					{collage.pcaFrame.beamHardeningFlag && (
						<div className="text-[11px] text-[var(--warning)] bg-[var(--warning-soft)] border border-[var(--warning)]/30 px-2 py-1 rounded">
							Обнаружен плотный материал в канале — возможны лучевые артефакты.
						</div>
					)}
				</div>
			)}

			{verdict && (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2 text-xs flex flex-col gap-1">
					<div className="font-semibold text-[var(--ink)]">
						{verdict.verdict.summaryRu}
					</div>
					{verdict.verdict.observations.map((obs) => (
						<div key={obs.regionLabel} className="text-[11px] text-[var(--ink-muted)]">
							<strong>{obs.regionLabel}:</strong> {obs.findingRu}
						</div>
					))}
					<div className="text-[10px] text-[var(--ink-muted)]">
						{verdict.advisoryDisclaimer}
					</div>
				</div>
			)}

			{errorMsg && (
				<div className="text-xs text-[var(--danger)] bg-[var(--danger-soft)] border border-[var(--danger)]/30 px-2.5 py-1.5 rounded-lg">
					{errorMsg}
				</div>
			)}

			{!hidePrimaryButton && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleRunEndoCritic}
					loading={isRunning}
					className="w-full max-md:min-h-[44px]"
					leftIcon={<ScanSearch className="w-3.5 h-3.5 text-current shrink-0" />}
					data-testid="cbct-v33d-run-endo-critic-btn"
				>
					<span>Навигационный разбор корня</span>
				</DenteButton>
			)}
		</div>
	);
};
