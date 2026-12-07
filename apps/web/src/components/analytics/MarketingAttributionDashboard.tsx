import React, { useEffect, useState } from "react";
import { ArrowLeft, Zap } from "lucide-react";
import { OnlineBookingConversionPanel } from "./OnlineBookingConversionPanel";
import { MarketingRomiTable } from "../marketing/MarketingRomiTable";
import { MarketingAttributionHeader } from "./marketingModules/MarketingAttributionHeader";
import { PatientFieldRequirementsSettings } from "./marketingModules/PatientFieldRequirementsSettings";
import { DenteBadge, DenteButton, DenteMoney } from "../ui";
import { hasAuthenticatedSession } from "../../lib/denteRequestHeaders";
import {
	RevenueAutopilotView,
	fetchAttributedPaymentsReport,
	type AttributedPaymentsReportDto,
} from "../../features/revenue-autopilot";

export function MarketingAttributionDashboard() {
	const [activeSection, setActiveSection] = useState<"attribution" | "romi" | "field_settings">("attribution");
	const [showAutopilotCockpit, setShowAutopilotCockpit] = useState(false);
	const [ownBaseReport, setOwnBaseReport] = useState<AttributedPaymentsReportDto | null>(null);
	const [ownBaseError, setOwnBaseError] = useState<string | null>(null);

	useEffect(() => {
		if (!hasAuthenticatedSession()) return;
		const controller = new AbortController();
		fetchAttributedPaymentsReport({ period: "30d", limit: 50, signal: controller.signal })
			.then((report) => {
				if (!controller.signal.aborted) {
					setOwnBaseReport(report);
					setOwnBaseError(null);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				setOwnBaseError(
					err instanceof Error
						? err.message
						: "Не удалось загрузить статистику автопилота",
				);
			});
		return () => controller.abort();
	}, []);

	if (showAutopilotCockpit) {
		return (
			<div className="space-y-4" data-testid="marketing-attribution-dashboard">
				<div className="flex items-center justify-between gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={() => setShowAutopilotCockpit(false)}
						leftIcon={<ArrowLeft className="w-4 h-4" aria-hidden="true" />}
					>
						Назад к аналитике каналов
					</DenteButton>
				</div>
				<RevenueAutopilotView />
			</div>
		);
	}

	return (
		<div className="space-y-6" data-testid="marketing-attribution-dashboard">
			<MarketingAttributionHeader activeSection={activeSection} onSelectSection={setActiveSection} />

			<div
				className="p-4 rounded-2xl border border-[var(--line)] bg-[var(--paper)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
				data-testid="marketing-autopilot-own-base-card"
			>
				<div className="space-y-1 min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<Zap className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<span className="text-sm font-semibold text-[var(--ink)]">
							Автопилот по собственной базе
						</span>
						<DenteBadge tone="info">Привлечение: 0 ₽</DenteBadge>
					</div>
					<p className="m-0 text-xs text-[var(--ink-muted)]">
						{ownBaseError
							? ownBaseError
							: ownBaseReport
								? `Подтверждённых оплат за 30 дней: ${ownBaseReport.items.length}`
								: "Фактическая выручка по возвратам, планам лечения и отменённым окнам"}
					</p>
				</div>

				<div className="flex items-center gap-3 shrink-0 flex-wrap">
					{ownBaseReport ? (
						<DenteMoney
							kopecks={ownBaseReport.summary.netAttributedKopecks}
							size="md"
							align="right"
							emphasize={
								ownBaseReport.summary.netAttributedKopecks > 0 ? "positive" : "default"
							}
						/>
					) : null}
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={() => setShowAutopilotCockpit(true)}
						data-testid="open-autopilot-from-marketing-btn"
					>
						Открыть автопилот
					</DenteButton>
				</div>
			</div>

			{activeSection === "attribution" && <OnlineBookingConversionPanel />}
			{activeSection === "romi" && <MarketingRomiTable />}
			{activeSection === "field_settings" && <PatientFieldRequirementsSettings />}
		</div>
	);
}
