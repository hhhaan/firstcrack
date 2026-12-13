"""Unit tests for LAN TCP scanner (Phase 1)."""

from __future__ import annotations

import asyncio
import ipaddress
import socket

import pytest

import scanner

from scanner import (
    MAX_NETWORKS,
    PROTOCOL_PORTS,
    candidate_hosts,
    scan_port,
    scan_protocol,
)


def test_protocol_ports_known():
    assert PROTOCOL_PORTS["s7"] == 102
    assert PROTOCOL_PORTS["modbus_tcp"] == 502
    assert PROTOCOL_PORTS["kaleido"] == 80
    assert PROTOCOL_PORTS["probat_ws"] == 80


def test_candidate_hosts_skips_large_net():
    big = ipaddress.IPv4Network("10.0.0.0/16")
    assert candidate_hosts([big]) == []


def test_candidate_hosts_enumerates_24():
    net = ipaddress.IPv4Network("192.168.50.0/24")
    hosts = candidate_hosts([net])
    assert "192.168.50.1" in hosts
    assert "192.168.50.254" in hosts
    assert "192.168.50.0" not in hosts
    assert "192.168.50.255" not in hosts


def test_candidate_hosts_covers_every_local_24():
    # Wi-Fi plus a direct Ethernet link to the roaster: both subnets are scanned in full.
    wifi = ipaddress.IPv4Network("192.168.0.0/24")
    direct = ipaddress.IPv4Network("10.0.0.0/24")
    hosts = candidate_hosts([wifi, direct])
    assert len(hosts) == 2 * 254
    assert "192.168.0.254" in hosts
    assert "10.0.0.1" in hosts
    assert "10.0.0.254" in hosts


def test_candidate_hosts_bounds_network_count():
    nets = [ipaddress.IPv4Network(f"10.0.{i}.0/24") for i in range(MAX_NETWORKS + 2)]
    hosts = candidate_hosts(nets)
    assert len(hosts) == MAX_NETWORKS * 254
    assert f"10.0.{MAX_NETWORKS - 1}.254" in hosts
    assert f"10.0.{MAX_NETWORKS}.1" not in hosts


def test_local_networks_put_primary_outbound_first(monkeypatch):
    class _Udp:
        def __init__(self, *_a):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def connect(self, _addr):
            pass

        def getsockname(self):
            return ("192.168.7.20", 5000)

    resolved = [f"10.{i}.0.5" for i in range(MAX_NETWORKS + 1)]
    monkeypatch.setattr(scanner.socket, "getaddrinfo", lambda *_a, **_k: [(0, 0, 0, "", (ip, 0)) for ip in resolved])
    monkeypatch.setattr(scanner.socket, "socket", _Udp)
    nets = scanner.local_ipv4_networks()
    assert nets[0] == ipaddress.IPv4Network("192.168.7.0/24")
    assert "192.168.7.254" in candidate_hosts(nets)


async def test_scan_protocol_unknown():
    with pytest.raises(ValueError, match="unknown protocol"):
        await scan_protocol("nope")


async def _close_client(_reader, writer):
    writer.close()
    await writer.wait_closed()


async def test_scan_detects_open_local_listener():
    # Bind ephemeral port on 127.0.0.1
    server = await asyncio.start_server(_close_client, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    try:
        found = await scan_port(port, hosts=["127.0.0.1"])
        assert found == [{"host": "127.0.0.1"}]
    finally:
        server.close()
        await server.wait_closed()


async def test_scan_closed_port_empty():
    # Pick a free port and do not listen
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        free_port = s.getsockname()[1]
    found = await scan_port(free_port, hosts=["127.0.0.1"])
    assert found == []
