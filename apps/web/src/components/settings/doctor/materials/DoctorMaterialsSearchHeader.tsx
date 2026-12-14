import { Activity, Search } from "lucide-react";
import React from "react";
import { DenteInput } from "../../../ui";

interface DoctorMaterialsSearchHeaderProps {
	searchQuery: string;
	onSearchChange: (q: string) => void;
}

export function DoctorMaterialsSearchHeader({
	searchQuery,
	onSearchChange,
}: DoctorMaterialsSearchHeaderProps) {
	return (
		<div className="flex items-center justify-between flex-wrap gap-2">
			<div>
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Activity size={15} className="text-teal-600" />
					<span>Реестр клинических материалов (90% рынка РФ/СНГ) и изоляция</span>
				</label>
				<p className="m-0 text-[11px] text-[var(--muted)]">
					Выбор основного материала с автоматической подстановкой в протокол медицинской карты
				</p>
			</div>
			<div className="min-w-[240px]">
				<DenteInput
					type="text"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					onClear={() => onSearchChange("")}
					leftIcon={<Search size={14} />}
					placeholder="Поиск материала (Filtek, Asteria, Kerr...)"
					aria-label="Поиск клинического материала"
				/>
			</div>
		</div>
	);
}
