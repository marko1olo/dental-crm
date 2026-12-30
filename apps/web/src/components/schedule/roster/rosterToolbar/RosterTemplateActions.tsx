/**
 * DENTE Dental CRM — Doctor Shift Roster Template Actions & Quick Presets
 * Layer 4: Presentation Subcomponent (RosterTemplateActions, RosterQuickActionsGroup, RosterPresetsStrip)
 */

import React from "react";
import {
	CalendarRange,
	Copy,
	Layers,
	RotateCcw,
	Sparkles,
} from "lucide-react";
import { DenteButton } from "../../../ui";
import type { RosterTemplateActionsProps, RosterPresetsStripProps } from "./types";

export const RosterQuickActionsGroup: React.FC<RosterTemplateActionsProps> = React.memo(
	function RosterQuickActionsGroup({
		onApplyPreset,
		onAutoFillDefault,
		onCopyWeekToNextWeek,
		onCopyWeekToMonth,
		onClearWeek,
		onRotateShifts,
		isPresetMenuOpen,
		onTogglePresetMenu,
		onClosePresetMenu,
		onApplyTemplate,
		hasTemplateHandler,
	}) {
		return (
			<div className="roster-actions-group">
				{onCopyWeekToNextWeek && (
					<DenteButton
						variant="secondary"
						size="sm"
						data-testid="roster-copy-next-week-btn"
						onClick={onCopyWeekToNextWeek}
						title="Копировать все смены текущей недели на следующую неделю (+7 дней)"
						leftIcon={<Copy />}
					>
						Копировать на след. неделю
					</DenteButton>
				)}
				{onCopyWeekToMonth && (
					<DenteButton
						variant="secondary"
						size="sm"
						data-testid="roster-copy-month-btn"
						onClick={onCopyWeekToMonth}
						title="Копировать график текущей недели на следующие 4 недели вперед (месяц)"
						leftIcon={<CalendarRange />}
					>
						Копировать на 4 недели (месяц)
					</DenteButton>
				)}
				{onClearWeek && (
					<DenteButton
						variant="destructive-ghost"
						size="sm"
						data-testid="roster-clear-week-btn"
						onClick={onClearWeek}
						title="Очистить все смены текущей недели"
						leftIcon={<RotateCcw />}
					>
						Очистить неделю
					</DenteButton>
				)}
				{onRotateShifts && (
					<DenteButton
						variant="secondary"
						size="sm"
						data-testid="roster-rotate-shifts-btn"
						onClick={onRotateShifts}
						title="Ротация смен (Утро ⇄ Вечер) для всех врачей недели"
						leftIcon={<RotateCcw />}
					>
						Ротация (Утро ⇄ Вечер)
					</DenteButton>
				)}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onAutoFillDefault}
					title="Автозаполнение графика по стандартным шаблонам отделений"
					leftIcon={<Sparkles />}
					className="border-[var(--primary)]/40 text-[var(--primary-text)]"
				>
					Автозаполнение по шаблону
				</DenteButton>
				<div className="roster-preset-dropdown relative">
					<DenteButton
						variant="secondary"
						size="sm"
						title="Применить типовой график сменности ко всем врачам"
						onClick={onTogglePresetMenu}
						aria-expanded={isPresetMenuOpen}
						leftIcon={<Layers />}
					>
						Шаблоны графиков ▾
					</DenteButton>
					<div
						className={`roster-preset-menu absolute top-[calc(100%+4px)] left-0 z-50 bg-[var(--paper)] border border-[var(--line)] rounded-lg shadow-lg flex-col min-w-[260px] p-1 gap-0.5 ${
							isPresetMenuOpen ? "flex" : "hidden"
						}`}
						aria-hidden={!isPresetMenuOpen}
					>
						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							onClick={() => {
								onApplyPreset("five_day", "5/2");
								onClosePresetMenu();
							}}
						>
							Пятидневка (5/2, Пн-Пт 6.6ч)
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							onClick={() => {
								onApplyPreset("two_two", "2/2");
								onClosePresetMenu();
							}}
						>
							Сменный 2 через 2 (2/2, 12ч)
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							onClick={() => {
								onApplyPreset("morning", "Утренние смены");
								onClosePresetMenu();
							}}
						>
							Все утренние (08:30–14:30)
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							onClick={() => {
								onApplyPreset("evening", "Вечерние смены");
								onClosePresetMenu();
							}}
						>
							Все вечерние (14:30–20:30)
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							onClick={() => {
								onApplyPreset("full_day", "Полный день");
								onClosePresetMenu();
							}}
						>
							Полный день (12ч смены)
						</DenteButton>
						{onCopyWeekToNextWeek && (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-testid="dropdown-copy-next-week"
								onClick={() => {
									onCopyWeekToNextWeek();
									onClosePresetMenu();
								}}
							>
								Копировать на след. неделю (+7 дней)
							</DenteButton>
						)}
						{onCopyWeekToMonth && (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-testid="dropdown-copy-month"
								onClick={() => {
									onCopyWeekToMonth();
									onClosePresetMenu();
								}}
							>
								Копировать на 4 недели (месяц)
							</DenteButton>
						)}
						{onClearWeek && (
							<DenteButton
								variant="destructive-ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-testid="dropdown-clear-week"
								onClick={() => {
									onClearWeek();
									onClosePresetMenu();
								}}
							>
								Очистить смены недели
							</DenteButton>
						)}
						{hasTemplateHandler && (
							<>
								<div className="border-t border-[var(--line)] my-1 px-3 pt-1 text-[11px] font-bold text-[var(--ink-muted)]">
									Закрепление за креслом
								</div>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid="toolbar-template-mon-wed-fri"
									onClick={() => {
										onApplyTemplate("mon_wed_fri_morning");
										onClosePresetMenu();
									}}
								>
									Пн/Ср/Пт (Утро 08:00–14:00)
								</DenteButton>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid="toolbar-template-tue-thu-sat"
									onClick={() => {
										onApplyTemplate("tue_thu_sat_evening");
										onClosePresetMenu();
									}}
								>
									Вт/Чт/Сб (Вечер 14:00–20:00)
								</DenteButton>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid="toolbar-template-two-two"
									onClick={() => {
										onApplyTemplate("two_two_full");
										onClosePresetMenu();
									}}
								>
									2/2 (Полный день 08:00–20:00)
								</DenteButton>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid="toolbar-template-daily-morning"
									onClick={() => {
										onApplyTemplate("daily_morning");
										onClosePresetMenu();
									}}
								>
									Каждый день (Утро 08:00–14:00)
								</DenteButton>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid="toolbar-template-five-day"
									onClick={() => {
										onApplyTemplate("five_day_standard");
										onClosePresetMenu();
									}}
								>
									Пятидневка (09:00–18:00)
								</DenteButton>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="justify-start"
									data-testid="toolbar-template-even-odd"
									onClick={() => {
										onApplyTemplate("even_odd_month");
										onClosePresetMenu();
									}}
								>
									Чётные / Нечётные (Врач А/Б)
								</DenteButton>
							</>
						)}
						{onRotateShifts && (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-testid="toolbar-rotate-shifts"
								onClick={() => {
									onRotateShifts();
									onClosePresetMenu();
								}}
							>
								Ротация смен (Утро ⇄ Вечер)
							</DenteButton>
						)}
					</div>
				</div>
			</div>
		);
	},
);

