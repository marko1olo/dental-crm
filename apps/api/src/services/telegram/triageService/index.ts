/**
 * triageService/index.ts
 *
 * Layer 5: Public Barrel export for Telegram Interactive Triage domain.
 * Preserves 100% backward compatibility for all 11 baseline exports.
 */

// Layer 0: Types & DTO contracts
export type {
	CariesPreset,
	CrownTypePreset,
	EnableHumanModeParams,
	HandleCallbackQueryParams,
	HandleCallbackQueryResult,
	HandlePhotoIntakeParams,
	HandlePhotoIntakeResult,
	ImplantSystemPreset,
	ResolvedCariesPreset,
	ResolvedCrownTypePreset,
	ResolvedImplantSystemPreset,
	ResolvedWhiteningPreset,
	TelegramInlineButton,
	TelegramInlineKeyboard,
	TreatmentCostOption,
	TriageLivePriceEntry,
	TriageLivePriceOverrides,
	TriageScreenResult,
	WhiteningPreset,
} from "./types.js";

// Layer 0: Presets
export {
	CARIES_PRESETS,
	CROWN_PRESETS,
	EMPTY_TRIAGE_PRICE_OVERRIDES,
	IMPLANT_PRESETS,
	TRIAGE_804N_CODE_MAP,
	WHITENING_PRESETS,
	findCariesPreset,
	findCrownPreset,
	findImplantPreset,
	findResolvedCrownPreset,
	findResolvedImplantPreset,
	findWhiteningPreset,
	loadTriageLivePriceOverrides,
	resolveCariesPresetsWithLivePrices,
	resolveCrownPresetsWithLivePrices,
	resolveImplantPresetsWithLivePrices,
	resolveWhiteningPresetsWithLivePrices,
} from "./presets.js";

// Layer 1: Keyboard Builders
export {
	buildAestheticColorKeyboard,
	buildAestheticKeyboard,
	buildAestheticOrthoKeyboard,
	buildAestheticVeneersKeyboard,
	buildBrokenToothKeyboard,
	buildBrokenToothPainKeyboard,
	buildBrokenToothPhotoHintKeyboard,
	buildBrokenToothSharpKeyboard,
	buildCalculatorRootKeyboard,
	buildCariesCalculatorKeyboard,
	buildCitoBookKeyboard,
	buildCrownCalculatorKeyboard,
	buildEmergencyKeyboard,
	buildGeneralLockSuccessKeyboard,
	buildGumsKeyboard,
	buildHumanTakeoverKeyboard,
	buildImplantCrownSelectionKeyboard,
	buildImplantLockSuccessKeyboard,
	buildImplantResultKeyboard,
	buildImplantSelectionKeyboard,
	buildKidsKeyboard,
	buildPhotoIntakeFailedKeyboard,
	buildPhotoIntakeSuccessKeyboard,
	buildRootTriageKeyboard,
	buildWhiteningCalculatorKeyboard,
} from "./triageKeyboardBuilder.js";

// Layer 2: Cost Calculator & Screen Presenters
export {
	PRICE_ON_REQUEST_LABEL,
	calculateImplantBudget,
	calculateResolvedImplantBudget,
	formatNullableRubles,
	formatRubles,
	getCariesOption,
	getCrownOption,
	getWhiteningOption,
	type ImplantBudgetResult,
	type ResolvedImplantBudgetResult,
} from "./triageCostCalculator.js";

export {
	presentAestheticScreen,
	presentBrokenToothPhotoHintScreen,
	presentBrokenToothScreen,
	presentCalculatorRootScreen,
	presentCariesCalculatorScreen,
	presentCitoBookScreen,
	presentCrownCalculatorScreen,
	presentEmergencyScreen,
	presentGeneralLockSuccessScreen,
	presentGumsScreen,
	presentHumanTakeoverScreen,
	presentImplantCrownSelectionScreen,
	presentImplantLockSuccessScreen,
	presentImplantResultScreen,
	presentImplantSystemSelectionScreen,
	presentKidsScreen,
	presentPhotoIntakeErrorScreen,
	presentPhotoIntakeSuccessScreen,
	presentRootTriageScreen,
	presentWhiteningCalculatorScreen,
} from "./triageScreenPresenter.js";

// Layer 3: Main Service Class
export { TelegramInteractiveTriageService } from "./triageServiceClass.js";
