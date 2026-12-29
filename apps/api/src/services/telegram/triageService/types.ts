/**
 * types.ts
 *
 * Layer 0: Data Transfer Objects, inline button/keyboard contracts,
 * and preset definitions for Telegram triage engine.
 */

export type TelegramInlineButton = {
	text: string;
	callback_data?: string;
	url?: string;
};

export type TelegramInlineKeyboard = {
	inline_keyboard: TelegramInlineButton[][];
};

export type TriageScreenResult = {
	text: string;
	replyMarkup: TelegramInlineKeyboard;
};

export type TreatmentCostOption = {
	id: string;
	label: string;
	priceRub: number;
	description?: string;
};

export type ImplantSystemPreset = {
	code: string;
	brand: string;
	country?: string | undefined;
	/** @deprecated Static fallback removed from live bot runtime; nullable in live overrides. */
	priceRub: number;
	warrantyYears: number | string;
};

export type ResolvedImplantSystemPreset = Omit<ImplantSystemPreset, "priceRub"> & {
	priceRub: number | null;
	matchedServiceTitle?: string | undefined;
};

export type CrownTypePreset = {
	code: string;
	name: string;
	priceRub: number;
	aestheticRating: number; // 1-5
};

export type ResolvedCrownTypePreset = Omit<CrownTypePreset, "priceRub"> & {
	priceRub: number | null;
	matchedServiceTitle?: string | undefined;
};

export type CariesPreset = {
	code: string;
	label: string;
	priceRub: number;
};

export type ResolvedCariesPreset = Omit<CariesPreset, "priceRub"> & {
	priceRub: number | null;
	matchedServiceTitle?: string | undefined;
};

export type WhiteningPreset = {
	code: string;
	label: string;
	priceRub: number;
};

export type ResolvedWhiteningPreset = Omit<WhiteningPreset, "priceRub"> & {
	priceRub: number | null;
	matchedServiceTitle?: string | undefined;
};

export type TriageLivePriceEntry = {
	priceKopecks: number;
	title?: string | undefined;
	order804nCode?: string | undefined;
};

export type TriageLivePriceOverrides = {
	implants?: Partial<Record<string, TriageLivePriceEntry>> | undefined;
	crowns?: Partial<Record<string, TriageLivePriceEntry>> | undefined;
	caries?: Partial<Record<string, TriageLivePriceEntry>> | undefined;
	whitening?: Partial<Record<string, TriageLivePriceEntry>> | undefined;
};

export type EnableHumanModeParams = {
	chatFingerprint: string;
	organizationId: string;
	clinicId?: string | null;
	botConfigId?: string | null;
	chatId?: string | null;
	reason?: string;
};

export type HandlePhotoIntakeParams = {
	botToken: string;
	organizationId: string;
	clinicId?: string | null;
	clinicName?: string | null | undefined;
	botConfigId?: string | null;
	chatId: string;
	fileId: string;
	caption?: string | null;
	updateId: number;
	storageDir?: string;
};

export type HandlePhotoIntakeResult = {
	ok: boolean;
	savedPath?: string | undefined;
	responseScreen: TriageScreenResult;
};

export type HandleCallbackQueryParams = {
	callbackData: string;
	callbackQueryId: string | null;
	chatFingerprint: string;
	chatId: string;
	messageId: number | null;
	botToken: string;
	organizationId: string;
	clinicId?: string | null;
	clinicName?: string | null | undefined;
	botConfigId?: string | null;
	/** Optional preloaded live PG18 price overrides (used in tests / callers with ready snapshot). */
	priceOverrides?: TriageLivePriceOverrides | undefined;
	/** Disable automatic PG18 lookup (default: false — live bot always loads PG18 pricelist). */
	skipLivePriceLookup?: boolean | undefined;
};

export type HandleCallbackQueryResult = {
	handled: boolean;
	screen?: TriageScreenResult;
};
