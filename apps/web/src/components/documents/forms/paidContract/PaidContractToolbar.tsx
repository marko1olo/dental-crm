import React, { useState } from "react";
import { Printer, ShieldCheck, MoreHorizontal, FileText, RefreshCw, Copy, RotateCcw } from "lucide-react";
import { DenteButton, DentePopover } from "../../../ui/index.js";
import { printBlankMedicalContract } from "../../../patients/blankContractPrint";

export interface PaidContractToolbarProps {
	patientFullName?: string | null | undefined;
	doctorFullName?: string | null | undefined;
	onFillStandard: () => void;
	onPrintFilled: () => void;
	onGenNumber: () => void;
	onCopyText: () => void;
	onReset: () => void;
}

export const PaidContractToolbar: React.FC<PaidContractToolbarProps> = React.memo(
	function PaidContractToolbar({
		patientFullName, doctorFullName, onFillStandard, onPrintFilled,
		onGenNumber, onCopyText, onReset,
	}) {
		const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

		return (
			<div className="flex flex-wrap items-center justify-between gap-2.5 min-h-[38px] mb-3 pb-2 border-b border-[var(--line)]">
				<div className="min-w-0 flex-1">
					<h3 className="text-sm font-semibold text-[var(--ink)] truncate m-0">Договор оказания медицинских услуг</h3>
					<p className="text-xs text-[var(--ink-muted)] truncate m-0 hidden sm:block">Стоматологические услуги, сроки, гарантии и оплата</p>
				</div>
				<div className="flex items-center gap-2 shrink-0 flex-wrap">
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={onPrintFilled}
						leftIcon={<Printer className="w-4 h-4" />}
						data-testid="btn-paid-contract-print-filled"
						title="Печать оформленного договора с реквизитами и услугами (А4)"
					>
						Печать договора
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void printBlankMedicalContract({ fullName: patientFullName || "" }, { doctorName: doctorFullName || "" })}
						leftIcon={<FileText className="w-3.5 h-3.5" />}
						data-testid="btn-paid-contract-print-blank"
						title="Печать бланка договора со строками _______ для ручного заполнения"
					>
						<span className="hidden sm:inline">Бланк со строками</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onFillStandard}
						leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
						data-testid="btn-paid-contract-fill-norm"
						title="Заполнить стандартные реквизиты клиники по умолчанию"
					>
						Типовой
					</DenteButton>

					<DentePopover
						open={isMoreMenuOpen}
						onOpenChange={setIsMoreMenuOpen}
						side="bottom"
						align="end"
						widthPx={240}
						trigger={
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<MoreHorizontal className="w-4 h-4" />}
								data-testid="btn-paid-contract-more"
								title="Дополнительные действия..."
								aria-label="Дополнительные действия договора"
							/>
						}
					>
						<div className="flex flex-col gap-1">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								leftIcon={<RefreshCw className="w-4 h-4" />}
								onClick={() => { setIsMoreMenuOpen(false); onGenNumber(); }}
								data-testid="btn-paid-contract-gen-number"
							>
								Новый номер договора
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								leftIcon={<Copy className="w-4 h-4" />}
								onClick={() => { setIsMoreMenuOpen(false); onCopyText(); }}
								data-testid="btn-paid-contract-copy-text"
							>
								Копировать текст
							</DenteButton>
							<div className="my-1 border-t border-[var(--line)]" />
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								fullWidth
								className="justify-start"
								leftIcon={<RotateCcw className="w-4 h-4" />}
								onClick={() => { setIsMoreMenuOpen(false); onReset(); }}
								data-testid="btn-paid-contract-reset"
							>
								Очистить поля
							</DenteButton>
						</div>
					</DentePopover>
				</div>
			</div>
		);
	},
);
