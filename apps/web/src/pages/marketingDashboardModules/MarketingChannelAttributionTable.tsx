/**
 * MarketingChannelAttributionTable.tsx
 *
 * Layer 4: Секция 1 левой колонки дашборда:
 * Каналы привлечения пациентов с распределением лидов, визитов, расходов и CAC.
 */

import React from "react";
import { ChevronRight, Globe } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../components/ui";
import type { MarketingChannelAttributionTableProps } from "./marketingDashboardTypes";

export function MarketingChannelAttributionTable({
	channels,
	selectedChannelKey,
	onSelectChannel,
}: MarketingChannelAttributionTableProps) {
	const maxLeads = Math.max(...channels.map((c) => c.leadsCount), 1);

	return (
		<div className="marketing-section-card" data-testid="marketing-channels-section">
			<div className="marketing-section-card-header">
				<h2 className="marketing-section-title">
					<Globe size={16} className="text-[var(--primary)]" />
					<span>Каналы привлечения пациентов</span>
				</h2>
				<span className="marketing-section-badge">
					{channels.length} активных источников
				</span>
			</div>

			<div className="marketing-channels-list">
				{channels.map((ch) => {
					const barPercent = Math.round((ch.leadsCount / maxLeads) * 100);
					const spendKop = rublesToKopecks(ch.spendRub || 0);
					const cacKop = rublesToKopecks(ch.cacRub || 0);
					const isSelected = selectedChannelKey === ch.channelKey;

					return (
						<DenteButton
							key={ch.channelKey}
							variant="ghost"
							size="sm"
							fullWidth
							multiline
							onClick={() => onSelectChannel?.(ch.channelKey)}
							className={`p-0 hover:bg-transparent ${
								onSelectChannel ? "cursor-pointer" : ""
							} ${isSelected ? "ring-1 ring-[var(--primary)]/30 bg-[var(--primary-soft)]" : ""}`}
							title={onSelectChannel ? `Открыть воронку канала «${ch.channelLabel}»` : undefined}
							data-testid={`channel-row-${ch.channelKey}`}
						>
							<span className="marketing-channel-row w-full">
							<div className="marketing-channel-left">
								<span
									className="marketing-channel-bullet"
									style={{ background: ch.color || "var(--primary)" }}
								/>
								<div className="min-w-0 flex-1">
									<div className="marketing-channel-name" title={ch.channelLabel}>
										{ch.channelLabel}
									</div>
									<div className="marketing-channel-bar-wrap">
										<div
											className="marketing-channel-bar"
											style={{
												width: `${barPercent}%`,
												background: ch.color || "var(--primary)",
											}}
										/>
									</div>
								</div>
							</div>

							<div className="marketing-channel-stats">
								<div className="marketing-channel-metric">
									<span className="marketing-channel-metric-val">
										{ch.leadsCount} лид.
									</span>
									<span className="marketing-channel-metric-sub">
										{ch.showUpCount} виз. ({ch.showUpRatePercent}%)
									</span>
								</div>

								<div className="marketing-channel-metric min-w-[65px]">
									<span className="marketing-channel-metric-val">
										<DenteMoney kopecks={spendKop} size="xs" />
									</span>
									<span className="marketing-channel-metric-sub inline-flex items-center gap-1 justify-end">
										{cacKop > 0 ? (
											<>
												<span>Пациент:</span>
												<DenteMoney kopecks={cacKop} size="xs" emphasize="muted" />
											</>
										) : (
											<span>Расход: 0 ₽</span>
										)}
									</span>
								</div>

								{onSelectChannel ? (
									<ChevronRight className="w-4 h-4 text-[var(--ink-muted)] shrink-0 ml-1" aria-hidden="true" />
								) : null}
							</div>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
