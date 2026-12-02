/**
 * MarketingCampaignLaunchSection.tsx — Audience Segmentation & 1-Click Campaign Launch.
 * Governed by Mandate 8b (Strict <= 120 lines), Mandate 8e (Doctor Autonomy, Never Disabled), Mandate 8am (Single Primary CTA).
 */

import React from "react";
import { Send, MessageSquare } from "lucide-react";
import type { PatientSegmentOption } from "./marketingTypes";
import { MarketingCampaignLaunchControls } from "./MarketingCampaignLaunchControls";
import { DenteButton } from "../ui/DenteButton";

export interface MarketingCampaignLaunchSectionProps {
	readonly segments: readonly PatientSegmentOption[];
	readonly selectedSegmentId: string;
	readonly onSelectSegment: (segmentId: string) => void;
	readonly consentOnly: boolean;
	readonly onChangeConsentOnly: (val: boolean) => void;
	readonly estimatedCostRub: string;
	readonly activeSegment: PatientSegmentOption;
	readonly channelRateRub: number;
	readonly isSending: boolean;
	readonly testSent: boolean;
	readonly testRecipient?: string | undefined;
	readonly onChangeTestRecipient?: ((value: string) => void) | undefined;
	readonly onLaunch: () => void;
	readonly onTestSend: () => void;
}

export const MarketingCampaignLaunchSection: React.FC<MarketingCampaignLaunchSectionProps> = ({
	segments,
	selectedSegmentId,
	onSelectSegment,
	consentOnly,
	onChangeConsentOnly,
	estimatedCostRub,
	activeSegment,
	channelRateRub,
	isSending,
	testSent,
	testRecipient,
	onChangeTestRecipient,
	onLaunch,
	onTestSend,
}) => {
	return (
		<div className="marketing-section" data-testid="marketing-launch-section">
			<div className="marketing-section-header">
				<div className="flex items-center gap-1.5">
					<Send size={16} className="text-[var(--primary)]" aria-hidden="true" />
					<h4 className="marketing-section-title">Быстрый запуск сегменту пациентов</h4>
				</div>
				<span className="marketing-section-badge">Запуск рассылки</span>
			</div>

			<div className="marketing-segments-grid">
				{segments.map((segment) => {
					const isSelected = segment.id === selectedSegmentId;
					return (
						<DenteButton
							key={segment.id}
							variant="secondary"
							size="md"
							className={`marketing-segment-card !h-auto !py-2.5 !px-3 !flex-col !items-start !justify-start !text-left ${isSelected ? "marketing-segment-card--selected !bg-[var(--primary-soft)] !border-[var(--primary)]" : ""}`}
							onClick={() => onSelectSegment(segment.id)}
							data-testid={`segment-${segment.id}`}
						>
							<div className="marketing-segment-card__top w-full">
								<strong className="marketing-segment-name">{segment.name}</strong>
								<span className="marketing-segment-count">{segment.count} чел.</span>
							</div>
							<p className="marketing-segment-desc whitespace-normal font-normal">{segment.description}</p>
						</DenteButton>
					);
				})}
			</div>

			<MarketingCampaignLaunchControls
				consentOnly={consentOnly}
				onChangeConsentOnly={onChangeConsentOnly}
				estimatedCostRub={estimatedCostRub}
				activeSegmentCount={activeSegment.count}
				channelRateRub={channelRateRub}
			/>

			{onChangeTestRecipient && (
				<div className="mb-3 flex flex-col sm:flex-row sm:items-center gap-2">
					<label
						htmlFor="marketing-test-recipient"
						className="text-xs text-[var(--ink-muted)] shrink-0"
					>
						Получатель теста:
					</label>
					<input
						id="marketing-test-recipient"
						type="text"
						value={testRecipient ?? ""}
						onChange={(e) => onChangeTestRecipient(e.target.value)}
						placeholder="+79991234567 или ID чата"
						className="h-9 min-h-[44px] sm:min-h-0 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-sm w-full sm:max-w-[260px]"
						data-testid="input-test-recipient"
					/>
				</div>
			)}

			<div className="marketing-launch-actions">
				<DenteButton
					variant="secondary"
					size="md"
					className="marketing-launch-cta max-md:min-h-[44px] !border-[var(--primary)]/50 !text-[var(--primary)]"
					onClick={onLaunch}
					data-testid="btn-launch-campaign"
					leftIcon={<Send className="w-4 h-4" aria-hidden="true" />}
				>
					{isSending
						? "Запуск рассылки…"
						: `Запустить рассылку сегменту (${activeSegment.count} получателей)`}
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					className="marketing-test-btn max-md:min-h-[44px]"
					onClick={onTestSend}
					data-testid="btn-test-send"
					leftIcon={<MessageSquare className="w-4 h-4" aria-hidden="true" />}
				>
					{testSent ? "Отправлено!" : "Тестовая отправка себе"}
				</DenteButton>
			</div>
		</div>
	);
};
