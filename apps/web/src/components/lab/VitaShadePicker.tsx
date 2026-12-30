/**
 * VitaShadePicker.tsx — Визуальный 3-зонный селектор оттенков VITA Classical + Bleach.
 *
 * Позволяет без ручного текстового ввода выбрать оттенок по 3 анатомическим зонам коронки
 * (Шейка / Тело / Режущий край), прозрачность эмали и общую палитру A1–D4 + BL1–BL4.
 */

import React, { useId, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import { DenteBadge, DenteButton, DenteSegmented } from "../ui/index.js";
import { SHADE_SWATCH_MAP } from "./shades/shadeSwatchMap.js";

export type VitaToothZone = "cervical" | "body" | "incisal";

export interface VitaShadeZoneValues {
	readonly body: string;
	readonly cervical: string;
	readonly incisal: string;
	readonly translucency: string;
}

export interface VitaShadePickerProps {
	readonly selectedShade: string;
	readonly onSelectShade: (shade: string) => void;
	readonly cervicalShade?: string | undefined;
	readonly onSelectCervicalShade?: ((shade: string) => void) | undefined;
	readonly incisalShade?: string | undefined;
	readonly onSelectIncisalShade?: ((shade: string) => void) | undefined;
	readonly translucency?: string | undefined;
	readonly onSelectTranslucency?: ((value: string) => void) | undefined;
	readonly showZones?: boolean | undefined;
}

const VITA_GROUPS: ReadonlyArray<{
	readonly groupLabel: string;
	readonly shades: readonly string[];
}> = [
	{ groupLabel: "A · Красно-коричневые", shades: ["A1", "A2", "A3", "A3.5", "A4"] },
	{ groupLabel: "B · Желтоватые", shades: ["B1", "B2", "B3", "B4"] },
	{ groupLabel: "C · Серые", shades: ["C1", "C2", "C3", "C4"] },
	{ groupLabel: "D · Красно-серые", shades: ["D2", "D3", "D4"] },
	{ groupLabel: "Bleach · Отбеленные", shades: ["BL1", "BL2", "BL3", "BL4"] },
];

const TRANSLUCENCY_LEVELS = ["UTML", "STML", "HT", "MT", "LT"] as const;

const ZONE_LABELS: Record<VitaToothZone, string> = {
	cervical: "Шейка",
	body: "Тело",
	incisal: "Режущий край",
};

function getSwatchColor(code: string): { bg: string; border: string } {
	const found = SHADE_SWATCH_MAP[code];
	return found ? { bg: found.bg, border: found.border } : { bg: "#EBD7BB", border: "#d0bc9e" };
}

export const VitaShadePicker: React.FC<VitaShadePickerProps> = ({
	selectedShade,
	onSelectShade,
	cervicalShade,
	onSelectCervicalShade,
	incisalShade,
	onSelectIncisalShade,
	translucency = "HT",
	onSelectTranslucency,
	showZones = true,
}) => {
	const svgUid = useId().replace(/:/g, "");
	const [activeZone, setActiveZone] = useState<VitaToothZone>("body");
	const [localCervical, setLocalCervical] = useState<string>(cervicalShade || selectedShade || "");
	const [localIncisal, setLocalIncisal] = useState<string>(incisalShade || "");
	const [localTranslucency, setLocalTranslucency] = useState<string>(translucency);

	const effectiveBody = selectedShade || "";
	const effectiveCervical = cervicalShade ?? localCervical;
	const effectiveIncisal = incisalShade ?? localIncisal;
	const effectiveTranslucency = translucency || localTranslucency;

	const activeZoneShade =
		activeZone === "cervical"
			? effectiveCervical
			: activeZone === "incisal"
				? effectiveIncisal
				: effectiveBody;

	const handlePickShade = (code: string) => {
		if (!showZones || activeZone === "body") {
			onSelectShade(code);
			return;
		}
		if (activeZone === "cervical") {
			setLocalCervical(code);
			onSelectCervicalShade?.(code);
			return;
		}
		setLocalIncisal(code);
		onSelectIncisalShade?.(code);
	};

	const cervicalColor = getSwatchColor(effectiveCervical);
	const bodyColor = getSwatchColor(effectiveBody);
	const incisalColor = getSwatchColor(effectiveIncisal);

	return (
		<div
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-3 max-w-full"
			data-testid="vita-shade-picker"
		>
			{/* Верхняя сводка 3 зон и визуальная схема коронки */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					<svg
						width="44"
						height="54"
						viewBox="0 0 44 54"
						aria-label="Трёхзонная карта оттенка коронки"
						className="shrink-0"
					>
						<defs>
							<linearGradient
								id={`${svgUid}-crown-grad`}
								x1="0"
								y1="0"
								x2="0"
								y2="1"
							>
								<stop offset="0%" stopColor={cervicalColor.bg} />
								<stop offset="50%" stopColor={bodyColor.bg} />
								<stop offset="100%" stopColor={incisalColor.bg} />
							</linearGradient>
						</defs>
						<path
							d="M10 8 C10 3, 34 3, 34 8 L37 32 C37 44, 30 50, 22 50 C14 50, 7 44, 7 32 Z"
							fill={`url(#${svgUid}-crown-grad)`}
							stroke="var(--ink-muted)"
							strokeWidth="1.5"
						/>
						<line x1="9" y1="19" x2="35" y2="19" stroke="var(--line)" strokeDasharray="2 2" />
						<line x1="8" y1="35" x2="36" y2="35" stroke="var(--line)" strokeDasharray="2 2" />
					</svg>
					<div className="space-y-1">
						<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							<span>Палитра VITA и Bleach</span>
						</div>
						<div className="flex flex-wrap items-center gap-1.5 text-xs">
							<DenteBadge tone="neutral">Шейка: {effectiveCervical || "—"}</DenteBadge>
							<DenteBadge tone="success">Тело: {effectiveBody || "—"}</DenteBadge>
							<DenteBadge tone="neutral">Край: {effectiveIncisal || "—"}</DenteBadge>
						</div>
					</div>
				</div>

				{showZones && (
					<DenteSegmented
						size="sm"
						ariaLabel="Зона зуба для выбора оттенка"
						value={activeZone}
						onChange={setActiveZone}
						options={[
							{ value: "cervical", label: ZONE_LABELS.cervical, testId: "vita-zone-cervical" },
							{ value: "body", label: ZONE_LABELS.body, testId: "vita-zone-body" },
							{ value: "incisal", label: ZONE_LABELS.incisal, testId: "vita-zone-incisal" },
						]}
					/>
				)}
			</div>

			{/* Матрица оттенков A-D + Bleach без текстового ввода */}
			<div className="space-y-2">
				{VITA_GROUPS.map((group) => (
					<div key={group.groupLabel} className="space-y-1">
						<div className="text-xs font-medium text-[var(--ink-muted)]">
							{group.groupLabel}
						</div>
						<div className="flex flex-wrap gap-1.5">
							{group.shades.map((code) => {
								const swatch = getSwatchColor(code);
								const isSelected = activeZoneShade === code;
								return (
									<DenteButton
										key={code}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handlePickShade(code)}
										data-testid={`shade-chip-${code}`}
										className={`h-8 max-md:min-h-[44px] px-2.5 gap-1.5 ${
											isSelected
												? "border-[var(--primary)] ring-1 ring-[var(--primary)]/30 font-semibold text-[var(--primary-text)]"
												: "bg-[var(--paper)]/85"
										}`}
										title={`${group.groupLabel} · ${code}`}
										leftIcon={
											<span
												className="inline-block w-3 h-3 rounded-full border shrink-0"
												style={{
													backgroundColor: swatch.bg,
													borderColor: swatch.border,
												}}
											/>
										}
										rightIcon={
											isSelected ? (
												<Check className="w-3 h-3 text-[var(--primary-text)]" />
											) : undefined
										}
									>
										{code}
									</DenteButton>
								);
							})}
						</div>
					</div>
				))}
			</div>

			{/* Прозрачность режущего края */}
			<div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
				<span className="text-xs font-medium text-[var(--ink-muted)]">
					Прозрачность эмали:
				</span>
				<div className="flex flex-wrap items-center gap-1">
					{TRANSLUCENCY_LEVELS.map((level) => {
						const active = effectiveTranslucency === level;
						return (
							<DenteButton
								key={level}
								type="button"
								variant={active ? "secondary" : "ghost"}
								size="sm"
								onClick={() => {
									setLocalTranslucency(level);
									onSelectTranslucency?.(level);
								}}
								data-testid={`vita-translucency-${level}`}
								className={`h-7 max-md:min-h-[44px] px-2 text-xs ${
									active ? "border-[var(--primary)] text-[var(--primary-text)] font-semibold" : ""
								}`}
							>
								{level}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};
