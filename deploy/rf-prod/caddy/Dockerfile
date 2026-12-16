# ==============================================================================
# DENTE RF-PROD — CADDY EDGE WITH RU DNS-01 MODULES (SELECTEL / TIMEWEB)
# ==============================================================================
# WHY A CUSTOM BUILD (S61/D6): the Caddyfile issues a wildcard certificate for
# *.lan.dentecrm.ru via ACME DNS-01 (deploy/rf-prod/Caddyfile:195-202). DNS-01
# for a wildcard REQUIRES a DNS provider module compiled into the Caddy binary:
# stock caddy:2.9-alpine does not contain dns.providers.selectel or
# dns.providers.timeweb, so the config fails to load and MINE-09 (stable HTTPS
# origin for offline outbox and getUserMedia mic on LAN tablets) is dead on
# arrival. Alternative considered: refactoring away from the wildcard to
# per-host HTTP-01 — rejected, because LAN tablet hosts behind the wildcard are
# not publicly reachable for HTTP-01, and the stable-origin requirement
# (offline outbox / getUserMedia) pins the wildcard design.
# Modules verified to exist in the caddy-dns org:
#   github.com/caddy-dns/selectel  (dns.providers.selectel, Selectel DNS v2 API)
#   github.com/caddy-dns/timeweb   (dns.providers.timeweb)
# ==============================================================================

ARG CADDY_VERSION=2.9
FROM caddy:${CADDY_VERSION}-builder AS builder

RUN xcaddy build \
	--with github.com/caddy-dns/selectel \
	--with github.com/caddy-dns/timeweb

ARG CADDY_VERSION=2.9
FROM caddy:${CADDY_VERSION}-alpine

COPY --from=builder /usr/bin/caddy /usr/bin/caddy
