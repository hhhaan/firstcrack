# Machine connection (agent)

**Audience:** coding agents and whoever answers a customer whose roaster will not connect
**Related:** `src-tauri/sidecar/adapters/modbus.py`, `src-tauri/sidecar/adapters/s7.py`, `src-tauri/sidecar/config.py`, `src-tauri/sidecar/hardware_diagnostics.py`, `src/widgets/add-machine-modal/`, [Sentry by runtime](sentry.md), [Sidecar HTTP reference](../sidecar-api.md)

Use this guide to tell an app defect from a network or wiring problem, and to give the customer the right setup steps. Add a case to the log at the end whenever a connection investigation finishes.

Done when the failure has a stage and a reason from Sentry, the customer has steps that match that stage, and anything unverified is marked as such.

## How a Modbus connect runs

| Step | Behavior | Setting |
| --- | --- | --- |
| Open the transport | Up to three attempts, one second apart | `MODBUS_CONNECT_ATTEMPTS`, `MODBUS_CONNECT_RETRY_DELAY` |
| TCP handshake wait | 0.25 seconds per attempt. The same value bounds each read | `MODBUS_TCP_TIMEOUT` |
| Serial open wait | 0.3 seconds | `MODBUS_RTU_TIMEOUT` |
| Find the cause after the last failure | TCP: one plain socket, up to 3 seconds. Serial: one pyserial open with the same settings | `MODBUS_TCP_PROBE_TIMEOUT` |
| First read | Runs only after the transport is open. Unit id, register and framing matter from here on | preset in `roaster_registry.py` |

pymodbus logs a failed connect and returns `False`, so the socket error is lost. The probe exists to recover it. Its error is chained to the `ConnectionError` and reaches Sentry as the cause.

The retry and the probe shipped after 1.3.40. Events from 1.3.40 and earlier show one attempt and `failure_reason:disconnected` for every TCP connect failure.

Do not raise `MODBUS_TCP_TIMEOUT` to fix a connect failure without evidence. On a wired LAN the handshake takes about a millisecond, and the value also stretches every unanswered read. Raise the connect wait separately only when Sentry shows a timeout whose message says the 3-second probe connected.

## Read a failed connect in Sentry

Start from `failure_stage`. It says how far the connection got.

| Stage and event | What happened | Look at |
| --- | --- | --- |
| `connect`, `connect_failed` | The transport never opened. No Modbus request was sent | IP, subnet, cable, serial port. Unit id and registers are not involved |
| `read`, `first_read_failed` | The transport opened and the device did not answer the first request | Unit id, baud rate, stop bits, RS-485 adapter and wiring, register map |
| `read`, `read_failed_disconnected` | Reads worked and then stopped | Cable, power, machine state. Check the diagnostic attachment |

Then read `failure_reason` for a `connect_failed` event.

| Reason | Meaning on TCP |
| --- | --- |
| `timeout`, message "no TCP reply within 3s" | Nothing answered at that address: wrong IP, wrong subnet, cable unplugged, or a firewall that drops silently |
| `timeout`, message says a probe connected | The host answers, but slower than 0.25 seconds |
| `connection_refused` | A host answered and port 502 is closed: wrong device at that IP, or Modbus disabled |
| `unreachable` | The PC has no route to that subnet |
| `disconnected` | 1.3.40 or earlier, or a UDP connect. The cause was not recorded |

On an event without the probe, use the breadcrumbs. A gap of about 250 ms between "ModbusAdapter connecting" and pymodbus "Failed to connect " with nothing after the text is a timeout. An OS error such as `[WinError 10061]` after the text is a refusal or a routing error.

Windows retries a refused connection for about a second, so within 0.25 seconds a refusal, a missing host and a wrong subnet all look like a timeout. That is why the probe waits 3 seconds.

Sentry redacts the host and port. Machine settings stay in the local settings file and are not in the database, so ask the customer for the IP they entered. `machine_connection_logs` may be empty for the user.

