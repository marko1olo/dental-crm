import React from "react";
import { Compass, AlertTriangle, CheckCircle, ShieldAlert, Sparkles, Activity, FilePlus } from "lucide-react";
import { DenteButton } from "../../../ui";


export interface EndoCanalSummaryItem {
	readonly id: string;
	readonly name: string;
	readonly anatomicalLengthMm: number;
	readonly physiologicalLengthMm: number;
	readonly schneiderAngleDeg: number;
	readonly riskTier: "low" | "moderate" | "severe";
	readonly minRadiusMm: number;
	readonly radiusTier: "sharp" | "moderate" | "gentle";
	readonly recommendationRu: string;
}

export interface EndoCompassClinicalData {
	readonly toothFdi?: number;
	readonly rootCount: number;
	readonly canals: readonly EndoCanalSummaryItem[];
	readonly vertucciType: string;
	readonly vertucciNameRu: string;
	readonly overallRiskTier: "low" | "moderate" | "severe";
	readonly recommendedTaper: string;
	readonly reciprocatingMotion: boolean;
	readonly clinicalSummaryRu?: string;
	readonly curvedCanalsCount?: number;
	readonly severeCurvatureCount?: number;
	readonly hasMb2Canal?: boolean;
	readonly sApexRiskCount?: number;
	readonly overallPruettTiers?: readonly string[];
}

export interface EndoCompassPanelProps {
	readonly data: EndoCompassClinicalData | null;
	readonly isAnalyzing: boolean;
	readonly activeCanalId: string | null;
	readonly onSelectCanal: (canalId: string) => void;
	readonly onRunAnalysis: () => void;
	readonly onExportToEmr: () => void;
	readonly onExportToPlan?: (() => void) | undefined;
	readonly onClose?: () => void;
}

