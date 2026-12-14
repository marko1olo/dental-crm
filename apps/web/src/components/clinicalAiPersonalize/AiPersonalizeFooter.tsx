import React from "react";
import { DenteButton } from "../ui";

export interface AiPersonalizeFooterProps {
	planLoading: boolean;
	postLoading: boolean;
	hasPatient?: boolean | undefined;
	onRunPlan: () => void;
	onRunPost: () => void;
	onSaveSettings: () => void;
	onResetSettings: () => void;
	onClose?: (() => void) | undefined;
}

export const AiPersonalizeFooter: React.FC<AiPersonalizeFooterProps> = ({
	planLoading,
	postLoading,
	hasPatient = true,
	onRunPlan,
	onRunPost,
	onSaveSettings,
	onResetSettings,
	onClose,
}) => {
	const isBusy = planLoading || postLoading;

	return (
		<div
			className={
				onClose
					? "flex flex-wrap items-center justify-between gap-2 w-full"
					: "flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-[var(--line)]"
			}
		>
			<div className="flex flex-wrap items-center gap-2">
				{hasPatient ? (
					<>
						<DenteButton
							variant="secondary"
							size="md"
							clinicalAutonomy
							loading={planLoading}
							onClick={onRunPlan}
							data-testid="ai-personalize-plan-btn"
							className="max-md:px-2.5 max-md:text-xs"
						>
							{planLoading ? (
								"Собираем..."
							) : (
								<>
									<span className="hidden md:inline">Объяснить план пациенту</span>
									<span className="md:hidden">Объяснить план</span>
								</>
							)}
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="md"
							clinicalAutonomy
							loading={postLoading}
							onClick={onRunPost}
							data-testid="ai-personalize-post-btn"
							className="max-md:px-2.5 max-md:text-xs"
						>
							{postLoading ? (
								"Собираем..."
							) : (
								<>
									<span className="hidden md:inline">Памятка после приёма</span>
									<span className="md:hidden">Памятка</span>
								</>
							)}
						</DenteButton>
					</>
				) : null}

				<DenteButton
					variant="ghost"
					size="md"
					disabled={isBusy}
					onClick={onResetSettings}
					data-testid="ai-reset-style-btn"
					className="max-md:px-2.5 max-md:text-xs"
				>
					<span className="hidden md:inline">Сбросить стиль</span>
					<span className="md:hidden">Сбросить</span>
				</DenteButton>
			</div>

			<div className="flex items-center justify-end gap-2 max-md:flex-1 shrink-0">
				{onClose ? (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onClose}
						clinicalAutonomy
						data-testid="ai-cancel-style-btn"
						className="max-md:flex-1 max-md:px-3"
					>
						Отмена
					</DenteButton>
				) : null}

				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					onClick={onSaveSettings}
					data-testid="ai-save-style-btn"
					className={onClose ? "max-md:flex-1 max-md:px-3" : ""}
				>
					<span className="hidden md:inline">Сохранить стиль</span>
					<span className="md:hidden">Сохранить</span>
				</DenteButton>
			</div>
		</div>
	);
};
