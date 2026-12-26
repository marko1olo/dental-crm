import React from "react";
import type { RetroactiveBatchStats } from "../retroactiveSanpinEngine";

export interface RetroactiveBatchKpiGridProps {
	readonly stats: RetroactiveBatchStats;
}

export function RetroactiveBatchKpiGrid({ stats }: RetroactiveBatchKpiGridProps) {
	const hasWorkdays = stats.workingDaysCount > 0;
	const hasCycles = stats.totalAutoclaveCycles > 0;
	return (
		<div className="sanpin-kpi-grid">
			<div className="sanpin-kpi-card" style={{ minHeight: "88px" }}>
				<span className="sanpin-kpi-label">Смен в периоде</span>
				<span className="sanpin-kpi-value">
					{stats.workingDaysCount} <span style={{ fontSize: "0.9rem", color: "var(--muted)" }}>из {stats.totalDays} дн.</span>
				</span>
				<span className="sanpin-kpi-subtext" style={{ color: hasWorkdays ? "var(--ink-muted)" : "var(--muted)", fontWeight: 500 }}>
					{hasWorkdays ? "Рабочие дни за период" : "Нет рабочих смен в периоде"}
				</span>
			</div>

			<div className="sanpin-kpi-card" style={{ minHeight: "88px" }}>
				<span className="sanpin-kpi-label">Лотков и наборов</span>
				<span className="sanpin-kpi-value">{stats.totalTraysProcessed} шт.</span>
				<span className="sanpin-kpi-subtext">Оценка по числу приёмов за смену</span>
			</div>

			<div className="sanpin-kpi-card" style={{ minHeight: "88px" }}>
				<span className="sanpin-kpi-label">Циклов автоклава</span>
				<span className="sanpin-kpi-value">{stats.totalAutoclaveCycles} циклов</span>
				<span className="sanpin-kpi-subtext" style={{ color: "var(--ink-muted)", fontWeight: 500 }}>
					{hasCycles ? "Контроль по 5 точкам камеры" : "Циклы ещё не сформированы"}
				</span>
			</div>

			<div className="sanpin-kpi-card" style={{ minHeight: "88px" }}>
				<span className="sanpin-kpi-label">Статус пакета</span>
				<span className="sanpin-kpi-value" style={{ color: hasCycles ? "var(--primary-text)" : "var(--ink-muted)" }}>
					{hasCycles ? "Черновик готов" : "Не заполнен"}
				</span>
				<span className="sanpin-kpi-subtext" style={{ color: "var(--ink-muted)", fontWeight: 500 }}>
					{hasCycles ? "Проверьте записи перед сохранением" : "Выберите период и заполните смены"}
				</span>
			</div>
		</div>
	);
}
