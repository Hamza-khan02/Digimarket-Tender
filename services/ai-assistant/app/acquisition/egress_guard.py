"""Egress guard: server-side request forgery (SSRF) protection for attachment downloads.

Attachment URLs come from scraped pages, i.e. from untrusted input. The engine's
downloader follows them (and their redirects) without checking where they point.
The guard resolves every host - including each hop of a redirect chain, because it
runs as an httpx *request* hook - and refuses private, loopback, link-local
(cloud metadata such as 169.254.169.254), multicast and reserved addresses.

``EgressBlocked`` subclasses ``ValueError`` on purpose: the engine's ``Fetcher`` treats
``ValueError`` as a permanent failure, so a blocked URL fails at once instead of being
retried with back-off.
"""
from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable, Iterable
from urllib.parse import urlsplit

_EXTRA_BLOCKED = [ipaddress.ip_network("100.64.0.0/10"),   # carrier-grade NAT
                  ipaddress.ip_network("0.0.0.0/8"),
                  ipaddress.ip_network("192.0.0.0/24"),
                  ipaddress.ip_network("198.18.0.0/15")]   # benchmarking

Resolver = Callable[[str], Iterable[str]]


class EgressBlocked(ValueError):
    pass


def _default_resolver(host: str) -> list[str]:
    infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    return sorted({info[4][0] for info in infos})


def is_forbidden(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
            or ip.is_reserved or ip.is_unspecified):
        return True
    return any(ip in net for net in _EXTRA_BLOCKED if net.version == ip.version)


class EgressGuard:
    def __init__(self, allow_private: bool = False, resolver: Resolver | None = None) -> None:
        self.allow_private = allow_private
        self.resolver = resolver or _default_resolver

    def check(self, url: str) -> None:
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https"):
            raise EgressBlocked(f"egress blocked: scheme {parts.scheme or '(none)'} is not allowed")
        host = parts.hostname
        if not host:
            raise EgressBlocked("egress blocked: URL has no host")
        if self.allow_private:
            return
        try:
            addresses = [str(ipaddress.ip_address(host))]
        except ValueError:
            if host.lower() in ("localhost", "localhost.localdomain") or host.lower().endswith(".localhost"):
                raise EgressBlocked(f"egress blocked: {host} is a loopback name") from None
            try:
                addresses = list(self.resolver(host))
            except OSError:
                return          # unresolvable: let the HTTP client fail (and retry) normally
        for address in addresses:
            if is_forbidden(address):
                raise EgressBlocked(f"egress blocked: {host} resolves to non-public address {address}")

    def httpx_hook(self, request) -> None:          # httpx request event hook
        self.check(str(request.url))
