import { CheckCircle2, Printer } from "lucide-react";
import { CryptoProCertSelectSection } from "./CryptoProCertSelectSection";
import { CryptoProModalFooterActions } from "./CryptoProModalFooterActions";
import { CryptoProPinSignSection } from "./CryptoProPinSignSection";
import { CryptoProTypeSelector } from "./CryptoProTypeSelector";
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import type { useCryptoProSignerState } from "./useCryptoProSignerState";

export interface CryptoProSignerModalProps {
	state: ReturnType<typeof useCryptoProSignerState>;
	onPrintDraft?: (() => void) | undefined;
}

export function CryptoProSignerModal({ state, onPrintDraft }: CryptoProSignerModalProps) {
	if (!state.showPinDialog) return null;

	const handlePrint = () => {
		if (onPrintDraft) onPrintDraft();
		else if (typeof window !== "undefined") window.print();
	};

	return (
		<ResponsiveModalSurface
			open={state.showPinDialog}
			onClose={state.closeDialog}
			size="md"
			testId="crypto-signer-modal"
			title="Подписание дневника"
			subtitle="После подписания запись защищается от случайных правок. При необходимости исправления вносятся через «Исправленному верить»."
			footer={
				<CryptoProModalFooterActions
					lockInProgress={state.lockInProgress}
					closeDialog={state.closeDialog}
					handleConfirmLock={state.handleConfirmLock}
					signatureType={state.signatureType}
					cryptoSigningUnavailable={state.cryptoSigningUnavailable}
				/>
			}
		>
			<div className="mb-3">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					disabled={state.lockInProgress}
					onClick={handlePrint}
					className="w-full rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] font-semibold min-h-[44px]"
					title="Распечатать карту или протокол приёма со штампом черновика для бумажной подписи"
					leftIcon={<Printer className="w-4 h-4 shrink-0 text-[var(--teal,var(--brand-primary))]" />}
				>
					<span>Печать протокола (черновик со штампом врача)</span>
				</DenteButton>
			</div>

			<div
				data-testid="diary-ready-for-signing-banner"
				className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-sm font-semibold mb-4 shrink-0"
			>
				<CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
				<span>Готов к подписанию</span>
			</div>

			<CryptoProTypeSelector
				signatureType={state.signatureType}
				setSignatureType={state.setSignatureType}
				lockInProgress={state.lockInProgress}
				setFailureText={state.setFailureText}
				setPinCode={state.setPinCode}
				loadCertificates={state.loadCertificates}
			/>

			{state.signatureType === "pin" ? (
				<CryptoProPinSignSection
					lockInProgress={state.lockInProgress}
					handleSessionLock={state.handleSessionLock}
					pinCode={state.pinCode}
					setPinCode={state.setPinCode}
					setFailureText={state.setFailureText}
				/>
			) : (
				<CryptoProCertSelectSection
					cryptoSigningUnavailable={state.cryptoSigningUnavailable}
					selectedCert={state.selectedCert}
					setSelectedCert={state.setSelectedCert}
					setFailureText={state.setFailureText}
					isLoadingCerts={state.isLoadingCerts}
					lockInProgress={state.lockInProgress}
					certificates={state.certificates}
					certificatesLoaded={state.certificatesLoaded}
					loadCertificates={state.loadCertificates}
					needsTokenPin={state.needsTokenPin}
					pinCode={state.pinCode}
					setPinCode={state.setPinCode}
				/>
			)}

			{state.failureText && (
				<div
					role="alert"
					aria-live="assertive"
					className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs leading-relaxed"
				>
					{state.failureText}
				</div>
			)}

			{state.lockInProgress && (
				<div
					role="status"
					aria-live="polite"
					className="mb-4 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] text-xs leading-relaxed"
				>
					Отправили подпись и ждём подтверждения сервера — это пара секунд. Не закрывайте окно: пока подтверждения нет, запись НЕ подписана.
				</div>
			)}
		</ResponsiveModalSurface>
	);
}
