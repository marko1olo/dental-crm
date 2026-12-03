import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, FileText, MapPin, Phone, RefreshCw } from "lucide-react";
import { DenteEmptyState } from "../../components/ui/DenteEmptyState";
import { PatientShowcaseStudio } from "../../features/treatment-plans/showcase";
import type { ShowcaseTierKey } from "../../features/treatment-plans/showcase/types";
import { ClinicBrandingProvider } from "../../providers/ClinicBrandingProvider";
import { PublicBudgetSignaturePad } from "./PublicBudgetSignaturePad";
import { PublicBudgetAcceptedCard } from "./budgetSign/PublicBudgetAcceptedCard";
import { PublicBudgetVerificationCard } from "./budgetSign/PublicBudgetVerificationCard";
import {
	fetchPublicBudget,
	signPublicBudgetPlan,
	verifyPublicBudgetAccess,
} from "./budgetSign/publicBudgetClient";
import {
	buildShowcasePayloadFromPublicBudget,
	type PublicBudgetPayload,
} from "./budgetSign/types";

export interface PublicBudgetSignPageProps {
	readonly token?: string | undefined;
	readonly initialBudget?: PublicBudgetPayload | undefined;
}

function resolveBudgetTokenFromLocation(explicitToken?: string): string {
	if (explicitToken?.trim()) return explicitToken.trim();
	if (typeof window === "undefined") return "";
	const hash = window.location.hash || "";
	const hashMatch = /^#\/?portal\/budget\/([^/?#]+)/i.exec(hash);
	if (hashMatch?.[1]) return decodeURIComponent(hashMatch[1]);
	const pathMatch = /\/portal\/budget\/([^/?#]+)/i.exec(window.location.pathname || "");
	if (pathMatch?.[1]) return decodeURIComponent(pathMatch[1]);
	return "";
}

export const PublicBudgetSignPage: React.FC<PublicBudgetSignPageProps> = ({
	token: propToken,
	initialBudget,
}) => {
	const token = useMemo(() => resolveBudgetTokenFromLocation(propToken), [propToken]);
	const sessionStorageKey = token ? `dente_public_budget_session_${token}` : "";

	const [sessionToken, setSessionToken] = useState<string | null>(() => {
		if (typeof window === "undefined" || !sessionStorageKey) return null;
		return sessionStorage.getItem(sessionStorageKey);
	});
	const [budget, setBudget] = useState<PublicBudgetPayload | null>(initialBudget ?? null);
	const [isLoading, setIsLoading] = useState<boolean>(!initialBudget);
	const [loadError, setLoadError] = useState<string | null>(null);

	const [codeInput, setCodeInput] = useState("");
	const [isVerifying, setIsVerifying] = useState(false);
	const [verifyError, setVerifyError] = useState<string | null>(null);

	const [selectedTierId, setSelectedTierId] = useState<ShowcaseTierKey>(
		initialBudget?.selectedTierId ?? "optimum",
	);
	const [isSigning, setIsSigning] = useState(false);
	const [signError, setSignError] = useState<string | null>(null);

	const loadBudgetData = useCallback(
		async (overrideSessionToken?: string | null, signal?: AbortSignal) => {
			if (!token) {
				setLoadError("Не указан идентификатор плана лечения.");
				setIsLoading(false);
				return;
			}
			setIsLoading(true);
			setLoadError(null);
			try {
				const loaded = await fetchPublicBudget(
					token,
					overrideSessionToken !== undefined ? overrideSessionToken : sessionToken,
					signal,
				);
				setBudget(loaded);
				setSelectedTierId(loaded.selectedTierId);
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				const msg = err instanceof Error ? err.message : "Не удалось загрузить план лечения.";
				setLoadError(msg);
			} finally {
				setIsLoading(false);
			}
		},
		[sessionToken, token],
	);

	useEffect(() => {
		if (initialBudget) return;
		const controller = new AbortController();
		void loadBudgetData(undefined, controller.signal);
		return () => controller.abort();
	}, [initialBudget, loadBudgetData]);

	const handleVerifySubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (isVerifying || !budget) return;
		const cleaned = codeInput.trim();
		if (cleaned.length < 4) {
			setVerifyError("Введите 4 цифры для подтверждения доступа.");
			return;
		}
		setIsVerifying(true);
		setVerifyError(null);
		const authMethod = budget.authMethod === "verbal_pin" ? "verbal_pin" : "phone_last4";
		const res = await verifyPublicBudgetAccess({
			token,
			authMethod,
			codeValue: cleaned,
		});
		setIsVerifying(false);
		if (!res.ok) {
			setVerifyError(res.message);
			return;
		}
		if (res.sessionToken && typeof window !== "undefined" && sessionStorageKey) {
			sessionStorage.setItem(sessionStorageKey, res.sessionToken);
		}
		setSessionToken(res.sessionToken);
		await loadBudgetData(res.sessionToken);
	};

	const handleSignSubmit = async (sigData: { signaturePng: string; signerName: string }) => {
		if (isSigning || !budget) return;
		setIsSigning(true);
		setSignError(null);
		const res = await signPublicBudgetPlan({
			token,
			sessionToken,
			signaturePng: sigData.signaturePng,
			signerName: sigData.signerName,
			selectedTierId,
		});
		setIsSigning(false);
		if (!res.ok) {
			setSignError(res.message);
			return;
		}
		await loadBudgetData();
	};

	const showcasePayload = useMemo(() => {
		if (!budget) return null;
		return buildShowcasePayloadFromPublicBudget(budget, selectedTierId);
	}, [budget, selectedTierId]);

	const activeNetTotalKopecks = useMemo(() => {
		if (!showcasePayload) return 0;
		const tier = showcasePayload.tiers.find((t) => t.id === selectedTierId);
		return tier?.netTotalKopecks ?? budget?.netTotalKopecks ?? 0;
	}, [budget?.netTotalKopecks, selectedTierId, showcasePayload]);

	if (isLoading) {
		return (
			<ClinicBrandingProvider mode="standalone" scopeToContainer>
				<div className="min-h-screen bg-[var(--paper-soft)] flex flex-col items-center justify-center p-6 gap-3">
					<div className="w-8 h-8 rounded-full border-2 border-[var(--brand-primary,var(--primary))] border-t-transparent animate-spin" />
					<p className="text-sm text-[var(--ink-muted)]">Загружаем ваш план лечения...</p>
				</div>
			</ClinicBrandingProvider>
		);
	}

	if (loadError || !budget) {
		return (
			<ClinicBrandingProvider mode="standalone" scopeToContainer>
				<div className="min-h-screen bg-[var(--paper-soft)] flex items-center justify-center p-4">
					<div className="w-full max-w-md rounded-3xl border border-[var(--line)] bg-[var(--paper)] p-6">
						<DenteEmptyState
							icon={<AlertCircle className="w-10 h-10 text-[var(--ink-muted)]" />}
							title="План лечения недоступен"
							description={loadError || "Проверьте ссылку или обратитесь в клинику."}
							actionLabel="Обновить"
							actionIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
							onAction={() => {
								void loadBudgetData();
							}}
						/>
					</div>
				</div>
			</ClinicBrandingProvider>
		);
	}

	if (budget.requiresVerification && !budget.isVerified) {
		return (
			<ClinicBrandingProvider initialBranding={budget.branding} mode="standalone" scopeToContainer>
				<PublicBudgetVerificationCard
					budget={budget}
					codeInput={codeInput}
					onCodeInputChange={setCodeInput}
					isVerifying={isVerifying}
					verifyError={verifyError}
					onSubmit={handleVerifySubmit}
				/>
			</ClinicBrandingProvider>
		);
	}

	return (
		<ClinicBrandingProvider initialBranding={budget.branding} mode="standalone" scopeToContainer>
			<div
				data-testid="public-budget-sign-page"
				className="min-h-screen bg-[var(--paper-soft)] py-5 px-3 sm:px-6 pb-12"
			>
				<div className="max-w-5xl mx-auto space-y-5">
					{budget.status === "accepted" && (
						<PublicBudgetAcceptedCard
							budget={budget}
							selectedNetTotalKopecks={activeNetTotalKopecks}
							onPrint={() => {
								if (typeof window !== "undefined") window.print();
							}}
						/>
					)}

					{showcasePayload && (
						<PatientShowcaseStudio
							payload={showcasePayload}
							selectedTierId={selectedTierId}
							onSelectTier={setSelectedTierId}
							showSecondDisplayControl={false}
							footerSlot={
								budget.status !== "accepted" ? (
									<div className="space-y-4 print:hidden">
										<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
											<FileText className="w-4 h-4 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]" />
											<span>Согласование и электронная подпись плана</span>
										</div>
										<PublicBudgetSignaturePad
											defaultSignerName={budget.patientFirstName || ""}
											isSubmitting={isSigning}
											error={signError}
											onSign={handleSignSubmit}
											submitButtonText="Подтвердить и подписать план лечения"
										/>
									</div>
								) : null
							}
						/>
					)}

					{(budget.clinicAddress || budget.clinicPhone) && (
						<footer className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ink-muted)]">
							{budget.clinicAddress && (
								<span className="inline-flex items-center gap-1.5">
									<MapPin className="w-3.5 h-3.5 shrink-0" />
									{budget.clinicAddress}
								</span>
							)}
							{budget.clinicPhone && (
								<span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
									<Phone className="w-3.5 h-3.5 shrink-0 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]" />
									{budget.clinicPhone}
								</span>
							)}
						</footer>
					)}
				</div>
			</div>
		</ClinicBrandingProvider>
	);
};

export default PublicBudgetSignPage;
