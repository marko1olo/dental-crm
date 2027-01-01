/**
 * @dental/web/components/orthodontics/BiteClassificationCard.tsx
 *
 * DENTE Dental CRM — Канонический клинический модуль классификации прикуса и окклюзии (Мандаты 8b, 8e, 8x, 8am).
 * Включает:
 * 1. Классификацию прикуса по Энглю (I, II/1, II/2, III) с анатомическим смыканием моляров 16/46, 26/36 и клыков.
 * 2. Скелетный класс по ANB (Штейнер): I (0–4°), II (>4.5°), III (<0°).
 * 3. Вертикальное и сагиттальное резцовое соотношение (Overjet, Overbite, глубокий / открытый / перекрестный прикус).
 * 4. Apple HIG сенсорные переключатели (touch target >= 44x44px), 0px горизонтального скролл-дрифта.
 */

import React, { useRef, useState } from "react";
import { Compass, Check, ArrowRightLeft } from "lucide-react";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import {
	ANGLE_CLASSES_CATALOG,
	calculateSkeletalClassFromAnb,
	type AngleClass,
	type VerticalBite,
} from "./orthodonticsCatalogData";

export interface BiteClassificationCardProps {
	readonly angleClass: AngleClass;
	readonly onAngleClassChange: (angleClass: AngleClass) => void;
	readonly verticalBite?: VerticalBite | undefined;
	readonly onVerticalBiteChange?: ((verticalBite: VerticalBite) => void) | undefined;
	readonly anbDeg?: number | null | undefined;
	readonly onAnbDegChange?: ((anbDeg: number | null) => void) | undefined;
	readonly overjetMm?: number | null | undefined;
	readonly onOverjetMmChange?: ((mm: number | null) => void) | undefined;
	readonly overbitePercent?: number | null | undefined;
	readonly onOverbitePercentChange?: ((percent: number | null) => void) | undefined;
	readonly className?: string | undefined;
}

const VERTICAL_BITE_OPTIONS: readonly {
	readonly key: VerticalBite;
	readonly labelRu: string;
	readonly descriptionRu: string;
}[] = [
	{ key: "normal", labelRu: "Нормальное (1/3)", descriptionRu: "Физиологическое перекрытие верхними резцами на одну треть высоты коронок нижних" },
	{ key: "deep", labelRu: "Глубокое (>1/2)", descriptionRu: "Чрезмерное резцовое перекрытие более 50%, травмирующая окклюзия" },
	{ key: "open", labelRu: "Открытый прикус", descriptionRu: "Отсутствие смыкания во фронтальном отделе, вертикальная щель" },
	{ key: "cross", labelRu: "Перекрёстный", descriptionRu: "Обратное щечно-язычное перекрытие зубных рядов (одно- или двустороннее)" },
];

