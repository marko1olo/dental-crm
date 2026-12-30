import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Armchair, Users } from "lucide-react";
import { getWorkplaceChairPalette } from "@dental/shared";
import { DenteButton } from "../../ui";
import { formatChairSpecialtyLabel } from "./toolbarConstants";
import { formatDoctorShortName } from "../rosterMath/timeSlotGeometry";
import type { ScheduleChair } from "./toolbarTypes";

export interface ScheduleFilterChipsProps {
	isAllActive: boolean;
	onResetAll: () => void;
	queueCounts?: {
		all?: number;
		arrived?: number;
		inTreatment?: number;
		awaitingPayment?: number;
	} | undefined;
	displayChairs: readonly ScheduleChair[];
	hideChairChips?: boolean | undefined;
	chairFilterId: string | null;
	onSelectChair: (chairId: string | null) => void;
	hasMultipleDoctors: boolean;
	activeDoctors: Array<{ id: string; fullName?: string | undefined }>;
	doctorFilterId: string | null;
	onSelectDoctor: (doctorId: string | null) => void;
	hasMultipleChairs: boolean;
	myChair: ScheduleChair | null;
	isMyChairActive: boolean;
	onSelectMyChair: () => void;
	onToggleConfirmations?: (() => void) | undefined;
	onOpenAddChair: () => void;
	activeFilterSummary?: React.ReactNode | undefined;
	daySummaryText?: string | undefined;
}

