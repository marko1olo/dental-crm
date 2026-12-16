import { CheckCircle2, ShoppingCart } from "lucide-react";
import React from "react";
import { DenteButton, DenteCheckbox } from "../../ui";

export interface SeniorNurseDisposalSanpinBannerProps {
	readonly paperJournalAcknowledged: boolean;
	readonly onTogglePaperJournal: (acknowledged: boolean) => void;
	readonly hasPurchaseOrder: boolean;
	readonly onOpenPoModal: () => void;
}

export const SeniorNurseDisposalSanpinBanner: React.FC<SeniorNurseDisposalSanpinBannerProps> = ({
	paperJournalAcknowledged,
	onTogglePaperJournal,
	hasPurchaseOrder,
	onOpenPoModal,
}) => {
	return (
		<div
			className={`p-3 rounded-xl border flex items-center justify-between gap-3 flex-wrap ${
				paperJournalAcknowledged
					? "bg-[var(--success-soft)] border-[var(--success-line)]"
					: "bg-[var(--warning-soft)] border-[var(--warning-line)]"
			}`}
		>
			<div className="flex items-center gap-2.5">
				<CheckCircle2
					size={20}
					className={paperJournalAcknowledged ? "text-[var(--success-ink)] shrink-0" : "text-[var(--warning-ink)] shrink-0"}
				/>
				<div>
					<div className="text-xs font-semibold text-[var(--ink)]">
						{paperJournalAcknowledged
							? "Бумажный журнал учтён • Медсестра ЦСО не требуется"
							: "СанПиН 3.3686-21: Контроль неснижаемого остатка медикаментов"}
					</div>
					<div className="text-[11px] text-[var(--muted)]">
						{paperJournalAcknowledged
							? "Медсестра ведёт локальный бумажный журнал или отсутствует. Акт списания утверждается дежурным врачом или администратором без комиссий."
							: "При списании зафиксировано достижение порога остатков. Рекомендуется оперативное пополнение."}
					</div>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<DenteCheckbox
					label="Бумажный журнал учтён"
					checked={paperJournalAcknowledged}
					onChange={(e) => onTogglePaperJournal(e.target.checked)}
					title="Отметьте, если учёт карпул ведётся в физическом бумажном журнале отделения"
					className="bg-[var(--paper)] border border-[var(--line)] rounded-lg px-2.5 py-1.5"
				/>

				{hasPurchaseOrder && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onOpenPoModal}
						leftIcon={<ShoppingCart className="w-3.5 h-3.5" />}
					>
						Заказ поставщику
					</DenteButton>
				)}
			</div>
		</div>
	);
};

export default SeniorNurseDisposalSanpinBanner;
