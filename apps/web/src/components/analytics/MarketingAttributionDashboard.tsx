import React, { useEffect, useState } from "react";
import { ArrowLeft, Zap } from "lucide-react";
import { OnlineBookingConversionPanel } from "./OnlineBookingConversionPanel";
import { MarketingRomiTable } from "../marketing/MarketingRomiTable";
import { MarketingAttributionHeader } from "./marketingModules/MarketingAttributionHeader";
import { PatientFieldRequirementsSettings } from "./marketingModules/PatientFieldRequirementsSettings";
import { DenteButton, DenteMoney, DenteSelect } from "../ui";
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
		<div className="space-y-3 sm:space-y-4" data-testid="marketing-attribution-dashboard">
			<MarketingAttributionHeader
				activeSection={activeSection}
				onSelectSection={setActiveSection}
				hideMobileSelect={activeSection === "attribution"}
				rightAction={
					<div
						className="flex items-center gap-2 shrink-0"
						data-testid="marketing-autopilot-own-base-card"
					>
						{ownBaseError ? (
							<span className="text-xs text-[var(--bad-fg)]">{ownBaseError}</span>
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
							leftIcon={<Zap className="w-3.5 h-3.5 text-[var(--primary)]" aria-hidden="true" />}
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
					mobileHeaderPrefix={
						<DenteSelect
							ariaLabel="Раздел маркетинга"
							value={activeSection}
							onChange={(val) => {
								if (val === "attribution" || val === "romi" || val === "field_settings") {
									setActiveSection(val);
								}
							}}
							options={[
								{ value: "attribution", label: "Онлайн-запись" },
								{ value: "romi", label: "Окупаемость" },
								{ value: "field_settings", label: "Поля записи" },
							]}
						/>
					}
				/>
			)}
			{activeSection === "romi" && <MarketingRomiTable />}
			{activeSection === "field_settings" && <PatientFieldRequirementsSettings />}
		</div>
	);
}
