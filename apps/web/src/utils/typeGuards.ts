export function isRecordKey<T extends string>(
	value: unknown,
	record: Record<T, unknown>,
): value is T {
	return typeof value === "string" && Object.hasOwn(record, value);
}

export function isOptionValue<T extends string>(
	value: unknown,
	options: readonly { value: T }[],
): value is T {
	return (
		typeof value === "string" &&
		options.some((option) => option.value === value)
	);
}

export function isStringUnionValue<T extends string>(
	value: unknown,
	allowedValues: readonly T[],
): value is T {
	return (
		typeof value === "string" &&
		allowedValues.some((allowedValue) => allowedValue === value)
	);
}

export function isBooleanPreference(value: unknown): value is boolean {
	return typeof value === "boolean";
}

export function isBoundedPreferenceString(value: unknown): value is string {
	return typeof value === "string" && value.length <= 500;
}

export function isNullableString(value: unknown): value is string | null {
	return value === null || typeof value === "string";
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readOptionalStringProp(
	value: unknown,
	key: string,
): string | undefined {
	if (!isPlainRecord(value)) return undefined;
	const field = value[key];
	return typeof field === "string" ? field : undefined;
}

export function parseJsonRecord(raw: string): Record<string, unknown> | null {
	const parsed: unknown = JSON.parse(raw);
	return isPlainRecord(parsed) ? parsed : null;
}

export function parseJsonUnknown(raw: string): unknown {
	return JSON.parse(raw);
}