export function ScheduleFilterChips({
	isAllActive,
	onResetAll,
	queueCounts,
	displayChairs,
	hideChairChips = false,
	chairFilterId,
	onSelectChair,
	hasMultipleDoctors,
	activeDoctors,
	doctorFilterId,
	onSelectDoctor,
	hasMultipleChairs,
	myChair,
	isMyChairActive,
	onSelectMyChair,
	onToggleConfirmations: _onToggleConfirmations,
	onOpenAddChair,
	activeFilterSummary,
	daySummaryText,
}: ScheduleFilterChipsProps) {
	const showSeparateMyChairChip = hasMultipleChairs && displayChairs.length >= 4 && Boolean(myChair);
	const scrollTrackRef = useRef<HTMLDivElement | null>(null);
	const [scrollEdges, setScrollEdges] = useState<{ left: boolean; right: boolean }>({
		left: false,
		right: false,
	});

	const updateScrollEdges = useCallback(() => {
		const el = scrollTrackRef.current;
		if (!el) return;
		const left = el.scrollLeft > 2;
		const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
		setScrollEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
	}, []);

	useEffect(() => {
		const el = scrollTrackRef.current;
		if (!el) return;
		updateScrollEdges();
		const ro = typeof ResizeObserver === "function" ? new ResizeObserver(updateScrollEdges) : null;
		ro?.observe(el);
		window.addEventListener("resize", updateScrollEdges);
		return () => {
			ro?.disconnect();
			window.removeEventListener("resize", updateScrollEdges);
		};
	}, [updateScrollEdges, displayChairs.length, hideChairChips, activeDoctors.length, hasMultipleDoctors, activeFilterSummary]);

	const scrollMaskStyle = useMemo<React.CSSProperties | undefined>(() => {
		if (!scrollEdges.left && !scrollEdges.right) return undefined;
		const leftStop = scrollEdges.left ? "transparent 0px, #000 20px" : "#000 0px";
		const rightStop = scrollEdges.right ? "#000 calc(100% - 36px), transparent 100%" : "#000 100%";
		const gradient = `linear-gradient(to right, ${leftStop}, ${rightStop})`;
		return {
			maskImage: gradient,
			WebkitMaskImage: gradient,
		};
	}, [scrollEdges.left, scrollEdges.right]);

	return (
		<div
			className="schedule-filter-chips order-3 basis-full w-full hidden sm:flex items-center justify-between gap-2 flex-nowrap overflow-hidden pt-0.5 pb-0.5 border-t border-[var(--line-subtle,var(--line))]/60 min-w-0"
		>
			<div className="relative flex-1 min-w-0 flex items-center">
				<div
					ref={scrollTrackRef}
					data-testid="schedule-filter-chips-scroll-track"
					className={`flex items-center gap-1.5 flex-nowrap overflow-x-auto dente-tabs-scroll min-w-0 flex-1 ${
						scrollEdges.right ? "pr-6" : ""
					}`}
					style={scrollMaskStyle}
					onScroll={updateScrollEdges}
					onWheel={(e) => {
						if (e.deltaY !== 0 && e.currentTarget.scrollWidth > e.currentTarget.clientWidth) {
							e.currentTarget.scrollLeft += e.deltaY;
							updateScrollEdges();
						}
					}}
				>
			{/* Чип «Все записи» (сброс фильтров) */}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="schedule-status-filter-all"
				leftIcon={<Users size={12} className="shrink-0 opacity-75" />}
				className={`secondary-button quick-chip${isAllActive ? " active" : ""} dente-filter-chip rounded-lg md:h-7 md:min-h-[28px] md:px-2.5 ${
					isAllActive
						? "font-semibold bg-[var(--paper)] text-[var(--ink)] border-[var(--line-strong,var(--line))] shadow-2xs"
						: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
				}`}
				onClick={onResetAll}
				title="Все записи смены"
				aria-label="Фильтр: Все записи"
				aria-pressed={isAllActive}
			>
				<span className="inline-flex items-center gap-1.5">
					<span className="whitespace-nowrap">Все записи</span>
					{queueCounts?.all !== undefined && (
						<span
							data-testid="schedule-queue-count-all"
							className={`px-1.5 py-0.2 rounded-md text-[11px] font-semibold tabular-nums whitespace-nowrap ${
								isAllActive
									? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
									: "bg-[var(--line)]/55 text-[var(--ink-muted,var(--muted))]"
							}`}
						>
							{queueCounts.all}
						</span>
					)}
				</span>
			</DenteButton>

			{/* Чипы кабинетов / кресел с цветной точкой кабинета */}
			{!hideChairChips && displayChairs.map((chair, idx) => {
				const specName = formatChairSpecialtyLabel(chair?.specialization);
				const chairLabel = specName && !chair.name.includes("(") ? `${chair.name} (${specName})` : chair?.name || "Кресло";
				const isActive = chairFilterId === chair.id;
				const isMyChairChip = !showSeparateMyChairChip && Boolean(myChair && myChair.id === chair.id && hasMultipleChairs);
				const palette = getWorkplaceChairPalette(chair.colorId ?? chair.id ?? idx);
				const dotColor = chair.color || palette.bright_code;

				return (
					<DenteButton
						key={chair.id}
						type="button"
						variant="secondary"
						size="sm"
						data-testid={`chair-view-badge-${chair.id}`}
						className={`secondary-button quick-chip${isActive ? " active" : ""} dente-filter-chip schedule-overflow-chip-2xl rounded-lg md:h-7 md:min-h-[28px] md:px-2.5 ${
							isActive
								? "font-semibold bg-[var(--paper)] text-[var(--ink)] border-[var(--primary)]/50 shadow-2xs"
								: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
						onClick={() => onSelectChair(isActive ? null : chair.id)}
						title={`${isMyChairChip ? "Моё кресло · " : ""}Фильтр по кабинету / креслу: ${chairLabel}${chair.room ? ` (${chair.room})` : ""}`}
						aria-label={`Фильтр по кабинету / креслу: ${chairLabel}`}
					>
						<span className="inline-flex items-center gap-1.5">
							<span
								className="w-2 h-2 rounded-full shrink-0"
								style={{ backgroundColor: dotColor }}
								aria-hidden="true"
							/>
							<span>{chairLabel}</span>
						</span>
					</DenteButton>
				);
			})}

			{/* Чипы врачей (только если активных врачей > 1) */}
			{hasMultipleDoctors &&
				activeDoctors.map((doc) => {
					const shortDocName = formatDoctorShortName(doc.fullName || "Врач");
					const isActive = doctorFilterId === doc.id;

					return (
						<DenteButton
							key={doc.id}
							type="button"
							variant="secondary"
							size="sm"
							className={`secondary-button quick-chip${isActive ? " active" : ""} dente-filter-chip schedule-doctor-chip rounded-lg md:h-7 md:min-h-[28px] md:px-2.5 max-[1360px]:!px-2 max-[1360px]:!text-[11.5px] ${
								isActive
									? "font-semibold bg-[var(--paper)] text-[var(--ink)] border-[var(--primary)]/50 shadow-2xs"
									: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
							}`}
							onClick={() => onSelectDoctor(isActive ? null : doc.id)}
							title={`Фильтр по врачу: ${doc.fullName}`}
						>
							<span className="max-[1360px]:hidden">{shortDocName}</span>
							<span className="hidden max-[1360px]:inline">
								{(doc.fullName || "Врач")
									.trim()
									.replace(/^(доктор|д-р|врач|dr\.?|د\.?)\.?\s+/iu, "")
									.trim()
									.split(/\s+/)[0] || "Врач"}
							</span>
						</DenteButton>
					);
				})}

			{/* Моё кресло — отдельная кнопка только при >= 4 креслах (при < 4 отмечено звёздочкой на чипе кресла) */}
			{showSeparateMyChairChip && myChair && (() => {
				const cleanChairName = myChair.name.replace(/\s*\(.*\)/, "").trim();
				return (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Armchair size={12} className="shrink-0 text-current" />}
						className={`secondary-button quick-chip${isMyChairActive ? " active" : ""} dente-filter-chip schedule-my-chair-chip rounded-lg min-h-[44px] min-w-[44px] md:min-h-[28px] md:h-7 md:px-2.5 ${
							isMyChairActive
								? "font-semibold bg-[var(--paper)] text-[var(--ink)] border-[var(--primary)]/50 shadow-2xs"
								: "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]"
						}`}
						onClick={onSelectMyChair}
						title={`Моё дежурное кресло: ${cleanChairName}`}
						aria-label={`Моё дежурное кресло: ${cleanChairName}`}
						data-testid="schedule-my-chair-btn"
					>
						Моё кресло ({cleanChairName})
					</DenteButton>
				);
			})()}

				</div>
			</div>

			{/* Закреплённая правая зона: сводка/предупреждения, «+ Кресло» и счётчик дня (вне маски скролла!) */}
			{(Boolean(activeFilterSummary) || hasMultipleChairs || (daySummaryText && daySummaryText !== "Свободно")) && (
				<div className="flex items-center gap-2 shrink-0 pl-2 border-l border-[var(--line-subtle,var(--line))]/60">
					{activeFilterSummary}
					{hasMultipleChairs && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onOpenAddChair}
							className="secondary-button schedule-add-chair-chip-btn dente-filter-chip rounded-lg border border-dashed border-[var(--line)] min-h-[44px] min-w-[44px] md:min-h-[28px] md:h-7 md:px-2.5 max-[1360px]:!px-2 bg-transparent hover:bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]"
							title="Добавить кресло в расписание"
							aria-label="Добавить кресло в расписание"
							data-testid="schedule-add-chair-btn"
						>
							+ Кресло
						</DenteButton>
					)}

					{daySummaryText && daySummaryText !== "Свободно" && (
						<span className="hidden lg:inline-flex 2xl:hidden items-center text-xs font-medium text-[var(--muted)] tabular-nums select-none px-1 whitespace-nowrap">
							{daySummaryText}
						</span>
					)}
				</div>
			)}
		</div>
	);
}