A serial failure keeps the pyserial text, for example a missing port or "Access is denied". Its reason is still grouped as `io_error`. A read that gets "No response received" is grouped as `unknown`; it means the device was silent.

## How other apps connect

| | First Crack | Artisan | Cropster RI 5.13.2 | Firescope 1.0.2 |
| --- | --- | --- | --- | --- |
| TCP handshake wait | 0.25 s | at most 0.3 s (`IP_timeout`, capped at half the sampling interval) | 0.3 s (`TCPMasterConnection.setTimeout(300)`) | none of its own; the OS limit applies |
| Connect retries | 3 per request | reconnects on every sample | one `open()`, error logged | one, then reconnects after a drop |
| Loring unit id | 1 | 1 | 0 (j2mod default) | not in the bundle |
| Loring port | 502 | 502 | 502 | 502 |

Sources: Artisan `src/artisanlib/modbusport.py`, Cropster `LoringPlcSource` bytecode, the Firescope bundle. The Cropster and Firescope rows come from static reading of the installed apps.

The handshake wait is in the same range in all three that set one. A connect that fails here would fail there for the same network.

## Loring Smart Roast

Evidence and the customer guide draft are in the [Loring connection research](../research/loring-connection-2026-12-14.md).

**Facts**

- Modbus TCP on port 502, unit id 1, read-only preset `loring_smart_roast`. Loring models are S7 Nighthawk, S15 Falcon, S35 Kestrel and S70 Peregrine. No source lists an S135.
- Default PLC address: `192.168.1.69` on the S7, `192.168.1.199` on the S15, S35 and S70. A site can differ. One S35 was on `192.168.0.x`.
- The real address is on the touchscreen: Menu, System, "Configure touchscreens PLC IP Address", Settings, Stations.
- The network cable goes into ports 2 to 5 of the Moxa switch in the control tower. The other end goes to the PC, or to the shop router.
- The add-machine form starts with no Loring model and an empty IP. Choosing a model fills its default address. Releases 1.3.38 to 1.3.40 preselected S7 and `192.168.1.69`, which is wrong for every other model.

**Setup the customer needs**

1. Read the PLC address on the touchscreen.
2. Put the PC in the same subnet. On a direct cable, set the Ethernet adapter to the PLC's first three numbers plus `.42`, mask `255.255.255.0`, no gateway. Through a router, the router must serve that subnet, or the PC needs a second address in it.
3. Run `Test-NetConnection <PLC IP> -Port 502` in PowerShell. `PingSucceeded` false points to the network. Ping true with `TcpTestSucceeded` false points to the wrong device or a closed port.
4. Enter the model, the PLC address and port 502 in First Crack.

**Rules for the reply**

- Do not tell the customer to change the PLC address. The touchscreen appears to reach the PLC at that address, and Cropster or other tools may rely on it. Move the PC into the roaster's subnet instead.
- A second address on a Windows adapter needs the first one set manually. With DHCP on, the Add button under Advanced is disabled. Have the customer copy the current address, mask, gateway and DNS from `ipconfig /all` first, and tell them how to switch back to automatic.
- If the shop Wi-Fi uses the same subnet as the roaster's cable, Windows may send the request over Wi-Fi. Turn Wi-Fi off for the test.

**Unverified**

- Where the Moxa switch sits in each model, and what port 1 carries.
- Whether changing the PLC address breaks the touchscreen. The rule above rests on the menu name alone.
- Whether the PLC answers ping.
- Whether the PLC ignores the unit id. Artisan uses 1 and Cropster uses 0, and both are in use. If a connect succeeds and the first read fails, try 0.
- A real read from a Loring. No customer has connected yet.

## Pratter Autonics

- Modbus RTU over RS-485, 9600 baud, 8N2, function 4, register 1000. BT is unit 1 and ET is unit 2. Preset `pratter_autonics`, from Artisan `Pratter/Autonics.aset`.
- The controller needs an RS-485 adapter. A USB serial adapter for a TC4 or HB roaster is TTL and opens the port without reaching the controller.
- A silent first read means, in order of likelihood: the adapter is not RS-485, the A and B wires are swapped or on the wrong terminals, or the controller's station number, baud rate or stop bits differ from the preset.
- Ask for a photo of the adapter, a photo of the controller's communication terminals, and the controller's communication settings.
- Do not move the customer to `pratter_plc` to test. Its BT read is the same and it enables heat writes.

