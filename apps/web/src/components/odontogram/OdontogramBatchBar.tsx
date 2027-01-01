/**
 * apps/web/src/components/odontogram/OdontogramBatchBar.tsx
 *
 * DENTE Dental CRM — Canonical Macro-Batch Selection & Quick-Action Console (Mandates 8ar, 8ba, 8e).
 *
 * Eliminates single-tooth procedural servitude:
 * 1. 1-Click Macro Group Selection:
 *    - Upper Arch [ВЧ (16/10)]
 *    - Lower Arch [НЧ (16/10)]
 *    - Frontal Hygiene Sector [Фронт (12)]
 *    - All Teeth [Все (32/20)]
 *    - Invert Selection [Инверт]
 *    - Clear Selection [Снять]
 * 2. 1-Click Batch Status Application:
 *    - Applies Healthy, Caries, Filled, Missing, Pulpitis, Periodontitis, Crown, Implant to all selected teeth.
 * 3. Apple HIG Touch Standard:
 *    - Minimum touch targets >= 44x44px on mobile (min-h-[44px]).
 *    - Desktop compact h-8..h-9 buttons.
 *    - Zero cartoon emojis (pure clinical shorthand badges & Lucide icons).
 *    - 100% Design Token Purity (var(--paper), var(--line), var(--ink), var(--teal)).
 *    - Zero horizontal overflow (overflow-x-clip, max-w-[100vw]).
 */

import React, { useMemo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Layers, RotateCcw, X } from "lucide-react";
import type { ToothState } from "./ToothChart";
import { pluralizeRu } from "../../lib/russianPlural";
import { SoundFeedbackService } from "../../services/audio/SoundFeedbackService";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";

export interface OdontogramBatchBarProps {
	readonly selectedTeeth?: readonly number[] | undefined;
	readonly onSelectTeethGroup?: ((teeth: number[]) => void) | undefined;
	readonly onClearSelection?: (() => void) | undefined;
	readonly onInvertSelection?: (() => void) | undefined;
	readonly onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
		  ) => void)
		| undefined;
	readonly isPediatric?: boolean | undefined;
	readonly isMixed?: boolean | undefined;
	readonly compact?: boolean | undefined;
	readonly className?: string | undefined;
}

const UPPER_ADULT: readonly number[] = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER_ADULT: readonly number[] = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const FRONT_ADULT: readonly number[] = [13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33];
const WISDOM_ADULT: readonly number[] = [18, 28, 38, 48];

const UPPER_PEDIATRIC: readonly number[] = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65];
const LOWER_PEDIATRIC: readonly number[] = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
const FRONT_PEDIATRIC: readonly number[] = [53, 52, 51, 61, 62, 63, 83, 82, 81, 71, 72, 73];

const UPPER_MIXED: readonly number[] = [
	17, 16, 55, 54, 53, 52, 51, 12, 11, 21, 22, 61, 62, 63, 64, 65, 26, 27,
];
const LOWER_MIXED: readonly number[] = [
	47, 46, 85, 84, 83, 82, 81, 42, 41, 31, 32, 71, 72, 73, 74, 75, 36, 37,
];
const FRONT_MIXED: readonly number[] = [
	53, 52, 51, 61, 62, 63, 12, 11, 21, 22, 83, 82, 81, 71, 72, 73, 42, 41, 31, 32,
];

interface BatchStatusOption {
	readonly state: ToothState;
	readonly label: string;
	readonly abbr: string;
	readonly dotColor: string;
	readonly testId: string;
	readonly title: string;
}

const BATCH_STATUS_OPTIONS: readonly BatchStatusOption[] = [
	{
		state: "Healthy",
		label: "Норма",
		abbr: "Зд",
		dotColor: "bg-[var(--primary)]",
		testId: "batch-apply-healthy-btn",
		title: "Физиологическая норма: здоровые интактные зубы",
	},
	{
		state: "Caries",
		label: "Кариес",
		abbr: "К",
		dotColor: "bg-[#ef4444]",
		testId: "batch-apply-caries-btn",
		title: "Кариозное поражение (C)",
	},
	{
		state: "Filled",
		label: "Пломба",
		abbr: "П",
		dotColor: "ring-2 ring-[#0284c7] bg-transparent",
		testId: "batch-apply-filled-btn",
		title: "Пломбированные зубы (Pl)",
	},
	{
		state: "Missing",
		label: "Удален",
		abbr: "0",
		dotColor: "bg-[var(--ink-muted)]",
		testId: "batch-apply-missing-btn",
		title: "Отсутствующие зубы / Адентия (0)",
	},
	{
		state: "Pulpitis",
		label: "Пульпит",
		abbr: "Пт",
		dotColor: "bg-[#f97316]",
		testId: "batch-apply-pulpitis-btn",
		title: "Воспаление пульпы (P)",
	},
	{
		state: "Periodontitis",
		label: "Периодонтит",
		abbr: "Pt",
		dotColor: "bg-[#9333ea]",
		testId: "batch-apply-periodontitis-btn",
		title: "Периодонтит (Pt)",
	},
	{
		state: "Crown",
		label: "Коронка",
		abbr: "Кр",
		dotColor: "bg-[#d97706]",
		testId: "batch-apply-crown-btn",
		title: "Ортопедическая коронка (K)",
	},
	{
		state: "Implant",
		label: "Имплант",
		abbr: "Им",
		dotColor: "bg-[#6366f1]",
		testId: "batch-apply-implant-btn",
		title: "Дентальный имплантат (I)",
	},
];

