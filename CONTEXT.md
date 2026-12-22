# Roast language

## Measurement

**Probe measurement**:
A temperature in physical units reported by the connected roaster or probe before application smoothing.
_Avoid_: Display temperature as a synonym for measurement source.

**Displayed roast curve**:
The temperature and RoR curve the operator sees after processing. It can differ from the probe measurements.
_Avoid_: Raw curve when the series has been smoothed.

**Drop mark**:
A record of the batch's discharge boundary, marked by the operator, by an acknowledged Replay discharge-open command, or estimated by automatic detection. A command-derived mark uses the roast clock and raw BT of the sample that issued the command. A temperature-derived mark is an estimate of discharge and does not directly observe the discharge door.
_Avoid_: Detection callback time as a synonym for discharge time. Acknowledgement time as a synonym for command time.

**Heat feedback**:
The heating value reported by the machine. It is distinct from a command issued by the application.
_Avoid_: Heat set.

**Heat set**:
A heating command applied by the application. A Replay plan reproduces these commands using its reference temperature or time cues. The operator-facing name for that power is Gas.
_Avoid_: Measured heating power as a replacement for recorded commands.

## Temperatures

**Temperature unit**:
Measurements, automatic detection and stored temperatures use °C. Display units apply at input and presentation. Temperature differences and RoR use the scale factor alone.

**BT**:
Bean temperature (빈 온도). The probe inside the drum.
_Avoid_: Exhaust or inlet temperature.

**ET**:
Exhaust temperature (배기 온도). The probe in the exhaust path.
_Avoid_: Bean temperature.

**IT**:
Inlet temperature (입구 온도). Used mainly on air roasters.
_Avoid_: Bean temperature, exhaust temperature.

**RoR**:
Rate of rise (온도 상승 속도), the slope of a temperature channel over the selected time window. Internal values use °C/min.
_Avoid_: A second temperature measurement.

## Phases

**Charge**:
투입. The moment beans enter the drum.
_Avoid_: The wait before that moment.

**TP**:
Turning point (최저점). BT has bottomed and starts rising again.
_Avoid_: Charge, drop.

**Dry end**:
건조 종료. Around 150°C.
_Avoid_: Yellowing.

**Yellowing**:
The moment the beans turn yellow.
_Avoid_: Dry end, Maillard.

**Maillard**:
마이야르 반응. The span where browning and flavor develop.
_Avoid_: The yellowing mark itself. The drying span before yellowing.

**FC**:
First crack (1차 크랙). The beans pop and make a sound.
_Avoid_: Second crack.

**FC Start / FC End**:
1차 크랙 시작 / 1차 크랙 종료. Both marks belong to first crack; the FC band spans them.
_Avoid_: Calling FC End second crack.

**SC**:
Second crack (2차 크랙).
_Avoid_: First crack.

**Drop**:
배출. Roasting ends and the beans leave the drum.
_Avoid_: The cooling that follows. Cooling is a different track.

## Controls

**Gas**:
화력. The operator's heating setting, expressed in the connected roaster's control unit, commonly percent. The application command is Heat set.
_Avoid_: Heat feedback. Airflow.

**Charge gas**:
투입 화력. The gas setting in effect when beans enter the drum. It may have been set before Charge.
_Avoid_: A command automatically issued on Charge.

**Airflow**:
배기 팬 세기.
_Avoid_: Damper. Gas.

**Drum speed**:
드럼 회전 속도.
_Avoid_: Airflow.

**Damper**:
배기 통로 개도.
_Avoid_: Airflow. The fan strength and the exhaust-path opening are different controls.

## Automatic control

**PID**:
비례·적분·미분 제어. Adjusts automatically from the error between target and actual.
_Avoid_: A manual gas step.

**PV**:
Process value. The measured actual.
_Avoid_: Set value.

**SV**:
Set value. The target.
_Avoid_: Process value.

**Lookahead**:
Control from a target ahead of now, to offset probe lag.
_Avoid_: Correcting only the current error.

**Feedforward**:
A correction applied before an error appears.
_Avoid_: Feedback.

**Feedback**:
A correction applied after an error appears.
_Avoid_: Feedforward.

## Software

**Reference roast**:
재현할 대상 프로파일.
_Avoid_: The live batch. The account profile.

