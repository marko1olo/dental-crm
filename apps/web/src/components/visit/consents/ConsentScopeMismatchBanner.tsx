import React from "react";
import { AlertTriangle, FileText, Check } from "lucide-react";
import type { ConsentScopeMismatchResult } from "../../consents/consentSummaryHelper";
import { DenteButton } from "../../ui";

export interface ConsentScopeMismatchBannerProps {
	readonly mismatch: ConsentScopeMismatchResult;
	readonly onFormAddendumConsent: () => void;
	readonly onMarkAddendumSigned: () => void;
}

export function ConsentScopeMismatchBanner({
	mismatch,
	onFormAddendumConsent,
	onMarkAddendumSigned,
}: ConsentScopeMismatchBannerProps) {
	if (!mismatch.hasMismatch) return null;

	return (
		<div
			className="vct-scope-mismatch-banner"
			data-testid="banner-consent-scope-mismatch"
		>
			<div className="vct-package-info">
				<div
					className="vct-package-icon-box"
					style={{
						background: "var(--warn-bg)",
						border: "1px solid var(--warn-border)",
						color: "var(--warn-fg)",
					}}
				>
					<AlertTriangle size={20} />
				</div>
				<div>
					<div
						style={{
							fontSize: "13.5px",
							fontWeight: 700,
							color: "var(--warn-fg)",
							display: "flex",
							alignItems: "center",
							gap: "6px",
							flexWrap: "wrap",
						}}
					>
						<span>{mismatch.warningTitle}</span>
						<span
							style={{
								fontSize: "10.5px",
								fontWeight: 600,
								padding: "1px 6px",
								borderRadius: "4px",
								background: "var(--warn-bg)",
								border: "1px solid var(--warn-border)",
								color: "var(--warn-fg)",
							}}
						>
							Врачебная автономия
						</span>
					</div>
					<div className="vct-package-desc" style={{ marginTop: "4px" }}>
						В плане приёма выявлены инвазивные процедуры:{" "}
						<strong>{mismatch.uncoveredProcedureNames.join(", ")}</strong>. Ранее подписанные пациентом согласия не покрывают эти вмешательства. Программа не блокирует оказание помощи (врачебная автономия), но фиксирует юридический риск ст. 20 323-ФЗ.
					</div>
				</div>
			</div>
			<div className="vct-package-actions">
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onFormAddendumConsent}
					data-testid="btn-create-addendum-consent"
					className="vct-btn vct-btn-primary bg-amber-600 hover:bg-amber-700 border-amber-700 text-white font-bold"
					title="Сформировать дополнительное согласие на новые процедуры и отправить на печать"
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{mismatch.suggestedActionLabel}</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onMarkAddendumSigned}
					className="vct-btn vct-btn-secondary"
					title="Отметить доп. согласие на бумаге подписанным пациентом"
					leftIcon={<Check className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Отметить на бумаге</span>
				</DenteButton>
			</div>
		</div>
	);
}
