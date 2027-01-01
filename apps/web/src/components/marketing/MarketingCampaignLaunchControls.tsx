/**
 * MarketingCampaignLaunchControls.tsx
 *
 * Compliance Consent Checkbox & Estimated Budget Calculator.
 * Strict <= 120 lines. UTF-8 without BOM.
 */

import React from "react";
import { ShieldCheck } from "lucide-react";
import { DenteCheckbox } from "../ui";

interface MarketingCampaignLaunchControlsProps {
	consentOnly: boolean;
	onChangeConsentOnly: (val: boolean) => void;
	estimatedCostRub: string | null;
	activeSegmentCount: number;
	channelRateRub: number | null;
}

export function MarketingCampaignLaunchControls({
	consentOnly,
	onChangeConsentOnly,
	estimatedCostRub,
	activeSegmentCount,
	channelRateRub,
}: MarketingCampaignLaunchControlsProps) {
	return (
		<div className="marketing-launch-controls">
			<div className="marketing-compliance-checkbox">
				<DenteCheckbox
					checked={consentOnly}
					onCheckedChange={onChangeConsentOnly}
					label={
						<span className="inline-flex items-center gap-1.5 text-xs font-normal text-[var(--ink-muted)]">
							<ShieldCheck size={15} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<span>Только пациенты с подтверждённым согласием на сервисные и рекламные сообщения</span>
						</span>
					}
				/>
			</div>

			<div className="marketing-budget-calc">
				<span className="marketing-budget-label">Расчётный бюджет:</span>
				{estimatedCostRub !== null && channelRateRub !== null ? (
					<>
						<strong className="marketing-budget-value">{estimatedCostRub.includes("₽") ? estimatedCostRub : `${estimatedCostRub} ₽`}</strong>
						<span className="marketing-budget-sub">
							({activeSegmentCount} получателей × {channelRateRub.toFixed(2)} ₽)
						</span>
					</>
				) : (
					<span className="marketing-budget-sub">
						по тарифу провайдера ({activeSegmentCount} получателей)
					</span>
				)}
			</div>
		</div>
	);
}
