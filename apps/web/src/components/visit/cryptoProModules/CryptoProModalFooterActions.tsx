import { CheckCircle2 } from "lucide-react";
import { CRYPTO_SIGNING_UNAVAILABLE_TEXT } from "./cryptoProSigningTypes";
import { DenteButton } from "../../ui";

export interface CryptoProModalFooterActionsProps {
	lockInProgress: boolean;
	closeDialog: () => void;
	handleConfirmLock: () => void;
	signatureType: "crypto" | "pin";
	cryptoSigningUnavailable: boolean;
}

export function CryptoProModalFooterActions({
	lockInProgress,
	closeDialog,
	handleConfirmLock,
	signatureType,
	cryptoSigningUnavailable,
}: CryptoProModalFooterActionsProps) {
	return (
		<div className="sticky bottom-0 bg-[var(--paper)]/95 backdrop-blur-md pt-3 pb-safe border-t border-[var(--line)] -mx-5 sm:-mx-6 -mb-5 sm:-mb-6 px-5 sm:px-6 pb-5 sm:pb-6 mt-4 flex gap-3">
			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={closeDialog}
				disabled={lockInProgress}
				title={
					lockInProgress
						? "Идёт подписание. Дождитесь подтверждения сервера или сообщения об отказе."
						: undefined
				}
				className="flex-1 h-[52px] min-h-[52px] bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] font-semibold rounded-xl text-sm sm:text-base"
			>
				Отмена
			</DenteButton>
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				clinicalAutonomy={false}
				onClick={handleConfirmLock}
				disabled={lockInProgress}
				data-testid="diary-one-click-session-sign-btn"
				title={
					signatureType === "crypto" && cryptoSigningUnavailable
						? CRYPTO_SIGNING_UNAVAILABLE_TEXT
						: undefined
				}
				className="flex-[1.5] h-[52px] min-h-[52px] font-semibold rounded-xl shadow-lg text-sm sm:text-base"
			>
				{lockInProgress ? (
					"Подписываю…"
				) : (
					<>
						<CheckCircle2 className="w-5 h-5 shrink-0" />
						<span>Подписать дневник</span>
					</>
				)}
			</DenteButton>
		</div>
	);
}