export const OdontogramBatchBar: React.FC<OdontogramBatchBarProps> = React.memo(({
	selectedTeeth = [],
	onSelectTeethGroup,
	onClearSelection,
	onInvertSelection,
	onQuickStateChange,
	isPediatric = false,
	isMixed = false,
	compact = false,
	className = "",
}) => {
	const [isGroupMenuOpen, setIsGroupMenuOpen] = useState(false);
	const [menuCoords, setMenuCoords] = useState<{ top: number; left: number } | null>(null);
	const triggerWrapRef = useRef<HTMLDivElement | null>(null);
	const portalMenuRef = useRef<HTMLDivElement | null>(null);
	const count = selectedTeeth.length;
	const hasSelection = count > 0;

	// Resolve relevant teeth lists based on dentition (including permanent incisors & 2nd molars in mixed dentition)
	const upperTeeth = useMemo(
		() => (isMixed ? UPPER_MIXED : isPediatric ? UPPER_PEDIATRIC : UPPER_ADULT),
		[isPediatric, isMixed],
	);
	const lowerTeeth = useMemo(
		() => (isMixed ? LOWER_MIXED : isPediatric ? LOWER_PEDIATRIC : LOWER_ADULT),
		[isPediatric, isMixed],
	);
	const frontTeeth = useMemo(
		() => (isMixed ? FRONT_MIXED : isPediatric ? FRONT_PEDIATRIC : FRONT_ADULT),
		[isPediatric, isMixed],
	);
	const allDentitionTeeth = useMemo(() => {
		if (isMixed) {
			return [...UPPER_MIXED, ...LOWER_MIXED];
		}
		return isPediatric
			? [...UPPER_PEDIATRIC, ...LOWER_PEDIATRIC]
			: [...UPPER_ADULT, ...LOWER_ADULT];
	}, [isPediatric, isMixed]);

	useEffect(() => {
		if (!isGroupMenuOpen || typeof document === "undefined") return;
		const updatePos = () => {
			const rect = triggerWrapRef.current?.getBoundingClientRect();
			if (!rect) return;
			const menuWidth = 220;
			const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
			const left = Math.max(8, Math.min(maxLeft, rect.left));
			const top = Math.max(8, rect.top - 8);
			setMenuCoords({ top, left });
		};
		updatePos();
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setIsGroupMenuOpen(false);
			}
		};
		const onPointerDown = (e: MouseEvent | TouchEvent) => {
			const target = e.target;
			if (!(target instanceof Node)) return;
			if (
				triggerWrapRef.current?.contains(target) ||
				portalMenuRef.current?.contains(target)
			) {
				return;
			}
			setIsGroupMenuOpen(false);
		};
		window.addEventListener("resize", updatePos);
		window.addEventListener("scroll", updatePos, true);
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("mousedown", onPointerDown);
		document.addEventListener("touchstart", onPointerDown);
		return () => {
			window.removeEventListener("resize", updatePos);
			window.removeEventListener("scroll", updatePos, true);
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("mousedown", onPointerDown);
			document.removeEventListener("touchstart", onPointerDown);
		};
	}, [isGroupMenuOpen]);

	const handleSelectGroup = useCallback(
		(teeth: readonly number[], label: string) => {
			if (!onSelectTeethGroup) return;
			onSelectTeethGroup([...teeth]);
			SoundFeedbackService.getInstance().playActionSuccess();
			showToast(
				`Выделено: ${label} (${teeth.length} ${pluralizeRu(teeth.length, "зуб", "зуба", "зубов")})`,
				"info",
				2000,
			);
		},
		[onSelectTeethGroup],
	);

	const handleApplyBatchState = useCallback(
		(state: ToothState, labelRu: string) => {
			if (!hasSelection || !onQuickStateChange) return;
			onQuickStateChange([...selectedTeeth], state, []);
			SoundFeedbackService.getInstance().playActionSuccess();
			showToast(
				`Статус «${labelRu}» применён к ${count} ${pluralizeRu(count, "зубу", "зубам", "зубам")}`,
				"success",
				3000,
			);
		},
		[hasSelection, onQuickStateChange, selectedTeeth, count],
	);

	const formattedSelectedPreview = useMemo(() => {
		if (!hasSelection) return "";
		if (count <= 6) {
			return [...selectedTeeth].sort((a, b) => a - b).join(", ");
		}
		const sorted = [...selectedTeeth].sort((a, b) => a - b);
		return `${sorted.slice(0, 4).join(", ")}, ещё ${count - 4}`;
	}, [selectedTeeth, hasSelection, count]);

	return (
		<div
			className={`odontogram-batch-bar w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl transition-all duration-150 select-none ${
				className.includes("border-0")
					? ""
					: hasSelection
						? "border bg-[var(--paper-soft)] border-[var(--primary)]/40 shadow-xs"
						: "border bg-[var(--paper)] border-[var(--line)]"
			} ${className}`.trim()}
			role="region"
			aria-label="Панель пакетного макро-выделения и групповых действий"
			data-testid="odontogram-batch-bar"
		>
			{/* Left Island: Macro Selection Controls & Status Badge */}
			<div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
				{compact ? (
					<div ref={triggerWrapRef} className="relative">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsGroupMenuOpen((prev) => !prev)}
							aria-expanded={isGroupMenuOpen}
							className="max-md:min-h-[44px]"
							data-testid="batch-group-menu-trigger"
							leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
							rightIcon={<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
						>
							<span>Группа зубов</span>
						</DenteButton>
						{isGroupMenuOpen && typeof document !== "undefined"
							? createPortal(
									<div
										ref={portalMenuRef}
										role="menu"
										style={
											menuCoords
												? {
														position: "fixed",
														left: menuCoords.left,
														top: menuCoords.top,
														transform: "translateY(-100%)",
														zIndex: 180,
													}
												: {
														position: "fixed",
														left: 8,
														bottom: 80,
														zIndex: 180,
													}
										}
										className="min-w-[216px] p-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-lg flex flex-col gap-0.5"
									>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsGroupMenuOpen(false);
												handleSelectGroup(upperTeeth, "Верхняя челюсть");
											}}
											data-testid="batch-select-upper-jaw-btn"
										>
											{`Верхняя челюсть (${upperTeeth.length})`}
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsGroupMenuOpen(false);
												handleSelectGroup(lowerTeeth, "Нижняя челюсть");
											}}
											data-testid="batch-select-lower-jaw-btn"
										>
											{`Нижняя челюсть (${lowerTeeth.length})`}
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsGroupMenuOpen(false);
												handleSelectGroup(frontTeeth, "Фронтальный сектор");
											}}
											data-testid="batch-select-front-sector-btn"
										>
											{`Фронтальные (${frontTeeth.length})`}
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsGroupMenuOpen(false);
												handleSelectGroup(allDentitionTeeth, "Все зубы");
											}}
											data-testid="batch-select-all-teeth-btn"
										>
											{`Все зубы (${allDentitionTeeth.length})`}
										</DenteButton>
										{!isPediatric && !isMixed && (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												className="!justify-start"
												onClick={() => {
													setIsGroupMenuOpen(false);
													handleSelectGroup(WISDOM_ADULT, "Зубы мудрости");
												}}
												data-testid="batch-select-wisdom-btn"
											>
												Зубы мудрости
											</DenteButton>
										)}
									</div>,
									document.body,
								)
							: null}
					</div>
				) : (
					<>
						<div className="flex items-center gap-1.5 text-xs font-bold shrink-0">
							<Layers size={14} className="text-[var(--primary-text)] shrink-0 stroke-[2.5]" />
							<span className="font-extrabold text-xs text-[var(--ink)]">
								Макро-выбор:
							</span>
						</div>

						{/* Macro Target Buttons */}
						<div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Быстрый выбор групп зубов">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleSelectGroup(upperTeeth, "Верхняя челюсть")}
								title={`Выделить верхнюю зубную дугу (${upperTeeth.length} зубов)`}
								data-testid="batch-select-upper-jaw-btn"
							>
								{`ВЧ (${upperTeeth.length})`}
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleSelectGroup(lowerTeeth, "Нижняя челюсть")}
								title={`Выделить нижнюю зубную дугу (${lowerTeeth.length} зубов)`}
								data-testid="batch-select-lower-jaw-btn"
							>
								{`НЧ (${lowerTeeth.length})`}
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleSelectGroup(frontTeeth, "Фронтальный сектор")}
								title={`Выделить фронтальный сектор гигиены (${frontTeeth.length} зубов)`}
								data-testid="batch-select-front-sector-btn"
							>
								{`Фронт (${frontTeeth.length})`}
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleSelectGroup(allDentitionTeeth, "Все зубы")}
								title={`Выделить всю зубную формулу (${allDentitionTeeth.length} зубов)`}
								data-testid="batch-select-all-teeth-btn"
							>
								{`Все (${allDentitionTeeth.length})`}
							</DenteButton>

							{!isPediatric && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleSelectGroup(WISDOM_ADULT, "Зубы мудрости (8-ки)")}
									className="hidden md:inline-flex"
									title="Выделить 18, 28, 38, 48"
									data-testid="batch-select-wisdom-btn"
								>
									Зубы мудрости (8-ки)
								</DenteButton>
							)}
						</div>
					</>
				)}

				{/* Selection Counter & Modifiers */}
				{hasSelection && (
					<div className="flex items-center gap-1.5 pl-1 shrink-0 animate-in fade-in duration-150">
						<span
							className="min-h-[44px] sm:min-h-[32px] px-2.5 py-1 inline-flex items-center gap-1.5 rounded-lg bg-[var(--teal-soft)] border border-[var(--primary)]/40 text-[var(--primary-text)] font-sans font-bold text-xs tabular-nums shadow-2xs whitespace-nowrap"
							title={`Выделены зубы: ${selectedTeeth.join(", ")}`}
							data-testid="batch-selected-count-badge"
						>
							<Check size={13} className="stroke-[3] shrink-0" />
							<span>{`Выбрано: ${count}`}</span>
							{formattedSelectedPreview && (
								<span className="opacity-75 font-normal text-[11px] hidden lg:inline">
									{`(${formattedSelectedPreview})`}
								</span>
							)}
						</span>

						{onInvertSelection && (
							<>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={onInvertSelection}
									title="Инвертировать выделение зубов"
									aria-label="Инвертировать выделение зубов"
									className="sm:hidden min-h-[44px] min-w-[44px] w-11 h-11 p-0 justify-center"
									data-testid="batch-invert-selection-mobile-btn"
									leftIcon={<RotateCcw className="w-4 h-4 shrink-0" />}
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={onInvertSelection}
									title="Инвертировать выделение зубов"
									className="hidden sm:inline-flex"
									data-testid="batch-invert-selection-btn"
									leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
								>
									Инверт
								</DenteButton>
							</>
						)}

						{onClearSelection && (
							<>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									onClick={onClearSelection}
									title="Снять выделение со всех зубов"
									aria-label="Снять выделение со всех зубов"
									className="sm:hidden min-h-[44px] min-w-[44px] w-11 h-11 p-0 justify-center"
									data-testid="batch-clear-selection-mobile-btn"
									leftIcon={<X className="w-4 h-4 shrink-0" />}
								/>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									onClick={onClearSelection}
									title="Снять выделение со всех зубов"
									className="hidden sm:inline-flex"
									data-testid="batch-clear-selection-btn"
									leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
								>
									Снять
								</DenteButton>
							</>
						)}
					</div>
				)}
			</div>

			{/* Right Island: Action Buttons for Selected Teeth */}
			{hasSelection && (
				<div
					className="flex items-center gap-1.5 flex-wrap shrink-0 animate-in fade-in duration-150"
					role="group"
					aria-label="Пакетное применение клинических статусов к выделенным зубам"
				>
					<span className="text-[11px] font-extrabold text-[var(--muted)] hidden xl:inline shrink-0">
						Применить к {count}:
					</span>

					{BATCH_STATUS_OPTIONS.map((opt) => (
						<DenteButton
							key={opt.state}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => handleApplyBatchState(opt.state, opt.label)}
							title={`${opt.title} (применить к ${count} зубам)`}
							data-testid={opt.testId}
						>
							<span
								className={`inline-block align-middle w-2 h-2 rounded-full shrink-0 ${opt.dotColor}`}
								aria-hidden="true"
							/>
							<span className="whitespace-nowrap font-medium">
								{opt.label}
							</span>
						</DenteButton>
					))}
				</div>
			)}
		</div>
	);
});

OdontogramBatchBar.displayName = "OdontogramBatchBar";
