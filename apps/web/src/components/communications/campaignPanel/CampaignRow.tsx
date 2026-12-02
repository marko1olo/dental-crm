import { DenteButton } from "../../ui";
import { type CampaignItem } from "./types.js";

export type CampaignRowProps = {
	campaign: CampaignItem;
	busy: boolean;
	openPreview: (campaignId: string) => Promise<void>;
	loadProgress: (campaignId: string) => Promise<void>;
	campaignAction: (campaignId: string, action: "launch" | "cancel") => Promise<void>;
};

export function CampaignRow({ campaign, busy, openPreview, loadProgress, campaignAction }: CampaignRowProps) {
	return (
		<div className="inline-flex flex-wrap items-center justify-end gap-1.5">
			<DenteButton variant="secondary" size="sm" type="button" onClick={() => void openPreview(campaign.id)}>
				Предпросмотр
			</DenteButton>
			{campaign.status === "draft" || campaign.status === "scheduled" ? (
				<>
					<DenteButton variant="secondary" size="sm" type="button" disabled={busy} onClick={() => void campaignAction(campaign.id, "launch")}>
						Запустить
					</DenteButton>
					<DenteButton variant="ghost" size="sm" type="button" disabled={busy} onClick={() => void campaignAction(campaign.id, "cancel")}>
						Отменить
					</DenteButton>
				</>
			) : campaign.status === "running" ? (
				<>
					<DenteButton variant="secondary" size="sm" type="button" data-testid={`campaign-progress-btn-${campaign.id}`} onClick={() => void loadProgress(campaign.id)}>
						Ход отправки
					</DenteButton>
					<DenteButton variant="destructive-ghost" size="sm" type="button" disabled={busy} onClick={() => void campaignAction(campaign.id, "cancel")}>
						Остановить
					</DenteButton>
				</>
			) : campaign.status === "completed" || campaign.status === "cancelled" ? (
				<DenteButton variant="secondary" size="sm" type="button" data-testid={`campaign-progress-btn-${campaign.id}`} onClick={() => void loadProgress(campaign.id)}>
					Ход отправки
				</DenteButton>
			) : null}
		</div>
	);
}