## Case log

Add the newest case first. Keep customer names, emails and addresses out.

### 2026-12-23 Two temperature controllers from Artisan 2.8.4, Windows, 1.3.44

- **Symptom:** the Artisan import listed the machine as "manual setup" with a version message and no confirm checkbox, so it could not be selected.
- **Cause:** three separate blocks. Artisan up to 2.8.4 writes its version to the registry and later releases never remove it, and only 4.2.0 and 5.0.0 were accepted. The unit ids were saved under the old `input<n>slave` key. BT and ET used the formula `x/10`, which was treated as a sensor correction.
- **Settings:** Modbus RTU, 9600 8N1, function 4, register 0, signed, BT on unit 1 and ET on unit 2, tenths of a degree. No heat or air channels. The machine name was empty.
- **Fix:** all three are handled after 1.3.44. The values in the customer's exported `.aset` file map to a complete machine; the registry read on their PC and the serial connection were not tested.
- **Workaround on 1.3.44:** the custom entry tab is hidden, but the `besca_bsc_manual_v1` preset reads the same addresses with the same divider. It is unsigned, which only matters below 0 °C, and it is locked on Starter.
- **Open:** the customer has not connected yet.

### 2026-12-22 Giesen W45A/W60A, Windows, 1.3.41 (also 2026-12-14, 1.3.40)

- **Symptom:** Sentry FC-H, `validate_bt` / `invalid_bt`. One slow read (982 ms, 809 ms), then BT 0.0 on four reads in a row, then a reconnect and good values. In the first case the slow read also had BT and ET swapped.
- **Cause:** most likely a reply later than the 0.5 second receive timeout. The adapter asked again on the same connection, and snap7 handed each later request the reply to the one before it. A simulation with the W60A read plan gives the same swap, zeros and timings. It was not reproduced on a roaster or with the Windows driver.
- **Fix:** a timed-out reply now ends that S7 connection. Expect `read_failed_disconnected` with `failure_reason:timeout` instead of `invalid_bt`, and a gap of about 2 to 3 seconds.
- **Open:** why the PLC or the network paused for 0.8 seconds.

### 2026-12-14 Loring S35, Kaunas, Windows 10, 1.3.40

- **Symptom:** six `connect_failed` events (Sentry FC-N), each ending 256 ms after the connect started, with no error text.
- **Cause:** subnet mismatch, confirmed by the customer. The PC was on `192.168.1.x` and the PLC on `192.168.0.x`; ping returned "destination host unreachable". Whether the roaster's cable reaches the same router was not checked.
- **App defects found:** the S7 preselect, the lost socket error, one connect attempt, and an unsourced S135 model. All four are fixed after 1.3.40.
- **Ruled out:** a Modbus regression. `adapters/modbus.py` and pymodbus 3.14.0 did not change from 1.3.37 to 1.3.40, and the 1.3.40 sidecar connected to a local Modbus TCP server and read BT and ET with the Loring preset. That check ran on macOS from source; the Windows build was not tested.
- **Open:** the customer has not connected yet.

### 2026-12-14 Pratter Autonics, Kuala Lumpur, macOS, 1.3.38 and 1.3.40

- **Symptom:** about 100 `first_read_failed` events (Sentry FC-A, then FC-B). The serial port opened in 1.0 seconds and the first read got no reply from unit 1 or unit 2.
- **Cause:** not confirmed. The same FTDI adapter had read a TC4 roaster for another user days earlier, so a TTL adapter on an RS-485 controller is the leading explanation.
- **App defects found:** 1.3.38 reported the failure on every reconnect cycle. 1.3.40 reports it once.
- **Open:** adapter type, wiring and controller settings from the customer.
