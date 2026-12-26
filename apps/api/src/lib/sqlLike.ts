/**
 * Escapes PostgreSQL LIKE/ILIKE wildcard metacharacters (`\`, `%`, `_`)
 * so user-supplied search needles are matched literally.
 */
export function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
