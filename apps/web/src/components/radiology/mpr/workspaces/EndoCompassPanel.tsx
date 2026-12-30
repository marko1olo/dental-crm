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
				className="flex flex-col items-center justify-center p-3.5 bg-[var(--paper-strong)]/95 border border-[var(--line)] rounded-xl text-center backdrop-blur-md shadow-lg gap-2 text-[var(--ink)] w-full"
				data-testid="endo-compass-empty-state"
			>
				<div className="w-8 h-8 rounded-full bg-[rgba(94,234,212,0.12)] border border-[rgba(94,234,212,0.45)] flex items-center justify-center text-[var(--palette-teal-200)]">
					<Compass className="w-4 h-4 text-[var(--palette-teal-200)]" />
				</div>
				<div className="flex flex-col gap-0.5 items-center">
					<span className="text-xs font-semibold text-[var(--ink)]">Эндодонтический Компас 3D</span>
					<span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--palette-teal-200)] font-medium my-0.5">
						<span className="w-1.5 h-1.5 rounded-full bg-[var(--palette-teal-300)]" />
						Готов к трассировке каналов
					</span>
					<span className="text-[11px] text-[var(--ink-muted)] max-w-[280px] leading-tight">
						Автоматическая трассировка корневых каналов по плотности тканей без ручных предустановок
					</span>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onRunAnalysis}
					className="mt-1 h-8 min-h-0 px-3.5 rounded-lg text-xs font-semibold bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--palette-teal-200)] border border-[rgba(94,234,212,0.45)] gap-1.5 shadow-xs"
					data-testid="endo-compass-start-analysis-btn"
					leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Определить корневые каналы</span>
				</DenteButton>
			</div>
		);
	}

	if (isAnalyzing) {
		return (
			<div
				className="flex flex-col items-center justify-center p-5 bg-[var(--paper-strong)]/95 border border-[var(--line)] rounded-xl text-center backdrop-blur-md shadow-lg gap-2.5 w-full"
				data-testid="endo-compass-loading-state"
			>
				<div className="w-7 h-7 rounded-full border-2 border-[var(--palette-teal-300)] border-t-transparent animate-spin" />
				<div className="flex flex-col gap-0.5 items-center">
					<span className="text-xs font-medium text-[var(--palette-teal-200)]">Выполняется трассировка каналов...</span>
					<span className="text-[10px] text-[var(--ink-muted)]">Анализ анатомии корня по данным КЛКТ</span>
				</div>
			</div>
		);
	}

	if (!data) return null;

	const getRiskColor = (tier: "low" | "moderate" | "severe") => {
		switch (tier) {
			case "severe":
				return "text-[var(--danger)] bg-[var(--danger-soft,rgba(239,68,68,0.1))] border-[var(--danger)]/40";
			case "moderate":
				return "text-[var(--warning)] bg-[var(--warning-soft)] border-[var(--warning)]/40";
			case "low":
			default:
				return "text-[var(--success)] bg-[var(--success-soft)] border-[var(--success)]/40";
		}
	};

	const getRiskIcon = (tier: "low" | "moderate" | "severe") => {
		switch (tier) {
			case "severe":
				return <ShieldAlert className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />;
			case "moderate":
				return <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />;
			case "low":
			default:
				return <CheckCircle className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />;
		}
	};

	return (
		<div
			className="flex flex-col p-2.5 bg-[var(--paper-strong)]/95 border border-[var(--line)] rounded-xl backdrop-blur-md shadow-xl gap-2 text-[var(--ink)] text-xs w-full max-w-sm"
			data-testid="endo-compass-panel"
		>
			{/* Header: Title, Tooth FDI, Vertucci Badge */}
			<div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-[var(--line)]">
				<div className="flex items-center gap-1.5 min-w-0">
					<Compass className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />
					<span className="font-semibold text-[var(--ink)] text-xs truncate">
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
						{data.overallRiskTier === "severe" ? "Высокий" : data.overallRiskTier === "moderate" ? "Средний" : "Норма"}
					</span>
					{onClose && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onClose}
							className="h-6 min-h-0 px-1.5 py-0.5 text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
							title="Свернуть панель"
							aria-label="Свернуть панель"
						>
							×
						</DenteButton>
					)}
				</div>
			</div>

			{/* Topology & Protocol Bar */}
			<div className="flex flex-col gap-1 bg-[var(--paper-soft)] p-2 rounded-lg border border-[var(--line)] text-[11px]">
				<div className="flex items-center justify-between">
					<span className="text-[var(--ink-muted)]">Анатомия Вертуччи:</span>
					<span className="text-[var(--ink)] font-medium">{data.vertucciNameRu}</span>
				</div>
				<div className="flex items-center justify-between">
					<span className="text-[var(--ink-muted)]">Конусность Ni-Ti:</span>
					<span className="text-[var(--palette-teal-200)] font-mono font-semibold">
						{data.recommendedTaper} {data.reciprocatingMotion ? "(Реципрок)" : "(Ротация)"}
					</span>
				</div>
			</div>

			{/* Canals List */}
			<div className="flex flex-col gap-1.5">
				<div className="flex items-center justify-between text-[10px] text-[var(--ink-muted)] font-medium px-0.5">
					<span>Канал</span>
					<span>Длина (WL / Kuttler)</span>
					<span>Шнейдер (°)</span>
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
								className={`w-full h-auto min-h-0 justify-between p-1.5 rounded-lg border text-left ${
									isSelected
										? "bg-[rgba(94,234,212,0.12)] border-[rgba(94,234,212,0.55)] text-[var(--ink)] shadow-xs"
										: "bg-[var(--paper-soft)] border-[var(--line)] hover:bg-[var(--paper)] text-[var(--ink)]"
								}`}
								data-testid={`endo-canal-row-${c.id}`}
							>
								<div className="flex items-center gap-1.5 min-w-0">
									{getRiskIcon(c.riskTier)}
									<span className="font-medium text-xs text-[var(--ink)]">{c.name}</span>
								</div>
								<div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
									<span className="text-[var(--ink)]">
										{c.anatomicalLengthMm.toFixed(1)} /{" "}
										<span className="text-[var(--success)]">{c.physiologicalLengthMm.toFixed(1)}</span> мм
									</span>
									<span className={`font-semibold ${c.riskTier === "severe" ? "text-[var(--danger)]" : c.riskTier === "moderate" ? "text-[var(--warning)]" : "text-[var(--success)]"}`}>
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
							className="p-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[10px] text-[var(--ink-muted)] leading-tight"
							data-testid="endo-canal-clinical-tip"
						>
							<span className="text-[var(--ink)] font-medium">Протокол {canal.name}: </span>
							{canal.recommendationRu}
						</div>
					);
				})()
			)}

			{/* Actions: Re-Run & Export to Medical Card & Treatment Plan */}
			<div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[var(--line)]">
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onRunAnalysis}
					className="h-7 min-h-0 px-2 py-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] bg-[var(--paper-soft)] hover:bg-[var(--paper)] border border-[var(--line)] shrink-0"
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
							className="h-7 min-h-0 px-2 py-1 text-[11px] font-medium bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] gap-1"
							title="Добавить услуги эндодонтии в план лечения пациента"
							data-testid="endo-compass-export-plan-btn"
							leftIcon={<FilePlus className="w-3 h-3 text-[var(--palette-teal-200)] shrink-0" />}
						>
							<span>+ В план</span>
						</DenteButton>
					)}
					<DenteButton
						variant="primary"
						size="sm"
						onClick={onExportToEmr}
						className="h-7 min-h-0 px-2.5 py-1 text-[11px] font-medium gap-1 bg-[var(--primary)] text-[var(--primary-fg)]"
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
