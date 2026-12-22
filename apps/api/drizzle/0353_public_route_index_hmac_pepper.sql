-- Wave W71 (D-07, DDL 0353): Peppered RFC-2104 HMAC-SHA256 for public_route_index.
-- Pure PostgreSQL 18 SQL implementation over built-in sha256(bytea) (zero pgcrypto dependency on Windows).
-- Backward-compatible dual-lookup & dual-delete for legacy unsalted SHA-256 rows.

CREATE OR REPLACE FUNCTION public.dente_hmac_sha256(p_key bytea, p_msg bytea)
RETURNS bytea
LANGUAGE plpgsql
IMMUTABLE
STRICT
AS $function$
DECLARE
	v_k bytea;
	v_k_len integer;
	v_ipad bytea := decode(repeat('36', 64), 'hex');
	v_opad bytea := decode(repeat('5c', 64), 'hex');
	v_i integer;
	v_b integer;
BEGIN
	IF octet_length(p_key) > 64 THEN
		v_k := sha256(p_key);
	ELSE
		v_k := p_key;
	END IF;

	v_k_len := octet_length(v_k);
	IF v_k_len < 64 THEN
		v_k := v_k || decode(repeat('00', 64 - v_k_len), 'hex');
	END IF;

	FOR v_i IN 0..63 LOOP
		v_b := get_byte(v_k, v_i);
		v_ipad := set_byte(v_ipad, v_i, v_b # 54);
		v_opad := set_byte(v_opad, v_i, v_b # 92);
	END LOOP;

	RETURN sha256(v_opad || sha256(v_ipad || p_msg));
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_public_route_legacy_hash(p_kind text, p_token text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
AS $function$
	SELECT encode(sha256(convert_to(p_kind || ':' || btrim(p_token), 'UTF8')), 'hex');
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_public_route_hash(p_kind text, p_token text)
RETURNS text
LANGUAGE plpgsql
STABLE
STRICT
AS $function$
DECLARE
	v_pepper text := NULLIF(current_setting('app.public_route_pepper', true), '');
	v_msg bytea := convert_to(p_kind || ':' || btrim(p_token), 'UTF8');
	v_key bytea;
BEGIN
	IF v_pepper IS NOT NULL THEN
		IF left(v_pepper, 4) = 'hex:' THEN
			v_key := decode(substring(v_pepper FROM 5), 'hex');
		ELSE
			v_key := convert_to(v_pepper, 'UTF8');
		END IF;
		RETURN 'hmac_v1:' || encode(public.dente_hmac_sha256(v_key, v_msg), 'hex');
	END IF;
	RETURN encode(sha256(v_msg), 'hex');
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_remove_public_route_index_by_hash(
	p_hash text,
	p_organization_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
	v_row record;
	v_remaining jsonb;
	v_remaining_count int;
BEGIN
	IF p_hash IS NULL OR p_hash = '' OR p_organization_id IS NULL THEN
		RETURN;
	END IF;

	SELECT organization_id, metadata_json INTO v_row
	FROM public.public_route_index
	WHERE token_hash = p_hash;
	IF NOT FOUND THEN
		RETURN;
	END IF;

	IF v_row.metadata_json ? 'candidateOrgIds' THEN
		SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
		INTO v_remaining
		FROM jsonb_array_elements_text(v_row.metadata_json->'candidateOrgIds') AS elem
		WHERE elem <> p_organization_id::text;

		v_remaining_count := jsonb_array_length(v_remaining);
		IF v_remaining_count = 0 THEN
			DELETE FROM public.public_route_index WHERE token_hash = p_hash;
		ELSIF v_remaining_count = 1 THEN
			UPDATE public.public_route_index
			SET
				organization_id = (v_remaining->>0)::uuid,
				metadata_json = (metadata_json - 'ambiguous' - 'candidateOrgIds')
			WHERE token_hash = p_hash;
		ELSE
			UPDATE public.public_route_index
			SET
				organization_id = (v_remaining->>0)::uuid,
				metadata_json = jsonb_set(metadata_json, '{candidateOrgIds}', v_remaining)
			WHERE token_hash = p_hash;
		END IF;
	ELSIF v_row.organization_id = p_organization_id THEN
		DELETE FROM public.public_route_index
		WHERE token_hash = p_hash AND organization_id = p_organization_id;
	END IF;
END;
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dente_remove_public_route_index(
	p_kind text,
	p_raw_token text,
	p_organization_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
	v_clean text := btrim(coalesce(p_raw_token, ''));
	v_hash text;
	v_legacy_hash text;
BEGIN
	IF v_clean = '' OR p_organization_id IS NULL THEN
		RETURN;
	END IF;
	v_hash := public.dente_public_route_hash(p_kind, v_clean);
	v_legacy_hash := public.dente_public_route_legacy_hash(p_kind, v_clean);

	PERFORM public.dente_remove_public_route_index_by_hash(v_hash, p_organization_id);
	IF v_legacy_hash IS DISTINCT FROM v_hash THEN
		PERFORM public.dente_remove_public_route_index_by_hash(v_legacy_hash, p_organization_id);
	END IF;
END;
$function$;
