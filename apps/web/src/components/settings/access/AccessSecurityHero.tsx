import { ShieldCheck, UserCheck } from "lucide-react";
import type React from "react";

export const AccessSecurityHero: React.FC = () => {
	return (
		<div className="hidden sm:flex p-3 sm:p-5 rounded-2xl bg-[var(--paper-soft)]/60 items-start gap-3 min-w-0">
			<div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[var(--primary)] text-white flex items-center justify-center shrink-0 shadow-xs">
				<UserCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
			</div>
			<div className="flex-1 min-w-0">
				<div className="flex items-center gap-2 flex-wrap">
					<h2 className="text-sm sm:text-lg font-bold text-[var(--ink)] m-0 tracking-tight leading-snug">
						Матрица прав доступа к модулям DENTE, защита данных и финансовая изоляция
					</h2>
					<span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--teal-soft)] text-[var(--primary)] whitespace-nowrap shrink-0 select-none">
						<ShieldCheck size={12} className="text-teal-600 dark:text-teal-400 shrink-0" />
						<span>Безопасность и RBAC</span>
					</span>
				</div>
				<p className="text-xs text-[var(--muted)] m-0 mt-1 leading-relaxed break-words hidden sm:block">
					Гранулярная ролевая модель для клинических и административных ролей.
					Строгая изоляция финансовой отчётности клиники, маскирование персональных данных
					пациентов и расчёт сдельной мотивации в целых копейках.
				</p>
			</div>
		</div>
	);
};
