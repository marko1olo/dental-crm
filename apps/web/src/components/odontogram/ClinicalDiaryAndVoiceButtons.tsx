import { FileText, Mic } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";

export interface ClinicalDiaryAndVoiceButtonsProps {
	readonly onSyncAllToDiary?: (() => void) | undefined;
	readonly onOpenVoiceDictation?: (() => void) | undefined;
	readonly toggleVoiceEngine: () => void;
	readonly isVoiceListening: boolean;
	readonly onCloseMenu: () => void;
}

export const ClinicalDiaryAndVoiceButtons: React.FC<
	ClinicalDiaryAndVoiceButtonsProps
> = ({
	onSyncAllToDiary,
	onOpenVoiceDictation,
	toggleVoiceEngine,
	isVoiceListening,
	onCloseMenu,
}) => {
	const itemCls =
		"!h-auto min-h-[36px] max-md:min-h-[44px] !w-full !justify-start !text-left !whitespace-normal !px-2.5 !py-1.5";

	return (
		<>
			{onSyncAllToDiary && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onSyncAllToDiary();
						onCloseMenu();
					}}
					className={itemCls}
					title="Перенести статус формулы в дневник приёма"
					data-testid="btn-hotpath-sync-all-to-diary"
					leftIcon={<FileText
						className="w-4 h-4 text-[var(--primary,#0d9488)] shrink-0"
					/>}
				>
					<div className="flex flex-col min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink,#0f172a)]">
							В дневник приёма
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted,#64748b)] truncate">
							Синхронизация формулы с дневником
						</span>
					</div>
				</DenteButton>
			)}
			<DenteButton
				type="button"
				variant={isVoiceListening ? "destructive" : "secondary"}
				size="sm"
				onClick={() => {
					if (onOpenVoiceDictation) onOpenVoiceDictation();
					else toggleVoiceEngine();
					onCloseMenu();
				}}
				className={itemCls}
				title="Голосовая диктовка формулы"
				data-testid="odontogram-voice-dictation-btn"
				leftIcon={<Mic
					className={`w-4 h-4 shrink-0 ${
						isVoiceListening
							? "text-current"
							: "text-[var(--primary,#0d9488)]"
					}`}
				/>}
			>
				<div className="flex flex-col min-w-0">
					<span className="font-bold text-xs leading-tight">
						{isVoiceListening ? "Остановить диктовку" : "Голосовая диктовка"}
					</span>
					<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
						Ввод патологий голосом
					</span>
				</div>
			</DenteButton>
		</>
	);
};
