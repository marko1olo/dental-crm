/**
 * keyboardTranslit.ts — Thin facade delegating to unified smartClinicSearch (F11-C SSOT).
 */

export {
	transliterateLatinToCyrillic,
	convertKeyboardMistype,
	normalizeCyrillicText,
} from "../../../lib/search/smartClinicSearch";
