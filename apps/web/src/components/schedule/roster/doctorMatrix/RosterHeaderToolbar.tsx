/**
 * DENTE Dental CRM — Roster Header Toolbar (Layer 1)
 * Compliance: TK RF Article 350, Form T-13, Mandates 8e, 8d
 */

import React from "react";
import { Calendar as CalendarIcon, Download } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { RosterHeaderToolbarProps } from "./types";

export const RosterHeaderToolbar: React.FC<RosterHeaderToolbarProps> = React.memo(
	function RosterHeaderToolbar({
		monthNormObj,
		selectedYear,
		onOpenT13Timesheet,
		onOpenInternalT13Modal,
		onExportT13,
		onClose,
	}) {
		return (
			<div className="flex flex-wrap justify-between items-center gap-3">
				<div>
					<h3 className="m-0 text-base font-bold text-[var(--ink)]">
						Табель рабочего времени — {monthNormObj?.nameRu} {selectedYear}
					</h3>
					<span className="text-[13px] text-[var(--ink-muted)]">
						Норма: {monthNormObj?.normHours33 || 138.6} ч (врачи: 33 ч/нед,
						ассистенты: 39 ч/нед)
					</span>
				</div>
				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => {
							if (onOpenT13Timesheet) {
								onClose();
								onOpenT13Timesheet();
							} else {
								onOpenInternalT13Modal();
							}
						}}
						style={{ minHeight: "44px" }}
						title="Интерактивный табель рабочего времени"
						leftIcon={<CalendarIcon className="w-4 h-4" />}
					>
						Интерактивный табель
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onExportT13}
						style={{ minHeight: "44px" }}
						leftIcon={<Download className="w-4 h-4" />}
					>
						Скачать CSV (Excel / 1C)
					</DenteButton>
				</div>
			</div>
		);
	},
);