export const EndoCompassPanel: React.FC<EndoCompassPanelProps> = ({
	data,
	isAnalyzing,
	activeCanalId,
	onSelectCanal,
	onRunAnalysis,
	onExportToEmr,
	onExportToPlan,
	onClose,
}) => {
	if (!data && !isAnalyzing) {
		return (
			<div
				className="flex flex-col items-center justify-center p-3.5 bg-zinc-950/95 border border-zinc-800 rounded-lg text-center backdrop-blur-md shadow-lg gap-2 text-zinc-300 w-full"
				data-testid="endo-compass-empty-state"
			>
				<div className="w-8 h-8 rounded-full bg-cyan-950/60 border border-cyan-700/60 flex items-center justify-center text-cyan-400">
					<Compass className="w-4 h-4 text-cyan-400" />
				</div>
				<div className="flex flex-col gap-0.5 items-center">
					<span className="text-xs font-semibold text-zinc-200">Эндодонтический Компас 3D</span>
					<span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-cyan-950/80 border border-cyan-800/80 text-cyan-300 font-medium my-0.5">
						<span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
						Безопасный режим просмотра срезов зуба
					</span>
					<span className="text-[11px] text-zinc-400 max-w-[280px] leading-tight">
						Каналы рассчитываются в изолированном воркер-контуре по вокселям КЛКТ без ложных предустановок
					</span>
				</div>
				<DenteButton
					variant="primary"
					size="sm"
					onClick={onRunAnalysis}
					className="mt-1 h-7 min-h-0 px-3 rounded text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white gap-1.5 shadow-xs"
					data-testid="endo-compass-start-analysis-btn"
					leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Запустить расчет в воркере</span>
				</DenteButton>
			</div>
		);
	}

	if (isAnalyzing) {
		return (
			<div
				className="flex flex-col items-center justify-center p-5 bg-zinc-950/95 border border-zinc-800 rounded-lg text-center backdrop-blur-md shadow-lg gap-2.5 w-full"
				data-testid="endo-compass-loading-state"
			>
				<div className="w-7 h-7 rounded-full border-2 border-cyan-500 border-t-transparent animate-spin" />
				<div className="flex flex-col gap-0.5 items-center">
					<span className="text-xs font-medium text-cyan-300">Каналы рассчитываются в изолированном воркер-контуре...</span>
					<span className="text-[10px] text-zinc-400">Фильтр Франги и уравнение Эйконала • Безопасный режим</span>
				</div>
			</div>
		);
	}

	if (!data) return null;

	const getRiskColor = (tier: "low" | "moderate" | "severe") => {
		switch (tier) {
			case "severe":
				return "text-rose-400 bg-rose-950/50 border-rose-800/80";
			case "moderate":
				return "text-amber-400 bg-amber-950/50 border-amber-800/80";
			case "low":
			default:
				return "text-emerald-400 bg-emerald-950/50 border-emerald-800/80";
		}
	};

	const getRiskIcon = (tier: "low" | "moderate" | "severe") => {
		switch (tier) {
			case "severe":
				return <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
			case "moderate":
				return <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
			case "low":
			default:
				return <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
		}
	};

	return (
		<div
			className="flex flex-col p-2.5 bg-zinc-950/95 border border-zinc-800 rounded-lg backdrop-blur-md shadow-xl gap-2 text-zinc-300 text-xs w-full max-w-sm"
			data-testid="endo-compass-panel"
		>
			{/* Header: Title, Tooth FDI, Vertucci Badge */}
			<div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-zinc-800/80">
				<div className="flex items-center gap-1.5 min-w-0">
					<Compass className="w-4 h-4 text-cyan-400 shrink-0" />
					<span className="font-semibold text-zinc-200 text-xs truncate">
						Компас 3D • Зуб {data.toothFdi}
					</span>
				</div>
				<div className="flex items-center gap-1 shrink-0">
					<span
						className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${getRiskColor(
							data.overallRiskTier,
						)}`}
						data-testid="endo-compass-overall-risk"
					>
						{data.overallRiskTier.toUpperCase()}
					</span>
					{onClose && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onClose}
							className="h-6 min-h-0 px-1.5 py-0.5 text-xs text-zinc-500 hover:text-zinc-300 hover:bg-zinc-900"
							title="Свернуть панель"
							aria-label="Свернуть панель"
						>
							×
						</DenteButton>
					)}
				</div>
			</div>

			{/* Topology & Protocol Bar */}
			<div className="flex flex-col gap-1 bg-zinc-900/80 p-2 rounded border border-zinc-800/70 text-[11px]">
				<div className="flex items-center justify-between">
					<span className="text-zinc-400">Анатомия Вертуччи:</span>
					<span className="text-zinc-200 font-medium">{data.vertucciNameRu}</span>
				</div>
				<div className="flex items-center justify-between">
					<span className="text-zinc-400">Конусность Ni-Ti:</span>
					<span className="text-cyan-300 font-mono font-semibold">
						{data.recommendedTaper} {data.reciprocatingMotion ? "(Реципрок)" : "(Ротация)"}
					</span>
				</div>
			</div>

			{/* Canals List */}
			<div className="flex flex-col gap-1.5">
				<div className="flex items-center justify-between text-[10px] text-zinc-400 font-medium px-0.5">
					<span>Канал</span>
					<span>Длина (WL / Kuttler)</span>
					<span>Шнейдер (° / R_min)</span>
				</div>
				<div className="flex flex-col gap-1 max-h-48 overflow-y-auto pr-0.5">
					{data.canals.map((c) => {
						const isSelected = activeCanalId === c.id;
						return (
							<DenteButton
								key={c.id}
								variant="ghost"
								size="sm"
								onClick={() => onSelectCanal(c.id)}
								className={`w-full h-auto min-h-0 justify-between p-1.5 rounded border text-left ${
									isSelected
										? "bg-zinc-800/90 border-cyan-500/80 text-zinc-100 shadow-xs hover:bg-zinc-800"
										: "bg-zinc-900/60 border-zinc-800/60 hover:bg-zinc-900 text-zinc-300"
								}`}
								data-testid={`endo-canal-row-${c.id}`}
							>
								<div className="flex items-center gap-1.5 min-w-0">
									{getRiskIcon(c.riskTier)}
									<span className="font-medium text-xs text-zinc-200">{c.name}</span>
								</div>
								<div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
									<span className="text-zinc-300">
										{c.anatomicalLengthMm.toFixed(1)} /{" "}
										<span className="text-emerald-400">{c.physiologicalLengthMm.toFixed(1)}</span> мм
									</span>
									<span className={`font-semibold ${c.riskTier === "severe" ? "text-rose-400" : c.riskTier === "moderate" ? "text-amber-400" : "text-emerald-400"}`}>
										{c.schneiderAngleDeg.toFixed(0)}°
									</span>
								</div>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Active Canal Clinical Tip */}
			{activeCanalId && (
				(() => {
					const canal = data.canals.find((c) => c.id === activeCanalId);
					if (!canal) return null;
					return (
						<div
							className="p-1.5 rounded bg-zinc-900/90 border border-zinc-800 text-[10px] text-zinc-400 leading-tight"
							data-testid="endo-canal-clinical-tip"
						>
							<span className="text-zinc-300 font-medium">Протокол {canal.name}: </span>
							{canal.recommendationRu}
						</div>
					);
				})()
			)}

			{/* Actions: Re-Run & Export to Medical Card & Treatment Plan */}
			<div className="flex items-center justify-between gap-1.5 pt-1 border-t border-zinc-800/80">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onRunAnalysis}
					className="h-7 min-h-0 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 shrink-0"
					title="Пересчитать устья и каналы"
					data-testid="endo-compass-rerun-btn"
				>
					Пересчет
				</DenteButton>
				<div className="flex items-center gap-1.5 shrink-0">
					{onExportToPlan && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onExportToPlan}
							className="h-7 min-h-0 px-2 py-1 text-[11px] font-medium bg-emerald-800/80 hover:bg-emerald-700 text-emerald-100 border-emerald-600/70 gap-1"
							title="Добавить услуги эндодонтии в план лечения пациента"
							data-testid="endo-compass-export-plan-btn"
							leftIcon={<FilePlus className="w-3 h-3 text-emerald-300 shrink-0" />}
						>
							<span>+ В план</span>
						</DenteButton>
					)}
					<DenteButton
						variant="primary"
						size="sm"
						onClick={onExportToEmr}
						className="h-7 min-h-0 px-2 py-1 text-[11px] font-medium gap-1"
						title="Перенести данные в медицинскую карту приёма"
						data-testid="endo-compass-export-emr-btn"
						leftIcon={<Activity className="w-3 h-3 shrink-0" />}
					>
						<span>В медкарту</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
