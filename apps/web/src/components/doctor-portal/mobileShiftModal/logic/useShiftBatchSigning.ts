import { useState, useEffect, useMemo, useCallback } from "react";
import {
	initiateBatchEmrSigning,
	verifyAndSignBatchEmr,
	type DoctorShiftAppointment,
	type EmrBatchSigningSession,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { persistBatchSigningToApi } from "../shiftApiUtils";

export interface UseShiftBatchSigningParams {
	initialDoctorId: string;
	initialDoctorName: string;
	initialDoctorPhone?: string | undefined;
	initialDoctorSnils?: string | undefined;
	initialShiftDateIso: string;
	appointments: readonly DoctorShiftAppointment[];
	setAppointments: React.Dispatch<React.SetStateAction<readonly DoctorShiftAppointment[]>>;
	doctorAppointments: readonly DoctorShiftAppointment[];
	onAppointmentUpdate?: ((appointments: readonly DoctorShiftAppointment[]) => void) | undefined;
}

export interface UseShiftBatchSigningReturn {
	signingSession: EmrBatchSigningSession | null;
	setSigningSession: (session: EmrBatchSigningSession | null) => void;
	enteredSmsCode: string;
	setEnteredSmsCode: (code: string) => void;
	smsCountdown: number;
	isSubmittingCode: boolean;
	unsignedAppointmentIds: readonly string[];
	handleInitiateBatchSigning: () => void;
	handleInitiateSingleSmsSigning: (appointmentId: string) => void;
	handleConfirmSmsSigning: () => Promise<void>;
	handleSessionPepSigning: (targetIds: readonly string[]) => Promise<void>;
}

/**
 * Dedicated batch EMR signing hook with SMS and session PEP fallback.
 */
export function useShiftBatchSigning({
	initialDoctorId,
	initialDoctorName,
	initialDoctorPhone = "",
	initialDoctorSnils,
	initialShiftDateIso,
	appointments,
	setAppointments,
	doctorAppointments,
	onAppointmentUpdate,
}: UseShiftBatchSigningParams): UseShiftBatchSigningReturn {
	const [signingSession, setSigningSession] = useState<EmrBatchSigningSession | null>(null);
	const [enteredSmsCode, setEnteredSmsCode] = useState<string>("");
	const [smsCountdown, setSmsCountdown] = useState<number>(300);
	const [isSubmittingCode, setIsSubmittingCode] = useState<boolean>(false);

	const unsignedAppointmentIds = useMemo(() => {
		return doctorAppointments
			.filter(
				(apt) =>
					(apt.status === "completed" || apt.emrCard043uStatus === "pending_signature") &&
					apt.emrCard043uStatus !== "signed",
			)
			.map((apt) => apt.id);
	}, [doctorAppointments]);

	useEffect(() => {
		if (!signingSession) return;
		const timer = setInterval(() => {
			setSmsCountdown((prev) => Math.max(0, prev - 1));
		}, 1000);
		return () => clearInterval(timer);
	}, [signingSession]);

	const handleInitiateBatchSigning = useCallback(() => {
		if (unsignedAppointmentIds.length === 0) {
			showToast("Все медицинские карты уже подписаны", "success");
			return;
		}

		const session = initiateBatchEmrSigning({
			doctorId: initialDoctorId,
			doctorName: initialDoctorName,
			doctorPhone: initialDoctorPhone,
			appointmentIds: unsignedAppointmentIds,
			...(initialShiftDateIso ? { shiftDateIso: initialShiftDateIso } : {}),
		});

		setSigningSession(session);
		setEnteredSmsCode("");
		setSmsCountdown(300);
	}, [
		unsignedAppointmentIds,
		initialDoctorId,
		initialDoctorName,
		initialDoctorPhone,
		initialShiftDateIso,
	]);

	const handleInitiateSingleSmsSigning = useCallback(
		(appointmentId: string) => {
			const session = initiateBatchEmrSigning({
				doctorId: initialDoctorId,
				doctorName: initialDoctorName,
				doctorPhone: initialDoctorPhone,
				appointmentIds: [appointmentId],
				...(initialShiftDateIso ? { shiftDateIso: initialShiftDateIso } : {}),
			});
			setSigningSession(session);
			setEnteredSmsCode("");
			setSmsCountdown(300);
		},
		[initialDoctorId, initialDoctorName, initialDoctorPhone, initialShiftDateIso],
	);

	const syncSigningToServer = useCallback(
		async (
			protocolHash: string,
			signedAtIso: string,
			signedAppointmentIds: readonly string[],
			updatedAppointments: readonly DoctorShiftAppointment[],
		): Promise<boolean> => {
			if (isDemoShowcaseMode()) {
				return true;
			}
			try {
				await persistBatchSigningToApi(
					initialDoctorId,
					initialDoctorName,
					initialShiftDateIso,
					protocolHash,
					signedAtIso,
					signedAppointmentIds,
					updatedAppointments,
				);
				return true;
			} catch (err: unknown) {
				clientLogger.warn("[DoctorMobileShiftModal] Failed to persist batch signing", err);
				const msg =
					err instanceof Error
						? err.message
						: "Подпись не сохранена на сервере. Проверьте связь и повторите.";
				showToast(msg, "error");
				return false;
			}
		},
		[initialDoctorId, initialDoctorName, initialShiftDateIso],
	);

	const handleConfirmSmsSigning = useCallback(async () => {
		if (!signingSession) return;
		if (enteredSmsCode.length < 6) {
			showToast(
				"Введите 6-значный СМС-код подтверждения или используйте сессионную подпись",
				"warning",
			);
			return;
		}

		setIsSubmittingCode(true);
		const result = verifyAndSignBatchEmr({
			session: signingSession,
			enteredCode: enteredSmsCode,
			appointments,
			doctorName: initialDoctorName,
			...(initialDoctorSnils ? { doctorSnils: initialDoctorSnils } : {}),
		});

		if (!result.success) {
			setIsSubmittingCode(false);
			showToast(result.messageRu, "error");
			return;
		}

		const synced = await syncSigningToServer(
			result.protocolHash,
			result.signedAtIso,
			result.signedAppointmentIds,
			result.updatedAppointments,
		);
		setIsSubmittingCode(false);
		if (!synced) return;

		setAppointments(result.updatedAppointments);
		onAppointmentUpdate?.(result.updatedAppointments);
		setSigningSession(null);
		showToast(result.messageRu, "success");
	}, [
		signingSession,
		enteredSmsCode,
		appointments,
		initialDoctorName,
		initialDoctorSnils,
		syncSigningToServer,
		onAppointmentUpdate,
		setAppointments,
	]);

	const handleSessionPepSigning = useCallback(
		async (targetIds: readonly string[]) => {
			if (targetIds.length === 0) {
				showToast("Все медицинские карты уже подписаны", "success");
				return;
			}

			setIsSubmittingCode(true);
			const session = initiateBatchEmrSigning({
				doctorId: initialDoctorId,
				doctorName: initialDoctorName,
				doctorPhone: initialDoctorPhone,
				appointmentIds: [...targetIds],
				...(initialShiftDateIso ? { shiftDateIso: initialShiftDateIso } : {}),
			});

			const result = verifyAndSignBatchEmr({
				session,
				enteredCode: "SESSION_AUTH",
				appointments,
				doctorName: initialDoctorName,
				...(initialDoctorSnils ? { doctorSnils: initialDoctorSnils } : {}),
				isSessionAuthorized: true,
			});

			if (!result.success) {
				setIsSubmittingCode(false);
				showToast(result.messageRu, "error");
				return;
			}

			const synced = await syncSigningToServer(
				result.protocolHash,
				result.signedAtIso,
				result.signedAppointmentIds,
				result.updatedAppointments,
			);
			setIsSubmittingCode(false);
			if (!synced) return;

			setAppointments(result.updatedAppointments);
			onAppointmentUpdate?.(result.updatedAppointments);
			setSigningSession(null);
			showToast(result.messageRu, "success");
		},
		[
			initialDoctorId,
			initialDoctorName,
			initialDoctorPhone,
			initialDoctorSnils,
			initialShiftDateIso,
			appointments,
			syncSigningToServer,
			onAppointmentUpdate,
			setAppointments,
		],
	);

	return {
		signingSession,
		setSigningSession,
		enteredSmsCode,
		setEnteredSmsCode,
		smsCountdown,
		isSubmittingCode,
		unsignedAppointmentIds,
		handleInitiateBatchSigning,
		handleInitiateSingleSmsSigning,
		handleConfirmSmsSigning,
		handleSessionPepSigning,
	};
}