export const BiteClassificationCard: React.FC<BiteClassificationCardProps> = ({
	angleClass,
	onAngleClassChange,
	verticalBite = "normal",
	onVerticalBiteChange,
	anbDeg = null,
	onAnbDegChange,
	overjetMm,
	onOverjetMmChange,
	overbitePercent,
	onOverbitePercentChange,
	className,
}) => {
	const validAnbDeg = typeof anbDeg === "number" && Number.isFinite(anbDeg) ? anbDeg : null;
	const skeletal = validAnbDeg !== null ? calculateSkeletalClassFromAnb(validAnbDeg) : null;
	const validOverjetMm = typeof overjetMm === "number" && Number.isFinite(overjetMm) ? overjetMm : null;
	const validOverbitePercent = typeof overbitePercent === "number" && Number.isFinite(overbitePercent) ? overbitePercent : null;

	const [anbDraft, setAnbDraft] = useState<string>(validAnbDeg !== null ? String(validAnbDeg) : "");
	const [anbError, setAnbError] = useState<string | undefined>(undefined);
	const [lastAnbProp, setLastAnbProp] = useState<number | null>(validAnbDeg);
	const committedAnbRef = useRef<number | null>(validAnbDeg);

	const [overjetDraft, setOverjetDraft] = useState<string>(validOverjetMm !== null ? String(validOverjetMm) : "");
	const [overjetError, setOverjetError] = useState<string | undefined>(undefined);
	const [lastOverjetProp, setLastOverjetProp] = useState<number | null>(validOverjetMm);
	const committedOverjetRef = useRef<number | null>(validOverjetMm);

	const [overbiteDraft, setOverbiteDraft] = useState<string>(validOverbitePercent !== null ? String(validOverbitePercent) : "");
	const [overbiteError, setOverbiteError] = useState<string | undefined>(undefined);
	const [lastOverbiteProp, setLastOverbiteProp] = useState<number | null>(validOverbitePercent);
	const committedOverbiteRef = useRef<number | null>(validOverbitePercent);

	if (validAnbDeg !== lastAnbProp) {
		setLastAnbProp(validAnbDeg);
		if (validAnbDeg !== committedAnbRef.current) {
			committedAnbRef.current = validAnbDeg;
			setAnbDraft(validAnbDeg !== null ? String(validAnbDeg) : "");
			setAnbError(undefined);
		}
	}
	if (validOverjetMm !== lastOverjetProp) {
		setLastOverjetProp(validOverjetMm);
		if (validOverjetMm !== committedOverjetRef.current) {
			committedOverjetRef.current = validOverjetMm;
			setOverjetDraft(validOverjetMm !== null ? String(validOverjetMm) : "");
			setOverjetError(undefined);
		}
	}
	if (validOverbitePercent !== lastOverbiteProp) {
		setLastOverbiteProp(validOverbitePercent);
		if (validOverbitePercent !== committedOverbiteRef.current) {
			committedOverbiteRef.current = validOverbitePercent;
			setOverbiteDraft(validOverbitePercent !== null ? String(validOverbitePercent) : "");
			setOverbiteError(undefined);
		}
	}

	const handleAnbChange = (raw: string) => {
		setAnbDraft(raw);
		const trimmed = raw.trim();
		if (trimmed === "") {
			setAnbError(undefined);
			committedAnbRef.current = null;
			if (onAnbDegChange) onAnbDegChange(null);
			return;
		}
		if (trimmed === "-" || trimmed === "+") {
			setAnbError("Укажите угол ANB от −10 до 15°.");
			return;
		}
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed < -10 || parsed > 15) {
			setAnbError("Укажите угол ANB от −10 до 15°.");
			return;
		}
		setAnbError(undefined);
		committedAnbRef.current = parsed;
		if (onAnbDegChange) onAnbDegChange(parsed);
	};

	const handleOverjetChange = (raw: string) => {
		setOverjetDraft(raw);
		if (raw.trim() === "") {
			setOverjetError(undefined);
			committedOverjetRef.current = null;
			if (onOverjetMmChange) onOverjetMmChange(null);
			return;
		}
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed < 0 || parsed > 20) {
			setOverjetError("Укажите значение от 0 до 20 мм.");
			return;
		}
		setOverjetError(undefined);
		committedOverjetRef.current = parsed;
		if (onOverjetMmChange) onOverjetMmChange(parsed);
	};

	const handleOverbiteChange = (raw: string) => {
		setOverbiteDraft(raw);
		if (raw.trim() === "") {
			setOverbiteError(undefined);
			committedOverbiteRef.current = null;
			if (onOverbitePercentChange) onOverbitePercentChange(null);
			return;
		}
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || !Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
			setOverbiteError("Укажите целое значение от 0 до 100%.");
			return;
		}
		setOverbiteError(undefined);
		committedOverbiteRef.current = parsed;
		if (onOverbitePercentChange) onOverbitePercentChange(parsed);
	};

	return (
		<div
			className={`ortho-card flex flex-col gap-3.5 ${className || ""}`}
			data-testid="bite-classification-card"
		>
			{/* Шапка карточки */}
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-7 h-7 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Compass className="w-4 h-4" />
					</div>
					<div>
						<h4 className="text-sm font-bold text-[var(--ink)]">Классификация прикуса и окклюзии</h4>
						<p className="text-[11px] text-[var(--ink-muted)]">
							Сагиттальное, вертикальное и скелетное соотношение челюстей
						</p>
					</div>
				</div>

				{/* Бейдж скелетного класса */}
				<div
					className={`px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 flex items-center gap-1.5 ${
						skeletal
							? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
							: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
					}`}
					data-testid="skeletal-class-badge"
				>
					{skeletal && validAnbDeg !== null ? (
						<>
							<span>Скелетный класс {skeletal.skeletalClass}</span>
							<span className="text-[10px] font-mono opacity-80">(ANB {validAnbDeg}°)</span>
						</>
					) : (
						<span>ТРГ не заполнена</span>
					)}
				</div>
			</div>

			{/* 1. Классификация по Энглю (моляры 16/46, 26/36) */}
			<div className="flex flex-col gap-1.5">
				<div className="flex items-center justify-between">
					<span className="text-[11px] font-semibold text-[var(--ink-muted)]">
						Класс по Энглю (смыкание моляров и клыков):
					</span>
					<span className="text-[11px] text-[var(--ink-muted)] font-mono">FDI 16/46 · 26/36</span>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
					{ANGLE_CLASSES_CATALOG.map((ac) => {
						const isSelected = angleClass === ac.key;
						return (
							<DenteButton
								key={ac.key}
								type="button"
								variant="ghost"
								size="md"
								data-testid={`angle-class-${ac.key}`}
								onClick={() => onAngleClassChange(ac.key)}
								className={`h-auto p-3 rounded-xl border text-left flex flex-col items-stretch justify-between gap-1 min-h-[52px] whitespace-normal ${
									isSelected
										? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)] shadow-xs"
										: "border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] hover:border-[var(--line-strong,var(--primary))]"
								}`}
							>
								<div className="flex items-center justify-between gap-1 w-full">
									<span className={`text-xs font-bold ${isSelected ? "text-[var(--primary-text)]" : "text-[var(--ink)]"}`}>
										{ac.titleRu}
									</span>
									{isSelected && <Check className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
								</div>
								<p className="text-[11px] text-[var(--ink-muted)] leading-snug font-normal">
									{ac.descriptionRu}
								</p>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* 2. Скелетный угол ANB и сагиттальный сдвиг */}
			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
				<div className="flex items-center gap-2">
					<ArrowRightLeft className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<div>
						<div className="font-bold text-[var(--ink)]">{skeletal ? skeletal.labelRu : "Скелетный класс не определён"}</div>
						<div className="text-[11px] text-[var(--ink-muted)] leading-tight">
							{skeletal ? skeletal.description : "Заполните угол ANB после расчёта ТРГ."}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-2 w-full sm:w-auto justify-end">
					<label htmlFor="anb-angle-input" className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap">Угол ANB:</label>
					<div className="flex items-center gap-1">
						<DenteInput
							id="anb-angle-input"
							data-testid="anb-angle-input"
							type="text"
							inputMode="decimal"
							value={anbDraft}
							error={anbError}
							placeholder="—"
							onChange={(e) => handleAnbChange(e.target.value)}
							containerClassName="w-20"
							className="ortho-compact-input text-center font-bold font-mono text-xs"
						/>
						<span className="text-xs text-[var(--ink-muted)]">°</span>
					</div>
				</div>
			</div>

			{/* 3. Вертикальное соотношение резцов */}
			<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)]">
					Вертикальное перекрытие резцов:
				</span>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
					{VERTICAL_BITE_OPTIONS.map((opt) => {
						const isSelected = verticalBite === opt.key;
						return (
							<DenteButton
								key={opt.key}
								type="button"
								variant="ghost"
								size="md"
								data-testid={`vertical-bite-${opt.key}`}
								onClick={() => {
									if (onVerticalBiteChange) onVerticalBiteChange(opt.key);
								}}
								className={`min-h-[44px] h-auto p-2 rounded-lg border text-left flex flex-col items-stretch justify-between whitespace-normal ${
									isSelected
										? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold shadow-xs"
										: "border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] hover:bg-[var(--paper)]"
								}`}
							>
								<span className="text-xs font-bold leading-tight">{opt.labelRu}</span>
								<span className="text-[10px] text-[var(--ink-muted)] leading-none line-clamp-1 font-normal">
									{opt.descriptionRu}
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* 4. Тонкие замеры: сагиттальная щель (overjet) и глубина перекрытия (overbite) */}
			{(onOverjetMmChange || onOverbitePercentChange) && (
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-[var(--line)] text-xs">
					{onOverjetMmChange && (
						<div className="flex items-center justify-between p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] min-h-[44px]">
							<label htmlFor="overjet-mm-input" className="text-[11px] text-[var(--ink-muted)] font-medium">Сагиттальная щель (Overjet):</label>
							<div className="flex items-center gap-1">
								<DenteInput
									id="overjet-mm-input"
									data-testid="overjet-mm-input"
									type="text"
									inputMode="decimal"
									value={overjetDraft}
									error={overjetError}
									placeholder="—"
									onChange={(e) => handleOverjetChange(e.target.value)}
									containerClassName="w-20"
									className="ortho-compact-input text-center font-bold text-xs"
								/>
								<span className="text-xs text-[var(--ink-muted)]">мм</span>
							</div>
						</div>
					)}

					{onOverbitePercentChange && (
						<div className="flex items-center justify-between p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] min-h-[44px]">
							<label htmlFor="overbite-percent-input" className="text-[11px] text-[var(--ink-muted)] font-medium">Перекрытие резцов (Overbite):</label>
							<div className="flex items-center gap-1">
								<DenteInput
									id="overbite-percent-input"
									data-testid="overbite-percent-input"
									type="text"
									inputMode="numeric"
									value={overbiteDraft}
									error={overbiteError}
									placeholder="—"
									onChange={(e) => handleOverbiteChange(e.target.value)}
									containerClassName="w-20"
									className="ortho-compact-input text-center font-bold text-xs"
								/>
								<span className="text-xs text-[var(--ink-muted)]">%</span>
							</div>
						</div>
					)}
				</div>
			)}
		</div>
	);
};

export default BiteClassificationCard;
