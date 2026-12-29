import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	calculatePercentDiscountKopecks,
	formatDateRu,
	formatShortEntityCode,
	formatTimeInTimeZone,
	kopecksToRubles,
	resolveClinicDisplayName,
	rublesToKopecks,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useAppStore } from "../../../../store/appStore";
import {
	confirmTelegramFamilyAppointmentApi,
	createTelegramWebAppSessionApi,
	fetchPortalImagingApi,
	fetchPortalProfileApi,
} from "../../../../services/portalApi";
import { showToast } from "../../../GlobalToast";
import {
	applyTelegramThemeParams,
	buildTelegramReferralLink,
	getTelegramWebAppInstance,
	normalizeTelegramBotUsername,
	syncTelegramBackButton,
	syncTelegramMainButton,
} from "../telegramBotLink";
import { downloadPatientTaxCertificate1151156 } from "../../patientCabinet/documents/documentsTaxCertificate";
import type { PatientPersonalCabinetData } from "../../patientCabinet/patientCabinetEngine";
import {
	DEMO_APPOINTMENTS,
	DEMO_FAMILY_MEMBERS,
	DEMO_IMAGING_SCANS,
	DEMO_TOOTH_COMPLAINTS,
	type FamilyMember,
	type PatientAppointment,
	type PatientImagingScan,
	type TelegramCabinetTab,
} from "./types";

import type { ToothComplaint } from "../TelegramInteractiveToothPicker";

