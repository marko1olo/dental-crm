import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Zap } from "lucide-react";
import { OnlineBookingConversionPanel, type OnlineBookingPeriod } from "./OnlineBookingConversionPanel";
import { MarketingRomiTable } from "../marketing/MarketingRomiTable";
import { MarketingAttributionHeader } from "./marketingModules/MarketingAttributionHeader";
import { PatientFieldRequirementsSettings } from "./marketingModules/PatientFieldRequirementsSettings";
import { DenteButton, DenteMoney } from "../ui";
import { hasAuthenticatedSession } from "../../lib/denteRequestHeaders";
import {
	RevenueAutopilotView,
	fetchAttributedPaymentsReport,
	type AttributedPaymentsReportDto,
} from "../../features/revenue-autopilot";

export function MarketingAttributionDashboard() {
	const [activeSection, setActiveSection] = useState<"attribution" | "romi" | "field_settings">("attribution");
	const [attributionPeriod, setAttributionPeriod] = useState<OnlineBookingPeriod>("30d");
	const [showAutopilotCockpit, setShowAutopilotCockpit] = useState(false);
	const [ownBaseReport, setOwnBaseReport] = useState<AttributedPaymentsReportDto | null>(null);
	const [ownBaseError, setOwnBaseError] = useState<string | null>(null);
	const [ownBaseReloadTick, setOwnBaseReloadTick] = useState(0);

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
	}, [ownBaseReloadTick]);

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
		<div className="space-y-2.5 sm:space-y-3" data-testid="marketing-attribution-dashboard">
			<MarketingAttributionHeader
				activeSection={activeSection}
				onSelectSection={setActiveSection}
				period={attributionPeriod}
				onPeriodChange={setAttributionPeriod}
				mobileRightAction={
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						className="min-h-[44px] h-11 min-w-[44px] w-11 px-0 shrink-0"
						aria-label="Автопилот по базе"
						title="Автопилот по базе"
						leftIcon={<Zap className="w-4 h-4 text-[var(--primary-text)]" aria-hidden="true" />}
						onClick={() => setShowAutopilotCockpit(true)}
					/>
				}
				rightAction={
					<div
						className="flex items-center gap-2 shrink-0"
						data-testid="marketing-autopilot-own-base-card"
					>
						{ownBaseError ? (
							<div
								className="flex items-center gap-1.5 text-xs text-[var(--bad-fg)]"
								role="alert"
								data-testid="marketing-autopilot-error-banner"
							>
								<AlertCircle className="w-3.5 h-3.5 shrink-0" />
								<span>{ownBaseError}</span>
								<DenteButton
									variant="ghost"
									size="sm"
									type="button"
									onClick={() => {
										setOwnBaseError(null);
										setOwnBaseReloadTick((t) => t + 1);
									}}
								>
									Повторить
								</DenteButton>
							</div>
						) : ownBaseReport && ownBaseReport.summary.netAttributedKopecks > 0 ? (
							<DenteMoney
								kopecks={ownBaseReport.summary.netAttributedKopecks}
								size="sm"
								align="right"
								emphasize="positive"
							/>
						) : null}
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							leftIcon={<Zap className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />}
							onClick={() => setShowAutopilotCockpit(true)}
							data-testid="open-autopilot-from-marketing-btn"
						>
							Автопилот по базе
						</DenteButton>
					</div>
				}
			/>

			{activeSection === "attribution" && (
				<OnlineBookingConversionPanel
					period={attributionPeriod}
					onPeriodChange={setAttributionPeriod}
				/>
			)}
			{activeSection === "romi" && <MarketingRomiTable />}
			{activeSection === "field_settings" && <PatientFieldRequirementsSettings />}
		</div>
	);
}
