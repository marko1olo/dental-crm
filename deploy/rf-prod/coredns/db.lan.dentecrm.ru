; ==============================================================================
; DENTE RF-PROD — ZONE FILE: lan.dentecrm.ru (Plex-Direct clinic LAN nodes)
; ==============================================================================
; S77/D4: operator-managed A-records for clinic LAN nodes (MINE-09).
;
; The wildcard below is a DOCUMENTATION PLACEHOLDER (RFC 5737 TEST-NET-1) so a
; default install fails VISIBLY (tablets get 192.0.2.53 and cannot connect)
; instead of silently resolving to a wrong real host. REPLACE IT with the real
; clinic LAN node address(es) before enabling Plex-Direct LAN TLS:
;
;     node-01    IN  A  192.168.1.100      ; clinic LAN Electron node / NAS
;     node-02    IN  A  192.168.1.101
;
; After editing: docker compose -f docker-compose.control-plane.yml restart coredns-lan
; A malformed zone file makes CoreDNS exit at startup (fail closed).
; ==============================================================================

$ORIGIN lan.dentecrm.ru.
$TTL 300
@	IN	SOA	ns.lan.dentecrm.ru. ops.dentecrm.ru. (
			2026121601	; serial YYYYMMDDNN
			3600		; refresh
			900		; retry
			86400		; expire
			300 )		; negative cache TTL
@	IN	NS	ns.lan.dentecrm.ru.
ns	IN	A	192.0.2.53

; >>> REPLACE the placeholder wildcard with real clinic LAN node records <<<
*	IN	A	192.0.2.53
