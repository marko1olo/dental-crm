import type React from "react";
import { useEffect, useState, useRef } from "react";
import {
	AlertCircle,
	Calendar,
	User,
	ArrowRight,
	RefreshCw,
	ShieldCheck,
	Phone,
	KeyRound,
	LogOut,
	MapPin,
	Clock,
	CheckCircle2,
	Sparkles,
} from "lucide-react";
import { PublicBookingWidget } from "../components/booking/PublicBookingWidget";
import { DenteButton } from "../components/ui/DenteButton";
import { DenteInput } from "../components/ui/DenteInput";
import { DenteSegmented } from "../components/ui/DenteSegmented";
import { PatientCabinetModal } from "../components/portal/patientCabinet/PatientCabinetModal";
import { DEMO_PATIENT_CABINET } from "../components/portal/patientCabinet/patientCabinetPresets";
import type { PatientPersonalCabinetData } from "../components/portal/patientCabinet/patientCabinetEngine";
import { generateUuidV7, publicBookingWidgetPolicyDtoSchema, resolveClinicDisplayName, sanitizeTelHref } from "@dental/shared";
import { findCountryCompliancePack } from "@dental/shared/intl";
import { isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { getSamplePhoneForCountry } from "../i18n/phoneSample";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { extractErrorMessageFromPayload, isPlainRecord, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import {
	ClinicBrandingProvider,
	normalizeClinicBrandingConfig,
	type ClinicBrandingConfig,
} from "../providers/ClinicBrandingProvider";
import { createCombinedAbortSignal } from "../lib/query/combinedAbortSignal";
import { clientLogger } from "../services/logging/clientLogger";
import {
	fetchPublicBookingClinicInfoResponseApi,
	migrateLegacyPortalToken,
	removePortalTokenFromStorage,
	resolvePortalToken,
	savePortalTokenToStorage,
	sendPortalSmsOtpApi,
} from "../services/portalApi";
import { AuthArtBackground } from "../components/auth/AuthArtBackground";
import "./PublicBookingWidget.css";

interface TelegramWebAppInstance {
	expand?: (() => void) | undefined;
	ready?: (() => void) | undefined;
	initData?: string | undefined;
	initDataUnsafe?: { user?: { first_name?: string | undefined } | undefined } | undefined;
}

interface TelegramWindow extends Window {
	Telegram?: { WebApp?: TelegramWebAppInstance | undefined } | undefined;
}

export interface PublicBookingPageProps {
	/**
	 * Клиника из ссылки (/book/:orgId или ?org=...)
	 */
	readonly organizationId: string | null;
	/**
	 * Начальный режим: 'booking' (самозапись) или 'cabinet' (личный кабинет)
	 */
	readonly defaultMode?: "booking" | "cabinet";
}

interface CabinetPrimarySubmitButtonProps {
	readonly label: string;
	readonly onClick: () => void;
	readonly ariaBusy?: boolean | undefined;
}

const CabinetPrimarySubmitButton: React.FC<CabinetPrimarySubmitButtonProps> = ({
	label,
	onClick,
	ariaBusy,
}) => (
	<DenteButton
		variant="primary"
		size="lg"
		fullWidth
		clinicalAutonomy
		onClick={onClick}
		loading={Boolean(ariaBusy)}
		rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
	>
		{label}
	</DenteButton>
);

/**
 * PublicBookingPage — каноническая страница публичной онлайн-записи и личного кабинета пациента.
 * Четкое разделение: страница /book (PublicBookingPage) и встраиваемый виджет (PublicBookingWidget).
 * Запись на приём в 2 клика: выбор врача/слота -> ввод имени и телефона -> подтверждение.
 */
export const PublicBookingPage: React.FC<PublicBookingPageProps> = ({
	organizationId,
	defaultMode = "booking",
}) => {
	const [activeMode, setActiveMode] = useState<"booking" | "cabinet">(defaultMode);
	const [isCabinetModalOpen, setIsCabinetModalOpen] = useState(false);
	const [portalToken, setPortalToken] = useState<string | null>(() => {
		const existing = resolvePortalToken(undefined, organizationId);
		if (existing) return existing;
		return organizationId ? migrateLegacyPortalToken(organizationId) : null;
	});
	const [patientData, setPatientData] = useState<PatientPersonalCabinetData | undefined>(() =>
		isDemoShowcaseMode() ? DEMO_PATIENT_CABINET : undefined,
	);

	// Информация о клинике для десктопной витрины (без фейковых заглушек лицензии и телефона)
	const [clinicInfo, setClinicInfo] = useState<{
		name: string;
		address: string;
		workHours: string;
		phone: string;
		license: string | null;
		timezone: string | undefined;
		countryCode: string | null;
		bookingPolicy: {
			onlineBookingEnabled: boolean;
			showDoctorExperience: boolean;
			showDoctorPhoto: boolean;
			allowedServicesMode: "consultations_only" | "basic_treatments" | "all_services";
			slotDurationMinutes: number;
			requirePhoneOtp: boolean;
			bookingHorizonDays: number;
			minHoursBeforeAppointment: number;
			honeypotSpamShield: boolean;
		} | undefined;
	}>({
		name: "",
		address: "",
		workHours: "",
		phone: "",
		license: null,
		timezone: undefined,
		countryCode: null,
		bookingPolicy: undefined,
	});

	// Авторизация в личном кабинете (опциональная вкладка, НЕ барьер для записи!)
	const [loginPhone, setLoginPhone] = useState("");
	const [otpCode, setOtpCode] = useState("");
	const [otpSent, setOtpSent] = useState(false);
	const [isLoading, setIsLoading] = useState(false);
	const [authError, setAuthError] = useState<string | null>(null);
	const phoneInputRef = useRef<HTMLInputElement | null>(null);

	const [clinicBranding, setClinicBranding] = useState<ClinicBrandingConfig | null>(null);
	const [effectiveOrgId, setEffectiveOrgId] = useState<string | null>(organizationId);
	const [isResolvingClinic, setIsResolvingClinic] = useState(!organizationId);

	const handleLogout = async () => {
		const tokenToRevoke = portalToken;
		if (tokenToRevoke) {
			const controller = new AbortController();
			const timeoutId = window.setTimeout(() => controller.abort(), 5_000);
			try {
				const res = await fetch("/api/portal/auth/logout", {
					method: "POST",
					headers: { Authorization: `Bearer ${tokenToRevoke}` },
					signal: controller.signal,
				});
				if (!res.ok) {
					clientLogger.warn("[PublicBookingPage] Server portal logout returned non-OK status", {
						status: res.status,
					});
				}
			} catch (err: unknown) {
				clientLogger.warn("[PublicBookingPage] Failed to revoke portal session on logout", err);
			} finally {
				window.clearTimeout(timeoutId);
			}
		}
		removePortalTokenFromStorage(effectiveOrgId ?? organizationId);
		setPortalToken(null);
		setOtpSent(false);
		setOtpCode("");
		setIsCabinetModalOpen(false);
	};

	useEffect(() => {
		let cancelled = false;
		const { signal, cleanup } = createCombinedAbortSignal(undefined, 10_000);
		const clinicInfoPromise = organizationId
			? fetchPublicBookingClinicInfoResponseApi(organizationId, { signal })
			: fetch("/api/public/booking/default-clinic?allowDefault=1", { signal });

		clinicInfoPromise
			.then((res) => {
				if (!res.ok) {
					clientLogger.warn("[PublicBookingPage] Clinic info request returned non-OK", {
						status: res.status,
						module: "PublicBookingPage",
					});
					return null;
				}
				return res.json();
			})
			.then((raw: unknown) => {
				if (cancelled) return;
				const unwrapped = unwrapApiEnvelope(raw);
				const json = isPlainRecord(unwrapped) ? unwrapped : null;
				const resolvedOrgId =
					json && typeof json.organizationId === "string" && json.organizationId
						? json.organizationId
						: organizationId;
				if (resolvedOrgId) {
					setEffectiveOrgId(resolvedOrgId);
				}
				if (json) {
					const name = typeof json.name === "string" ? json.name : undefined;
					const address = typeof json.address === "string" ? json.address : undefined;
					const workHours = typeof json.workHours === "string" ? json.workHours : undefined;
					const phone = typeof json.phone === "string" ? json.phone : undefined;
					const licenseNumber = typeof json.licenseNumber === "string" ? json.licenseNumber : undefined;
					const rawTimezone = typeof json.timezone === "string" ? json.timezone.trim() : "";
					const timezone = rawTimezone && isValidIanaTimeZone(rawTimezone) ? rawTimezone : undefined;
					const rawCountryCode = typeof json.countryCode === "string" ? json.countryCode.trim().toUpperCase() : "";
					const countryCode = rawCountryCode || null;
					const parsedPolicy = publicBookingWidgetPolicyDtoSchema.safeParse(json.bookingPolicy);
					const bookingPolicy = parsedPolicy.success ? parsedPolicy.data : undefined;
					if (name || address || phone || licenseNumber || workHours || timezone || countryCode || bookingPolicy) {
						setClinicInfo((prev) => ({
							name: name || prev.name,
							address: address || prev.address,
							workHours: workHours || prev.workHours,
							phone: phone || prev.phone,
							license: licenseNumber !== undefined ? (licenseNumber || null) : prev.license,
							timezone: timezone ?? prev.timezone,
							countryCode: countryCode ?? prev.countryCode,
							bookingPolicy: bookingPolicy ?? prev.bookingPolicy,
						}));
					}
					if (isPlainRecord(json.branding)) {
						setClinicBranding(normalizeClinicBrandingConfig(json.branding, name));
					}
				}
				setIsResolvingClinic(false);
			})
			.catch((err: unknown) => {
				if (signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					if (!cancelled) {
						if (organizationId) setEffectiveOrgId(organizationId);
						setIsResolvingClinic(false);
					}
					return;
				}
				clientLogger.warn("[PublicBookingPage] Failed to resolve clinic info", err, {
					module: "PublicBookingPage",
				});
				if (!cancelled) {
					if (organizationId) setEffectiveOrgId(organizationId);
					setIsResolvingClinic(false);
				}
			})
			.finally(() => {
				cleanup();
			});
		return () => {
			cancelled = true;
			cleanup();
		};
	}, [organizationId]);

	// Определение Telegram WebApp (бесшовный вход)
	useEffect(() => {
		const tgWindow: TelegramWindow | null =
			typeof window !== "undefined" && "Telegram" in window
				? (window as TelegramWindow)
				: null;
		const tg = tgWindow?.Telegram?.WebApp;
		if (tg) {
			tg.ready?.();
			tg.expand?.();
			if (tg.initData && effectiveOrgId) {
				const { signal, cleanup } = createCombinedAbortSignal(undefined, 10_000);
				void fetch("/api/portal/auth/telegram-webapp", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					},
					body: JSON.stringify({ initData: tg.initData, organizationId: effectiveOrgId }),
					signal,
				})
					.then((res) => {
						if (!res.ok) {
							clientLogger.warn("[PublicBookingPage] Telegram WebApp auth returned non-OK", {
								status: res.status,
								module: "PublicBookingPage",
							});
							return null;
						}
						return res.json();
					})
					.then((raw: unknown) => {
						const unwrapped = unwrapApiEnvelope(raw);
						const token =
							isPlainRecord(unwrapped) && typeof unwrapped.token === "string" && unwrapped.token
								? unwrapped.token
								: null;
						if (token) {
							savePortalTokenToStorage(token, effectiveOrgId);
							setPortalToken(token);
							setActiveMode("cabinet");
							setIsCabinetModalOpen(true);
						}
					})
					.catch((err) => {
						clientLogger.warn("[PublicBookingPage] Telegram WebApp auth check failed", err, {
							module: "PublicBookingPage",
						});
					})
					.finally(() => {
						cleanup();
					});
				return () => {
					cleanup();
				};
			}
		}
		return undefined;
	}, [effectiveOrgId]);

	const handleSendOtp = async () => {
		if (isLoading) return;
		if (!loginPhone.trim()) {
			setAuthError("Укажите номер телефона");
			phoneInputRef.current?.focus();
			return;
		}
		if (!effectiveOrgId) {
			setAuthError("Не удалось определить клинику. Обновите страницу или выберите филиал.");
			return;
		}
		setIsLoading(true);
		setAuthError(null);
		try {
			const sendResult = await sendPortalSmsOtpApi(loginPhone.trim(), effectiveOrgId);
			if (sendResult.success) {
				setOtpSent(true);
			} else {
				setAuthError(
					sendResult.error ||
						"Не удалось отправить код подтверждения. Проверьте номер и нажмите «Повторить».",
				);
			}
		} catch (err) {
			clientLogger.warn("[PublicBookingPage] Network error sending OTP", err, {
				module: "PublicBookingPage",
			});
			setAuthError("Нет связи с сервером — код не отправился. Номер сохранился, нажмите «Повторить».");
		} finally {
			setIsLoading(false);
		}
	};

	const handleVerifyOtp = async () => {
		if (isLoading) return;
		if (!otpCode.trim()) {
			setAuthError("Введите код подтверждения из SMS");
			return;
		}
		if (!effectiveOrgId) {
			setAuthError("Не удалось определить клинику. Обновите страницу или выберите филиал.");
			return;
		}
		setIsLoading(true);
		setAuthError(null);
		const { signal, cleanup } = createCombinedAbortSignal(undefined, 10_000);
		try {
			const res = await fetch("/api/portal/auth/verify-otp", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify({ phone: loginPhone.trim(), code: otpCode.trim(), organizationId: effectiveOrgId }),
				signal,
			});
			if (res.ok) {
				const raw: unknown = await res.json();
				const json = unwrapApiEnvelope(raw);
				const token = isPlainRecord(json) && typeof json.token === "string" && json.token ? json.token : null;
				if (token) {
					savePortalTokenToStorage(token, effectiveOrgId);
					setPortalToken(token);
					setIsCabinetModalOpen(true);
					return;
				}
			}
			let errMessage = "Код не подошёл или истёк. Проверьте цифры или запросите новый код.";
			if (!res.ok) {
				try {
					const errRaw: unknown = await res.json();
					errMessage = extractErrorMessageFromPayload(
						errRaw,
						"Код не подошёл или истёк. Проверьте цифры или запросите новый код.",
						res.status,
					);
				} catch (parseErr) {
					clientLogger.warn("[PublicBookingPage] Failed to parse verify-otp error response", parseErr, {
						module: "PublicBookingPage",
						status: res.status,
					});
				}
				clientLogger.warn("[PublicBookingPage] verify-otp returned non-OK", {
					status: res.status,
					module: "PublicBookingPage",
				});
			}
			setAuthError(errMessage);
		} catch (err) {
			clientLogger.warn("[PublicBookingPage] Network error verifying OTP", err, {
				module: "PublicBookingPage",
			});
			setAuthError("Нет связи с сервером — код не проверился. Введённые цифры сохранились, нажмите «Повторить».");
		} finally {
			cleanup();
			setIsLoading(false);
		}
	};

	if (isResolvingClinic) {
		return (
			<div className="flex flex-col items-center justify-center min-h-screen bg-[var(--paper)] text-[var(--ink)] p-6 text-center">
				<div className="w-8 h-8 border-3 border-[var(--primary)] border-t-transparent rounded-full animate-spin mb-3" />
				<p className="text-sm text-[var(--ink-muted)]">
					Загружаем расписание клиники
				</p>
			</div>
		);
	}

	if (!effectiveOrgId) {
		return (
			<div className="flex flex-col items-center justify-center min-h-screen bg-[var(--paper)] text-[var(--ink)] p-6 text-center">
				<h2 className="text-xl font-bold mb-2">
					Запись по этой ссылке не открывается
				</h2>
				<p className="text-[var(--ink-muted)] max-w-sm">
					В ссылке не указана клиника, поэтому расписание не открылось.
					Перейдите к записи с сайта клиники или позвоните администратору.
				</p>
			</div>
		);
	}

	const displayClinicName = resolveClinicDisplayName(
		clinicBranding?.clinicName || clinicInfo.name,
	);
	const rawSlogan = clinicBranding?.slogan?.trim() ?? "";
	const displaySlogan =
		rawSlogan && rawSlogan !== "Бережная стоматология с заботой о вашей улыбке"
			? rawSlogan
			: "";

	const resolvedClinicBranches =
		clinicInfo.name || clinicInfo.address || clinicInfo.phone || clinicInfo.workHours
			? [
					{
						id: effectiveOrgId || "main-branch",
						name: displayClinicName,
						address: clinicInfo.address,
						phone: clinicInfo.phone,
						workHours: clinicInfo.workHours,
						isMain: true,
					},
				]
			: undefined;

	return (
		<ClinicBrandingProvider
			initialBranding={clinicBranding}
			organizationId={effectiveOrgId}
			mode="public"
			scopeToContainer
		>
		<div className="PublicBookingWidget-root min-h-screen relative overflow-x-clip flex flex-col items-center justify-start sm:justify-center px-3 pt-3 pb-[calc(96px+env(safe-area-inset-bottom,0px))] sm:p-6 md:p-8 scroll-pb-28">
			{/* Shared Atmospheric Art Background Layer — strictly medical dental-epic pack (no desert scenes) */}
			<div className="fixed inset-0 pointer-events-none z-0 overflow-hidden" data-fullscreen-backdrop="true" aria-hidden="true">
				<AuthArtBackground
					surfaceVariant="auth_split"
					overlayAlpha={0.38}
					settings={{ pack: "dental-epic" }}
				/>
			</div>

			<div className="w-full max-w-6xl mx-auto flex flex-col items-center z-10 px-0 sm:px-4">
				{/* Верхний переключатель режимов: Онлайн-запись / Личный кабинет */}
				<div className="w-full max-w-2xl mb-3 sm:mb-6 PublicBookingWidget-glass-nav">
					<DenteSegmented
						ariaLabel="Режим записи и личного кабинета"
						fullWidth
						size="md"
						className="shadow-sm"
						value={activeMode}
						onChange={(mode) => {
							setActiveMode(mode);
							if (mode === "cabinet" && (portalToken || patientData)) {
								setIsCabinetModalOpen(true);
							}
						}}
						options={[
							{
								value: "booking",
								label: "Запись на приём",
								icon: <Calendar className="w-4 h-4 shrink-0" />,
							},
							{
								value: "cabinet",
								label: "Личный кабинет",
								icon: <User className="w-4 h-4 shrink-0" />,
							},
						]}
					/>
				</div>

				{/* Режим 1: Онлайн-запись на приём в 2 клика (сбалансированная двухколоночная витрина) */}
				{activeMode === "booking" && (
					<div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
						{/* Левая колонка витрины клиники на десктопе (>= 1024px) */}
						<aside
							className="hidden lg:flex lg:col-span-4 flex-col gap-5 backdrop-blur-md bg-[var(--paper)]/90 border border-[var(--line)] rounded-3xl p-6 sm:p-7 shadow-xl text-[var(--ink)] sticky top-6"
							data-testid="clinic-desktop-showcase"
						>
							{/* Бренд клиники */}
							<div className="flex items-center gap-3.5">
								<div className="w-12 h-12 rounded-2xl bg-[var(--primary-soft)] border border-[var(--primary)]/20 text-[var(--primary-text)] flex items-center justify-center font-bold text-xl tracking-tight shadow-sm shrink-0 overflow-hidden">
									{clinicBranding?.showClinicLogo && clinicBranding.logoUrl ? (
										<img
											src={clinicBranding.logoUrl}
											alt={clinicBranding.clinicName}
											className="w-full h-full object-contain p-1"
										/>
									) : (
										<span>{displayClinicName.slice(0, 1).toUpperCase() || "К"}</span>
									)}
								</div>
								<div className="min-w-0">
									<h2 className="text-base font-bold leading-tight text-[var(--ink)] break-words">
										{displayClinicName}
									</h2>
									{displaySlogan && (
										<p className="text-xs text-[var(--ink-muted)] mt-0.5 flex items-center gap-1">
											<Sparkles className="w-3 h-3 text-[var(--primary-text)] shrink-0" />
											<span>{displaySlogan}</span>
										</p>
									)}
								</div>
							</div>

							{/* Реальная лицензия клиники (показываем только если заполнена в профиле) */}
							{clinicInfo.license && (
								<div className="flex items-center gap-2.5 p-3 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)]">
									<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
									<div className="flex flex-col min-w-0">
										<span className="font-semibold text-[var(--ink)]">
											Лицензия № {clinicInfo.license}
										</span>
										<span className="text-[11px] text-[var(--ink-muted)]">
											Действующая медицинская лицензия
										</span>
									</div>
								</div>
							)}

							{/* Контактные реквизиты */}
							{(clinicInfo.address || clinicInfo.workHours || clinicInfo.phone) && (
								<div className="space-y-3.5 text-xs">
									{clinicInfo.address && (
										<div className="flex items-start gap-3">
											<MapPin className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
											<div className="min-w-0">
												<div className="font-semibold text-[var(--ink)]">Адрес клиники</div>
												<div className="text-[var(--ink-muted)] leading-relaxed mt-0.5">
													{clinicInfo.address}
												</div>
											</div>
										</div>
									)}

									{clinicInfo.workHours && (
										<div className="flex items-start gap-3">
											<Clock className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
											<div className="min-w-0">
												<div className="font-semibold text-[var(--ink)]">Часы приёма</div>
												<div className="text-[var(--ink-muted)] leading-relaxed mt-0.5">
													{clinicInfo.workHours}
												</div>
											</div>
										</div>
									)}

									{clinicInfo.phone && (() => {
										const clinicTelHref = sanitizeTelHref(clinicInfo.phone);
										return (
											<div className="flex items-start gap-3">
												<Phone className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
												<div className="min-w-0">
													<div className="font-semibold text-[var(--ink)]">Телефон для связи</div>
													{clinicTelHref ? (
														<a
															href={clinicTelHref}
															className="inline-flex items-center min-h-[32px] max-md:min-h-[44px] text-[var(--brand-ink-accent)] hover:underline font-semibold leading-relaxed mt-0.5"
														>
															{clinicInfo.phone}
														</a>
													) : (
														<span className="inline-flex items-center min-h-[32px] max-md:min-h-[44px] text-[var(--ink)] font-semibold leading-relaxed mt-0.5">
															{clinicInfo.phone}
														</span>
													)}
												</div>
											</div>
										);
									})()}
								</div>
							)}

							{/* Преимущества и сервис */}
							<div className="pt-4 border-t border-[var(--line)] space-y-2">
								<div className="text-xs font-semibold text-[var(--ink-muted)] mb-2">
									Как проходит запись
								</div>
								<div className="flex items-center gap-2 text-xs text-[var(--ink)]">
									<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
									<span>Точный приём по времени без очередей</span>
								</div>
								<div className="flex items-center gap-2 text-xs text-[var(--ink)]">
									<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
									<span>Подтвердим запись заранее и перенесём при необходимости</span>
								</div>
							</div>
						</aside>

						{/* Правая колонка: виджет бронирования */}
						<div className="col-span-1 lg:col-span-8 flex flex-col items-center gap-3 w-full min-w-0">
							<PublicBookingWidget
								organizationId={effectiveOrgId}
								clinicTimezone={clinicInfo.timezone}
								countryCode={clinicInfo.countryCode}
								clinicName={displayClinicName}
								customBranches={resolvedClinicBranches}
								requireSmsVerification={clinicInfo.bookingPolicy?.requirePhoneOtp}
								showDoctorExperience={clinicInfo.bookingPolicy?.showDoctorExperience}
								showDoctorPhoto={clinicInfo.bookingPolicy?.showDoctorPhoto}
								allowedServicesMode={clinicInfo.bookingPolicy?.allowedServicesMode}
								bookingHorizonDays={clinicInfo.bookingPolicy?.bookingHorizonDays}
								honeypotSpamShield={clinicInfo.bookingPolicy?.honeypotSpamShield}
								className="dbw-with-art-bg w-full"
								title="Онлайн-запись в клинику"
							/>

							{/* Мобильная карточка контактов клиники (< 1024px) */}
							{(clinicInfo.address || clinicInfo.phone || clinicInfo.workHours) && (
								<section
									className="lg:hidden w-full rounded-2xl border border-[var(--line)] bg-[var(--paper)]/95 p-4 shadow-md text-[var(--ink)] space-y-2.5"
									aria-label="Контакты клиники"
									data-testid="clinic-mobile-contacts-card"
								>
									<div className="text-sm font-bold text-[var(--ink)]">
										{displayClinicName}
									</div>
									{clinicInfo.address && (
										<div className="flex items-start gap-2.5 text-xs text-[var(--ink-muted)]">
											<MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[var(--primary-text)]" aria-hidden="true" />
											<span className="leading-relaxed">{clinicInfo.address}</span>
										</div>
									)}
									{clinicInfo.workHours && (
										<div className="flex items-start gap-2.5 text-xs text-[var(--ink-muted)]">
											<Clock className="w-4 h-4 shrink-0 mt-0.5 text-[var(--primary-text)]" aria-hidden="true" />
											<span className="leading-relaxed">{clinicInfo.workHours}</span>
										</div>
									)}
									{clinicInfo.phone && (() => {
										const mobileTelHref = sanitizeTelHref(clinicInfo.phone);
										return mobileTelHref ? (
											<a
												href={mobileTelHref}
												data-testid="clinic-mobile-phone-link"
												className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-sm font-semibold text-[var(--brand-ink-accent)] hover:underline"
											>
												<Phone className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
												<span>{clinicInfo.phone}</span>
											</a>
										) : (
											<span
												data-testid="clinic-mobile-phone-link"
												className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-sm font-semibold text-[var(--ink)]"
											>
												<Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
												<span>{clinicInfo.phone}</span>
											</span>
										);
									})()}
								</section>
							)}
						</div>
					</div>
				)}

				{/* Режим 2: Вход в личный кабинет (опциональная вкладка, не стена) */}
				{activeMode === "cabinet" && !isCabinetModalOpen && (
					<div className="w-full max-w-md PublicBookingWidget-glass-card rounded-3xl p-6 sm:p-8 shadow-xl border border-[var(--line)] bg-[var(--paper)]/95 text-[var(--ink)] animate-in fade-in zoom-in-95 duration-200">
						<div className="text-center mb-6">
							<div className="w-16 h-16 bg-[var(--primary-soft)] text-[var(--primary-text)] rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner">
								<ShieldCheck className="w-8 h-8 shrink-0 text-current" />
							</div>
							<h2 className="text-xl font-bold">Личный кабинет пациента</h2>
							<p className="text-sm text-[var(--ink-muted)] mt-1">
								Планы лечения, история визитов, справки и оплата
							</p>
						</div>

						{authError && (
							<div
								role="alert"
								data-testid="public-booking-auth-error"
								className="mb-4 p-3 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] text-sm space-y-2.5"
							>
								<div className="flex items-start gap-2">
									<AlertCircle className="w-4 h-4 shrink-0 text-current mt-0.5" aria-hidden="true" />
									<span className="leading-relaxed">{authError}</span>
								</div>
								{Boolean(effectiveOrgId) && (otpSent ? otpCode.trim().length > 0 : loginPhone.trim().length > 0) && (
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										onClick={() => void (otpSent ? handleVerifyOtp() : handleSendOtp())}
										loading={isLoading}
										leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0 text-current" />}
										className="bg-[var(--paper)] border-[var(--bad-line)] text-[var(--bad-fg)] hover:bg-[var(--paper-soft)] max-md:min-h-[44px] max-md:h-11 max-md:w-full"
										data-testid="public-booking-auth-retry-btn"
									>
										Повторить
									</DenteButton>
								)}
							</div>
						)}

						{portalToken ? (
							<div className="space-y-4">
								<div className="p-4 rounded-xl bg-[var(--teal-soft)] border border-[var(--teal-border)] text-sm text-[var(--primary-text)] text-center font-medium">
									Сессия личного кабинета активна
								</div>
								<CabinetPrimarySubmitButton
									label="Открыть кабинет пациента"
									onClick={() => setIsCabinetModalOpen(true)}
								/>
								<DenteButton
									variant="secondary"
									size="md"
									fullWidth
									onClick={handleLogout}
									leftIcon={<LogOut className="w-3.5 h-3.5 shrink-0" />}
								>
									Выйти из кабинета
								</DenteButton>
							</div>
						) : !otpSent ? (
							<div className="space-y-4">
								<div>
									<label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
										Номер телефона
									</label>
									<div className="relative">
										<DenteInput
											ref={phoneInputRef}
											type="tel"
											leftIcon={<Phone className="w-4 h-4" aria-hidden="true" />}
											value={loginPhone}
											onChange={(e) => setLoginPhone(e.target.value)}
											placeholder={getSamplePhoneForCountry(
												(clinicInfo.countryCode
													? findCountryCompliancePack(clinicInfo.countryCode)?.countryCode
													: null) ?? "RU",
											)}
											className="w-full pl-10 pr-4 py-3 max-md:min-h-[44px] bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl text-sm font-medium text-[var(--ink)] placeholder:text-[var(--ink-muted)]/60 focus:ring-2 focus:ring-[var(--primary)] outline-none"
										/>
									</div>
								</div>
								<CabinetPrimarySubmitButton
									label={isLoading ? "Отправляем код" : "Получить код входа"}
									onClick={handleSendOtp}
									ariaBusy={isLoading}
								/>
								{patientData && (
									<DenteButton
										variant="secondary"
										size="md"
										fullWidth
										onClick={() => setIsCabinetModalOpen(true)}
										data-testid="open-demo-cabinet-btn"
										rightIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0" />}
									>
										Демо-кабинет пациента
									</DenteButton>
								)}
								<p className="text-[11px] text-center text-[var(--ink-muted)] mt-2 leading-relaxed">
									Вход в личный кабинет для просмотра медкарты и истории визитов. Для первичной записи код не требуется.
								</p>
							</div>
						) : (
							<div className="space-y-4">
								<div className="p-3 rounded-xl bg-[var(--primary-soft)] border border-[var(--teal-border)] text-xs text-[var(--primary-text)] font-medium">
									Код подтверждения отправлен на {loginPhone}
								</div>
								<div>
									<label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
										Одноразовый код из SMS
									</label>
									<div className="relative">
										<DenteInput
											leftIcon={<KeyRound className="w-4 h-4" aria-hidden="true" />}
											type="text"
											inputMode="numeric"
											autoComplete="one-time-code"
											maxLength={6}
											value={otpCode}
											onChange={(e) => setOtpCode(e.target.value)}
											placeholder="000000"
											className="w-full pl-10 pr-4 py-3 max-md:min-h-[44px] bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl text-base tracking-widest font-mono font-bold text-center text-[var(--ink)] focus:ring-2 focus:ring-[var(--primary)] outline-none"
											containerClassName="min-w-0"
										/>
									</div>
								</div>
								<CabinetPrimarySubmitButton
									label={isLoading ? "Проверяем код" : "Войти в кабинет"}
									onClick={handleVerifyOtp}
									ariaBusy={isLoading}
								/>
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									onClick={() => {
										handleLogout();
										setLoginPhone("");
									}}
								>
									Изменить номер телефона
								</DenteButton>
							</div>
						)}
					</div>
				)}

				{/* Модальный кабинет пациента */}
				{isCabinetModalOpen && (
					<PatientCabinetModal
						key={patientData?.patientId || portalToken || "cabinet"}
						isOpen={isCabinetModalOpen}
						onClose={() => setIsCabinetModalOpen(false)}
						initialData={patientData}
						token={portalToken || undefined}
					/>
				)}
			</div>
		</div>
		</ClinicBrandingProvider>
	);
};

export default PublicBookingPage;
