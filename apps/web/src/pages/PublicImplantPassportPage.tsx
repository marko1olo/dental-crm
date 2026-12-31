/**
 * PublicImplantPassportPage.tsx — Публичная карточка цифрового паспорта имплантата по QR-коду.
 * Открывается пациентом или врачом без входа в CRM (0 ПДн пациента, защита от XSS и устаревших запросов).
 * Архитектура и токены соответствуют эталону PublicWarrantyVerificationPage и Mobile HIG (390×844 + 1440×900 Light/Dark).
 */

import React, { useEffect, useState } from "react";
import {
	AlertTriangle,
	Building2,
	Calendar,
	CheckCircle2,
	Clock,
	Printer,
	RotateCw,
	ShieldCheck,
} from "lucide-react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { DentalImplant } from "../components/icons/DentalIcons";
import { DenteButton } from "../components/ui/DenteButton";
import {
	fetchPublicImplantPassportApi,
	getImplantPassportStatusLabel,
	getMilestoneStatusLabel,
	getMilestoneTypeLabel,
	type PublicImplantPassportViewDto,
} from "../components/surgery/clinicalImplantsPassportApi";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { isValidPublicImplantPassportToken } from "../lib/publicPortalRoute";
import { clientLogger } from "../services/logging/clientLogger";

export type PublicImplantPassportLoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "not_found"; readonly message: string }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "loaded"; readonly passport: PublicImplantPassportViewDto };

export interface PublicImplantPassportPageProps {
	readonly token?: string | null | undefined;
	readonly clinicTimeZone?: string | undefined;
}

export interface PublicImplantPassportContentProps {
	readonly state: PublicImplantPassportLoadState;
	readonly clinicTimeZone?: string | undefined;
	readonly onRetry: () => void;
	readonly onPrint: () => void;
}

const NOT_FOUND_DEFAULT_MESSAGE =
	"Проверьте ссылку паспорта или отсканируйте код на выданном бланке ещё раз.";

const YMD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatPublicPassportDateRu(
	raw: string | null | undefined,
	clinicTimeZone?: string | undefined,
): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;

	const ymdMatch = YMD_DATE_RE.exec(trimmed);
	if (ymdMatch) {
		const year = ymdMatch[1];
		const month = ymdMatch[2];
		const day = ymdMatch[3];
		if (year && month && day) {
			return `${day}.${month}.${year}`;
		}
	}

	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;

	const safeTz = resolveClinicTimeZone(clinicTimeZone ?? DEFAULT_CLINIC_TIMEZONE);
	const isoYmd = formatDateIsoInTimeZone(parsed, safeTz);
	const parts = YMD_DATE_RE.exec(isoYmd);
	if (!parts) return isoYmd;
	return `${parts[3]}.${parts[2]}.${parts[1]}`;
}

function formatImplantDimensions(
	diameterMm: number | null,
	lengthMm: number | null,
): string | null {
	if (diameterMm !== null && lengthMm !== null) {
		return `Ø${diameterMm} × ${lengthMm} мм`;
	}
	if (diameterMm !== null) {
		return `Ø${diameterMm} мм`;
	}
	if (lengthMm !== null) {
		return `${lengthMm} мм`;
	}
	return null;
}

function getStatusVisuals(status: PublicImplantPassportViewDto["status"]): {
	readonly bannerClass: string;
	readonly iconBoxClass: string;
	readonly iconKind: "ok" | "bad" | "progress";
} {
	if (status === "loaded" || status === "ready_for_loading") {
		return {
			bannerClass: "bg-[var(--ok-bg)] border-[var(--ok-fg)]/30",
			iconBoxClass: "bg-[var(--paper)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30",
			iconKind: "ok",
		};
	}
	if (status === "explanted") {
		return {
			bannerClass: "bg-[var(--bad-bg)] border-[var(--bad-fg)]/30",
			iconBoxClass: "bg-[var(--paper)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/30",
			iconKind: "bad",
		};
	}
	return {
		bannerClass: "bg-[var(--paper)] border-[var(--line)]",
		iconBoxClass:
			"bg-[var(--paper-soft)] text-[var(--primary-text)] border border-[var(--line)]",
		iconKind: "progress",
	};
}

