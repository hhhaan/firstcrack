"""Behavioral tests for ModbusAdapter.

These tests verify the Modbus adapter's decoding logic, retry behavior,
and protocol handling using mocked pymodbus clients. No hardware needed.
"""

import asyncio
import struct
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import config
from pymodbus.framer import FramerType

from adapters.modbus import ModbusAdapter, _bcd_decode


# ---------------------------------------------------------------------------
# _bcd_decode pure function tests
# ---------------------------------------------------------------------------

class TestBcdDecode:
    def test_decode_single_digit(self):
        assert _bcd_decode(0x5) == 5

    def test_decode_two_digits(self):
        assert _bcd_decode(0x12) == 12

    def test_decode_three_digits(self):
        assert _bcd_decode(0x212) == 212

    def test_decode_four_digits(self):
        assert _bcd_decode(0x1234) == 1234

    def test_decode_zero(self):
        assert _bcd_decode(0x0) == 0

    def test_decode_max_16bit(self):
        assert _bcd_decode(0x9999) == 9999


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def modbus_regs():
    return {
        "BT": {"register": 100, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "C", "signed": False},
        "ET": {"register": 102, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "C", "signed": False},
        "drum": {"register": 104, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "C", "signed": False},
    }


@pytest.fixture
def adapter(modbus_regs):
    return ModbusAdapter(
        mode="tcp",
        host="192.168.1.100",
        port=502,
        modbus_registers=modbus_regs,
    )


# ---------------------------------------------------------------------------
# __init__ tests
# ---------------------------------------------------------------------------

class TestInit:
    def test_default_read_retries_tcp(self):
        a = ModbusAdapter(mode="tcp", modbus_registers={"BT": {"register": 0, "func": 3, "unit_id": 1}})
        assert a._read_retries == 1

    def test_default_read_retries_rtu(self):
        a = ModbusAdapter(mode="rtu", modbus_registers={"BT": {"register": 0, "func": 3, "unit_id": 1}})
        assert a._read_retries == 1

    def test_word_order_default_little(self):
        a = ModbusAdapter(modbus_registers={"BT": {"register": 0, "func": 3, "unit_id": 1}})
        assert a._word_order == "little"

    def test_word_order_big(self):
        a = ModbusAdapter(word_order="big", modbus_registers={"BT": {"register": 0, "func": 3, "unit_id": 1}})
        assert a._word_order == "big"


# ---------------------------------------------------------------------------
# connect() tests
# ---------------------------------------------------------------------------

