/**
 * apps/web/src/components/perio/PerioPsrSextantsGrid.tsx
 *
 * Сетка 6 секстантов экспресс-скрининга ВОЗ (PSR / CPITN) для DENTE Dental CRM.
 * Mandate 8b: < 80 строк.
 */

import React, { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import {
	PSR_CODES_CATALOG,
	PSR_SEXTANTS_CATALOG,
	type PsrCode,
	type PsrScreeningMap,
	type PsrSextantId,
} from "./perioCatalogData";

const PSR_CODE_OPTIONS: readonly PsrCode[] = [0, 1, 2, 3, 4];

export interface PerioPsrSextantsGridProps {
	readonly screeningMap: PsrScreeningMap;
	readonly onUpdateSextant: (id: PsrSextantId, code: PsrCode, asterisk?: boolean) => void;
	readonly onToggleAsterisk: (id: PsrSextantId) => void;
}

export const PerioPsrSextantsGrid: React.FC<PerioPsrSextantsGridProps> = React.memo(({
	screeningMap,
	onUpdateSextant,
	onToggleAsterisk,
}) => {
	const [mobileActiveSextant, setMobileActiveSextant] = useState<PsrSextantId>("S1");
	const [manualExpanded, setManualExpanded] = useState(false);

	const hasAnyAbnormality = PSR_SEXTANTS_CATALOG.some((s) => {
		const cur = screeningMap[s.id];
		return cur && ((cur.code !== null && cur.code > 0) || cur.asterisk);
	});
	const hasAnyMeasured = PSR_SEXTANTS_CATALOG.some((s) => screeningMap[s.id]?.code !== null);
	const isExpanded = manualExpanded || hasAnyAbnormality;

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--paper-soft)]/70">
				<div className="flex items-center gap-2 text-xs">
					<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span className="font-medium text-[var(--ink)]">
						{hasAnyAbnormality
							? "Экспресс-оценка дёсен по 6 сегментам (есть отклонения)"
							: hasAnyMeasured
								? "Все 6 сегментов дёсен в норме (код 0)"
								: "Экспресс-оценка дёсен не выполнена"}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setManualExpanded((prev) => !prev)}
					rightIcon={isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
					className="text-xs max-md:min-h-[44px]"
				>
					{isExpanded ? "Свернуть сегменты" : "Указать отклонения"}
				</DenteButton>
			</div>

			<div className={isExpanded ? "space-y-1.5 sm:space-y-2" : "hidden"}>
			<div
				className="grid grid-cols-6 gap-1 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] sm:hidden"
				role="tablist"
				aria-label="Сегменты дёсен"
			>
				{PSR_SEXTANTS_CATALOG.map((s) => {
					const cur = screeningMap[s.id] ?? { code: 0, asterisk: false };
					const isSelected = mobileActiveSextant === s.id;
					return (
						<DenteButton
							key={s.id}
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={isSelected}
							onClick={() => setMobileActiveSextant(s.id)}
							className={`min-h-[44px] h-auto px-1 py-1 rounded-lg text-xs font-semibold justify-center [&>span]:w-full [&>span]:flex [&>span]:flex-col [&>span]:items-center [&>span]:leading-tight [&>span]:overflow-visible ${
								isSelected
									? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
									: "text-[var(--ink-muted)]"
							}`}
						>
							<span className="font-mono text-[10.5px]">{s.id}</span>
							<span className="text-[10.5px] font-bold text-[var(--primary-text)]">{cur.code ?? "—"}</span>
						</DenteButton>
					);
				})}
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 perio-psr-grid">
			{PSR_SEXTANTS_CATALOG.map((s) => {
				const cur = screeningMap[s.id] ?? { code: null, asterisk: false };
				const meta = cur.code !== null ? PSR_CODES_CATALOG[cur.code] : null;
				const isMobileActive = mobileActiveSextant === s.id;
				return (
					<div
						key={s.id}
						data-testid={`psr-sextant-card-${s.id}`}
						className={`p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex-col gap-2 hover:border-[var(--teal-border)] transition-colors ${isMobileActive ? "flex" : "hidden sm:flex"}`}
					>
						<div className="flex items-center justify-between gap-2">
							<div>
								<span className="font-bold text-xs text-[var(--ink)]">
									{s.name} ({s.teethRange})
								</span>
								<span className="text-[11px] text-[var(--muted)] block">{s.labelRu}</span>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onToggleAsterisk(s.id)}
								className={`touch-manipulation min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] h-auto px-2 rounded-md font-bold text-xs border shrink-0 ${
									cur.asterisk
										? "bg-[var(--bad-bg)] hover:bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-fg)] shadow-xs"
										: "bg-[var(--paper)] text-[var(--muted)] border-[var(--line)] hover:text-[var(--danger,#e11d48)]"
								}`}
								title="Отметить фуркацию, подвижность II–III ст. или рецессию"
							>
								{cur.asterisk ? "Осложн. *" : "Осложн."}
							</DenteButton>
						</div>
						<div className="grid grid-cols-5 gap-2 sm:gap-1.5">
							{PSR_CODE_OPTIONS.map((code) => (
								<DenteButton
									key={code}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onUpdateSextant(s.id, code)}
									aria-pressed={cur.code === code}
									className={`min-h-[44px] min-w-[44px] sm:min-h-[36px] h-auto px-0 rounded-lg text-xs font-bold flex flex-col items-center justify-center border ${
										cur.code === code
											? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]"
											: "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--teal-border)]"
									}`}
								>
									<span className="text-sm font-semibold">{code}</span>
								</DenteButton>
							))}
						</div>
						<div className="text-[11px] text-[var(--muted)] leading-tight pt-0.5" title={meta?.criteriaRu ?? "Оценка не выполнена"}>
							{meta?.labelRu ?? "Не измерено"}
						</div>
					</div>
				);
			})}
			</div>
			</div>
		</div>
	);
});

PerioPsrSextantsGrid.displayName = "PerioPsrSextantsGrid";