function getCheckpointBadgeClass(
	status: PublicImplantPassportViewDto["checkpoints"][number]["status"],
): string {
	if (status === "completed") {
		return "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/25";
	}
	if (status === "failed") {
		return "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/25";
	}
	return "bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]";
}

function DetailRow({
	label,
	value,
	mono = false,
	testId,
}: {
	readonly label: string;
	readonly value: string;
	readonly mono?: boolean | undefined;
	readonly testId?: string | undefined;
}) {
	return (
		<div
			className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 py-3 border-b border-[var(--line)] last:border-b-0 min-w-0 print:border-neutral-200"
			data-testid={testId}
		>
			<dt className="text-xs font-medium text-[var(--ink-muted)] shrink-0 print:text-neutral-600">
				{label}
			</dt>
			<dd
				className={`m-0 text-sm font-semibold text-[var(--ink)] sm:text-right break-words min-w-0 print:text-black ${
					mono ? "font-mono tabular-nums break-all" : ""
				}`}
			>
				{value}
			</dd>
		</div>
	);
}

export const PublicImplantPassportContent: React.FC<PublicImplantPassportContentProps> = ({
	state,
	clinicTimeZone,
	onRetry,
	onPrint,
}) => {
	const clinicDisplayName =
		state.kind === "loaded" ? state.passport.clinicDisplayName.trim() : "";

	return (
		<div className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--paper-soft)] text-[var(--ink)] font-sans flex flex-col items-center px-4 py-5 sm:px-6 sm:py-8 print:bg-white print:text-black print:p-0">
			<div className="w-full max-w-2xl flex flex-col gap-5 min-w-0">
				{/* Компактная шапка страницы */}
				<header className="flex items-center justify-between gap-3 pb-4 border-b border-[var(--line)] min-w-0 print:border-neutral-300">
					<div className="flex items-center gap-3 min-w-0">
						<div className="w-10 h-10 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-[var(--primary-text)] flex items-center justify-center shrink-0 print:bg-neutral-100 print:text-black print:border-neutral-300">
							<DentalImplant className="w-5 h-5" aria-hidden="true" />
						</div>
						<div className="min-w-0">
							<h1 className="m-0 text-base sm:text-lg font-bold tracking-tight text-[var(--ink)] leading-tight print:text-black">
								Паспорт имплантата
							</h1>
							<p className="m-0 text-xs text-[var(--ink-muted)] mt-0.5 print:text-neutral-600">
								Проверка данных изделия
							</p>
						</div>
					</div>
				</header>

				{/* Состояние загрузки */}
				{state.kind === "loading" && (
					<section
						role="status"
						aria-live="polite"
						data-testid="public-implant-passport-loading"
						className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 sm:p-6 space-y-4"
					>
						<p className="m-0 text-sm font-medium text-[var(--ink-muted)]">
							Загружаем паспорт имплантата
						</p>
						<div className="space-y-3" aria-hidden="true">
							<div className="h-14 w-full rounded-xl dente-skeleton" />
							<div className="h-4 w-2/3 rounded-md dente-skeleton" />
							<div className="h-4 w-1/2 rounded-md dente-skeleton" />
							<div className="h-4 w-3/4 rounded-md dente-skeleton" />
						</div>
					</section>
				)}

				{/* Состояние: паспорт не найден / ссылка недействительна */}
				{state.kind === "not_found" && (
					<section
						role="status"
						data-testid="public-implant-passport-not-found"
						className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-5 sm:p-6 space-y-3"
					>
						<div className="flex items-start gap-3">
							<div className="w-10 h-10 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] flex items-center justify-center shrink-0">
								<ShieldCheck className="w-5 h-5" aria-hidden="true" />
							</div>
							<div className="min-w-0 space-y-1.5">
								<h2 className="m-0 text-base font-bold text-[var(--ink)]">
									Паспорт не найден
								</h2>
								<p className="m-0 text-sm text-[var(--ink-muted)] leading-relaxed">
									{state.message}
								</p>
							</div>
						</div>
						<p className="m-0 pt-3 border-t border-[var(--line)] text-xs text-[var(--ink-muted)] leading-relaxed">
							Если имплантат установили только что, запись может появиться через пару минут. По вопросам паспорта свяжитесь с клиникой.
						</p>
					</section>
				)}

				{/* Состояние: ошибка сети или сервера + повтор */}
				{state.kind === "error" && (
					<section
						role="alert"
						data-testid="public-implant-passport-error"
						className="rounded-2xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-5 sm:p-6 space-y-4"
					>
						<div className="flex items-start gap-3">
							<div className="w-10 h-10 rounded-xl bg-[var(--paper)] border border-[var(--bad-fg)]/30 text-[var(--bad-fg)] flex items-center justify-center shrink-0">
								<AlertTriangle className="w-5 h-5" aria-hidden="true" />
							</div>
							<div className="min-w-0 space-y-1.5">
								<h2 className="m-0 text-base font-bold text-[var(--ink)]">
									Не удалось открыть паспорт
								</h2>
								<p className="m-0 text-sm text-[var(--ink)] leading-relaxed">
									{state.message}
								</p>
							</div>
						</div>
						<div className="flex justify-end pt-1">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={onRetry}
								leftIcon={<RotateCw className="w-4 h-4" aria-hidden="true" />}
								className="max-md:w-full"
								data-testid="btn-retry-public-implant-passport"
							>
								Повторить
							</DenteButton>
						</div>
					</section>
				)}

				{/* Состояние: паспорт загружен */}
				{state.kind === "loaded" && (() => {
					const { passport } = state;
					const statusVisual = getStatusVisuals(passport.status);
					const statusLabel = getImplantPassportStatusLabel(passport.status);
					const systemTitle = [passport.manufacturerName?.trim(), passport.systemName?.trim()]
						.filter(Boolean)
						.join(" ");
					const dimensionsLabel = formatImplantDimensions(
						passport.diameterMm,
						passport.lengthMm,
					);
					const effectiveClinicTimeZone =
						passport.clinicTimezone ?? clinicTimeZone;
					const installedDateLabel = formatPublicPassportDateRu(
						passport.installedAt,
						effectiveClinicTimeZone,
					);
					const expectedLoadingLabel = formatPublicPassportDateRu(
						passport.expectedLoadingDate,
						effectiveClinicTimeZone,
					);
					const loadedDateLabel = formatPublicPassportDateRu(
						passport.loadedAt,
						effectiveClinicTimeZone,
					);
					const explantedDateLabel = formatPublicPassportDateRu(
						passport.explantedAt,
						effectiveClinicTimeZone,
					);
					const expiryDateLabel = formatPublicPassportDateRu(
						passport.expiryDate,
						effectiveClinicTimeZone,
					);
					const serialNumber = passport.serialNumber?.trim() || null;
					const catalogArticle = passport.catalogArticle?.trim() || null;

					return (
						<>
							<main
								className="space-y-4 min-w-0"
								data-testid="public-implant-passport-card"
							>
								{/* Статус и позиция зуба */}
								<section
									className={`rounded-2xl border p-4 sm:p-5 flex items-center justify-between gap-3 flex-wrap print:bg-white print:border-neutral-300 ${statusVisual.bannerClass}`}
								>
									<div className="flex items-center gap-3 min-w-0">
										<div
											className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 print:bg-white print:text-black print:border-neutral-300 ${statusVisual.iconBoxClass}`}
										>
											{statusVisual.iconKind === "ok" ? (
												<CheckCircle2 className="w-5 h-5" aria-hidden="true" />
											) : statusVisual.iconKind === "bad" ? (
												<AlertTriangle className="w-5 h-5" aria-hidden="true" />
											) : (
												<Clock className="w-5 h-5" aria-hidden="true" />
											)}
										</div>
										<div className="min-w-0">
											<div className="text-xs font-medium text-[var(--ink-muted)] print:text-neutral-600">
												Статус имплантата
											</div>
											<div
												className="text-base sm:text-lg font-bold text-[var(--ink)] leading-snug print:text-black"
												data-testid="public-implant-passport-status"
											>
												{statusLabel}
											</div>
										</div>
									</div>

									<span
										className="px-3 py-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-sm font-bold text-[var(--ink)] tabular-nums shrink-0 print:bg-neutral-50 print:border-neutral-300 print:text-black"
										data-testid="public-implant-passport-tooth"
									>
										Зуб #{passport.toothNumber}
									</span>
								</section>

								{/* Название клиники — строго только если задано */}
								{clinicDisplayName && (
									<section
										className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3.5 sm:px-5 flex items-center gap-2.5 min-w-0 print:border-neutral-300"
										data-testid="public-implant-passport-clinic"
									>
										<Building2
											className="w-4 h-4 text-[var(--primary-text)] shrink-0 print:text-black"
											aria-hidden="true"
										/>
										<span className="text-sm font-semibold text-[var(--ink)] break-words min-w-0 print:text-black">
											{clinicDisplayName}
										</span>
									</section>
								)}

								{/* Основные параметры установки */}
								<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-1 sm:px-5 print:border-neutral-300">
									<h2 className="m-0 pt-4 pb-2 text-sm font-bold text-[var(--ink)] flex items-center gap-2 print:text-black">
										<Calendar
											className="w-4 h-4 text-[var(--primary-text)] shrink-0 print:text-black"
											aria-hidden="true"
										/>
										<span>Сведения об установке</span>
									</h2>
									<dl className="m-0">
										{systemTitle && (
											<DetailRow
												label="Система и модель"
												value={systemTitle}
												testId="public-implant-field-system"
											/>
										)}
										{dimensionsLabel && (
											<DetailRow
												label="Диаметр и длина"
												value={dimensionsLabel}
												mono
												testId="public-implant-field-dimensions"
											/>
										)}
										{installedDateLabel && (
											<DetailRow
												label="Дата установки"
												value={installedDateLabel}
												mono
												testId="public-implant-field-installed-at"
											/>
										)}
										{expectedLoadingLabel && (
											<DetailRow
												label="Плановая нагрузка"
												value={expectedLoadingLabel}
												mono
												testId="public-implant-field-expected-loading"
											/>
										)}
										{loadedDateLabel && (
											<DetailRow
												label="Дата нагрузки"
												value={loadedDateLabel}
												mono
												testId="public-implant-field-loaded-at"
											/>
										)}
										{explantedDateLabel && (
											<DetailRow
												label="Дата удаления"
												value={explantedDateLabel}
												mono
												testId="public-implant-field-explanted-at"
											/>
										)}
									</dl>
								</section>

								{/* Данные изделия с упаковки */}
								<section className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-4 py-1 sm:px-5 print:border-neutral-300">
									<h2 className="m-0 pt-4 pb-2 text-sm font-bold text-[var(--ink)] flex items-center gap-2 print:text-black">
										<ShieldCheck
											className="w-4 h-4 text-[var(--primary-text)] shrink-0 print:text-black"
											aria-hidden="true"
										/>
										<span>Данные изделия</span>
									</h2>
									<dl className="m-0">
										<DetailRow
											label="Номер партии"
											value={passport.lotNumber}
											mono
											testId="public-implant-field-batch"
										/>
										<DetailRow
											label="Код товара"
											value={passport.gtin}
											mono
											testId="public-implant-field-product-code"
										/>
										{serialNumber && (
											<DetailRow
												label="Серийный номер"
												value={serialNumber}
												mono
												testId="public-implant-field-serial"
											/>
										)}
										{catalogArticle && (
											<DetailRow
												label="Артикул"
												value={catalogArticle}
												mono
												testId="public-implant-field-article"
											/>
										)}
										{expiryDateLabel && (
											<DetailRow
												label="Годен до"
												value={expiryDateLabel}
												mono
												testId="public-implant-field-expiry"
											/>
										)}
									</dl>
								</section>

								{/* График контрольных осмотров */}
								{passport.checkpoints.length > 0 && (
									<section
										className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 sm:p-5 space-y-3 print:border-neutral-300"
										data-testid="public-implant-passport-checkpoints"
									>
										<h2 className="m-0 text-sm font-bold text-[var(--ink)] print:text-black">
											Контрольные осмотры
										</h2>
										<ul className="m-0 p-0 list-none divide-y divide-[var(--line)] print:divide-neutral-200">
											{passport.checkpoints.map((cp, index) => {
												const completedLabel = formatPublicPassportDateRu(
													cp.completedAt,
													effectiveClinicTimeZone,
												);
												const dueLabel = formatPublicPassportDateRu(
													cp.dueDate,
													effectiveClinicTimeZone,
												);
												return (
													<li
														key={`${cp.milestoneType}-${cp.dueDate}-${index}`}
														className="py-3 first:pt-1 last:pb-0 flex items-center justify-between gap-3 flex-wrap min-w-0"
													>
														<div className="min-w-0 space-y-0.5">
															<div className="text-sm font-semibold text-[var(--ink)] print:text-black">
																{getMilestoneTypeLabel(cp.milestoneType)}
															</div>
															<div className="text-xs text-[var(--ink-muted)] tabular-nums print:text-neutral-600">
																{completedLabel
																	? `Пройден ${completedLabel}`
																	: dueLabel
																		? `План ${dueLabel}`
																		: "Дата уточняется"}
															</div>
														</div>
														<span
															className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 print:border print:border-neutral-300 print:bg-white print:text-black ${getCheckpointBadgeClass(
																cp.status,
															)}`}
														>
															{getMilestoneStatusLabel(cp.status)}
														</span>
													</li>
												);
											})}
										</ul>
									</section>
								)}
							</main>

							{/* Одна основная кнопка: на телефоне в зоне большого пальца, на ПК под карточкой */}
							<div className="print:hidden max-md:sticky max-md:bottom-0 max-md:-mx-4 max-md:px-4 max-md:pt-3 max-md:pb-[max(12px,env(safe-area-inset-bottom))] max-md:bg-[var(--paper)] max-md:border-t max-md:border-[var(--line)] flex sm:justify-end">
								<DenteButton
									type="button"
									variant="primary"
									size="md"
									onClick={onPrint}
									leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
									className="max-md:w-full"
									data-testid="btn-print-public-implant-passport"
								>
									Распечатать
								</DenteButton>
							</div>
						</>
					);
				})()}

				<footer className="pb-2 text-center text-xs text-[var(--ink-muted)] print:text-neutral-600">
					Персональные данные пациента на этой странице не отображаются.
				</footer>
			</div>
		</div>
	);
};