**Profile source roast**:
기준 로스트. 프로파일에 표시할 곡선과 화력의 출처가 되는 완료된 로스트 기록이다.
_Avoid_: Reference roast. 또 다른 프로파일. A second heat plan stored on the profile.

**Recorded heat set**:
기록된 화력 명령. A Heat set from a reference roast, recorded with its elapsed time from Charge and BT. The Replay condition determines when to apply it again.
_Avoid_: Heat feedback. A future replay instruction.

**Replay plan**:
화력 재현 계획. An ordered set of Heat set instructions and their replay conditions for a batch. Door actions are not part of it: the hopper and discharge doors run from their own door cards, and a retired `fill_open` or `discharge_open` row in a stored plan is skipped. It is distinct from the record of the reference roast.
_Avoid_: Recorded heat set. A target temperature curve.

**Replay condition**:
화력 변경 조건. The selected criterion for applying a Heat set in a replay plan, such as elapsed time from Charge or reaching a BT on the rising side of TP.
_Avoid_: Recorded time and BT as simultaneous requirements. Elapsed time from TP as a synonym for elapsed time from Charge.

**Waiting period**:
대기 구간. From Drop, a restored wait or an interrupted roast until the next Charge. Its bottom evidence follows one rule for the Hopper-open action, Between-batch reheat, the between-batch Charge-temperature alarm and the automatic Charge hold: readings in the first minute never count, and that minute must pass on both the host clock and the sidecar read clock, counted from the first reading received in the period. Each reading counts once, and only BT above 0°C and below 400°C counts. The bottom is the lowest BT two consecutive readings reached; a rise is a reading 5°C above it. Each user decides which readings it admits, when it acts, and when the evidence starts over: a replaced connection starts it over for the hopper, reheat and the Charge hold, while the alarm keeps its bottom. For the hopper and reheat a replaced connection is a new sidecar connection epoch; while reconnecting they only stop admitting readings. The Charge hold starts over on any link loss, reconnect or change of machine.
_Avoid_: Cooling of the discharged coffee. The BBP recorded on a reference batch.

**Hopper-open action**:
투입문 열기. The hopper door card's automatic switch, independent of Replay assist. The target BT defaults to the selected reference's recorded Charge temperature; a value typed on the card replaces it until another reference is selected. It runs only before Charge, while the connected supported machine waits in preheating or standby. It opens only after the Waiting period's bottom is below the target and BT has risen back to the target and 5°C above that bottom, so neither the BT at Drop, a single dip, nor a wobble across the target can open it. A replaced connection starts the waiting period's evidence over. It is attempted once per waiting period; failure, timeout, abort, reconnect or an uncertain response does not mark Charge and never automatically retries the attempt. A successful acknowledgement can mark Charge using the command's captured send time and raw BT, subject to the same live waiting period. A manual hopper command ends automatic opening for that waiting period; a heat change does not. A replacement connection holds it until the switch is turned off and on. It does not confirm physical opening or bean movement. Stored replay plans may still hold a retired `fill_open` row; it is skipped and never runs.
_Avoid_: Detected bean entry. Confirmed door movement. A heater setpoint.

**Between-batch reheat**:
배치 사이 재가열. An optional control-panel switch with one operator heat value, in the machine's heater unit, and a reheat BT. The reheat BT is either typed, or counted down from the hopper card's Charge target by a typed offset; with no Charge target the second form gives none. After Drop BT falls, rebounds on the drum's residual heat, then falls again with the burner off. The heat is written once on that second fall and never on the first fall or the rebound. The rebound is the Waiting period's rise: two consecutive counted readings 5°C above its bottom. The peak is the highest BT two consecutive readings both reached after that, so one spike is not a peak. The second fall is confirmed by two consecutive readings 2°C or more under the peak. From then on, two consecutive readings at or under the reheat BT trigger the write; the two confirming readings count, so a reheat BT above the peak fires at the confirmation itself. A reheat BT the second fall never reaches, no rebound, a rebound under 5°C, or heat held after Drop so that BT keeps rising all mean no write: the operator sets the heat by hand. Without a reheat BT nothing is written between batches. Changing the reheat BT or heat, disabling control, an unwritable heater or invalid/stale BT discards the bottom, the rebound and the peak, including the cached reading; the first minute already served stays served. It never writes on a timer: after three minutes without a rebound it only reports the rebound as unconfirmed. A replaced connection restarts the search, so a wait already on its second fall does not fire. It never retries a failed write, a write still queued is cancelled when the operator takes the heater, and a manual heat change ends it for that waiting period; the next Drop starts it again. Reaching the hopper target without Charge keeps the heat and relies on the Charge-temperature alarm, which follows the hopper card's target. Between batches that alarm rings once, 5°C before the target, when two consecutive raw readings are there and above the Waiting period's bottom by a rise; the first batch, which has no bottom, keeps the held-in-band rule.
_Avoid_: PID. Automatic Charge. A heat setpoint that holds BT.

