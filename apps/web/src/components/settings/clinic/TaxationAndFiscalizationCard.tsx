/**
 * apps/web/src/components/settings/clinic/TaxationAndFiscalizationCard.tsx
 *
 * Facade <= 120 lines.
 */

import type React from "react";
import { useActiveBranchContext } from "../../../features/network-hq/useNetworkHqApi";
import { DenteButton } from "../../ui";
import { FiscalAgentSettings } from "./taxationModules/FiscalAgentSettings";
import { FiscalTaxProfilesSection } from "./taxationModules/FiscalTaxProfilesSection";
import { KktConnectionCard } from "./taxationModules/KktConnectionCard";
import type { TaxationSystem } from "./taxationModules/TaxationCardTypes";
import { TaxSystemSelector } from "./taxationModules/TaxSystemSelector";
import { TaxationCardHeader } from "./taxationModules/TaxationCardHeader";
import { useClinicFiscalSettings } from "./taxationModules/useClinicFiscalSettings";

export type { TaxationSystem };

export const TaxationAndFiscalizationCard: React.FC = () => {
	const { branches, isSoloDoctor } = useActiveBranchContext();
	const kktBranchOptions = branches.map((b) => ({
		value: b.id,
		label: b.name || b.id,
	}));
	const {
		activeTaxation,
		setActiveTaxation,
		ofdProvider,
		setOfdProvider,
		ffdVersion,
		setFfdVersion,
		autoSendReceipt,
		setAutoSendReceipt,
		allowAutonomousBuffer,
		setAllowAutonomousBuffer,
		cashBoxName,
		setCashBoxName,
		kkmModel,
		setKkmModel,
		kkmSerialNumber,
		setKkmSerialNumber,
		branchId,
		setBranchId,
		kkmActive,
		setKkmActive,
		agentSign,
		setAgentSign,
		isLoading,
		loadError,
		reloadFiscal,
		isSaving,
		saveStatus,
		setSaveStatus,
		saveTaxation,
	} = useClinicFiscalSettings();

	const markDirty = () => setSaveStatus("idle");

	return (
		<article
			className="scroll-mt-28 md:scroll-mt-20 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-5 space-y-4 shadow-xs"
			data-testid="taxation-and-fiscalization-card"
		>
			{/* Кассовый чек ({ffdVersion}) */}
			<TaxationCardHeader
				ffdVersion={ffdVersion}
				kkmModel={kkmModel}
				saveStatus={saveStatus}
				isLoading={isLoading}
				isSaving={isSaving}
				onSave={saveTaxation}
			/>

			{loadError && (
				<div
					role="alert"
					data-testid="fiscal-settings-load-error"
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3.5 py-2.5 text-xs text-[var(--bad-fg)]"
				>
					<span>{loadError}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void reloadFiscal()}
						data-testid="btn-retry-fiscal-settings"
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<TaxSystemSelector
				activeTaxation={activeTaxation}
				onSelectTaxation={(sys) => {
					setActiveTaxation(sys);
					markDirty();
				}}
			/>

			<FiscalTaxProfilesSection activeTaxation={activeTaxation} />

			<KktConnectionCard
				kkmActive={kkmActive}
				kkmModel={kkmModel}
				kkmSerialNumber={kkmSerialNumber}
				branchId={branchId}
				cashBoxName={cashBoxName}
				branches={kktBranchOptions}
				isSoloDoctor={isSoloDoctor}
				onToggleKkmActive={(v) => { setKkmActive(v); markDirty(); }}
				onChangeKkmModel={(v) => { setKkmModel(v); markDirty(); }}
				onChangeSerialNumber={(v) => { setKkmSerialNumber(v); markDirty(); }}
				onChangeBranch={(v) => { setBranchId(v); markDirty(); }}
				onChangeCashBoxName={(v) => { setCashBoxName(v); markDirty(); }}
			/>

			<FiscalAgentSettings
				ofdProvider={ofdProvider}
				ffdVersion={ffdVersion}
				autoSendReceipt={autoSendReceipt}
				allowAutonomousBuffer={allowAutonomousBuffer}
				agentSign={agentSign}
				onChangeOfdProvider={(v) => { setOfdProvider(v); markDirty(); }}
				onChangeFfdVersion={(v) => { setFfdVersion(v); markDirty(); }}
				onToggleAutoSendReceipt={(v) => { setAutoSendReceipt(v); markDirty(); }}
				onToggleAutonomousBuffer={(v) => { setAllowAutonomousBuffer(v); markDirty(); }}
				onChangeAgentSign={(v) => { setAgentSign(v); markDirty(); }}
			/>
		</article>
	);
};
