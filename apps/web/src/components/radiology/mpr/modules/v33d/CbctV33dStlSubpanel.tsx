import React, { useEffect, useRef, useState } from "react";
import type { Vec3 } from "@dental/shared/radiology";
import { CheckCircle2, Layers } from "lucide-react";
import { DenteButton, DenteFileDropzone, DenteSegmented } from "../../../../ui";
import type { CbctVoxelVolume } from "../../../cbctMprMath";
import {
	buildRegisteredStlBvhOverlay,
	runStlIcpRegistrationInWorkerOrFallback,
	type RegisteredStlMeshOverlay,
} from "../../../stlRegistrationWorkerBridge";
import {
	MAX_SCAN_MESH_BYTES,
	isSupportedScanMeshFileName,
} from "../../cbctScanMeshLoader";
import { formatBytesRu } from "../../tools3dActions/tools3dGeometryAndFormat";
import { radiology3dApiClient } from "./radiology3dApiClient";

export interface StlRegistrationSummary {
	readonly id?: string | undefined;
	readonly jaw: "maxilla" | "mandible";
	readonly scanFormat: "stl" | "ply";
	readonly scanSha256: string;
	readonly scrubbedHeader: boolean;
	readonly rigidMatrix4x4: readonly number[];
	readonly rmsErrorMm: number;
	readonly p95ErrorMm: number;
	readonly correspondenceRatio: number;
	readonly registrationMode:
		| "three_point_kabsch_icp"
		| "dual_scan_fiducials"
		| "manual_kabsch";
}

interface CbctV33dStlSubpanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly defaultJaw: "maxilla" | "mandible";
	readonly showContoursOnMpr: boolean;
	readonly onToggleContoursOnMpr: () => void;
	readonly onRegistered: (
		summary: StlRegistrationSummary,
		overlay: RegisteredStlMeshOverlay,
	) => void;
	readonly hidePrimaryButton?: boolean | undefined;
	readonly onRegisterPrimaryAction?: ((fn: () => void) => void) | undefined;
}

