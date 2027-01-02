import { resolveValidIanaTimeZone } from "@dental/shared";
import { z } from "zod";

// --- Abuse protection constants & defaults ---
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 30;

export const DEFAULT_TIMEZONE = resolveValidIanaTimeZone(undefined);
export const DEFAULT_OPEN_MINUTE = 9 * 60;
export const DEFAULT_CLOSE_MINUTE = 18 * 60;
export const DEFAULT_SLOT_MINUTES = 30;

export const CLINIC_LINK_DEAD_MESSAGE =
	"Клиника по этой ссылке не найдена: ссылка на онлайн-запись устарела или скопирована не полностью. Откройте запись заново с сайта клиники или позвоните в клинику, чтобы записаться.";

export const weekdayKeys = [
	"sunday",
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
] as const;

export interface DaySchedule {
	isWorking: boolean;
	openMinute: number;
	closeMinute: number;
}

export interface DoctorScheduleWindow {
	isWorking: boolean;
	startMinute: number;
	endMinute: number;
}

export interface PublicSlotDto {
	time: string;
	startsAt: string;
	endsAt: string;
	availableDoctorIds: string[];
}

export const dateSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Формат даты: YYYY-MM-DD");

export const organizationIdSchema = z.string().uuid("Некорректный ID клиники");
export const optionalDoctorIdSchema = z.string().uuid("Некорректный ID врача").optional();

export const russianPhoneRegex =
	/^(?:\+7|8|7)?[\s\-]?(?:\(?\d{3}\)?[\s\-]?)?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}$|^\+[1-9]\d{7,14}$/;

export const bookingRequestSchema = z
	.object({
		organizationId: z.string().uuid("Некорректный ID клиники").optional(),
		doctorId: z.string().uuid("Некорректный идентификатор врача"),
		startsAt: z.string().datetime({ offset: true }),
		endsAt: z.string().datetime({ offset: true }),
		patientName: z
			.string()
			.trim()
			.min(2, "Имя пациента должно содержать от 2 символов")
			.max(120),
		patientPhone: z
			.string()
			.trim()
			.regex(
				russianPhoneRegex,
				"Проверьте номер телефона: нужны от 8 до 15 цифр в международном формате, начиная с «+» и кода страны.",
			),
		comment: z.string().trim().max(500).optional(),
		verificationCode: z
			.string()
			.trim()
			.min(4, "Код подтверждения должен быть от 4 до 8 символов")
			.max(8)
			.optional(),
		bookingOtpProofToken: z
			.string()
			.trim()
			.min(20, "Некорректный токен подтверждения телефона")
			.max(1024)
			.optional(),
		telegramInitData: z.string().trim().optional(),
		status: z.string().trim().max(40).optional(),
		source: z.string().trim().max(100).optional(),
		utm_source: z.string().trim().max(100).optional(),
		utmSource: z.string().trim().max(100).optional(),
		utm_campaign: z.string().trim().max(100).optional(),
		utm_medium: z.string().trim().max(100).optional(),
		utm_content: z.string().trim().max(100).optional(),
		utm_term: z.string().trim().max(100).optional(),
		referrer: z.string().trim().max(500).optional(),
		idempotencyKey: z.string().trim().max(100).optional(),
		hasAgreedToPrivacy: z.boolean().optional(),
		serviceCategory: z.string().trim().max(80).optional(),
		website: z.string().max(200).optional(),
	})
	.strict();

export const publicWaitlistSchema = z
	.object({
		organizationId: z.string().uuid("Некорректный ID клиники").optional(),
		patientId: z.string().uuid("Некорректный ID пациента").optional(),
		patientName: z
			.string()
			.trim()
			.min(1, "Имя и телефон пациента обязательны для добавления в лист ожидания.")
			.max(120),
		patientPhone: z
			.string()
			.trim()
			.min(1, "Имя и телефон пациента обязательны для добавления в лист ожидания.")
			.max(30),
		doctorId: z.string().uuid("Некорректный идентификатор врача").optional(),
		preferredDoctorId: z
			.string()
			.uuid("Некорректный идентификатор врача")
			.optional(),
		date: z.string().trim().max(40).optional(),
		comment: z.string().trim().max(1000).optional(),
		notes: z.string().trim().max(1000).optional(),
		hasAgreedToPrivacy: z.boolean().optional(),
		idempotencyKey: z.string().trim().max(100).optional(),
		website: z.string().max(200).optional(),
	})
	.strict();

export const publicBookingFieldLabels: Record<string, string> = {
	doctorId: "врач",
	startsAt: "начало приёма",
	endsAt: "окончание приёма",
	patientName: "имя пациента",
	patientPhone: "телефон",
	comment: "комментарий",
	verificationCode: "код подтверждения",
};

export const sendOtpSchema = z
	.object({
		phone: z.string().trim().min(7).max(25),
		method: z.enum(["sms", "flash_call"]).default("sms"),
		organizationId: z.string().uuid().optional(),
	})
	.strict();

export const verifyOtpSchema = z
	.object({
		phone: z.string().trim().min(7).max(25),
		code: z.string().trim().min(4).max(8),
		organizationId: z.string().uuid().optional(),
	})
	.strict();

export const slotsQuerySchema = z
	.object({
		date: dateSchema,
		doctorId: optionalDoctorIdSchema,
		organizationId: organizationIdSchema.optional(),
		serviceCategory: z.string().trim().max(80).optional(),
	})
	.strict();

export const nextOpenDateQuerySchema = z
	.object({
		organizationId: organizationIdSchema,
		fromDate: dateSchema.optional(),
		doctorId: optionalDoctorIdSchema,
		serviceCategory: z.string().trim().max(80).optional(),
	})
	.strict();

export const slotsParamSchema = z
	.object({
		organizationId: organizationIdSchema,
		doctorId: optionalDoctorIdSchema,
	})
	.strict();

export const defaultClinicQuerySchema = z
	.object({
		organizationId: organizationIdSchema.optional(),
		allowDefault: z.enum(["1", "true", "0", "false"]).optional(),
	})
	.strict();

export const doctorSlotParamsSchema = z
	.object({
		organizationId: organizationIdSchema,
		doctorId: z.string().uuid("Некорректный идентификатор врача"),
	})
	.strict();
