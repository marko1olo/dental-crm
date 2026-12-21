import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	buildTiltedBypassImplantPreset,
	evaluateMultiImplantBiomechanics,
	type MultiImplantBiomechanicsReport,
	type MultiImplantFixtureInput,
} from "@dental/shared/radiology";
import { AlertTriangle, CheckCircle2, Sparkles } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../../../ui";
import type { CbctVoxelVolume } from "../../../cbctMprMath";
import type { DentalArchCurve } from "../../../dentalCurveEngine";
import { buildMultiImplantCollage } from "../../../implantCollage/cbctMultiImplantCollageBuilder";
import {
	radiology3dApiClient,
	type V33dCriticVerdictResponse,
} from "./radiology3dApiClient";

interface CbctV33dMultiImplantSubpanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly jaw: "maxilla" | "mandible";
	readonly archCurve?: DentalArchCurve | undefined;
	readonly stlRegistrationId?: string | undefined;
	readonly implants: readonly MultiImplantFixtureInput[];
	readonly onUpdateImplants: (next: MultiImplantFixtureInput[]) => void;
	readonly onPlanSaved?: (
		planId: string,
		report: MultiImplantBiomechanicsReport,
	) => void;
	readonly hidePrimaryButton?: boolean | undefined;
	readonly onRegisterPrimaryAction?: ((fn: () => void) => void) | undefined;
}

export const CbctV33dMultiImplantSubpanel: React.FC<
	CbctV33dMultiImplantSubpanelProps