class TestConnect:
    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_tcp_connect_creates_client(self, MockClient, adapter):
        instance = AsyncMock()
        instance.connect = AsyncMock()
        instance.connected = True
        MockClient.return_value = instance

        await adapter.connect()

        MockClient.assert_called_once_with(host="192.168.1.100", port=502, retries=0, timeout=pytest.approx(0.25))
        instance.connect.assert_awaited_once()

    @patch("pymodbus.client.AsyncModbusSerialClient")
    async def test_rtu_connect_creates_client(self, MockClient):
        regs = {"BT": {"register": 0, "func": 3, "unit_id": 1}}
        a = ModbusAdapter(mode="rtu", comport="/dev/ttyUSB0", baudrate=9600, modbus_registers=regs)
        instance = AsyncMock()
        instance.connect = AsyncMock()
        instance.connected = True
        MockClient.return_value = instance

        await a.connect()

        MockClient.assert_called_once()
        kwargs = MockClient.call_args.kwargs
        assert kwargs["port"] == "/dev/ttyUSB0"
        assert kwargs["baudrate"] == 9600
        assert kwargs["framer"] == FramerType.RTU
        # One request per attempt; app-level _read_retries owns retrying.
        assert kwargs["retries"] == 0

    @patch("pymodbus.client.AsyncModbusSerialClient")
    async def test_ascii_connect_uses_ascii_framer(self, MockClient):
        regs = {"BT": {"register": 0, "func": 3, "unit_id": 1}}
        a = ModbusAdapter(mode="ascii", comport="/dev/ttyUSB0", baudrate=9600, modbus_registers=regs)
        instance = AsyncMock()
        instance.connect = AsyncMock()
        instance.connected = True
        MockClient.return_value = instance

        await a.connect()

        kwargs = MockClient.call_args.kwargs
        assert kwargs["framer"] == FramerType.ASCII
        # ascii는 시리얼 계열 — RTU와 동일하게 retry 1회
        assert a._read_retries == 1

    @patch("pymodbus.client.AsyncModbusUdpClient")
    async def test_udp_connect_creates_client(self, MockClient):
        regs = {"BT": {"register": 0, "func": 3, "unit_id": 1}}
        a = ModbusAdapter(mode="udp", host="192.168.1.50", port=502, modbus_registers=regs)
        instance = AsyncMock()
        instance.connect = AsyncMock()
        instance.connected = True
        MockClient.return_value = instance

        await a.connect()

        kwargs = MockClient.call_args.kwargs
        assert kwargs["host"] == "192.168.1.50"
        assert kwargs["port"] == 502
        # UDP는 pymodbus 내부 retry가 요청을 중복 전송하므로 0 고정 (Artisan 동일)
        assert kwargs["retries"] == 0
        # 앱 레벨 retry는 새 transaction으로 나가므로 UDP도 1회 허용
        assert a._read_retries == 1

    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_connect_empty_registers_raises(self, MockClient, adapter):
        a = ModbusAdapter(mode="tcp", host="127.0.0.1", modbus_registers={})
        with pytest.raises(ValueError, match="modbus_registers"):
            await a.connect()

    @patch("asyncio.open_connection", side_effect=ConnectionRefusedError(10061, "refused"))
    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_connect_failure_retries_then_keeps_the_socket_error(self, MockClient, _probe, adapter, monkeypatch):
        from hardware_diagnostics import failure_tags

        monkeypatch.setattr(config, "MODBUS_CONNECT_RETRY_DELAY", 0)
        instance = AsyncMock()
        instance.connect = AsyncMock()
        instance.connected = False
        MockClient.return_value = instance

        with pytest.raises(ConnectionError, match="MODBUS 연결 실패") as caught:
            await adapter.connect()
        assert instance.connect.await_count == config.MODBUS_CONNECT_ATTEMPTS
        assert isinstance(caught.value.__cause__, ConnectionRefusedError)
        assert failure_tags(caught.value, "connect_failed")["failure_reason"] == "connection_refused"

    @patch("asyncio.open_connection", side_effect=TimeoutError)
    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_connect_failure_names_a_silent_host_as_timeout(self, MockClient, _probe, adapter, monkeypatch):
        from hardware_diagnostics import failure_tags

        monkeypatch.setattr(config, "MODBUS_CONNECT_RETRY_DELAY", 0)
        instance = AsyncMock()
        instance.connected = False
        MockClient.return_value = instance

        with pytest.raises(ConnectionError) as caught:
            await adapter.connect()
        assert "no TCP reply" in str(caught.value.__cause__)
        assert failure_tags(caught.value, "connect_failed")["failure_reason"] == "timeout"

    @patch("serial.serial_for_url", side_effect=OSError(13, "Access is denied"))
    @patch("pymodbus.client.AsyncModbusSerialClient")
    async def test_serial_connect_failure_keeps_the_port_error(self, MockClient, probe, monkeypatch):
        monkeypatch.setattr(config, "MODBUS_CONNECT_RETRY_DELAY", 0)
        regs = {"BT": {"register": 0, "func": 3, "unit_id": 1}}
        a = ModbusAdapter(mode="rtu", comport="COM9", baudrate=9600, modbus_registers=regs)
        instance = AsyncMock()
        instance.connected = False
        MockClient.return_value = instance

        with pytest.raises(ConnectionError, match="COM9") as caught:
            await a.connect()
        assert "Access is denied" in str(caught.value.__cause__)
        assert probe.call_args.args == ("COM9",)
        assert probe.call_args.kwargs["baudrate"] == 9600

    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_connect_succeeds_on_a_later_attempt(self, MockClient, adapter, monkeypatch):
        monkeypatch.setattr(config, "MODBUS_CONNECT_RETRY_DELAY", 0)
        instance = AsyncMock()
        instance.connected = False

        async def connect():
            instance.connected = instance.connect.await_count >= 2

        instance.connect = AsyncMock(side_effect=connect)
        MockClient.return_value = instance

        await adapter.connect()
        assert instance.connect.await_count == 2

    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_connect_sets_client(self, MockClient, adapter):
        instance = AsyncMock()
        instance.connect = AsyncMock()
        instance.connected = True
        MockClient.return_value = instance

        await adapter.connect()
        assert adapter._client is instance

    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_connect_twice_replaces_client(self, MockClient, adapter):
        first = AsyncMock()
        first.connected = True
        first.connect = AsyncMock()
        MockClient.return_value = first
        await adapter.connect()

        second = AsyncMock()
        second.connected = True
        second.connect = AsyncMock()
        MockClient.return_value = second
        await adapter.connect()
        assert adapter._client is second


# ---------------------------------------------------------------------------
# _read_channel() — register decoding tests
# ---------------------------------------------------------------------------

class MockModbusResponse:
    """Simulates pymodbus register response."""
    def __init__(self, registers=None, bits=None):
        self.registers = registers or []
        self.bits = bits

    def isError(self):
        return False


