import React from "react";
import { formatShortEntityCode } from "@dental/shared";
import { Download } from "lucide-react";
import { DenteButton } from "../../ui";

interface DiagnosticDrawerSystemTabProps {
	userRole?: string | null | undefined;
	organizationId?: string | null | undefined;
	onExportReport: () => void | Promise<void>;
}

export const DiagnosticDrawerSystemTab: React.FC<DiagnosticDrawerSystemTabProps> = ({
	userRole,
	organizationId,
	onExportReport,
}) => {
	const resolution = typeof window !== "undefined"
		? `${window.innerWidth}x${window.innerHeight} (${window.devicePixelRatio}x)`
		: "1440x900";

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
			<div className="dente-diagnostic-grid">
				<div className="dente-diagnostic-metric-card">
					<span className="dente-diagnostic-metric-label">Приложение</span>
					<span className="dente-diagnostic-metric-value">DENTE CRM v0.1.0</span>
				</div>

				<div className="dente-diagnostic-metric-card">
					<span className="dente-diagnostic-metric-label">Окружение</span>
					<span className="dente-diagnostic-metric-value">{import.meta.env?.MODE || "development"}</span>
				</div>

				<div className="dente-diagnostic-metric-card">
					<span className="dente-diagnostic-metric-label">Клиентская сессия</span>
					<span style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>
						{userRole ? `Роль: ${userRole}` : "Не авторизован"}
					</span>
					{organizationId && (
						<span style={{ fontSize: 11, color: "var(--muted, #64748b)" }}>
							Org: {formatShortEntityCode(organizationId, 8)}
						</span>
					)}
				</div>

				<div className="dente-diagnostic-metric-card">
					<span className="dente-diagnostic-metric-label">Браузер / Экран</span>
					<span style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{resolution}</span>
				</div>
			</div>

			<div className="p-4 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-3">
				<h4 className="m-0 text-[15px] font-bold text-[var(--ink)]">
					Экспорт диагностического пакета
				</h4>
				<p className="m-0 text-[13px] text-[var(--ink-muted)] leading-relaxed">
					Диагностический отчет содержит полную техническую информацию о состоянии системы,
					параметрах браузера, последних 500 событиях консоли и 200 сетевых запросах.
					Все пароли, токены и номера банковских карт автоматически маскируются (152-ФЗ).
				</p>
				<div>
					<DenteButton
						variant="primary"
						size="md"
						onClick={onExportReport}
						leftIcon={<Download size={16} />}
					>
						Выгрузить диагностический отчет (.json)
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