> = ({
	volume,
	studyId,
	patientId,
	jaw,
	archCurve,
	stlRegistrationId,
	implants,
	onUpdateImplants,
	onPlanSaved,
	hidePrimaryButton = false,
	onRegisterPrimaryAction,
}) => {
	const [protocol, setProtocol] = useState<
		"single_implant" | "all_on_4" | "all_on_6"
	>("all_on_4");
	const [isSaving, setIsSaving] = useState(false);
	const [isCritiquing, setIsCritiquing] = useState(false);
	const [criticReport, setCriticReport] =
		useState<V33dCriticVerdictResponse | null>(null);
	const [statusMsg, setStatusMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const report = useMemo(
		() =>
			evaluateMultiImplantBiomechanics({
				protocolType: protocol,
				jaw,
				cantileverPolicy: "standard",
				implants,
			}),
		[protocol, jaw, implants],
	);

	const buildArchPreset = useCallback(
		(targetProto: "all_on_4" | "all_on_6", angle: 30 | 45): MultiImplantFixtureInput[] => {
			const isMax = jaw === "maxilla";
			const fdiLeft = isMax ? 25 : 35;
			const fdiRight = isMax ? 15 : 45;
			const fdiAntL = isMax ? 22 : 32;
			const fdiAntR = isMax ? 12 : 42;
			const baseZ = archCurve?.planeZMm ?? archCurve?.centerZMm ?? (isMax ? 8 : -4);
			const zAntApex = isMax ? baseZ + 11.5 : baseZ - 11.5;

			const siteCoord = (
				fdi: number,
				fallbackXY: readonly [number, number],
			): [number, number, number] => {
				const anchor = archCurve?.anchors?.find((a) => Number.parseInt(a.toothFdi, 10) === fdi);
				if (anchor) {
					return [
						Number(anchor.positionMm.x.toFixed(2)),
						Number(anchor.positionMm.y.toFixed(2)),
						Number((anchor.zMm ?? baseZ).toFixed(2)),
					];
				}
				return [fallbackXY[0], fallbackXY[1], baseZ];
			};

			const rightPos = siteCoord(fdiRight, [-19, 18]);
			const antRPos = siteCoord(fdiAntR, [-7, 4]);
			const antLPos = siteCoord(fdiAntL, [7, 4]);
			const leftPos = siteCoord(fdiLeft, [19, 18]);

			const next: MultiImplantFixtureInput[] = [
				buildTiltedBypassImplantPreset({
					id: `preset-${fdiRight}`,
					toothFdi: fdiRight,
					platformMm: rightPos,
					tiltAngleDeg: angle,
					jaw,
					side: "right",
				}),
				{
					id: `preset-${fdiAntR}`,
					toothFdi: fdiAntR,
					brand: "Универсальный",
					diameterMm: 3.5,
					lengthMm: 11.5,
					platformMm: antRPos,
					apexMm: [antRPos[0], antRPos[1], Number((antRPos[2] + (isMax ? 11.5 : -11.5)).toFixed(2))],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
				{
					id: `preset-${fdiAntL}`,
					toothFdi: fdiAntL,
					brand: "Универсальный",
					diameterMm: 3.5,
					lengthMm: 11.5,
					platformMm: antLPos,
					apexMm: [antLPos[0], antLPos[1], Number((antLPos[2] + (isMax ? 11.5 : -11.5)).toFixed(2))],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
				buildTiltedBypassImplantPreset({
					id: `preset-${fdiLeft}`,
					toothFdi: fdiLeft,
					platformMm: leftPos,
					tiltAngleDeg: angle,
					jaw,
					side: "left",
				}),
			];
			if (targetProto === "all_on_6") {
				const fdiPreR = isMax ? 14 : 44;
				const fdiPreL = isMax ? 24 : 34;
				const preRPos = siteCoord(fdiPreR, [-13, 11]);
				const preLPos = siteCoord(fdiPreL, [13, 11]);
				next.push(
					{
						id: `preset-${fdiPreR}`,
						toothFdi: fdiPreR,
						brand: "Универсальный",
						diameterMm: 4.0,
						lengthMm: 11.5,
						platformMm: preRPos,
						apexMm: [preRPos[0], preRPos[1], Number((preRPos[2] + (isMax ? 11.5 : -11.5)).toFixed(2))],
						sleeveOffsetMm: 9,
						sleeveOuterDiameterMm: 5,
						sleeveHeightMm: 4.5,
						prostheticConnection: "conical_hex",
					},
					{
						id: `preset-${fdiPreL}`,
						toothFdi: fdiPreL,
						brand: "Универсальный",
						diameterMm: 4.0,
						lengthMm: 11.5,
						platformMm: preLPos,
						apexMm: [preLPos[0], preLPos[1], zAntApex],
						sleeveOffsetMm: 9,
						sleeveOuterDiameterMm: 5,
						sleeveHeightMm: 4.5,
						prostheticConnection: "conical_hex",
					},
				);
			}
			return next;
		},
		[jaw, archCurve],
	);

	const onUpdateImplantsRef = useRef(onUpdateImplants);
	onUpdateImplantsRef.current = onUpdateImplants;

	useEffect(() => {
		if ((protocol === "all_on_4" || protocol === "all_on_6") && implants.length < 2) {
			onUpdateImplantsRef.current(buildArchPreset(protocol, 30));
		}
	}, [protocol, implants.length, buildArchPreset]);

	const handleApplyBypassPreset = (angle: 30 | 45) => {
		const targetProto = protocol === "all_on_6" ? "all_on_6" : "all_on_4";
		onUpdateImplants(buildArchPreset(targetProto, angle));
		setStatusMsg(`Установлена схема ${targetProto === "all_on_6" ? "All-on-6" : "All-on-4"} с обходом ${angle}°`);
		setErrorMsg(null);
	};

	const handleRunCritic = async () => {
		if (!volume?.data || !studyId) {
			setErrorMsg("Недостаточно данных для запуска проверки плана.");
			return;
		}
		setErrorMsg(null);
		setIsCritiquing(true);
		try {
			const collage = buildMultiImplantCollage({
				volume,
				protocolType: protocol,
				jaw,
				implants,
			});
			const singleFixture = protocol === "single_implant" ? implants[0] : undefined;
			if (singleFixture && implants.length === 1) {
				const dx = singleFixture.apexMm[0] - singleFixture.platformMm[0];
				const dy = singleFixture.apexMm[1] - singleFixture.platformMm[1];
				const dz = Math.abs(singleFixture.apexMm[2] - singleFixture.platformMm[2]);
				const radialMm = Math.hypot(dx, dy);
				const computedTiltDeg =
					dz > 0.001 ? Math.min(45, Math.max(-45, (Math.atan2(radialMm, dz) * 180) / Math.PI)) : 0;
				const singleRes = await radiology3dApiClient.runSingleImplantCritic({
					studyId,
					...(patientId ? { patientId } : {}),
					toothFdi: String(singleFixture.toothFdi),
					modality: "cbct_implant",
					implantDiameterMm: Math.min(8, Math.max(2, singleFixture.diameterMm)),
					implantLengthMm: Math.min(18, Math.max(4, singleFixture.lengthMm)),
					plannedTiltDeg: Number(computedTiltDeg.toFixed(1)),
					sliceCollageBase64: collage.collageImageBase64,
					sliceMimeType: "image/png",
				});
				setCriticReport(singleRes);
				return;
			}
			const res = await radiology3dApiClient.runMultiImplantCritic({
				imagingStudyId: studyId,
				...(patientId ? { patientId } : {}),
				protocolType: protocol,
				jaw,
				collageImageBase64: collage.collageImageBase64,
				collageMimeType: "image/png",
				apSpreadMm: report.apSpreadMm,
				maxCantileverMm: Math.max(
					report.cantileverLeftMm,
					report.cantileverRightMm,
				),
				maxDivergenceDeg: report.maxFixtureDivergenceDeg,
				hasCollisionRisk: report.collisions.length > 0,
				implantCount: implants.length,
			});
			setCriticReport(res);
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: "Не удалось проверить комплексный план.",
			);
		} finally {
			setIsCritiquing(false);
		}
	};

	const handleSavePlan = async () => {
		if (!studyId) {
			setErrorMsg("Исследование не привязано к серверной карточке.");
			return;
		}
		setErrorMsg(null);
		setIsSaving(true);
		try {
			const res = await radiology3dApiClient.saveMultiImplantPlan(studyId, {
				...(patientId ? { patientId } : {}),
				...(stlRegistrationId ? { stlRegistrationId } : {}),
				protocolType: protocol,
				jaw,
				cantileverPolicy: "standard",
				implants: [...implants],
				estimatedProstheticCostKopecks: 0,
				status: "draft",
			});
			setStatusMsg("План протезирования на имплантатах сохранён.");
			onPlanSaved?.(res.plan.id, report);
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: "Не удалось сохранить план протезирования.",
			);
		} finally {
			setIsSaving(false);
		}
	};

	useEffect(() => {
		onRegisterPrimaryAction?.(() => {
			void handleSavePlan();
		});
	});

	return (
		<div
			className="flex flex-col gap-2.5"
			data-testid="cbct-v33d-multi-implant-panel"
		>
			<DenteSegmented<"single_implant" | "all_on_4" | "all_on_6">
				size="sm"
				fullWidth
				className="[&_button]:max-md:min-h-[44px]"
				ariaLabel="Протокол имплантации"
				value={protocol}
				onChange={(nextProto) => {
					setProtocol(nextProto);
					if (nextProto === "all_on_4" || nextProto === "all_on_6") {
						onUpdateImplants(buildArchPreset(nextProto, 30));
					} else if (implants.length > 1) {
						onUpdateImplants([]);
					}
				}}
				options={[
					{ value: "single_implant", label: "Одиночный" },
					{ value: "all_on_4", label: "All-on-4" },
					{ value: "all_on_6", label: "All-on-6" },
				]}
			/>

			<div className="grid grid-cols-2 gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => handleApplyBypassPreset(30)}
					className="max-md:min-h-[44px]"
				>
					<span>Обход 30°</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => handleApplyBypassPreset(45)}
					className="max-md:min-h-[44px]"
				>
					<span>Обход 45°</span>
				</DenteButton>
			</div>

			<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-1.5 text-xs">
				<div className="flex justify-between gap-2">
					<span className="text-[var(--ink-muted)]">Опорный пролёт</span>
					<span className="font-mono font-semibold text-[var(--ink)] tabular-nums shrink-0 text-right">
						{implants.length < 2 ? "—" : `${report.apSpreadMm.toFixed(1)} мм`}
					</span>
				</div>
				<div className="flex justify-between gap-2">
					<span className="text-[var(--ink-muted)]">Консоль (Л / П)</span>
					<span
						className={`font-mono font-semibold tabular-nums shrink-0 text-right ${
							implants.length < 2
								? "text-[var(--ink-muted)]"
								: report.cantileverOverload
									? "text-[var(--danger)]"
									: "text-[var(--ink)]"
						}`}
					>
						{implants.length < 2
							? "—"
							: `${report.cantileverLeftMm.toFixed(1)} / ${report.cantileverRightMm.toFixed(1)} мм`}
					</span>
				</div>
				<div className="flex justify-between gap-2">
					<span className="text-[var(--ink-muted)]">Дивергенция осей</span>
					<span className="font-mono font-semibold text-[var(--ink)] tabular-nums shrink-0 text-right">
						{implants.length < 2
							? "—"
							: `${report.maxFixtureDivergenceDeg.toFixed(1)}° / корр. ${report.maxProstheticDivergenceDeg.toFixed(1)}°`}
					</span>
				</div>
				<div className="flex justify-between gap-2">
					<span className="text-[var(--ink-muted)]">Мин. зазор втулок</span>
					<span
						className={`font-mono font-semibold tabular-nums shrink-0 text-right ${
							implants.length < 2 || report.minSleeveClearanceMm >= 90
								? "text-[var(--ink-muted)]"
								: report.minSleeveClearanceMm < 0.5
									? "text-[var(--danger)]"
									: "text-[var(--success)]"
						}`}
					>
						{implants.length < 2 || report.minSleeveClearanceMm >= 90
							? "—"
							: `${report.minSleeveClearanceMm.toFixed(2)} мм`}
					</span>
				</div>
			</div>

			<div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
				{report.implants.map((imp) => (
					<div
						key={imp.implantId}
						className="flex items-center justify-between text-[11px] px-2 py-1 rounded border border-[var(--line)] bg-[var(--paper)]"
					>
						<span className="font-semibold text-[var(--ink)]">
							Зуб {imp.toothFdi}
						</span>
						<span className="text-[var(--ink-muted)]">
							{imp.recommendedMuaAngleDeg > 0
								? `Угловая опора ${imp.recommendedMuaAngleDeg}°`
								: "Прямая опора 0°"}{" "}
							· уступ{" "}
							{imp.recommendedMuaCollarMm != null
								? `${imp.recommendedMuaCollarMm.toFixed(1)} мм`
								: "по десне"}
						</span>
					</div>
				))}
			</div>

			{report.warnings.map((w) => (
				<div
					key={w}
					className="flex items-start gap-1.5 text-xs text-[var(--warning)] bg-[var(--warning-soft)] border border-[var(--warning)]/30 px-2.5 py-1.5 rounded-lg"
				>
					<AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
					<span>{w}</span>
				</div>
			))}

			{criticReport && (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2 text-xs flex flex-col gap-1">
					<div className="font-semibold text-[var(--ink)]">
						{criticReport.verdict.summaryRu}
					</div>
					<div className="text-[10px] text-[var(--ink-muted)]">
						{criticReport.advisoryDisclaimer}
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
				onClick={handleRunCritic}
				loading={isCritiquing}
				className="w-full max-md:min-h-[44px]"
				leftIcon={<Sparkles className="w-3.5 h-3.5 text-current shrink-0" />}
			>
				<span>Проверить план по срезам</span>
			</DenteButton>

			{!hidePrimaryButton && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleSavePlan}
					loading={isSaving}
					className="w-full max-md:min-h-[44px]"
					data-testid="cbct-v33d-save-multi-plan-btn"
				>
					<span>Сохранить план опор</span>
				</DenteButton>
			)}
		</div>
	);
};
