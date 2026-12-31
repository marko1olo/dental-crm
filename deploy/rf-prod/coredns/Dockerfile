# Packages official CoreDNS 1.12.0 binary with Alpine bind-tools (dig) and wget
# so Docker healthchecks verify both /ready (:8181) and real authoritative DNS SOA responses.
FROM coredns/coredns:1.12.0 AS coredns-bin

FROM alpine:3.21
RUN apk add --no-cache ca-certificates bind-tools
COPY --from=coredns-bin /coredns /coredns
EXPOSE 53/udp 53/tcp 8080 8181
ENTRYPOINT ["/coredns"]
CMD ["-conf", "/etc/coredns/Corefile"]