export interface SubmitTelegramConfirmParams {
	readonly organizationId: string;
	readonly parentPatientId: string;
	readonly appointmentId: string;
	readonly sessionToken?: string | null | undefined;
	readonly initData?: string | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

export async function submitTelegramAppointmentConfirmation(
	params: SubmitTelegramConfirmParams,
): Promise<{ ok: boolean; status: number }> {
	return confirmTelegramFamilyAppointmentApi(params);
}

interface RawApiFamilyMember {
	readonly patientId?: string | undefined;
	readonly id?: string | undefined;
	readonly fullName?: string | undefined;
	readonly relation?: string | undefined;
}

export interface UseTelegramPortalCabinetOptions {
	readonly organizationId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly telegramBotUsername?: string | null | undefined;
	readonly preferredLocale?: string | null | undefined;
	readonly initialTab?: TelegramCabinetTab;
	readonly initialTaxSheetOpen?: boolean;
	readonly initialInvoices?: PatientPersonalCabinetData["invoices"] | undefined;
	readonly invoices?: PatientPersonalCabinetData["invoices"] | undefined;
}

export function useTelegramPortalCabinet(options: UseTelegramPortalCabinetOptions = {}) {
	const {
		organizationId: propOrganizationId,
		patientId: propPatientId,
		telegramBotUsername: propBotUsername,
		preferredLocale: propPreferredLocale,
		initialTab = "appointments",
		initialTaxSheetOpen = false,
	} = options;
	const resolvedLocale = propPreferredLocale?.trim() || "ru-RU";

	const isDemo = isDemoShowcaseMode();
	const [activeTab, setActiveTab] = useState<TelegramCabinetTab>(initialTab);

	// Семейный профиль
	const [clinicTimezone, setClinicTimezone] = useState<string>(() => {
		const storeState = useAppStore.getState();
		const rawTz =
			storeState.clinicProfileDraft?.timezone ?? storeState.dashboard?.clinicSettings?.profile?.timezone;
		return typeof rawTz === "string" && isValidIanaTimeZone(rawTz.trim())
			? rawTz.trim()
			: DEFAULT_CLINIC_TIMEZONE;
	});
	const [sessionLoadError, setSessionLoadError] = useState<string | null>(null);
	const [sessionRetryNonce, setSessionRetryNonce] = useState<number>(0);
	const retryLoadSession = useCallback(() => {
		setSessionRetryNonce((n) => n + 1);
	}, []);
	const [activeFamilyMemberId, setActiveFamilyMemberId] = useState<string>("self");
	const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>(() =>
		isDemo ? DEMO_FAMILY_MEMBERS : [{ id: "self", name: "Пациент", relation: "self" }],
	);

	// Финансы & Лояльность
	const [bonusBalance, setBonusBalance] = useState<number>(() => (isDemo ? 2750 : 0));
	const [depositBalance, setDepositBalance] = useState<number>(() => (isDemo ? 15000 : 0));
	const [totalYearExpense, setTotalYearExpense] = useState<number>(() => (isDemo ? 148500 : 0));
	const [sessionToken, setSessionToken] = useState<string | null>(null);
	const [invoices, setInvoices] = useState<PatientPersonalCabinetData["invoices"]>(() => {
		if (options.invoices?.length) return options.invoices;
		if (options.initialInvoices?.length) return options.initialInvoices;
		return [];
	});

	// Реквизиты клиники (динамические)
	const [clinicName, setClinicName] = useState<string>(() =>
		resolveClinicDisplayName("", {
			isDemo,
			demoFallback: "Стоматологическая клиника (демо)",
		}),
	);
	const [clinicInn, setClinicInn] = useState<string>("");
	const [clinicKpp, setClinicKpp] = useState<string>("");
	const [clinicLicense, setClinicLicense] = useState<string>("");
	const [clinicPhone, setClinicPhone] = useState<string>("");
	const [clinicAddress, setClinicAddress] = useState<string>("");
	const [telegramBotUsername, setTelegramBotUsername] = useState<string | null>(() =>
		normalizeTelegramBotUsername(propBotUsername),
	);

	// Записи пациента
	const [appointments, setAppointments] = useState<PatientAppointment[]>(() =>
		isDemo ? DEMO_APPOINTMENTS : [],
	);

	// Фильтр списка записей ("upcoming" | "past")
	const [appointmentFilter, setAppointmentFilter] = useState<"upcoming" | "past">("upcoming");

	// Снимки пациента
	const [imagingList, setImagingList] = useState<PatientImagingScan[]>(() =>
		isDemo ? DEMO_IMAGING_SCANS : [],
	);

	const [selectedScanId, setSelectedScanId] = useState<string>(() =>
		isDemo ? "scan-rvg-16" : "",
	);

	// Управление просмотрщиком снимков
	const [zoomLevel, setZoomLevel] = useState<number>(1);
	const [isInverted, setIsInverted] = useState<boolean>(false);
	const [isSharpened, setIsSharpened] = useState<boolean>(false);
	const [showDoctorNotes, setShowDoctorNotes] = useState<boolean>(true);

	// Шторка заявления на налоговый вычет (13% НДФЛ)
	const [isTaxSheetOpen, setIsTaxSheetOpen] = useState<boolean>(initialTaxSheetOpen);
	const [taxYear, setTaxYear] = useState<number>(() => getClinicWallClockParts(new Date(), clinicTimezone).year);
	const [payerType, setPayerType] = useState<"self" | "child" | "spouse">("self");
	const [payerInn, setPayerInn] = useState<string>(() => (isDemo ? "772481928301" : ""));
	const [payerFullName, setPayerFullName] = useState<string>(() =>
		isDemo ? "Иванов Александр Сергеевич" : "",
	);
	const [payerPassport, setPayerPassport] = useState<string>(() =>
		isDemo ? "4512 892341" : "",
	);
	const [serviceCode, setServiceCode] = useState<"1" | "2">("1"); // 1 - обычное, 2 - дорогостоящее
	const [isTaxCertGenerated, setIsTaxCertGenerated] = useState<boolean>(false);
	const [taxCopiedNotice, setTaxCopiedNotice] = useState<boolean>(false);
	const taxNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (taxNoticeTimerRef.current) {
				clearTimeout(taxNoticeTimerRef.current);
				taxNoticeTimerRef.current = null;
			}
		};
	}, []);

	// Зубные жалобы FDI для вкладки "teeth"
	const [toothComplaints, setToothComplaints] = useState<ToothComplaint[]>(() =>
		isDemo ? DEMO_TOOTH_COMPLAINTS : [],
	);

	// Haptic Feedback для Telegram
	const triggerHaptic = useCallback((style: "light" | "medium" | "heavy" = "light") => {
		try {
			window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.(style);
		} catch (err) {
			clientLogger.warn("[useTelegramPortalCabinet] HapticFeedback unavailable:", err);
		}
	}, []);

	// Гидратация живых данных из базы данных через API WebApp (/api/telegram/webapp/session)
	useEffect(() => {
		let isMounted = true;
		const initData = window.Telegram?.WebApp?.initData;
		const effectiveOrgId = propOrganizationId || (isDemo ? "demo-clinic-org" : "");
		const effectivePatientId = propPatientId || (isDemo ? "demo-patient-id" : "");

		// Если нет параметров организации/пациента и нет initData в Telegram WebApp — ничего не запрашиваем
		if (!initData && !effectiveOrgId) return;

		const fetchSession = async () => {
			setSessionLoadError(null);
			try {
				const data = await createTelegramWebAppSessionApi({
					initData: initData || undefined,
					...(effectiveOrgId ? { organizationId: effectiveOrgId } : {}),
					patientId: effectivePatientId || undefined,
				});
				if (!isMounted) return;
				const serverClinicTz =
					isPlainRecord(data.clinic) &&
					typeof data.clinic.timezone === "string" &&
					isValidIanaTimeZone(data.clinic.timezone.trim())
						? data.clinic.timezone.trim()
						: clinicTimezone;
				if (serverClinicTz !== clinicTimezone) {
					setClinicTimezone(serverClinicTz);
				}

				const sessionTok = typeof data.token === "string" ? data.token : null;
				if (sessionTok) {
					setSessionToken(sessionTok);
					try {
						localStorage.setItem("dente_portal_token", sessionTok);
					} catch (storageErr) {
						clientLogger.warn("[useTelegramPortalCabinet] localStorage unavailable:", storageErr);
					}

					// Честная гидратация счетов пациента из /api/portal/profile
					void fetchPortalProfileApi(sessionTok)
						.then((profileData) => {
							const rawInv = profileData.invoices;
							if (isMounted && Array.isArray(rawInv) && rawInv.length > 0) {
								setInvoices(rawInv as PatientPersonalCabinetData["invoices"]);
							}
						})
						.catch((err) => {
							clientLogger.warn("[useTelegramPortalCabinet] Ошибка загрузки профиля портала:", err);
							if (isMounted) {
								setSessionLoadError(
									err instanceof Error && err.message
										? err.message
										: "Не удалось загрузить финансовые данные кабинета",
								);
							}
						});

					// Гидратация снимков пациента из /api/portal/imaging
					void fetchPortalImagingApi(sessionTok)
						.then((imgData) => {
							const rawScans = Array.isArray(imgData.scans) ? imgData.scans : [];
							if (!isMounted || rawScans.length === 0) return;
							const mapped: PatientImagingScan[] = rawScans
								.filter(isPlainRecord)
								.map((s) => {
									const id = typeof s.id === "string" ? s.id : String(s.id ?? "");
									const toothFdi = Array.isArray(s.toothFdi)
										? s.toothFdi.filter((t): t is string => typeof t === "string")
										: [];
									const modalityLabel = typeof s.modalityLabel === "string" ? s.modalityLabel : undefined;
									const modality = typeof s.modality === "string" ? s.modality : undefined;
									const studyDateIso = typeof s.studyDateIso === "string" ? s.studyDateIso : "";
									const effectiveDoseMicrosv = typeof s.effectiveDoseMicrosv === "number" ? s.effectiveDoseMicrosv : null;
									const imageUrl = typeof s.imageUrl === "string" ? s.imageUrl : undefined;
									const diagnosticConclusion = typeof s.diagnosticConclusion === "string" ? s.diagnosticConclusion : undefined;
									return {
										id,
										title: toothFdi.length
											? `${modalityLabel || "Снимок"} #${toothFdi.join(", ")}`
											: modalityLabel || "Диагностический снимок",
										scanType: modality === "cbct" ? "cbct_3d" : modality === "optg" ? "optg_pano" : "rvg_2d",
										scanTypeLabel: modalityLabel || "Радиовизиография 2D",
										dateStr: studyDateIso,
										doctorName: "",
										radiationDoseMsv: effectiveDoseMicrosv !== null ? effectiveDoseMicrosv / 1000 : 0.002,
										doctorNotes: diagnosticConclusion || "Заключение врача не добавлено",
										diagnosisBadge: toothFdi.length ? `Зуб ${toothFdi.join(", ")}` : "Диагностика",
										downloadUrl: `/api/portal/scans/${encodeURIComponent(id)}/download`,
										imageUrl,
									};
								});
							if (mapped.length > 0) {
								setImagingList(mapped);
								setSelectedScanId((prev) => prev || mapped[0]?.id || "");
							}
						})
						.catch((err) => {
							clientLogger.warn("[useTelegramPortalCabinet] Ошибка загрузки снимков портала:", err);
						});
				}
				if (Array.isArray(data.invoices) && data.invoices.length > 0) {
					setInvoices(data.invoices as PatientPersonalCabinetData["invoices"]);
				}
				if (isPlainRecord(data.patient)) {
					if (typeof data.patient.bonusBalanceRub === "number") {
						setBonusBalance(data.patient.bonusBalanceRub);
					}
					if (typeof data.patient.depositBalanceRub === "number") {
						setDepositBalance(data.patient.depositBalanceRub);
					}
					if (typeof data.patient.totalYearExpenseRub === "number") {
						setTotalYearExpense(data.patient.totalYearExpenseRub);
					}
					if (typeof data.patient.fullName === "string" && data.patient.fullName) {
						const fullName = data.patient.fullName;
						setPayerFullName((prev) => prev || fullName);
					}
				}
				if (isPlainRecord(data.clinic)) {
					if (typeof data.clinic.name === "string" && data.clinic.name) setClinicName(data.clinic.name);
					if (typeof data.clinic.inn === "string" && data.clinic.inn) setClinicInn(data.clinic.inn);
					if (typeof data.clinic.kpp === "string" && data.clinic.kpp) setClinicKpp(data.clinic.kpp);
					if (typeof data.clinic.license === "string" && data.clinic.license) setClinicLicense(data.clinic.license);
					if (typeof data.clinic.phone === "string" && data.clinic.phone.trim()) setClinicPhone(data.clinic.phone.trim());
					if (typeof data.clinic.address === "string" && data.clinic.address.trim()) setClinicAddress(data.clinic.address.trim());
					const resolvedBot = normalizeTelegramBotUsername(
						(typeof data.clinic.telegramBotUsername === "string" ? data.clinic.telegramBotUsername : undefined) ||
							(typeof data.clinic.botUsername === "string" ? data.clinic.botUsername : undefined),
					);
					if (resolvedBot) setTelegramBotUsername(resolvedBot);
				}

				const combinedAppointments: PatientAppointment[] = [];

				if (Array.isArray(data.upcomingAppointments)) {
					for (const app of data.upcomingAppointments) {
						const dt = app.startTime ? new Date(app.startTime) : null;
						const dateStr =
							dt && !Number.isNaN(dt.getTime())
								? new Intl.DateTimeFormat(resolvedLocale, {
										weekday: "long",
										day: "numeric",
										month: "long",
										year: "numeric",
										timeZone: serverClinicTz,
									}).format(dt)
								: app.startTime
									? formatDateIsoInTimeZone(String(app.startTime), serverClinicTz)
									: "";
						const timeStr =
							dt && !Number.isNaN(dt.getTime())
								? formatTimeInTimeZone(dt, serverClinicTz, resolvedLocale)
								: "";

						combinedAppointments.push({
							id: String(app.id),
							dateStr,
							timeStr,
							doctorName: app.doctorName?.trim() || "",
							doctorRole: app.doctorSpecialty?.trim() || "",
							cabinet: app.cabinetName || app.roomName || (isDemo ? "Кабинет 1" : "—"),
							procedureTitle: app.notes || "Консультация и осмотр полости рта",
							durationMinutes: 60,
							isConfirmed: app.status === "confirmed",
							isPast: false,
						});
					}
				}

				if (Array.isArray(data.pastVisits)) {
					for (const visit of data.pastVisits) {
						const dt = visit.startTime ? new Date(visit.startTime) : null;
						const dateStr =
							dt && !Number.isNaN(dt.getTime())
								? new Intl.DateTimeFormat(resolvedLocale, {
										day: "numeric",
										month: "long",
										year: "numeric",
										timeZone: serverClinicTz,
									}).format(dt)
								: visit.startTime
									? formatDateIsoInTimeZone(String(visit.startTime), serverClinicTz)
									: "";
						const timeStr =
							dt && !Number.isNaN(dt.getTime())
								? formatTimeInTimeZone(dt, serverClinicTz, resolvedLocale)
								: "";

						combinedAppointments.push({
							id: String(visit.id),
							dateStr,
							timeStr,
							doctorName: visit.doctorName?.trim() || "",
							doctorRole: visit.doctorSpecialty?.trim() || "",
							cabinet: visit.cabinetName || visit.roomName || (isDemo ? "Кабинет 1" : "—"),
							procedureTitle: visit.diagnosis || "Стоматологический приём",
							durationMinutes: 60,
							isConfirmed: true,
							isPast: true,
						});
					}
				}

				if (combinedAppointments.length > 0) {
					setAppointments(combinedAppointments);
				}

				const rawFamily = Reflect.get(data, "family");
				const rawMembers = isPlainRecord(rawFamily) ? Reflect.get(rawFamily, "members") : undefined;
				if (Array.isArray(rawMembers) && rawMembers.length > 0) {
					const mappedFamily: FamilyMember[] = rawMembers
						.filter(isPlainRecord)
						.map((m: RawApiFamilyMember) => ({
							id: String(m.patientId || m.id || "self"),
							name: String(m.fullName || "Член семьи"),
							relation: String(m.relation || "self"),
						}));
					if (mappedFamily.length > 0) {
						setFamilyMembers(mappedFamily);
					}
				}
			} catch (err) {
				clientLogger.warn("[useTelegramPortalCabinet] Ошибка гидратации сессии WebApp:", err);
				if (isMounted) {
					setSessionLoadError(
						err instanceof Error && err.message
							? err.message
							: "Не удалось загрузить данные кабинета",
					);
				}
			}
		};

		void fetchSession();
		return () => {
			isMounted = false;
		};
	}, [propOrganizationId, propPatientId, isDemo, sessionRetryNonce, resolvedLocale]);

	// Подтверждение визита с честной авторизацией и откатом при ошибке сервера
	const handleConfirmAppointment = useCallback(async (id: string) => {
		triggerHaptic("medium");
		let previousConfirmed = false;
		setAppointments((prev) =>
			prev.map((app) => {
				if (app.id !== id) return app;
				previousConfirmed = app.isConfirmed;
				return { ...app, isConfirmed: true };
			}),
		);

		const rollbackConfirmation = () => {
			setAppointments((prev) =>
				prev.map((app) => (app.id === id ? { ...app, isConfirmed: previousConfirmed } : app)),
			);
		};

		try {
			const effectiveOrgId = propOrganizationId || (isDemo ? "demo-clinic-org" : "");
			if (!effectiveOrgId) {
				rollbackConfirmation();
				showToast("Не определена клиника для подтверждения визита", "error");
				return;
			}
			const initData = typeof window !== "undefined" ? window.Telegram?.WebApp?.initData : undefined;
			const token =
				sessionToken ||
				(typeof window !== "undefined" ? localStorage.getItem("dente_portal_token") : null);
			const result = await submitTelegramAppointmentConfirmation({
				organizationId: effectiveOrgId,
				parentPatientId: propPatientId || id,
				appointmentId: id,
				sessionToken: token,
				initData,
			});
			if (!result.ok) {
				rollbackConfirmation();
				clientLogger.warn("[useTelegramPortalCabinet] Сервер отклонил подтверждение визита:", result.status);
				showToast("Не удалось подтвердить визит на сервере", "error");
			}
		} catch (err) {
			rollbackConfirmation();
			clientLogger.warn("[useTelegramPortalCabinet] Ошибка подтверждения визита в Telegram:", err);
			showToast("Ошибка сети при подтверждении визита", "error");
		}
	}, [propOrganizationId, propPatientId, isDemo, sessionToken, triggerHaptic]);

	// Ориентировочный расчет социального налогового вычета 13% НДФЛ (ст. 219 НК РФ):
	// Код 01 лимитирован (150 000 ₽ с 2024 г., 120 000 ₽ ранее), Код 02 без лимита
	const calculatedDeduction = useMemo(() => {
		const totalRub = Math.max(0, Math.round(totalYearExpense));
		const limitRub = taxYear >= 2024 ? 150000 : 120000;
		const eligibleRub = serviceCode === "2" ? totalRub : Math.min(totalRub, limitRub);
		// Точный расчет доли 13% через канонический модуль @dental/shared без сырого float:
		const eligibleKopecks = rublesToKopecks(eligibleRub);
		const deductionKopecks = calculatePercentDiscountKopecks(eligibleKopecks, 13);
		return Math.round(kopecksToRubles(deductionKopecks));
	}, [totalYearExpense, taxYear, serviceCode]);

	// Обработка жалоб на зубы
	const handleSaveToothComplaint = useCallback((complaint: ToothComplaint) => {
		setToothComplaints((prev) => {
			const filtered = prev.filter((c) => c.toothNumber !== complaint.toothNumber);
			return [...filtered, complaint];
		});
	}, []);

	const handleRemoveToothComplaint = useCallback((toothNumber: number) => {
		setToothComplaints((prev) => prev.filter((c) => c.toothNumber !== toothNumber));
	}, []);

	useEffect(() => {
		const tg = getTelegramWebAppInstance();
		return applyTelegramThemeParams(tg);
	}, []);

	useEffect(() => {
		const tg = getTelegramWebAppInstance();
		const showBack = isTaxSheetOpen || activeTab !== "appointments";
		const onBack = () => {
			if (isTaxSheetOpen) {
				setIsTaxSheetOpen(false);
			} else {
				setActiveTab("appointments");
			}
		};
		return syncTelegramBackButton(tg, showBack, onBack);
	}, [isTaxSheetOpen, activeTab]);

	useEffect(() => {
		const tg = getTelegramWebAppInstance();
		const showMain = activeTab === "teeth" && toothComplaints.length > 0;
		return syncTelegramMainButton(tg, {
			visible: showMain,
			text: `Перейти к записи (${toothComplaints.length})`,
			onClick: () => setActiveTab("booking"),
		});
	}, [activeTab, toothComplaints.length]);

	// Поделиться реферальной ссылкой (без хардкода имени бота)
	const handleShareReferral = useCallback(() => {
		triggerHaptic("medium");
		const referral = buildTelegramReferralLink({
			botUsername: telegramBotUsername,
			patientId: propPatientId,
			shareText: `Дарю сертификат 1 000 ₽ на лечение в клинике «${clinicName}»! Запись на приём:`,
		});
		if (!referral) {
			showToast("Telegram-бот клиники не настроен", "info");
			return;
		}
		if (window.Telegram?.WebApp?.openTelegramLink) {
			window.Telegram.WebApp.openTelegramLink(referral.shareUrl);
		} else {
			window.open(referral.shareUrl, "_blank");
		}
	}, [telegramBotUsername, propPatientId, clinicName, triggerHaptic]);

	const handleAddBookedAppointment = useCallback((newAppt: PatientAppointment) => {
		setAppointments((prev) => [newAppt, ...prev]);
		setAppointmentFilter("upcoming");
	}, []);

	const handleDownloadTaxCert = useCallback(async () => {
		triggerHaptic("medium");
		setTaxCopiedNotice(true);

		const patientCodeSuffix = formatShortEntityCode(propPatientId, 6);
		const cabinetData: PatientPersonalCabinetData = {
			patientId: propPatientId || "telegram-patient",
			fullName: payerFullName.trim(),
			phone: "",
			inn: payerInn.trim() || undefined,
			birthDate: undefined,
			cardNumber: patientCodeSuffix ? `TG-${patientCodeSuffix}` : "",
			curatingDoctor: appointments[0]?.doctorName?.trim() || "",
			loyaltyBonusBalance: bonusBalance,
			loyaltyTierRu: "Базовый",
			appointments: appointments.map((app) => ({
				id: app.id,
				dateIso: app.dateStr || `${taxYear}-01-01T00:00:00.000Z`,
				dateRu: app.dateStr,
				timeRu: app.timeStr,
				doctorId: "",
				doctorName: app.doctorName,
				doctorSpecialtyRu: app.doctorRole,
				roomNumber: app.cabinet || "",
				clinicName: clinicName || "Стоматологическая клиника",
				clinicAddressRu: "",
				titleRu: app.procedureTitle || "Стоматологический приём",
				status: app.isPast ? ("completed" as const) : ("scheduled" as const),
				priceRub: app.costRub,
				reminderSent: false,
			})),
			treatmentPlans: [],
			invoices: invoices || [],
			warranties: [],
			passport: payerPassport.trim() || undefined,
		};

		try {
			await downloadPatientTaxCertificate1151156(cabinetData, taxYear, sessionToken);
			setIsTaxCertGenerated(true);
		} catch (err: unknown) {
			clientLogger.error("Failed to download tax certificate:", err);
			showToast("Не удалось сформировать справку для налогового вычета", "error");
		} finally {
			if (taxNoticeTimerRef.current) {
				clearTimeout(taxNoticeTimerRef.current);
			}
			taxNoticeTimerRef.current = setTimeout(() => {
				taxNoticeTimerRef.current = null;
				setTaxCopiedNotice(false);
			}, 3000);
		}
	}, [
		triggerHaptic,
		propPatientId,
		payerFullName,
		payerInn,
		bonusBalance,
		appointments,
		taxYear,
		sessionToken,
		clinicName,
		invoices,
		payerPassport,
	]);

	return {
		isDemo,
		organizationId: propOrganizationId,
		patientId: propPatientId,
		activeTab,
		setActiveTab,
		activeFamilyMemberId,
		setActiveFamilyMemberId,
		familyMembers,
		bonusBalance,
		setBonusBalance,
		depositBalance,
		setDepositBalance,
		totalYearExpense,
		setTotalYearExpense,
		sessionToken,
		appointments,
		setAppointments,
		appointmentFilter,
		setAppointmentFilter,
		handleConfirmAppointment,
		handleAddBookedAppointment,
		imagingList,
		selectedScanId,
		setSelectedScanId,
		zoomLevel,
		setZoomLevel,
		isInverted,
		setIsInverted,
		isSharpened,
		setIsSharpened,
		showDoctorNotes,
		setShowDoctorNotes,
		isTaxSheetOpen,
		setIsTaxSheetOpen,
		taxYear,
		setTaxYear,
		payerType,
		setPayerType,
		payerInn,
		setPayerInn,
		payerFullName,
		setPayerFullName,
		payerPassport,
		setPayerPassport,
		serviceCode,
		setServiceCode,
		isTaxCertGenerated,
		setIsTaxCertGenerated,
		taxCopiedNotice,
		toothComplaints,
		handleSaveToothComplaint,
		handleRemoveToothComplaint,
		calculatedDeduction,
		clinicName,
		clinicInn,
		clinicKpp,
		clinicLicense,
		clinicPhone,
		clinicAddress,
		telegramBotUsername,
		certificateNumber: (() => {
			const shortId = formatShortEntityCode(propPatientId, 6);
			if (shortId) return `СПР-${taxYear}/${shortId}`;
			const innTail = payerInn.trim().slice(-4);
			return innTail ? `СПР-${taxYear}/${innTail}` : "";
		})(),
		issueDate: resolvedLocale.toLowerCase().startsWith("ru")
			? formatDateRu(new Date(), clinicTimezone)
			: new Intl.DateTimeFormat(resolvedLocale, { timeZone: clinicTimezone }).format(new Date()),
		clinicTimezone,
		sessionLoadError,
		retryLoadSession,
		invoices,
		setInvoices,
		triggerHaptic,
		handleShareReferral,
		handleDownloadTaxCert,
	};
}