export const RosterPresetsStrip: React.FC<RosterPresetsStripProps> = React.memo(
	function RosterPresetsStrip({ onApplyPreset, children }) {
		return (
			<div className="roster-presets-strip flex items-center gap-2 px-6 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)] flex-wrap">
				<span className="text-xs font-bold text-[var(--ink-muted)]">
					Шаблоны сменности:
				</span>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="roster-preset-five-day"
					onClick={() => onApplyPreset("five_day", "Пятидневка")}
					title="Пятидневка (Пн–Пт) для врачей и кресел"
				>
					Пятидневка
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="roster-preset-two-two"
					onClick={() => onApplyPreset("two_two", "2/2")}
					title="Сменный график 2 через 2 дня"
				>
					2/2
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="roster-preset-morning"
					onClick={() => onApplyPreset("morning", "Утро 08:00–14:00")}
					title="Утренние смены 08:00–14:00"
				>
					Утро 08:00–14:00
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="roster-preset-evening"
					onClick={() => onApplyPreset("evening", "Вечер 14:00–20:00")}
					title="Вечерние смены 14:00–20:00"
				>
					Вечер 14:00–20:00
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="roster-preset-full-day"
					onClick={() => onApplyPreset("full_day", "Полный день 08:00–20:00")}
					title="Полный рабочий день 08:00–20:00"
				>
					Полный день 08:00–20:00
				</DenteButton>
				{children}
			</div>
		);
	},
);

export const RosterTemplateActions: React.FC<RosterTemplateActionsProps> = React.memo(
	function RosterTemplateActions(props) {
		return (
			<>
				<RosterQuickActionsGroup {...props} />
				<RosterPresetsStrip onApplyPreset={props.onApplyPreset} />
			</>
		);
	},
);
