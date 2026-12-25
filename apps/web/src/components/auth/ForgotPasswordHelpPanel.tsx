import { ArrowLeft, Building2, KeyRound, ShieldAlert, UserCheck } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface ForgotPasswordHelpPanelProps {
	readonly mode: "user" | "clinic";
	readonly onBack: () => void;
}

/**
 * Встроенная панель восстановления доступа (Depth = 1, без модалок-матрёшек).
 * Без технического жаргона, с понятными шагами для сотрудника и владельца клиники.
 */
export const ForgotPasswordHelpPanel: React.FC<ForgotPasswordHelpPanelProps> = ({
	mode,
	onBack,
}) => {
	return (
		<div
			className="space-y-3 animate-fade-in"
			data-testid={`forgot-password-panel-${mode}`}
		>
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-3.5 space-y-2.5">
				<div className="flex items-start gap-2.5">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 mt-0.5">
						<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
							Восстановление доступа
						</h3>
						<p className="m-0 mt-0.5 text-xs leading-snug text-[var(--ink-muted)]">
							Выберите свой сценарий — доступ вернётся без потери данных клиники.
						</p>
					</div>
				</div>

				<div className="space-y-2 pt-0.5">
					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-1">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<UserCheck className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
							<span>Если вы сотрудник клиники</span>
						</div>
						<p className="m-0 text-xs leading-snug text-[var(--ink-muted)]">
							Попросите администратора или владельца выдать временный пароль в карточке сотрудника («Настройки → Команда и права → Доступ»). После входа сразу задайте свой пароль в «Профиле и входе».
						</p>
					</div>

					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-1">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<Building2 className="w-4 h-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
							<span>Если вы владелец клиники</span>
						</div>
						<p className="m-0 text-xs leading-snug text-[var(--ink-muted)]">
							{mode === "clinic"
								? "Войдите под личной учётной записью владельца и обновите пароль терминала в разделе «Настройки → Профиль и вход». Если утерян и личный пароль, используйте лист восстановления или напишите в поддержку DENTE."
								: "Используйте резервный лист восстановления из папки клиники либо напишите в службу поддержки DENTE — поможем вернуть доступ после проверки."}
						</p>
					</div>

					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 flex items-start gap-2">
						<ShieldAlert className="w-4 h-4 shrink-0 text-[var(--ink-muted)] mt-0.5" aria-hidden="true" />
						<p className="m-0 text-xs leading-snug text-[var(--ink-muted)]">
							После смены пароля все старые входы на других устройствах завершаются автоматически.
						</p>
					</div>
				</div>
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				fullWidth
				onClick={onBack}
				leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className="max-md:min-h-[44px] max-md:h-11"
				data-testid={`forgot-password-back-btn-${mode}`}
			>
				Вернуться ко входу
			</DenteButton>
		</div>
	);
};
