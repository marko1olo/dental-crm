import { BUILT_IN_TEMPLATES } from "./builtinTemplates.js";
import type {
	InteractiveButton,
	RenderedTemplate,
	SupportedLocale,
	TemplateDefinition,
} from "./types.js";
import { interpolateVariables } from "./variableResolver.js";

function parseInteractiveButtons(raw: unknown): InteractiveButton[] {
	if (!Array.isArray(raw)) return [];
	const out: InteractiveButton[] = [];
	for (const item of raw) {
		if (
			typeof item === "object" &&
			item !== null &&
			"id" in item &&
			typeof item.id === "string" &&
			"title" in item &&
			typeof item.title === "string"
		) {
			const payload =
				"payload" in item && typeof item.payload === "string" ? item.payload : undefined;
			out.push({
				id: item.id,
				title: item.title,
				...(payload !== undefined ? { payload } : {}),
			});
		}
	}
	return out;
}

export class TemplateEngine {
	private readonly customTemplates: Map<string, TemplateDefinition> = new Map();

	/**
	 * Register a custom template into the engine.
	 */
	public registerTemplate(template: TemplateDefinition): void {
		this.customTemplates.set(template.templateKey, template);
	}

	/**
	 * Renders a template by key, locale, and context variables.
	 */
	public render(
		templateKey: string,
		locale: SupportedLocale | string = "ru",
		context: Record<string, unknown> = {},
	): RenderedTemplate {
		const def =
			this.customTemplates.get(templateKey) || BUILT_IN_TEMPLATES[templateKey];

		if (!def) {
			// Fallback generic template
			const bodyText = context.bodyText
				? String(context.bodyText)
				: `Уведомление: ${templateKey}`;
			return {
				templateKey,
				locale,
				subject:
					typeof context.subject === "string" && context.subject
						? context.subject
						: "Уведомление клиники",
				bodyText: interpolateVariables(bodyText, context),
				buttons: parseInteractiveButtons(context.buttons),
			};
		}

		// Resolve locale with fallback to 'ru' then first available
		const localeData =
			def.locales[locale] || def.locales.ru || Object.values(def.locales)[0];

		if (!localeData) {
			throw new Error(
				`No locale definition available for template '${templateKey}'`,
			);
		}

		const renderedSubject = interpolateVariables(localeData.subject, context);
		const renderedBody = interpolateVariables(localeData.bodyText, context);
		const renderedHtml = localeData.bodyHtml
			? interpolateVariables(localeData.bodyHtml, context)
			: undefined;

		const result: RenderedTemplate = {
			templateKey,
			locale,
			subject: renderedSubject,
			bodyText: renderedBody,
		};
		if (renderedHtml !== undefined) {
			result.bodyHtml = renderedHtml;
		}
		if (localeData.buttons) {
			result.buttons = [...localeData.buttons];
		}
		return result;
	}
}

export const templateEngine = new TemplateEngine();
