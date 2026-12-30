/**
 * MarketingCampaignHeader.tsx — Top Bar of Campaign Detail Workspace.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e & 8am (Consistent Design System).
 */

import React, { useEffect, useRef, useState } from "react";
import { Clock, Copy, Check } from "lucide-react";
import type { MarketingPromo } from "./marketingTypes";
import { formatPromoValidityLabel } from "./MarketingPromoCard";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { DenteButton } from "../ui/DenteButton";

export interface MarketingCampaignHeaderProps {
	readonly promo: MarketingPromo;
	readonly onTogglePromoStatus: (promoId: string) => void;
}

export const MarketingCampaignHeader: React.FC<MarketingCampaignHeaderProps> = ({
	promo,
	onTogglePromoStatus,
}) => {
	const [isCopied, setIsCopied] = useState<boolean>(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (copyTimerRef.current !== null) {
				clearTimeout(copyTimerRef.current);
				copyTimerRef.current = null;
			}
		};
	}, []);

	const handleCopyPromoCode = () => {
		void copyToClinicClipboard(promo.promoCode).then((ok) => {
			if (ok) {
				setIsCopied(true);
				showToast(`Промокод «${promo.promoCode}» скопирован в буфер обмена`, "info");
				if (copyTimerRef.current !== null) {
					clearTimeout(copyTimerRef.current);
				}
				copyTimerRef.current = setTimeout(() => {
					setIsCopied(false);
					copyTimerRef.current = null;
				}, 1400);
			} else {
				setIsCopied(false);
				showToast("Не удалось скопировать промокод", "error");
			}
		});
	};

	return (
		<div className="marketing-workspace-header">
			<div className="marketing-workspace-header__main">
				<div className="flex items-center gap-2 flex-wrap mb-1">
					<span className="marketing-badge-category">{promo.category}</span>
					<span className="marketing-badge-validity">
						<Clock size={11} className="inline mr-1" />
						{formatPromoValidityLabel(promo.validUntil)}
					</span>
					<span
						className={`marketing-status-pill ${
							promo.status === "active"
								? "marketing-status-pill--active"
								: "marketing-status-pill--archived"
						}`}
					>
						{promo.status === "active" ? "Активна в клинике" : "В архиве"}
					</span>
				</div>
				<h3 className="marketing-workspace-title">{promo.title}</h3>
				<p className="marketing-workspace-desc">{promo.description}</p>
			</div>

			<div className="marketing-workspace-header__actions">
				<div className="marketing-code-box">
					<span className="marketing-code-label">Промокод</span>
					<div className="marketing-code-value-wrap">
						<strong className="marketing-code-value">{promo.promoCode}</strong>
						<DenteButton
							variant="ghost"
							size="sm"
							className="marketing-copy-btn !px-1.5"
							onClick={handleCopyPromoCode}
							title="Скопировать промокод"
							aria-label="Скопировать промокод"
							data-testid="btn-copy-promo"
							leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--primary-text)]" /> : <Copy className="w-3.5 h-3.5" />}
						/>
					</div>
				</div>

				<DenteButton
					variant="secondary"
					size="md"
					className="marketing-toggle-status-btn"
					onClick={() => onTogglePromoStatus(promo.id)}
					data-testid="btn-toggle-promo-status"
				>
					{promo.status === "active" ? "Приостановить" : "Активировать"}
				</DenteButton>
			</div>
		</div>
	);
};