**Explicit machine disconnect**:
머신 연결 해제. A confirmed release of the roaster connection when the operator chooses Disconnect or removes the connected machine. Between Charge and Drop, this leaves an Interrupted roast.
_Avoid_: An unexpected loss of communication, a cancelled request, or closing a test connection.

**Interrupted roast**:
중단된 로스팅. A Charge with no Drop or End behind it when the app starts again, or when the operator disconnects mid-roast: beans may still be in the drum. A local marker written at Charge and cleared at Drop, End or reset detects it. No confirmation is asked. Until the next Charge, neither automatic hopper opening nor reheat runs, the preheat reheat included; the manual hopper button and manual heat work. Automatic Charge starts in the same hold as after a Drop.
_Avoid_: Roast recovery. The roast itself is not restored.

**Door interlock**:
문 인터록. The sidecar's own last line for automatic door opens, independent of the frontend's gates: it refuses an automatic hopper open within 60 seconds of the last discharge open, and an automatic discharge open within 180 seconds of the last hopper open, on its monotonic clock, per connection. Automation marks its opens; operator buttons are never refused by it.
_Avoid_: A phase check. The sidecar knows door commands, not Charge or Drop.

**Door shadow**:
문 섀도. The sidecar's own judgment of the Hopper-open action and the Discharge-open action, made from the readings it already takes and on its read clock alone. It writes nothing: the door cards still decide and send every open. Once per Waiting period or roast it records how its decision compares with the frontend's automatic open, as evidence for moving the judgment into the sidecar later.
_Avoid_: A second door command. The Door interlock, which refuses commands. A backup that opens the door when the frontend does not.

**Discharge-open action**:
배출문 열기. The discharge door card's automatic switch, independent of Replay assist. The target BT defaults to the selected profile's Drop temperature, else the reference's recorded Drop event, and stays empty without either; a typed value replaces it until another reference is selected. One physical command attempt, never before 180 seconds of roast time on both the host clock and the sidecar read clock (counted from the first reading seen in that session) and only after confirmed actual TP, with fresh valid BT observations continuously at or above the threshold for at least one second. Both the sidecar read-clock and receipt clock must span that second; adjacent readings and observation age must stay within 1.5 polling intervals. Missing timing, invalid/repeated/out-of-order readings, a below-threshold BT, or an interrupted Replay/TP/plan/session/connection reset confirmation. Elapsed ticks alone never complete it. It is attempted at most once per live Charge session, including view remount, reconnect, OFF/ON and Drop undo. A failed, timed-out, aborted, or uncertain delivery is never a Drop and is never automatically retried. Roast settings supply how far below the target BT one stirrer-on and one cooler-on run, under the same TP and 180-second gates. With discharge assist off, neither those outputs nor a later close run. They do not move the discharge. After an acknowledged open, the same settings wait before one discharge-close. That wait defaults to 10 seconds, and 0 closes on the next timer turn. Failure, timeout, abort, or assist off does not close, and a failed close is not retried. Acknowledged delivery marks Drop at the issuing sample and then applies the existing heat-off policy. It does not confirm physical opening. A later temperature detection does not move that boundary. A replacement connection holds it until the switch is turned off and on. Stored replay plans may still hold a retired `discharge_open` row; it is skipped and never runs.
_Avoid_: Automatic Drop detection. Confirmed door movement. A heater setpoint.

**Replay assist**:
기준 로스팅의 Heat set 명령을 시간·온도 조건에 맞춰 적용하는 운전 보조. 명령의 재현은 온도 커브나 향미 결과의 일치를 뜻하지 않는다.
_Avoid_: A manual gas change.