export function PublicImplantPassportPage({
	token,
	clinicTimeZone,
}: PublicImplantPassportPageProps) {
	const trimmedToken = typeof token === "string" ? token.trim() : "";
	const [retryTick, setRetryTick] = useState(0);
	const [state, setState] = useState<PublicImplantPassportLoadState>(() =>
		isValidPublicImplantPassportToken(trimmedToken)
			? { kind: "loading" }
			: { kind: "not_found", message: NOT_FOUND_DEFAULT_MESSAGE },
	);

	useEffect(() => {
		if (!isValidPublicImplantPassportToken(trimmedToken)) {
			setState({ kind: "not_found", message: NOT_FOUND_DEFAULT_MESSAGE });
			return;
		}

		const controller = new AbortController();
		setState({ kind: "loading" });

		void fetchPublicImplantPassportApi(trimmedToken, { signal: controller.signal })
			.then((passport) => {
				if (controller.signal.aborted) return;
				setState({ kind: "loaded", passport });
			})
			.catch((err: unknown) => {
				if (
					controller.signal.aborted ||
					(err instanceof Error && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn(
					"[PublicImplantPassportPage] Failed to load public implant passport",
					err,
					{ module: "PublicImplantPassportPage" },
				);
				if (err instanceof HttpResponseError && err.status === 404) {
					setState({
						kind: "not_found",
						message: err.message || NOT_FOUND_DEFAULT_MESSAGE,
					});
					return;
				}
				setState({
					kind: "error",
					message:
						err instanceof Error && err.message.trim().length > 0
							? err.message
							: "Нет связи с сервером — не удалось загрузить паспорт. Нажмите «Повторить».",
				});
			});

		return () => {
			controller.abort();
		};
	}, [trimmedToken, retryTick]);

	const handleRetry = () => {
		setRetryTick((prev) => prev + 1);
	};

	const handlePrint = () => {
		if (typeof window !== "undefined" && typeof window.print === "function") {
			window.print();
		}
	};

	return (
		<PublicImplantPassportContent
			state={state}
			clinicTimeZone={clinicTimeZone}
			onRetry={handleRetry}
			onPrint={handlePrint}
		/>
	);
}

export default PublicImplantPassportPage;