export const CbctV33dStlSubpanel: React.FC<CbctV33dStlSubpanelProps> = ({
	volume,
	studyId,
	patientId,
	defaultJaw,
	showContoursOnMpr,
	onToggleContoursOnMpr,
	onRegistered,
	hidePrimaryButton = false,
	onRegisterPrimaryAction,
}) => {
	const [jaw, setJaw] = useState<"maxilla" | "mandible">(defaultJaw);
	const [mode, setMode] = useState<
		"three_point_kabsch_icp" | "dual_scan_fiducials"
	>("three_point_kabsch_icp");
	const [isRunning, setIsRunning] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [statusMsg, setStatusMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [summary, setSummary] = useState<StlRegistrationSummary | null>(null);
	const [landmarks, setLandmarks] = useState<Vec3[]>([]);
	const activeRunRef = useRef(0);

	useEffect(() => {
		return () => {
			activeRunRef.current += 1;
		};
	}, []);

	const handleCancelRun = () => {
		activeRunRef.current += 1;
		setIsRunning(false);
		setStatusMsg("Совмещение отменено.");
		setErrorMsg(null);
	};

	const handleScanFileRejected = (reason: string) => {
		activeRunRef.current += 1;
		setIsRunning(false);
		const limitLabel = formatBytesRu(MAX_SCAN_MESH_BYTES).replace(",00", "");
		setErrorMsg(
			`${reason} Выберите файл скана челюсти (.stl или .ply) до ${limitLabel}.`,
		);
		setStatusMsg(null);
	};

	const processSelectedStlFile = async (file: File) => {
		if (!Number.isFinite(file.size) || file.size <= 0) {
			setErrorMsg(
				"Выбранный файл скана пуст. Выгрузите скан челюсти ещё раз в формате .stl или .ply.",
			);
			setStatusMsg(null);
			return;
		}
		if (file.size > MAX_SCAN_MESH_BYTES) {
			const sizeLabel = formatBytesRu(file.size).replace(",00", "");
			const limitLabel = formatBytesRu(MAX_SCAN_MESH_BYTES).replace(",00", "");
			const sizeDetail = sizeLabel !== limitLabel ? ` (${sizeLabel})` : "";
			setErrorMsg(
				`Файл «${file.name}» превышает лимит ${limitLabel}${sizeDetail}. Упростите модель или сохраните её в более компактном файле .stl или .ply.`,
			);
			setStatusMsg(null);
			return;
		}
		if (!isSupportedScanMeshFileName(file.name)) {
			setErrorMsg(
				`Формат файла «${file.name}» не поддерживается. Выберите файл скана челюсти (.stl или .ply).`,
			);
			setStatusMsg(null);
			return;
		}
		if (!volume?.data) {
			setErrorMsg("Сначала загрузите КЛКТ-объём исследования.");
			setStatusMsg(null);
			return;
		}
		const runId = ++activeRunRef.current;
		setErrorMsg(null);
		setStatusMsg("Обезличиваем заголовок и совмещаем поверхности");
		setIsRunning(true);
		try {
			const buf = await file.arrayBuffer();
			if (activeRunRef.current !== runId) return;
			const defaultLandmarks: Vec3[] =
				landmarks.length >= 3
					? landmarks.slice(0, 3)
					: [
							[-18, 12, 0],
							[0, -14, 0],
							[18, 12, 0],
						];

			const workerRes = await runStlIcpRegistrationInWorkerOrFallback({
				requestId: `stl-${Date.now()}`,
				fileName: file.name,
				stlBytes: buf,
				volumeData: volume.data,
				dims: volume.dimensions,
				spacing: volume.spacingMm,
				registrationMode: mode,
				landmarksSrc: defaultLandmarks,
				landmarksTgt: defaultLandmarks,
			});
			if (activeRunRef.current !== runId) return;

			const nextSummary: StlRegistrationSummary = {
				jaw,
				scanFormat: workerRes.scanFormat,
				scanSha256: workerRes.scanSha256,
				scrubbedHeader: workerRes.scrubbedHeader,
				rigidMatrix4x4: workerRes.icpResult.matrix4x4,
				rmsErrorMm: workerRes.icpResult.rmsErrorMm,
				p95ErrorMm: workerRes.icpResult.p95ErrorMm,
				correspondenceRatio: workerRes.icpResult.correspondenceRatio,
				registrationMode: mode,
			};
			const overlay = buildRegisteredStlBvhOverlay({
				vertices: workerRes.vertices,
				matrix4x4: workerRes.icpResult.matrix4x4,
				rmsErrorMm: workerRes.icpResult.rmsErrorMm,
				vertexSignedDistancesMm: workerRes.icpResult.vertexSignedDistancesMm,
			});
			setSummary(nextSummary);
			onRegistered(nextSummary, overlay);
			setStatusMsg(
				`Скан совмещён: точность ${workerRes.icpResult.rmsErrorMm.toFixed(2)} мм`,
			);
		} catch (err: unknown) {
			if (activeRunRef.current !== runId) return;
			setErrorMsg(
				err instanceof Error
					? err.message
					: "Не удалось обработать 3D-файл скана.",
			);
			setStatusMsg(null);
		} finally {
			if (activeRunRef.current === runId) {
				setIsRunning(false);
			}
		}
	};

	const handleSave = async () => {
		if (!summary || !studyId) {
			setErrorMsg(
				!summary
					? "Загрузите 3D-скан челюсти для сохранения совмещения."
					: "Исследование не привязано к серверной карточке.",
			);
			return;
		}
		setErrorMsg(null);
		setIsSaving(true);
		try {
			const saved = await radiology3dApiClient.saveStlRegistration({
				imagingStudyId: studyId,
				...(patientId ? { patientId } : {}),
				jaw: summary.jaw,
				scanFormat: summary.scanFormat,
				scanSha256: summary.scanSha256,
				scrubbedHeader: summary.scrubbedHeader,
				rigidMatrix4x4: [...summary.rigidMatrix4x4],
				rmsErrorMm: summary.rmsErrorMm,
				p95ErrorMm: summary.p95ErrorMm,
				correspondenceRatio: summary.correspondenceRatio,
				landmarkCount: Math.max(3, landmarks.length),
				registrationMode: summary.registrationMode,
			});
			setSummary({ ...summary, id: saved.id });
			setStatusMsg("Совмещение 3D-скана сохранено в карточку исследования.");
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: "Не удалось сохранить совмещение на сервер.",
			);
		} finally {
			setIsSaving(false);
		}
	};

	useEffect(() => {
		onRegisterPrimaryAction?.(() => {
			void handleSave();
		});
	});

	return (
		<div className="flex flex-col gap-2" data-testid="cbct-v33d-stl-panel">
			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Челюсть
				</span>
				<DenteSegmented<"maxilla" | "mandible">
					size="sm"
					fullWidth
					className="[&_button]:max-md:min-h-[44px]"
					ariaLabel="Выбор челюсти"
					value={jaw}
					onChange={setJaw}
					options={[
						{ value: "maxilla", label: "Верхняя" },
						{ value: "mandible", label: "Нижняя" },
					]}
				/>
			</div>

			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Выравнивание
				</span>
				<DenteSegmented<"three_point_kabsch_icp" | "dual_scan_fiducials">
					size="sm"
					fullWidth
					className="[&_button]:max-md:min-h-[44px]"
					ariaLabel="Метод совмещения"
					value={mode}
					onChange={setMode}
					options={[
						{ value: "three_point_kabsch_icp", label: "По эмали" },
						{ value: "dual_scan_fiducials", label: "По маркерам" },
					]}
				/>
			</div>

			<div className="flex flex-col gap-1.5">
				<DenteFileDropzone
					compact
					accept=".stl,.ply"
					maxBytes={MAX_SCAN_MESH_BYTES}
					disabled={isRunning}
					selectLabel={isRunning ? "Совмещаем скан" : "Загрузить скан (.stl / .ply)"}
					testId="cbct-v33d-upload-stl-btn"
					onReject={handleScanFileRejected}
					onFilesSelected={(files) => {
						const file = files[0];
						if (file) void processSelectedStlFile(file);
					}}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() =>
						setLandmarks([
							[-18, 12, 0],
							[0, -14, 0],
							[18, 12, 0],
						])
					}
					className="max-md:min-h-[44px]"
					title="Сбросить 3 базовые точки выравнивания"
				>
					<span>3 точки</span>
				</DenteButton>
			</div>

			{summary && (
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-2 text-xs"
					data-testid="cbct-v33d-stl-metrics"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-[var(--ink-muted)]">Среднее отклонение</span>
						<span
							className={`px-2 py-0.5 rounded-full font-mono font-semibold ${
								summary.rmsErrorMm <= 0.3
									? "bg-[var(--success-soft)] text-[var(--success)]"
									: summary.rmsErrorMm <= 0.8
										? "bg-[var(--warning-soft)] text-[var(--warning)]"
										: "bg-[var(--danger-soft)] text-[var(--danger)]"
							}`}
						>
							{summary.rmsErrorMm.toFixed(2)} мм
						</span>
					</div>
					<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
						<span>95-й процентиль: {summary.p95ErrorMm.toFixed(2)} мм</span>
						<span>Совпадение: {Math.round(summary.correspondenceRatio * 100)}%</span>
					</div>
					<div className="flex items-center gap-2 text-[10px] text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1">
							<span className="w-2 h-2 rounded-full bg-emerald-500" />
							&lt;0.3 мм
						</span>
						<span className="inline-flex items-center gap-1">
							<span className="w-2 h-2 rounded-full bg-amber-500" />
							0.3–0.8 мм
						</span>
						<span className="inline-flex items-center gap-1">
							<span className="w-2 h-2 rounded-full bg-red-500" />
							&gt;0.8 мм
						</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onToggleContoursOnMpr}
						className="w-full max-md:min-h-[44px]"
						leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>
							{showContoursOnMpr
								? "Скрыть контур скана на срезах"
								: "Показать контур скана на срезах"}
						</span>
					</DenteButton>
				</div>
			)}

			{statusMsg && (
				<div
					role="status"
					className={`flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg border ${
						isRunning
							? "text-[var(--ink)] bg-[var(--paper-soft)] border-[var(--line)]"
							: "text-[var(--success)] bg-[var(--success-soft)] border-[var(--success)]/30"
					}`}
				>
					<span className="flex items-center gap-1.5 min-w-0">
						{!isRunning && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
						<span>{statusMsg}</span>
					</span>
					{isRunning && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleCancelRun}
							className="h-7 min-h-0 max-md:min-h-[44px] px-2 text-xs shrink-0"
							data-testid="cbct-v33d-cancel-stl-btn"
						>
							<span>Отменить</span>
						</DenteButton>
					)}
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
					onClick={handleSave}
					loading={isSaving}
					className="w-full max-md:min-h-[44px]"
					data-testid="cbct-v33d-save-stl-btn"
				>
					<span>Сохранить совмещение</span>
				</DenteButton>
			)}
		</div>
	);
};
