import React from "react";
import { AlertTriangle } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui";

export interface DiaryRequiresResignBannerProps {
	readonly testId?: string | undefined;
	readonly badgeLabel?: string | undefined;
	readonly description?: string | undefined;
	readonly actionLabel?: string | undefined;
	readonly onResignClick?: (() => void) | undefined;
	readonly actionNode?: React.ReactNode | undefined;
	readonly compact?: boolean | undefined;
	readonly className?: string | undefined;
}

/**
 * Спокойный высококонтрастный баннер для дневника, изменённого после подписания.
 * Показывает, что прежняя редакция сохранена в архиве и требуется повторная подпись.
 */
export const DiaryRequiresResignBanner: React.FC<DiaryRequiresResignBannerProps> = ({
	testId = "diary-requires-resign-banner",
	badgeLabel = "Требуется повторная подпись",
	description = "Запись изменена после подписания — прежняя версия сохранена в архиве. Подпишите обновлённую редакцию.",
	actionLabel = "Подписать заново",
	onResignClick,
	actionNode,
	compact = false,
	className = "",
}) => {
	return (
		<div
			role="status"
			data-testid={testId}
			className={[
				"rounded-xl border border-[var(--warn-fg)]/45 bg-[var(--warn-bg)] text-[var(--ink)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5",
				compact ? "p-2.5 text-xs" : "p-3 text-xs sm:text-sm",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div className="flex flex-col gap-1 min-w-0">
				<div className="flex items-center gap-2 flex-wrap">
					<DenteBadge
						tone="warning"
						icon={<AlertTriangle className="w-3 h-3 shrink-0" />}
					>
						{badgeLabel}
					</DenteBadge>
				</div>
				<p className="m-0 text-xs leading-snug text-[var(--ink)]">
					{description}
				</p>
			</div>

			{actionNode ? (
				<div className="shrink-0 flex items-center">{actionNode}</div>
			) : onResignClick ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResignClick}
					data-testid={`${testId}-action`}
					className="min-h-[44px] md:min-h-[32px] shrink-0"
				>
					{actionLabel}
				</DenteButton>
			) : null}
		</div>
	);
};
