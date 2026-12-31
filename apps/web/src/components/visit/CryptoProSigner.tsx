import { Lock } from "lucide-react";
import React from "react";
import { CryptoProLockedBanner } from "./cryptoProModules/CryptoProLockedBanner";
import { CryptoProSignerModal } from "./cryptoProModules/CryptoProSignerModal";
import {
	CRYPTO_SIGNING_UNAVAILABLE_TEXT,
	type CryptoProSignerProps,
} from "./cryptoProModules/cryptoProSigningTypes";
import { useCryptoProSignerState } from "./cryptoProModules/useCryptoProSignerState";
import { DenteButton } from "../ui";

export * from "./cryptoProModules/cryptoProSigningTypes";
export * from "./cryptoProModules/CryptoProLockedBanner";
export * from "./cryptoProModules/CryptoProSignerModal";
export { CRYPTO_SIGNING_UNAVAILABLE_TEXT };

/**
 * Канонический фасад подписания дневника приёма (CryptoProSigner).
 * Декомпозирован по МАНДАТУ 8b до <= 120 строк на файл:
 * - cryptoProSigningTypes: Контракты пропсов, ошибки, тексты статусов
 * - useCryptoProSignerState: Хук сертификатов, ПИН-кода и подтверждения
 * - CryptoProLockedBanner: Плашка подписанной и защищенной записи
 * - CryptoProSignerModal: Модальное окно подписания с порталом в DOM
 * 
 * Автономия врача (Мандат 8e, 8am): Кнопка подписания ЭЦП является нейтральной
 * вторичной (secondary), строго подчиняясь правилу 1 Primary CTA на видимый контекст
 * (Primary CTA закреплен за «Завершить приём и счёт»). Кнопка никогда не блокируется
 * без клинической причины.
 */
export const CryptoProSigner: React.FC<CryptoProSignerProps> = (props) => {
	const {
		isLocked,
		lockedAt,
		onPrintDraft,
		buttonLabel = "Подписать ЭЦП",
		buttonTestId = "crypto-pro-sign-btn",
	} = props;
	const state = useCryptoProSignerState(props);
	const { lockInProgress } = state;

	if (isLocked) {
		return <CryptoProLockedBanner lockedAt={lockedAt} />;
	}

	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				id="crypto-pro-sign-btn"
				data-testid={buttonTestId}
				disabled={lockInProgress}
				onClick={() => {
					state.setFailureText(null);
					state.setShowPinDialog(true);
				}}
				className="rounded-xl shadow-2xs min-h-[44px] md:min-h-[36px]"
				title="Добровольное подписание дневника приёма ЭЦП (КЭП / ГОСТ)"
				leftIcon={<Lock className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />}
			>
				<span>{buttonLabel}</span>
			</DenteButton>

			<CryptoProSignerModal state={state} onPrintDraft={onPrintDraft} />
		</>
	);
};

export default CryptoProSigner;
