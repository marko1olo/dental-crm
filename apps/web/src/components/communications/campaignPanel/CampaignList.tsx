import { Megaphone } from "lucide-react";
import { useAppStore } from "../../../store/appStore.js";
import { DenteBadge, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import { formatMoment, type Notice } from "../deliveryReportNotice.js";
import { CampaignRow } from "./CampaignRow.js";
import { type CampaignItem, campaignStatusLabels, channelLabels } from "./types.js";

export type CampaignListProps = {
	campaigns: CampaignItem[];
	busy: boolean;
	notice: Notice | null;
	openPreview: (campaignId: string) => Promise<void>;
	loadProgress: (campaignId: string) => Promise<void>;
	campaignAction: (campaignId: string, action: "launch" | "cancel") => Promise<void>;
};

export function CampaignList({
	campaigns, busy, notice, openPreview, loadProgress, campaignAction,
}: CampaignListProps) {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const rows = campaigns || [];
	const columns: readonly DenteVirtualColumn<CampaignItem>[] = [
		{
			key: "title",
			header: "Название",
			widthClass: "min-w-[180px]",
			render: (campaign) => <span className="font-semibold text-[var(--ink)]">{campaign.title}</span>,
		},
		{
			key: "channel",
			header: "Канал",
			render: (campaign) => <span>{channelLabels[campaign.channel] ?? campaign.channel}</span>,
		},
		{
			key: "scope",
			header: "Вид",
			render: (campaign) => (
				<DenteBadge tone={campaign.scope === "marketing" ? "warning" : "info"}>
					{campaign.scope === "marketing" ? "Рекламная" : "Сервисная"}
				</DenteBadge>
			),
		},
		{
			key: "status",
			header: "Состояние",
			render: (campaign) => {
				const tone = campaign.status === "completed"
					? "success"
					: campaign.status === "running"
						? "info"
						: campaign.status === "cancelled"
							? "danger"
							: "neutral";
				return <DenteBadge tone={tone}>{campaignStatusLabels[campaign.status] ?? campaign.status}</DenteBadge>;
			},
		},
		{
			key: "launchedAt",
			header: "Запущена",
			render: (campaign) => <span className="font-mono text-xs text-[var(--muted)]">{formatMoment(campaign.launchedAt, clinicTimezone)}</span>,
		},
		{
			key: "actions",
			header: "Действие",
			align: "right",
			render: (campaign) => (
				<CampaignRow
					campaign={campaign}
					busy={busy}
					openPreview={openPreview}
					loadProgress={loadProgress}
					campaignAction={campaignAction}
				/>
			),
		},
	];

	return (
		<>
			{notice && (
				notice.kind === "fail" ? (
					<p className="ops-notice ops-notice--error" role="alert">{notice.text}</p>
				) : (
					<p className="ops-notice" role="status" aria-live="polite">{notice.text}</p>
				)
			)}

			{rows.length === 0 ? (
				<DenteEmptyState
					icon={<Megaphone className="w-10 h-10 stroke-1" />}
					title="Рассылок пока нет"
					description="Создайте первую сервисную или информационную рассылку для пациентов."
				/>
			) : (
				<DenteVirtualTable
					rows={rows}
					columns={columns}
					getRowKey={(campaign) => campaign.id}
					rowHeightPx={56}
					containerHeightPx={420}
					ariaLabel="Список рассылок"
					renderMobileCard={(campaign) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2 text-xs">
							<div className="flex items-start justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">{campaign.title}</span>
								<DenteBadge
									tone={
										campaign.status === "completed"
											? "success"
											: campaign.status === "running"
												? "info"
												: campaign.status === "cancelled"
													? "danger"
													: "neutral"
									}
								>
									{campaignStatusLabels[campaign.status] ?? campaign.status}
								</DenteBadge>
							</div>
							<div className="flex items-center justify-between text-[var(--muted)]">
								<span>{channelLabels[campaign.channel] ?? campaign.channel} · {campaign.scope === "marketing" ? "Рекламная" : "Сервисная"}</span>
								<span className="font-mono">{formatMoment(campaign.launchedAt, clinicTimezone)}</span>
							</div>
							<div className="pt-1 flex flex-wrap gap-1.5">
								<CampaignRow
									campaign={campaign}
									busy={busy}
									openPreview={openPreview}
									loadProgress={loadProgress}
									campaignAction={campaignAction}
								/>
							</div>
						</div>
					)}
				/>
			)}
		</>
	);
}

export default CampaignList;