**Discharge decision audit**:
A durable record of a Replay discharge-open attempt, appended locally before dispatch and delivered to an append-only server table. It records the requested BT threshold and plan, raw probe BT recognized by the app, collection/receipt clocks and qualifying dwell observations. A correlated result records transport acknowledgement, failure, uncertainty or cancellation; it never confirms physical door movement. Frozen workspace/actor/session ids bind both events; the server supplies its own receipt time. Offline records remain pending across app restart until that same account/workspace can synchronize; a local record is not proof of server receipt. Only metadata delivery is retried. It survives roast save and Drop undo independently of the roast curve. Missing local audit storage or workspace identity blocks the automatic attempt without retrying it.
_Avoid_: A physical door sensor record. A tamper-proof incident report. A Sentry breadcrumb.

**Event mapping**:
기록된 화력 명령을 화력 재현 계획의 화력 변경 조건에 연결하는 것.
_Avoid_: A temperature-curve target as a synonym for a command's replay condition.

**Gas replay**:
기준 로스트에 있는 화력 값의 재생. 기계가 보고한 Heat feedback 곡선과는 구별되고, 프로파일은 그 값을 따로 두지 않는다.
_Avoid_: Replaying bean temperature as if it were the gas command. Heat recorded on a different roast. A second heat plan stored on the profile.

## Production

**Roast batch**: A quantity of green coffee roasted together in one physical cycle, from charge to discharge. Multiple roast batches may fulfill one production plan item.
_Avoid_: Production plan item.

**Production plan item**: Planned production of a specified coffee or blend recipe and quantity. A post-roast blend is fulfilled by roasting its components separately and blending them afterward.
_Avoid_: Roast batch.

**Order batch**: A production plan item created from open paid orders (`source = 'orders'`). Its unroasted slots count as planned output, which reduces roasting needs; it is not stock until roasted.
_Avoid_: Reserved stock. Treating planned output as roasted inventory.

**Production allocation**: The planned roasted grams of an order batch reserved for one order line. It links orders to batches for tracing and never moves stock.
_Avoid_: Stock reservation.

**Work order hold**: A manual stop on one plan batch with a reason. It blocks starting that batch until someone releases it, and never changes the batch status, planned output or stock.

**QC disposition**: The pass or fail decision on one saved roast, kept as history. A fail writes that roast's output off roasted stock and locks its weights; undoing it books the same grams back. Rework is a new batch planned from the reopened order demand, not a change to the failed roast.
_Avoid_: Deleting a failed roast or editing its output to zero.

**Packaging run**: One recorded packing of one product: units made, defective units, other loss and the roasts the packer declared. Several runs can cover one order's demand.
_Avoid_: Treating it as a shipment, or deducting roasted stock again at dispatch.

**Between-batch protocol (BBP)**: A procedure for managing the roaster's thermal condition between one batch's discharge and the next charge. It is distinct from cooling the discharged coffee. The BBP recorded on a reference batch ends at that batch's Charge.
_Avoid_: Cooling the roasted coffee. Treating the live wait and the reference batch's BBP as one curve.

**Reference batch**: The completed roast a profile recalls. Its BBP and its roast curve meet at its Charge.
_Avoid_: The live wait. A heat-replay plan.

## Quality

**Saved-roast correction**:
An operator's correction to a saved roast's charge weight, measured output or roast level.
_Avoid_: A new roast save, a rewrite of the recorded measurement series, or a Saved-record edit.

**Saved-record edit**:
An operator's change to an already saved roast's phase marks, notes, airflow, drum speed, or recorded Heater rows and their Heat set. A review edit and a history edit are both Saved-record edits and follow the same rules. Charge stays as recorded. The turning point can be moved but not removed. A history edit can move the Drop mark to a measured sample of the saved curve; the roast time, development and drawn curve of a roast that ended at Drop then end at that mark. A record with an End mark is drawn to End. The probe measurement series keeps every sample.
_Avoid_: Saved-roast correction. A new roast save. A rewrite of the probe measurement series. A Drop placed where the curve has no sample.

**Development time**:
1차 크랙 이후 배출까지의 시간.
_Avoid_: The whole roast duration. The Maillard span.
