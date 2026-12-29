import React, { useId } from "react";
import { DenteButton } from "../components/ui";
import { ClinicalLtrBoundary, useClinicLocale, useToothNotation } from "./ClinicLocaleContext";

export type SampleToothCondition = "intact" | "caries" | "filling" | "crown" | "implant";

export interface LocalizedDentalToothItem {
	readonly fdi: number;
	readonly condition: SampleToothCondition;
}

const UPPER_RIGHT_FDI = [18, 17, 16, 15, 14, 13, 12, 11] as const;
const UPPER_LEFT_FDI = [21, 22, 23, 24, 25, 26, 27, 28] as const;
const LOWER_RIGHT_FDI = [48, 47, 46, 45, 44, 43, 42, 41] as const;
const LOWER_LEFT_FDI = [31, 32, 33, 34, 35, 36, 37, 38] as const;

const CONDITION_DOT_CLASS: Readonly<Record<SampleToothCondition, string>> = {
	intact: "bg-[var(--line-strong)]",
	caries: "bg-[var(--bad-fg)]",
	filling: "bg-[var(--ink-2)]",
	crown: "bg-[var(--warn-fg)]",
	implant: "bg-[var(--primary)]",
};

const CONDITION_RING_CLASS: Readonly<Record<SampleToothCondition, string>> = {
	intact: "border-[var(--line)]",
	caries: "border-[var(--line-strong)]",
	filling: "border-[var(--line-strong)]",
	crown: "border-[var(--line-strong)]",
	implant: "border-[var(--primary)]/50",
};

export interface LocalizedDentalChartPreviewProps {
	readonly conditions?: Readonly<Record<number, SampleToothCondition>> | undefined;
	readonly selectedTeeth?: readonly number[] | undefined;
	readonly onToggleTooth?: ((fdi: number) => void) | undefined;
}

/**
 * Fully localized, notation-aware (FDI | Universal | Palmer) dual-arch dental chart.
 * Protected inside <ClinicalLtrBoundary> (dir="ltr") so anatomical right/left quadrants
 * never mirror in RTL locales, and adapts to 390px mobile without side-tooth clipping.
 */
