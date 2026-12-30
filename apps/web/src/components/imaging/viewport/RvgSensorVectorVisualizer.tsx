/**
 * RvgSensorVectorVisualizer.tsx — Векторный визуализатор и дропзона отсутствующего снимка RVG
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { UploadCloud } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens";
import type { ImagingStudy } from "../types";

export interface RvgSensorVectorVisualizerProps {
	study?: ImagingStudy | null | undefined;
	loading?: boolean;
	hasFile?: boolean;
	viewerStyle?: React.CSSProperties;
	kindLabels?: Record<string, string>;
	onAttachFile?: () => void;
}

const RVG_KIND_LABELS: Record<string, string> = {
	periapical: "Прицельный снимок RVG",
	bitewing: "Интерпроксимальный снимок",
	opg: "Панорамный снимок (ОПТГ)",
	ceph: "Телерентгенограмма (ТРГ)",
	cbct: "КЛКТ 3D томограмма",
	photo: "Фотопротокол",
	other: "Рентген-снимок",
};

export function RvgSensorVectorVisualizer({
	study, hasFile, viewerStyle, kindLabels, onAttachFile,
}: RvgSensorVectorVisualizerProps) {
	const toothCode = study?.toothCode;
	const toothLabel = toothCode ? `Зуб #${toothCode}` : (study?.region || null);
	const kindName = study
		? RVG_KIND_LABELS[study.kind] || kindLabels?.[study.kind] || "Прицельный снимок RVG"
		: "Прицельный снимок RVG";

	const readMetaString = (key: "kvp" | "exposureSeconds" | "doseUsv" | "resolutionLpMm"): string | null => {
		if (!study || typeof study !== "object" || !(key in study)) return null;
		const val = Reflect.get(study, key);
		return typeof val === "string" || typeof val === "number" ? String(val) : null;
	};
	const resolutionLpMm = readMetaString("resolutionLpMm");
	const kvp = readMetaString("kvp");
	const exposureSeconds = readMetaString("exposureSeconds");
	const doseUsv = readMetaString("doseUsv");
	const resolution = resolutionLpMm ? `Разрешение: ${resolutionLpMm} lp/mm` : null;
	const exposure = kvp && exposureSeconds ? `${kvp} kV · ${exposureSeconds} s` : null;
	const dose = doseUsv ? `${doseUsv} µSv` : null;
	const hasAcquisitionMetadata = Boolean(resolution || exposure || dose);

	return (
		<div
			className="rvg-sensor-visualizer rvg-clean-previewer w-full h-full flex flex-col items-center justify-center p-4 sm:p-6 select-none bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)]"
			data-radiology-darkroom="true"
			style={{
				...DARKROOM_TOKEN_SCOPE,
				...viewerStyle,
				colorScheme: "dark",
				minHeight: "240px",
				backgroundColor: "var(--palette-graphite-950)",
				color: "var(--palette-graphite-100)",
			}}
		>
			<div
				className="w-full max-w-md p-5 sm:p-6 rounded-xl border border-dashed flex flex-col items-center text-center gap-3 transition-colors shadow-xs"
				style={{ borderColor: "var(--line-strong)", background: "var(--palette-graphite-900)" }}
			>
				<div className="w-12 h-12 rounded-xl flex items-center justify-center bg-[var(--teal-soft)] text-[var(--palette-teal-300)] border border-[var(--palette-teal-500)]/30 shadow-inner">
					<UploadCloud className="w-6 h-6" />
				</div>
				<div className="flex flex-col gap-1">
					<div className="flex items-center justify-center gap-2">
						<h3 className="text-sm font-bold text-[var(--palette-graphite-100)]">{kindName}</h3>
						{toothLabel && (
							<span className="px-2 py-0.5 rounded text-xs font-mono font-bold bg-[var(--teal-soft)] text-[var(--palette-teal-300)] border border-[var(--palette-teal-500)]/40">
								{toothLabel}
							</span>
						)}
					</div>
					<p className="text-xs text-[var(--palette-graphite-300)]">
						{hasFile ? "Исследование готово к разбору" : "Файл визиографа или DICOM ещё не прикреплён к карточке"}
					</p>
				</div>

				{hasAcquisitionMetadata && (
					<div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px] font-mono text-[var(--palette-graphite-300)]">
						{resolution && <span className="px-2 py-0.5 rounded bg-[var(--palette-graphite-950)] border border-[var(--line-strong)]">{resolution}</span>}
						{exposure && <span className="px-2 py-0.5 rounded bg-[var(--palette-graphite-950)] border border-[var(--line-strong)]">{exposure}</span>}
						{dose && <span className="px-2 py-0.5 rounded bg-[var(--palette-graphite-950)] border border-[var(--line-strong)]" title="Дозовая нагрузка">{dose}</span>}
					</div>
				)}

				{onAttachFile && (
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						className="mt-1.5"
						onClick={onAttachFile}
						title="Прикрепить файл снимка к исследованию"
						leftIcon={<UploadCloud size={14} />}
					>
						Загрузить снимок
					</DenteButton>
				)}
			</div>
		</div>
	);
}