class TestReadChannel:
    @pytest.fixture
    def connected_adapter(self, adapter):
        client = AsyncMock()
        client.connected = True
        adapter._client = client
        return adapter

    async def _mock_read(self, a, func, register, count, unit_id, registers):
        async def mock_read_fn(*args, **kwargs):
            return MockModbusResponse(registers=registers)
        cl = a._client

        if func == 1:
            cl.read_coils = AsyncMock(side_effect=mock_read_fn)
        elif func == 2:
            cl.read_discrete_inputs = AsyncMock(side_effect=mock_read_fn)
        elif func == 3:
            cl.read_holding_registers = AsyncMock(side_effect=mock_read_fn)
        else:
            cl.read_input_registers = AsyncMock(side_effect=mock_read_fn)

        return await a._read_channel({
            "register": register, "func": func, "unit_id": unit_id,
            "float": False, "div": 0, "mode": "C", "signed": False,
        })

    async def test_read_int_value(self, connected_adapter):
        val = await self._mock_read(connected_adapter, 3, 100, 1, 1, [1850])
        assert val == 1850.0

    async def test_read_div_1(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 1, "mode": "C", "signed": False}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[1850]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 185.0  # 1850 ÷ 10

    async def test_feedback_keeps_scaled_hundredths(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 2, "mode": "C", "signed": False, "unit": "Hz"}
        connected_adapter._client.read_holding_registers = AsyncMock(
            return_value=MockModbusResponse(registers=[3125]))
        assert await connected_adapter._read_channel(cfg) == 31.25

    async def test_read_div_2(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 2, "mode": "C", "signed": False}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[18500]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 185.0  # 18500 ÷ 100

    async def test_negative_signed(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 0, "mode": "C", "signed": True}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[0xFF00]))
        val = await connected_adapter._read_channel(cfg)
        assert val == -256.0  # 0xFF00 → -256

    async def test_positive_signed(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 0, "mode": "C", "signed": True}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[0x00FF]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 255.0

    async def test_f_to_c_conversion(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 0, "mode": "F", "signed": False}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[212]))  # 212°F
        val = await connected_adapter._read_channel(cfg)
        assert val == pytest.approx(100.0, abs=0.1)  # (212-32)*5/9 = 100°C

    async def test_float_word_order_little(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": True, "div": 0, "mode": "C", "signed": False}
        connected_adapter._word_order = "little"
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[0x0000, 0x4334]))
        val = await connected_adapter._read_channel(cfg)
        assert val == pytest.approx(180.0, abs=0.1)

    async def test_float_word_order_big(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": True, "div": 0, "mode": "C", "signed": False}
        connected_adapter._word_order = "big"
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[0x4334, 0x0000]))
        val = await connected_adapter._read_channel(cfg)
        assert val == pytest.approx(180.0, abs=0.1)

    async def test_channel_endian_float_scale_and_compensation(self, connected_adapter):
        cfg = {
            "register": 100,
            "func": 3,
            "unit_id": 1,
            "float": True,
            "div": 1,
            "mode": "C",
            "word_order": "big",
            "byte_order": "little",
            "compensation": 0.5,
        }
        raw = struct.pack("<f", 1234.0)
        registers = [int.from_bytes(raw[:2], "big"), int.from_bytes(raw[2:], "big")]
        connected_adapter._client.read_holding_registers = AsyncMock(
            return_value=MockModbusResponse(registers=registers)
        )

        assert await connected_adapter._read_channel(cfg) == pytest.approx(123.9)

    async def test_core_precision_is_opt_in(self, connected_adapter):
        cfg = {
            "register": 100,
            "func": 3,
            "unit_id": 1,
            "float": True,
            "div": 0,
            "mode": "C",
            "word_order": "big",
            "byte_order": "big",
            "compensation": 0.125,
        }
        raw = struct.pack(">f", 197.123)
        registers = [int.from_bytes(raw[:2], "big"), int.from_bytes(raw[2:], "big")]
        connected_adapter._client.read_holding_registers = AsyncMock(
            return_value=MockModbusResponse(registers=registers)
        )

        assert await connected_adapter._read_channel(cfg) == 197.2
        cfg["preserve_precision"] = True
        assert await connected_adapter._read_channel(cfg) == pytest.approx(197.248, abs=0.0001)

    async def test_bcd16_decode(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 0, "mode": "C", "signed": False,
               "bcd_as_int": True}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[0x0212]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 212.0

    async def test_bcd32_decode(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 0, "mode": "C", "signed": False,
               "bcd": True}
        connected_adapter._word_order = "little"
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[0x0212, 0x0000]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 212.0

    async def test_read_coils_func1(self, connected_adapter):
        cfg = {"register": 0, "func": 1, "unit_id": 1,
               "float": False, "div": 0, "mode": "C", "signed": False}
        cl = connected_adapter._client
        cl.read_coils = AsyncMock(return_value=MockModbusResponse(bits=[True]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 1.0

    async def test_read_discrete_inputs_func2(self, connected_adapter):
        cfg = {"register": 0, "func": 2, "unit_id": 1,
               "float": False, "div": 0, "mode": "C", "signed": False}
        cl = connected_adapter._client
        cl.read_discrete_inputs = AsyncMock(return_value=MockModbusResponse(bits=[False]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 0.0

    async def test_rounds_to_one_decimal(self, connected_adapter):
        cfg = {"register": 100, "func": 3, "unit_id": 1,
               "float": False, "div": 2, "mode": "C", "signed": False}
        cl = connected_adapter._client
        cl.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[18534]))
        val = await connected_adapter._read_channel(cfg)
        assert val == 185.3  # 18534 ÷ 100 = 185.34 → round(185.34, 1) = 185.3

    async def test_retry_on_failure(self):
        regs = {"BT": {"register": 100, "func": 3, "unit_id": 1,
                       "float": False, "div": 1, "mode": "C", "signed": False}}
        a = ModbusAdapter(mode="rtu", comport="/dev/ttyUSB0", modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        a._client = client
        client.read_holding_registers = AsyncMock(side_effect=[IOError("timeout"), MockModbusResponse(registers=[1500])])
        val = await a._read_channel(regs["BT"])
        assert val == 150.0  # 1500 ÷ 10
        assert client.read_holding_registers.call_count == 2


# ---------------------------------------------------------------------------
# read() tests
# ---------------------------------------------------------------------------

class TestRead:
    async def test_read_returns_reading(self, adapter):
        client = AsyncMock()
        client.connected = True

        async def mock_read(register, **kw):
            if register == 100:
                return MockModbusResponse(registers=[1800])
            if register == 102:
                return MockModbusResponse(registers=[2200])
            return MockModbusResponse(registers=[500])
        client.read_coils = AsyncMock()
        client.read_discrete_inputs = AsyncMock()
        client.read_holding_registers = AsyncMock(side_effect=mock_read)
        client.read_input_registers = AsyncMock()
        adapter._client = client
        adapter._read_retries = 0

        result = await adapter.read()

        assert result.bt == 1800.0
        assert result.et == 2200.0
        assert result.drum == 500.0
        assert result.heater is None  # 레지스터 미매핑 = 채널 없음
        assert result.fan == 0.0

    async def test_read_not_connected_raises(self, adapter):
        adapter._client = None
        with pytest.raises(ConnectionError, match="연결되지 않음"):
            await adapter.read()

    async def test_read_client_disconnected_raises(self, adapter):
        client = AsyncMock()
        client.connected = False
        adapter._client = client
        with pytest.raises(ConnectionError, match="연결되지 않음"):
            await adapter.read()

    async def test_read_with_only_bt_channel(self):
        regs = {"BT": {"register": 10, "func": 3, "unit_id": 1,
                       "float": False, "div": 1, "mode": "C", "signed": False}}
        a = ModbusAdapter(mode="tcp", modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        client.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[1500]))
        a._client = client
        a._read_retries = 0

        result = await a.read()
        assert result.bt == 150.0
        assert result.et == -1.0  # default when no ET config
        assert result.drum == 0.0  # default when no drum config

    async def test_read_error_response_raises(self, adapter):
        client = AsyncMock()
        client.connected = True
        err = MagicMock()
        err.isError.return_value = True
        client.read_holding_registers = AsyncMock(return_value=err)
        adapter._client = client
        adapter._read_retries = 0

        with pytest.raises(IOError, match="MODBUS 오류"):
            await adapter.read()

    async def test_extra_failure_keeps_core_reading(self):
        regs = {
            "BT": {"register": 10, "func": 3, "unit_id": 1},
            "extra_0": {
                "register": 11,
                "func": 3,
                "unit_id": 1,
                "label": "Pressure",
                "unit": "kPa",
                "div": 2,
            },
            "extra_1": {
                "register": 12,
                "func": 3,
                "unit_id": 1,
                "label": "Pressure",
                "unit": "Pa",
            },
        }
        adapter = ModbusAdapter(modbus_registers=regs)
        client = AsyncMock()
        client.connected = True

        async def read(register, **_):
            if register == 12:
                raise IOError("missing")
            return MockModbusResponse(registers=[180 if register == 10 else 12345])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client
        adapter._read_retries = 0

        result = await adapter.read()

        assert result.bt == 180.0
        assert result.extra_readings == [
            {"id": "extra_0", "label": "Pressure", "unit": "kPa", "value": 123.45},
            {"id": "extra_1", "label": "Pressure", "unit": "Pa", "value": None},
        ]

    async def test_unanswered_extra_stops_after_three_failures_until_reconnect(self):
        # Plain Trinitas T2 has no airflow unit: each unanswered read costs a full timeout.
        regs = {
            "BT": {"register": 10, "func": 3, "unit_id": 2},
            "airflow": {"register": 106, "func": 3, "unit_id": 3, "unit": "%"},
        }
        adapter = ModbusAdapter(mode="tcp", modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        client.connect = AsyncMock()
        calls: list[int] = []

        async def read(register, **_):
            calls.append(register)
            if register == 106:
                raise IOError("no response")
            return MockModbusResponse(registers=[200])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client

        for _ in range(5):
            result = await adapter.read()
            assert result.bt == 200.0
            assert result.extra_readings[0]["value"] is None

        # One attempt per poll (no retry), and none after the third failure.
        assert calls.count(106) == 3

        with patch("pymodbus.client.AsyncModbusTcpClient", return_value=client):
            await adapter.connect()  # a reconnect reads it again
        await adapter.read()
        assert calls.count(106) == 4

    async def test_extra_success_resets_failure_count(self):
        regs = {
            "BT": {"register": 10, "func": 3, "unit_id": 1},
            "airflow": {"register": 106, "func": 3, "unit_id": 3, "unit": "%"},
        }
        adapter = ModbusAdapter(modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        answers = iter([False, False, True, False, False, True])

        async def read(register, **_):
            if register == 106 and not next(answers):
                raise IOError("glitch")
            return MockModbusResponse(registers=[455 if register == 106 else 200])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client

        values = [(await adapter.read()).extra_readings[0]["value"] for _ in range(6)]

        assert values == [None, None, 455.0, None, None, 455.0]

    async def test_extra_reads_stop_at_the_budget(self, monkeypatch):
        """Optional reads only start while an unanswered one still ends inside the budget."""
        import adapters.modbus as modbus

        regs = {"BT": {"register": 10, "func": 3, "unit_id": 1}}
        regs |= {f"extra_{i}": {"register": 20 + i, "func": 3, "unit_id": 9} for i in range(5)}
        adapter = ModbusAdapter(mode="tcp", modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        started: list[int] = []

        async def read(register, **_):
            if register >= 20:
                started.append(register)
                await asyncio.sleep(config.MODBUS_TCP_TIMEOUT)
                raise IOError("no response")
            return MockModbusResponse(registers=[200])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client
        monkeypatch.setattr(modbus, "_EXTRA_BUDGET_S", config.MODBUS_TCP_TIMEOUT * 2.5)

        await adapter.read()

        assert len(started) == 2  # the third would end past the budget

    @pytest.mark.parametrize("role", ["heater", "fan", "drum"])
    async def test_feedback_failure_keeps_temperatures(self, role):
        regs = {
            "BT": {"register": 53, "func": 3, "unit_id": 1, "div": 1},
            "ET": {"register": 54, "func": 3, "unit_id": 1, "div": 1},
            role: {"register": 45, "func": 3, "unit_id": 1},
        }
        adapter = ModbusAdapter(modbus_registers=regs)
        client = AsyncMock()
        client.connected = True

        async def read(register, **_):
            if register == 45:
                raise IOError("illegal data address")
            return MockModbusResponse(registers=[2105 if register == 53 else 2350])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client
        adapter._read_retries = 0

        result = await adapter.read()

        assert result.bt == 210.5
        assert result.et == 235.0
        assert getattr(result, role) is None

    async def test_silent_et_unit_keeps_bt(self):
        # Pratter Autonics: BT controller (unit 1) answers, ET controller (unit 2) never does.
        regs = {
            "BT": {"register": 1000, "func": 4, "unit_id": 1},
            "ET": {"register": 1000, "func": 4, "unit_id": 2},
        }
        adapter = ModbusAdapter(modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        et_calls = 0

        async def read(register, *, device_id, **_):
            nonlocal et_calls
            if device_id == 2:
                et_calls += 1
                raise IOError("no response")
            return MockModbusResponse(registers=[1805])

        client.read_input_registers = AsyncMock(side_effect=read)
        adapter._client = client
        adapter._read_retries = 1

        result = await adapter.read()

        assert result.bt == 1805.0
        assert result.et == -1.0
        assert isinstance(result.et_error, IOError)
        assert et_calls == 2

        for _ in range(config.STALE_TOLERANCE_READS):
            await adapter.read()
        et_calls = 0
        await adapter.read()
        assert et_calls == 1  # blank ET costs one attempt per poll

    async def test_brief_et_miss_holds_last_value_out_of_ror(self):
        regs = {
            "BT": {"register": 53, "func": 3, "unit_id": 1, "div": 1},
            "ET": {"register": 54, "func": 3, "unit_id": 1, "div": 1},
        }
        adapter = ModbusAdapter(modbus_registers=regs)
        client = AsyncMock()
        client.connected = True
        et_answers = iter([True] + [False] * (config.STALE_TOLERANCE_READS + 1) + [True])

        async def read(register, **_):
            if register == 54 and not next(et_answers):
                raise IOError("glitch")
            return MockModbusResponse(registers=[2105 if register == 53 else 2350])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client
        adapter._read_retries = 0

        first = await adapter.read()
        assert (first.et, first.et_timestamp, first.et_error) == (235.0, None, None)

        for _ in range(config.STALE_TOLERANCE_READS):
            held = await adapter.read()
            assert held.et == 235.0
            assert held.et_timestamp == first.timestamp
            assert held.et_error is not None

        blank = await adapter.read()
        assert blank.et == -1.0
        assert blank.bt == 210.5

        recovered = await adapter.read()
        assert (recovered.et, recovered.et_timestamp, recovered.et_error) == (235.0, None, None)

    async def test_extra_read_start_rotates_when_budget_expires(self, monkeypatch):
        regs = {
            "BT": {"register": 10, "func": 3, "unit_id": 1},
            "extra_0": {"register": 11, "func": 3, "unit_id": 1},
            "extra_1": {"register": 12, "func": 3, "unit_id": 1},
        }
        adapter = ModbusAdapter(modbus_registers=regs)
        client = AsyncMock()
        client.connected = True

        async def read(register, **_):
            if register == 11:
                await asyncio.sleep(0.03)
            return MockModbusResponse(registers=[register])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client
        adapter._read_retries = 0
        monkeypatch.setattr(config, "READ_TIMEOUT", 0.02)

        first = await adapter.read()
        second = await adapter.read()

        assert first.extra_readings[1]["value"] is None
        assert second.extra_readings[1]["value"] == 12.0

    def test_channel_count_is_bounded(self):
        channels = {
            f"extra_{index}": {"register": index, "func": 3, "unit_id": 1}
            for index in range(129)
        }
        with pytest.raises(ValueError, match="at most 128"):
            ModbusAdapter(modbus_registers=channels)

    def test_null_core_placeholder_does_not_consume_channel_limit(self):
        channels = {
            "ET": None,
            **{
                f"extra_{index}": {"register": index, "func": 3, "unit_id": 1}
                for index in range(128)
            },
        }

        ModbusAdapter(modbus_registers=channels)


# ---------------------------------------------------------------------------
# disconnect() tests
# ---------------------------------------------------------------------------

class TestDisconnect:
    async def test_disconnect_closes_client(self, adapter):
        client = AsyncMock()
        client.connected = True
        adapter._client = client
        adapter._read_retries = 0

        await adapter.disconnect()
        client.close.assert_called_once()
        assert adapter._client is None

    async def test_disconnect_no_client_does_nothing(self, adapter):
        adapter._client = None
        await adapter.disconnect()  # should not raise

    async def test_disconnect_close_failure_logged(self, adapter, caplog):
        client = AsyncMock()
        client.connected = True
        client.close.side_effect = OSError("port busy")
        adapter._client = client

        await adapter.disconnect()  # should not raise
        assert adapter._client is None


# ---------------------------------------------------------------------------
# connected property tests
# ---------------------------------------------------------------------------

class TestConnected:
    def test_not_connected_when_no_client(self, adapter):
        adapter._client = None
        assert adapter.connected is False

    def test_connected_when_client_connected(self, adapter):
        client = MagicMock()
        client.connected = True
        adapter._client = client
        assert adapter.connected is True

    def test_not_connected_when_client_disconnected(self, adapter):
        client = MagicMock()
        client.connected = False
        adapter._client = client
        assert adapter.connected is False


# ---------------------------------------------------------------------------
# control() tests
# ---------------------------------------------------------------------------

class TestControl:
    async def test_ghibli_touch_writes_float_controls_to_command_registers(self):
        from roaster_registry import ROASTER_REGISTRY

        adapter = ModbusAdapter(**ROASTER_REGISTRY["coffeetech_ghibli_touch"]["default_params"])
        client = AsyncMock()
        client.connected = True
        client.write_registers.return_value = MockModbusResponse()
        adapter._client = client

        await adapter.control(heater=55, fan=45, drum=65)
        await adapter.control(heater=-10, fan=0, drum=100)

        assert [(call.args[0], list(call.args[1]), call.kwargs["device_id"]) for call in client.write_registers.await_args_list] == [
            (register, list(struct.unpack(">HH", struct.pack(">f", value))), 1)
            for register, value in ((7, 55), (11, 45), (9, 65), (7, 0), (11, 30), (9, 70))
        ]
        client.write_register.assert_not_awaited()

    async def test_ghibli_usb_sv_writes_tenths_to_device_12_only(self):
        from control_guard import ControlUnavailable
        from roaster_registry import ROASTER_REGISTRY

        adapter = ModbusAdapter(**ROASTER_REGISTRY["coffeetech_ghibli_usb"]["default_params"])
        client = AsyncMock()
        client.connected = True
        client.write_register.return_value = MockModbusResponse()
        adapter._client = client

        spec = ROASTER_REGISTRY["coffeetech_ghibli_usb"]["temperature_setpoint_control"]
        await adapter.set_temperature_setpoint(210.5, spec)
        await adapter.set_temperature_setpoint(480, spec)
        await adapter.set_temperature_setpoint(0, spec)
        assert [(call.args, call.kwargs) for call in client.write_register.await_args_list] == [
            ((5, value), {"device_id": 12}) for value in (2105, 4800, 0)
        ]
        with pytest.raises(ControlUnavailable):
            await adapter.control(heater=50, fan=50, drum=50)
        with pytest.raises(ValueError):
            await adapter.set_temperature_setpoint(481, spec)
        client.write_registers.assert_not_awaited()

    async def test_control_is_unavailable(self, adapter):
        from control_guard import ControlUnavailable

        with pytest.raises(ControlUnavailable):
            await adapter.control(heater=80, fan=60, drum=50)

    async def test_imf_write_word_is_big_endian_float(self):
        """Artisan writeWord + wordorderLittle=false → FLOAT32, high word first."""
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["imf_rm_control"]["default_params"]
        adapter = ModbusAdapter(
            mode="tcp",
            word_order=params["word_order"],
            write_map=params["write_map"],
            modbus_registers=params["modbus_registers"],
        )
        client = AsyncMock()
        client.connected = True
        client.write_registers.return_value = MagicMock(isError=lambda: False)
        client.read_holding_registers.return_value = MagicMock(isError=lambda: False, registers=[0])
        adapter._client = client

        await adapter.control(heater=200, fan=80)

        assert client.write_registers.await_count == 2
        heater, fan = client.write_registers.await_args_list
        assert heater.args[0] == 24
        assert fan.args[0] == 42
        assert heater.kwargs["device_id"] == 1
        assert list(heater.args[1]) == list(struct.unpack(">HH", struct.pack(">f", 200.0)))
        assert list(fan.args[1]) == list(struct.unpack(">HH", struct.pack(">f", 80.0)))

    async def test_imf_temperature_setpoint_is_refused_in_manual_mode(self):
        from control_guard import ControlUnavailable
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["imf_rm_auto"]["default_params"]
        adapter = ModbusAdapter(mode="tcp", word_order="big", write_map=params["write_map"], modbus_registers=params["modbus_registers"])
        client = AsyncMock()
        client.connected = True
        client.read_holding_registers.return_value = MagicMock(isError=lambda: False, registers=[256])
        client.write_registers.return_value = MagicMock(isError=lambda: False)
        adapter._client = client

        with pytest.raises(ControlUnavailable):
            await adapter.control(heater=200, fan=80)
        client.write_registers.assert_not_awaited()
        assert client.read_holding_registers.await_args.args[0] == 51
        await adapter.control(fan=80, drum=60)
        assert [c.args[0] for c in client.write_registers.await_args_list] == [42, 32]

    async def test_imf_fahrenheit_machine_converts_reads_and_the_setpoint(self):
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["imf_rm_auto"]["default_params"]
        adapter = ModbusAdapter(
            mode="tcp", word_order="big", write_map=params["write_map"],
            modbus_registers=params["modbus_registers"], temperature_unit_bit=params["temperature_unit_bit"],
        )
        client = AsyncMock()
        client.connected = True
        adapter._client = client
        client.read_holding_registers.return_value = MagicMock(isError=lambda: False, registers=[0x0100])
        adapter._device_fahrenheit = await adapter._read_bit(params["temperature_unit_bit"])
        assert adapter._device_fahrenheit is True

        client.read_holding_registers.return_value = MagicMock(
            isError=lambda: False, registers=list(struct.unpack(">HH", struct.pack(">f", 392.0))),
        )
        assert await adapter._read_channel(params["modbus_registers"]["BT"]) == 200.0
        assert await adapter._read_channel(params["modbus_registers"]["fan"]) == 392.0

        client.read_holding_registers.return_value = MagicMock(isError=lambda: False, registers=[0])
        client.write_registers.return_value = MagicMock(isError=lambda: False)
        await adapter.control(heater=200)
        assert list(client.write_registers.await_args.args[1]) == list(struct.unpack(">HH", struct.pack(">f", 392.0)))

    @pytest.mark.parametrize("key,register,unit_id", [("trinitas_t2_air", 106, 3), ("trinitas_t7", 2, 3)])
    async def test_trinitas_airflow_is_an_extra_percent_reading(self, key, register, unit_id):
        """Artisan TRINITAS aset input3: FC3 ÷10. BT/ET stay on their own unit ids."""
        from roaster_registry import ROASTER_REGISTRY

        regs = ROASTER_REGISTRY[key]["default_params"]["modbus_registers"]
        adapter = ModbusAdapter(mode="tcp", modbus_registers=regs)
        client = AsyncMock()
        client.connected = True

        async def read(address, count=1, device_id=1):
            if (address, device_id) == (register, unit_id):
                return MockModbusResponse(registers=[455])
            return MockModbusResponse(registers=[200])

        client.read_holding_registers = AsyncMock(side_effect=read)
        client.read_input_registers = AsyncMock(side_effect=read)
        adapter._client = client

        result = await adapter.read()

        assert (result.bt, result.heater) == (200.0, None)
        assert result.extra_readings == [{"id": "airflow", "label": "Airflow", "unit": "%", "value": 45.5}]

    def test_plain_trinitas_t2_reads_only_temperatures(self):
        """Plain T2 has no airflow unit. An unanswered read there stretched BT sampling to 3s."""
        from roaster_registry import ROASTER_REGISTRY

        t2 = ROASTER_REGISTRY["trinitas_t2"]["default_params"]["modbus_registers"]
        air = ROASTER_REGISTRY["trinitas_t2_air"]["default_params"]["modbus_registers"]
        assert set(t2) == {"BT", "ET"}
        assert {role: air[role] for role in ("BT", "ET")} == t2

    async def test_easyster_smart_writes_heat_drum_and_damper(self):
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["easyster_smart"]["default_params"]
        adapter = ModbusAdapter(mode="tcp", write_map=params["write_map"], modbus_registers=params["modbus_registers"])
        client = AsyncMock()
        client.connected = True
        client.write_register.return_value = MagicMock(isError=lambda: False)
        adapter._client = client

        await adapter.control(heater=0, fan=5, drum=120)
        assert [c.args for c in client.write_register.await_args_list] == [(8, 0), (7, 10), (6, 90)]

    async def test_nordic_plc_reads_bt_et_heater_and_refuses_writes(self):
        """Artisan Nordic/PLC.aset: BT/ET on Delta units 5/6, heater % 4659 on unit 4.

        Fan/drum (4608/4613) and every write stay off until a machine confirms them:
        Artisan sliders and Cropster/Artisan curve names disagree on which is which.
        """
        from control_guard import ControlUnavailable
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["nordic_plc"]["default_params"]
        assert "write_map" not in params
        assert ROASTER_REGISTRY["nordic_plc"]["capabilities"] == ["heater"]
        adapter = ModbusAdapter(**params)
        client = AsyncMock()
        client.connected = True
        values = {(18176, 5): 2015, (18176, 6): 2400, (4659, 4): 55}

        async def read(address, count=1, device_id=1):
            return MockModbusResponse(registers=[values[(address, device_id)]])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client

        result = await adapter.read()
        assert (result.bt, result.et, result.heater) == (201.5, 240.0, 55.0)
        with pytest.raises(ControlUnavailable):
            await adapter.control(heater=10)
        client.write_register.assert_not_awaited()

    @pytest.mark.parametrize(
        ("version", "expected_et"), [([11], 230.5), ([10], -1.0), (None, -1.0)],
    )
    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_probatone_adds_et_only_on_beckhoff_v41(self, MockClient, version, expected_et):
        """Cropster ProbatPlcSource: 12442 ≥ 11 → ET 12393 ÷100. Older or unreadable → BT only."""
        from roaster_registry import ROASTER_REGISTRY

        adapter = ModbusAdapter(**ROASTER_REGISTRY["probat_probatone"]["default_params"])
        client = AsyncMock()
        client.connected = True

        async def read(address, count=1, device_id=1):
            if address == 12442:
                return MockModbusResponse(registers=version) if version else MagicMock(isError=lambda: True)
            return MockModbusResponse(registers=[{12392: 20150, 12393: 23050}[address]])

        client.read_holding_registers = AsyncMock(side_effect=read)
        MockClient.return_value = client
        with patch("adapters.modbus.asyncio.sleep", AsyncMock()):
            await adapter.connect()
        result = await adapter.read()
        assert (result.bt, result.et) == (201.5, expected_et)

    async def test_probatone_version_never_replaces_a_user_et_address(self):
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["probat_probatone"]["default_params"]
        user_et = {"register": 7, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "C"}
        adapter = ModbusAdapter(**{**params, "modbus_registers": {**params["modbus_registers"], "ET": user_et}})
        client = AsyncMock()
        client.read_holding_registers = AsyncMock(return_value=MockModbusResponse(registers=[12]))
        adapter._client = client
        await adapter._apply_version_channels(params["version_channels"])
        assert adapter._regs["ET"] == user_et

    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_probatone_control_remote_mode_watchdog_and_heater(self, MockClient):
        """Artisan Probat/Probatone.aset ON / Sampling / slider / OFF, in that order."""
        from roaster_registry import ROASTER_REGISTRY

        adapter = ModbusAdapter(**ROASTER_REGISTRY["probat_probatone_control"]["default_params"])
        client = AsyncMock()
        client.connected = True
        ok = MagicMock(isError=lambda: False)
        client.mask_write_register.return_value = ok
        client.write_register.return_value = ok
        values = {12392: 20150, 12390: 77}

        async def read(address, count=1, device_id=1):
            return MockModbusResponse(registers=[values[address]])

        client.read_holding_registers = AsyncMock(side_effect=read)
        client.close = MagicMock()
        MockClient.return_value = client
        calls = []
        client.mask_write_register.side_effect = lambda **kw: calls.append(("mask", kw["address"], kw["and_mask"], kw["or_mask"])) or ok
        client.write_register.side_effect = lambda reg, val, device_id: calls.append(("write", reg, val)) or ok

        with patch("adapters.modbus.asyncio.sleep", AsyncMock()):
            await adapter.connect()
        result = await adapter.read()
        await adapter.control(heater=42.5)
        await adapter.disconnect()

        assert result.bt == 201.5
        assert calls == [
            ("mask", 12288, 65532, 2),
            ("write", 12289, 77),
            ("write", 12290, 4250),
            ("mask", 12318, 65531, 4),
            ("mask", 12288, 65532, 3),
        ]

    @patch("pymodbus.client.AsyncModbusTcpClient")
    async def test_probatone_control_connect_fails_when_remote_mode_is_refused(self, MockClient):
        from roaster_registry import ROASTER_REGISTRY

        adapter = ModbusAdapter(**ROASTER_REGISTRY["probat_probatone_control"]["default_params"])
        client = AsyncMock()
        client.connected = True
        client.mask_write_register.return_value = MagicMock(isError=lambda: True)
        MockClient.return_value = client

        with patch("adapters.modbus.asyncio.sleep", AsyncMock()), pytest.raises(IOError):
            await adapter.connect()

    async def test_probatone_watchdog_failure_keeps_the_reading(self):
        from roaster_registry import ROASTER_REGISTRY

        adapter = ModbusAdapter(**ROASTER_REGISTRY["probat_probatone_control"]["default_params"])
        client = AsyncMock()
        client.connected = True

        async def read(address, count=1, device_id=1):
            if address == 12390:
                return MagicMock(isError=lambda: True)
            return MockModbusResponse(registers=[20150])

        client.read_holding_registers = AsyncMock(side_effect=read)
        adapter._client = client

        assert (await adapter.read()).bt == 201.5
        client.write_register.assert_not_awaited()

    async def test_diedrich_write_single_is_function_6(self):
        """Artisan writeSingle(1,6) / writeSingle(1,7). 0은 그대로, 범위 밖은 클램프."""
        from roaster_registry import ROASTER_REGISTRY

        params = ROASTER_REGISTRY["diedrich_cr"]["default_params"]
        adapter = ModbusAdapter(mode="tcp", write_map=params["write_map"])
        client = AsyncMock()
        client.connected = True
        client.write_register.return_value = MagicMock(isError=lambda: False)
        adapter._client = client

        await adapter.control(heater=40.4, fan=10)
        await adapter.control(heater=150, fan=-3)

        assert client.write_registers.await_count == 0
        assert client.write_register.await_count == 4
        first, second, high, low = client.write_register.await_args_list
        assert first.args == (6, 40)
        assert second.args == (7, 10)
        assert high.args == (6, 100)
        assert low.args == (7, 0)
        assert first.kwargs["device_id"] == 1