export const LocalizedDentalChartPreview: React.FC<LocalizedDentalChartPreviewProps> = ({
	conditions = {},
	selectedTeeth = [],
	onToggleTooth,
}) => {
	const { t } = useClinicLocale();
	const { formatTooth } = useToothNotation();
	const archUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");

	const renderToothTile = (fdi: number, isUpper: boolean) => {
		const condition: SampleToothCondition = conditions[fdi] ?? "intact";
		const isSelected = selectedTeeth.includes(fdi);
		const label = formatTooth(fdi);
		const isMolar = fdi % 10 >= 6;
		const crownFillId = `${archUid}-crown-${fdi}`;

		return (
			<DenteButton
				key={fdi}
				variant={isSelected ? "secondary" : "ghost"}
				size="sm"
				multiline
				data-arch-fdi={fdi}
				data-testid={`i18n-arch-tooth-${fdi}`}
				aria-pressed={isSelected}
				aria-label={t("clinical.toothLabel", { toothLabel: label })}
				onClick={() => onToggleTooth?.(fdi)}
				className={[
					"w-full min-w-0 px-0.5 max-md:px-0.5 py-1.5 max-md:py-1.5 flex-col gap-1 border rounded-lg",
					isSelected
						? "border-[var(--primary)] bg-[var(--teal-surface)]"
						: CONDITION_RING_CLASS[condition],
				].join(" ")}
			>
				<span className="flex flex-col items-center justify-center gap-0.5 w-full">
					<span className="whitespace-nowrap text-[10px] sm:text-[11px] font-mono font-semibold leading-none tracking-tight sm:tracking-normal text-[var(--ink)]">
						{label}
					</span>
					<svg
						viewBox="0 0 28 32"
						className="w-5 h-6 shrink-0"
						aria-hidden="true"
					>
						<defs>
							<linearGradient id={crownFillId} x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
								<stop offset="100%" stopColor="currentColor" stopOpacity="0.06" />
							</linearGradient>
						</defs>
						{isUpper ? (
							<>
								<path
									d={isMolar ? "M7,14 L9,3 L14,10 L19,3 L21,14 Z" : "M10,14 L14,3 L18,14 Z"}
									fill={`url(#${crownFillId})`}
									stroke="currentColor"
									strokeWidth="1.2"
									strokeOpacity="0.55"
								/>
								<rect
									x={isMolar ? "5" : "7"}
									y="14"
									width={isMolar ? "18" : "14"}
									height="14"
									rx="4"
									fill={`url(#${crownFillId})`}
									stroke="currentColor"
									strokeWidth="1.3"
								/>
							</>
						) : (
							<>
								<rect
									x={isMolar ? "5" : "7"}
									y="4"
									width={isMolar ? "18" : "14"}
									height="14"
									rx="4"
									fill={`url(#${crownFillId})`}
									stroke="currentColor"
									strokeWidth="1.3"
								/>
								<path
									d={isMolar ? "M7,18 L9,29 L14,22 L19,29 L21,18 Z" : "M10,18 L14,29 L18,18 Z"}
									fill={`url(#${crownFillId})`}
									stroke="currentColor"
									strokeWidth="1.2"
									strokeOpacity="0.55"
								/>
							</>
						)}
					</svg>
					<span
						className={`inline-block align-middle w-1.5 h-1.5 rounded-full ${CONDITION_DOT_CLASS[condition]}`}
						aria-hidden="true"
					/>
				</span>
			</DenteButton>
		);
	};

	const upperRangeLabel = `${formatTooth(18)}–${formatTooth(28)}`;
	const lowerRangeLabel = `${formatTooth(48)}–${formatTooth(38)}`;

	return (
		<ClinicalLtrBoundary
			data-testid="i18n-wheeler-ltr-box"
			className="flex flex-col gap-3 min-w-0"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
				<span>
					{t("clinical.upperArchLabel")}{" "}
					<bdo dir="ltr" className="dente-bidi-ltr inline-block">
						({upperRangeLabel})
					</bdo>
				</span>
				<div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ink-2)]">
					<span className="inline-flex items-center gap-1.5">
						<span className="w-2 h-2 rounded-full bg-[var(--bad-fg)]" aria-hidden="true" />
						{t("clinical.toothStatusCaries")}
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span className="w-2 h-2 rounded-full bg-[var(--ink-2)]" aria-hidden="true" />
						{t("clinical.toothStatusFilling")}
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span className="w-2 h-2 rounded-full bg-[var(--warn-fg)]" aria-hidden="true" />
						{t("clinical.toothStatusCrown")}
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span className="w-2 h-2 rounded-full bg-[var(--primary)]" aria-hidden="true" />
						{t("clinical.toothStatusImplant")}
					</span>
				</div>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 min-w-0">
				<div className="grid grid-cols-8 gap-1 min-w-0 md:border-e md:border-[var(--line)] md:pe-2">
					{UPPER_RIGHT_FDI.map((fdi) => renderToothTile(fdi, true))}
				</div>
				<div className="grid grid-cols-8 gap-1 min-w-0">
					{UPPER_LEFT_FDI.map((fdi) => renderToothTile(fdi, true))}
				</div>
			</div>

			<div className="flex items-center gap-3 py-0.5">
				<div className="h-[1px] flex-1 bg-[var(--line)]" />
				<span className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
					{t("clinical.occlusalLineLabel")}
				</span>
				<div className="h-[1px] flex-1 bg-[var(--line)]" />
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 min-w-0">
				<div className="grid grid-cols-8 gap-1 min-w-0 md:border-e md:border-[var(--line)] md:pe-2">
					{LOWER_RIGHT_FDI.map((fdi) => renderToothTile(fdi, false))}
				</div>
				<div className="grid grid-cols-8 gap-1 min-w-0">
					{LOWER_LEFT_FDI.map((fdi) => renderToothTile(fdi, false))}
				</div>
			</div>

			<div className="text-xs text-[var(--ink-muted)] text-center">
				{t("clinical.lowerArchLabel")}{" "}
				<bdo dir="ltr" className="dente-bidi-ltr inline-block">
					({lowerRangeLabel})
				</bdo>
			</div>
		</ClinicalLtrBoundary>
	);
};
