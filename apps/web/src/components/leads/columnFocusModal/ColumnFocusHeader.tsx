/**
 * DENTE Dental CRM — Column Focus Workspace Header (Layer 1)
 * Mandate 8b (<= 120 lines)
 */

import {
	FileSpreadsheet,
	LayoutGrid,
	X,
} from "lucide-react";
import React from "react";
import { ColumnFocusMetricsCluster } from "./ColumnFocusMetricsCluster";
import type { ColumnFocusHeaderProps } from "./types";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSegmented } from "../../ui/DenteSegmented";

export const ColumnFocusHeader: React.FC<ColumnFocusHeaderProps> = ({
	column,
	metrics,
	viewMode,
	onViewModeChange,
	onClose,
}) => {
	return (
		<header className="expanded-focus-header">
			<div className="expanded-focus-title-group">
				<div
					className="expanded-focus-column-icon"
					style={{ background: column.color }}
				>
					{column.icon}
				</div>
				<div>
					<div className="flex items-center gap-2">
						<h2 className="expanded-focus-title">{column.label}</h2>
						<span className="expanded-focus-badge-mode">
							Фокус-режим
						</span>
					</div>
					<p className="expanded-focus-subtitle">
						Широкий рабочий стол этапа воронки для скоростной пакетной обработки
					</p>
				</div>
			</div>

			<ColumnFocusMetricsCluster metrics={metrics} />

			<div className="expanded-focus-header-actions">
				<DenteSegmented
					size="sm"
					ariaLabel="Вид отображения списка"
					value={viewMode}
					onChange={onViewModeChange}
					className="leads-viewmode-segmented"
					options={[
						{
							value: "cards",
							label: "Карточки",
							icon: <LayoutGrid className="w-3.5 h-3.5" />,
							testId: "focus-view-toggle-cards",
						},
						{
							value: "table",
							label: "Таблица",
							icon: <FileSpreadsheet className="w-3.5 h-3.5" />,
							testId: "focus-view-toggle-table",
						},
					]}
				/>

				<DenteButton
					variant="ghost"
					size="sm"
					className="expanded-focus-close-btn !w-9 !h-9 !px-0"
					onClick={onClose}
					title="Закрыть фокус-режим (Esc)"
					aria-label="Закрыть фокус"
					data-testid="focus-modal-close-btn"
					leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
				/>
			</div>
		</header>
	);
};
