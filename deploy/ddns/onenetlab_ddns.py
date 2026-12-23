#!/usr/bin/env python3
"""Synchronize the existing onenetlab.com A record only, preserving Cloudflare options."""

import ipaddress
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

DOMAIN = "onenetlab.com"
SOURCES = (
    "https://api4.ipify.org",
    "https://checkip.amazonaws.com",
    "https://ipv4.icanhazip.com",
)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


# The DDNS host must observe its own egress address. Never forward credentials on redirect.
https = build_opener(ProxyHandler({}), NoRedirect())


def public_ipv4():
    seen = set()
    for source in SOURCES:
        try:
            with https.open(source, timeout=7) as response:
                address = ipaddress.IPv4Address(response.read(64).decode("ascii").strip())
        except (OSError, ValueError):
            continue
        if not address.is_global or address.is_multicast or address.is_reserved:
            continue
        if address in seen:
            return str(address)
        seen.add(address)
    raise RuntimeError("Two independent sources did not confirm a public IPv4. DNS unchanged.")


def cloudflare(ip=None):
    zone, record = os.environ["CF_ZONE_ID"], os.environ["CF_RECORD_ID"]
    if not all(re.fullmatch("[0-9a-f]{32}", v) for v in (zone, record)):
        raise RuntimeError("Invalid Cloudflare record identifiers.")
    token = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "token").read_text().strip()
    request = Request(
        f"https://api.cloudflare.com/client/v4/zones/{zone}/dns_records/{record}",
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method="PATCH" if ip else "GET",
        data=json.dumps({"content": ip}).encode() if ip else None,
    )
    with https.open(request, timeout=12) as response:
        data = json.load(response)
    entry = data.get("result") or {}
    if not data.get("success") or entry.get("id") != record or entry.get("type") != "A" or entry.get("name") != DOMAIN:
        raise RuntimeError("Cloudflare did not return the expected onenetlab.com A record.")
    return entry["content"]


def sync():
    current = public_ipv4()
    if cloudflare() == current:
        return "A record already in sync."
    if cloudflare(current) != current or cloudflare() != current:
        raise RuntimeError("Could not confirm the updated A record.")
    return "A record updated and verified."


if __name__ == "__main__":
    try:
        print(DOMAIN, sync())
    except Exception as error:
        # No response bodies, request headers, tokens or tracebacks in the journal.
        message = f"HTTP {error.code}" if isinstance(error, HTTPError) else type(error).__name__
        if isinstance(error, RuntimeError):
            message = str(error)
        print(DOMAIN, "DDNS failed:", message, file=sys.stderr)
        sys.exit(1)
