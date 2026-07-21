# BMCU Firmware — Exhaustive Code Analysis

> **Provenance / assumption.** The request pointed to a Google Drive folder that is
> unreachable from this execution environment (the network policy blocks
> `drive.google.com`, and the `MyLearn` repository contained only a stub README).
> Based on the README marker "BMCU", this analysis targets the closest public
> source: the GPL‑2.0 firmware at `github.com/georgewoodall82/BMCU`
> (commit `9f02868`, "update README.md", 2024‑12‑15). **If the Drive folder holds a
> different fork or a newer revision, specific line numbers and a few details may
> differ**, but the architecture, protocol handling, and the class of security
> findings below are representative of the BMCU codebase family. Every finding
> cites the file/line it was drawn from so it can be re‑verified against your copy.

---

## 1. Executive Summary

**Purpose.** BMCU is open‑source firmware for a **DIY four‑channel Automatic Material
System (AMS)** — a multi‑colour filament changer — for Bambu Lab 3D printers
(A1 / A1 mini / P‑series). It runs on a **CH32V203C8T6** (a low‑cost 32‑bit RISC‑V
microcontroller) and makes a home‑built feeder impersonate a genuine Bambu AMS so the
printer will drive it for multi‑material prints.

**Problem it solves.** Bambu's official AMS is a closed, relatively expensive
accessory that communicates with the printer over a proprietary serial protocol
("BambuBus"). BMCU reverse‑engineers that protocol and re‑implements the AMS side:
it answers the printer's polling packets, reports filament presence/colour/type,
and physically feeds or retracts filament on command using four DC gear motors with
magnetic (AS5600) encoder feedback.

**Inputs.**
- **BambuBus serial frames** from the printer (USART1, 1.25 Mbaud, 9‑bit, even
  parity, half‑duplex over an RS‑485‑style transceiver) — heartbeats, motion
  commands, filament‑info queries, "set filament" writes, version/serial queries.
- **Four AS5600 magnetic rotary encoders** (bit‑banged I²C) measuring filament
  travel per channel.
- **Eight GPIO micro‑switches** — a "pull" (buffer/tension) key and an "online"
  (filament‑present) key per channel.
- **Persisted state** in on‑chip Flash (colours, names, temperatures, meters fed).

**Outputs.**
- **BambuBus response frames** back to the printer (DMA‑driven USART1 TX with a
  direction‑enable GPIO).
- **PWM to four H‑bridge motor channels** (TIM2/3/4) to feed/retract filament.
- **Five WS2812 RGB LED strings** (one system status LED + one per channel) as a
  bit‑banged status display.
- **Optional debug byte stream** on USART3 (115200).

**How it works (high level).** A cooperative super‑loop. USART1's RX interrupt
assembles and CRC‑checks incoming frames byte‑by‑byte into a buffer. The main loop
polls `BambuBus_run()`, which classifies the latest frame by type and dispatches to a
handler that mutates in‑RAM AMS state and emits a hand‑crafted response frame. On
each heartbeat/offline tick, `Motion_control_run()` reads the encoders and switches,
runs a per‑motor PID speed controller, and updates the LEDs. State that must survive
power‑off is written back to Flash when a "set filament" command arrives.

---

## 2. Architecture Analysis

**Overall style.** Bare‑metal, single‑threaded **super‑loop with one ISR**. No RTOS.
Hardware is driven through the CH32V (WCH) StdPeriph library plus a thin Arduino
compatibility layer (PlatformIO `framework = arduino`). The design is layered only by
convention (file per subsystem); there is no formal HAL abstraction and modules reach
directly into peripheral registers.

**Main components and responsibilities.**

| Component | Responsibility |
|-----------|----------------|
| `main.cpp` | Boot, peripheral bring‑up, the super‑loop, and LED orchestration glue. |
| `BambuBus.*` | Protocol engine: UART/DMA setup, RX frame assembly + CRC, packet classification, per‑type response builders, Flash‑backed AMS state model. **The heart of the firmware.** |
| `Motion_control.*` | Physical layer: PWM/H‑bridge setup, switch reading, encoder→distance/speed integration, per‑motor PID, and mapping protocol "motion intents" to motor actions and LED colours. |
| `many_soft_AS5600.*` | Bit‑banged I²C master that talks to **all four** encoders in lock‑step (parallel clocking) for speed. |
| `Flash_saves.*` | Erase/program on‑chip Flash to persist the AMS state struct. |
| `ws2812.*` | Cycle‑counted (NOP‑timed) bit‑bang driver for WS2812 addressable LEDs. |
| `time64.*` | Promotes Arduino's 32‑bit `millis()` to a 64‑bit monotonic clock to avoid ~49‑day rollover. |
| `Debug_log.*` | DMA‑driven diagnostic UART (USART3). |
| `main.h` | Shared includes and two register‑level busy‑wait delay macros. |

**Interaction / data‑flow diagram.**

```
                         ┌──────────────────────────────────────────┐
   Bambu Printer  ──────►│ USART1 RX ISR  (BambuBus.cpp: RX_IRQ)     │
   (BambuBus,            │  • byte-wise frame assembly + CRC8 header │
    1.25 Mbaud 9E1)      │  • sets BambuBus_have_data = length       │
        ▲                └───────────────┬──────────────────────────┘
        │ DMA TX (USART1)                │ buf_X[] (copied frame)
        │ + DE GPIO(PA12)                ▼
┌───────┴────────┐   ┌──────────────────────────────────────────────┐
│ package_send_  │◄──│  loop() → BambuBus_run()                      │
│ with_crc()     │   │   get_packge_type() → switch → send_for_*()   │
└────────────────┘   │   mutates data_save (AMS state model)         │
                     └───┬───────────────────────┬──────────────────┘
                         │ heartbeat / offline    │ Bambubus_save()
                         ▼                        ▼
              ┌───────────────────────┐   ┌───────────────────┐
              │ Motion_control_run()  │   │ Flash_saves()     │
              │  • MC_*_key_read()    │   │  0x0800F000       │
              │  • AS5600 dist/speed  │   └───────────────────┘
              │  • MOTOR_PID → PWM    │
              │  • RGB_set()          │
              └───┬───────────┬───────┘
                  ▼           ▼
        AS5600 ×4 (soft-I2C)  H-bridge PWM ×4 (TIM2/3/4) + WS2812 ×5
```

---

## 3. File‑by‑File Breakdown

### `platformio.ini`
- **Purpose.** Build configuration. Target `genericCH32V203C8T6`, `framework = arduino`,
  platform from the Community‑PIO‑CH32V fork.
- **Config.** `lib_deps = robtillaart/CRC@^1.0.3`; `build_flags = -D SYSCLK_FREQ_144MHz_HSI=144000000`
  (144 MHz core clock off the internal HSI oscillator — relevant because the WS2812 and
  soft‑I²C timings are hand‑tuned to that frequency).
- **Relationships.** Governs every source file; the CRC library is used only by `BambuBus.cpp`.

### `main.h`
- **Purpose.** Umbrella header: pulls in `ch32v20x.h`, Arduino, and every project header;
  defines `delay_any_us/ms` SysTick busy‑wait macros; declares `RGB_set()`.
- **Notes.** The `delay_any_*` macros are defined but effectively unused by the shipping
  path (the code uses `delayMicroseconds`/`delay`). `#include "AMCU.h"` and a Klipper
  file mentioned in the README are absent — evidence of an in‑progress refactor.

### `main.cpp`
- **Purpose.** Entry glue and the super‑loop.
- **Key functions.**
  - `setup()` — enables AFIO, remaps PD0/PD1 (frees the two extra GPIOs on this package),
    then `BambuBus_init()`, `DEBUG_init()`, `Motion_control_init()`, `RGB_init()`, and
    blanks all LEDs.
  - `loop()` — infinite `while(1)`: calls `BambuBus_run()`, and on **offline** drives
    `Motion_control_run(-1)` + red system LED; on **heartbeat** drives
    `Motion_control_run(0)` + blue system LED.
  - `RGB_init/update/set` — own the 5 WS2812 strings (system + 4 channels).
  - `T_to_tangle()` — an unused triangle‑wave helper (leftover animation code).
- **Relationships.** Depends on `BambuBus.*`, `Motion_control.*`, `ws2812.*`.

### `BambuBus.cpp` / `.h` (1111 lines — the core)
- **Purpose.** Implements the AMS side of BambuBus end‑to‑end.
- **Key data types.**
  - `struct _filament` — per‑slot model: `ID[8]`, RGBA colour, min/max temperature,
    `name[20]`, `meters`, `statu` (offline/online/NFC_waiting), `motion_set`
    (need_pull_back / need_send_out / on_use / idle), `pressure`.
  - `struct flash_save_struct data_save` — `_filament filament[4][4]` (4 virtual AMS ×
    4 slots), current filament index, `version`, and a `0x40614061` magic check word.
    Persisted at `0x0800F000`.
  - `enum package_type` — the 12 recognised frame classes.
  - `struct long_packge_data` — parsed header of the "long" (routed) packet variant.
- **Key functions.**
  - `RX_IRQ()` — the byte‑wise frame state machine (header detect `0x3D`, short/long
    length field selection via the `0x80` flag, incremental CRC8 over the header,
    completion → copy to `buf_X`).
  - `BambuBUS_UART_Init()` / `send_uart()` / `USART1_IRQHandler()` — USART1 at
    1.25 Mbaud 9E1, DMA1_Ch4 TX, PA12 as transceiver direction‑enable.
  - `get_packge_type()` — validates CRC16 then classifies by `buf[1]`/subtype or by the
    long‑packet `type` field; also latches the addressed AMS "personality"
    (`0x0700` = AMS08, `0x1200` = AMS lite).
  - Response builders: `send_for_Cxx` (motion‑short), `send_for_Dxx` (motion‑long),
    `send_for_Fxx` (online detect), `send_for_NFC_detect`, `send_for_long_packge_*`
    (MC‑online / filament / version+serial), `send_for_Set_filament`.
  - `set_motion()` — translates printer status/flag byte pairs into per‑slot motion
    intents, with different tables for AMS08 vs AMS lite.
  - `Bambubus_read/save()` and the getters/setters that the motion layer uses.
  - `BambuBus_run()` — the per‑iteration dispatcher plus heartbeat/motion timeouts and
    the deferred Flash save.
- **Constants.** Flash magic `0x40614061`; `Bambubus_version = 5`; CRC8 poly `0x39`
  init `0x66`, CRC16 poly `0x1021` init `0x913D`; hard‑coded identity/serial byte
  arrays ("STUDYONLY", "AMS08", "AMS_F102").

### `Motion_control.cpp` / `.h` (400 lines)
- **Purpose.** All physical actuation and sensing.
- **Key classes.**
  - `MOTOR_PID` — a PI(+D) controller with integral clamping ("对I限幅").
  - `_MOTOR_CONTROL` — per‑channel motion state machine wrapping a `MOTOR_PID`, with a
    watchdog stop‑time; `run(now_speed)` converts a speed setpoint into signed PWM.
- **Key functions.** `MC_PWM_init` (TIM2/3/4 PWM, complementary pin pairs per channel),
  `MC_PULL_key_*` / `MC_ONLINE_key_*` (switch GPIOs), `Motion_control_set_PWM`,
  `AS5600_distance_updata` (encoder→distance/speed with wrap handling and a first‑order
  speed filter; accumulates `meters`), `motor_motion_run` (maps `motion_set` → motor +
  LED), `Motion_control_run(error)` (the tick entry).
- **Constants.** `PWM_lim = 1000`; encoder wheel `D = 7.5 mm`; PID `P=40, I=1, D=0`;
  `speed_filter_k = 300`.

### `many_soft_AS5600.cpp` / `.h` (266 lines)
- **Purpose.** Software (bit‑banged) I²C master driving four AS5600 encoders **in
  parallel** — one shared clock, four simultaneously sampled data lines — via macros
  `SET_H/SET_L` that write all four ports in a loop.
- **Key class.** `AS5600_soft_IIC_many` with heap arrays for per‑device port/pin/state,
  `updata_stu()` (magnet status), `updata_angle()` (12‑bit raw angle), and low‑level
  `start/stop/write/read/wait_ack`.
- **Constants.** AS5600 addr `0x36`, raw‑angle reg `0x0C`, status reg `0x0B`; `iic_delay = 3 µs`.

### `Flash_saves.cpp` / `.h` (82 lines)
- **Purpose.** `Flash_saves(buf, length, address)` — unlock, erase `length/4096` pages,
  program half‑words, lock; interrupts disabled across the operation.
- **Constants.** `FLASH_PAGE_SIZE = 4096`. Also a large block of dead/leftover globals
  (`Fadr 0x08020000`, `buf[Fsize]`, protection words) that the active path never uses.

### `ws2812.cpp` / `.h` (87 lines)
- **Purpose.** Bit‑bang WS2812 driver. `set_RGB` pre‑expands each colour byte into a
  3‑bits‑per‑bit GRB pattern; `updata()` clocks it out with a fixed 40‑`__NOP()` inter‑bit
  delay tuned for 144 MHz; `RST()` holds low 50 µs for latch.

### `time64.cpp` / `.h`
- **Purpose.** `get_time64()` extends `millis()` to 64 bits by detecting 32‑bit wrap.

### `Debug_log.cpp` / `.h`
- **Purpose.** DMA‑driven USART3 debug output at 115200; RX ISR reads and discards.
  Enabled by `#define Debug_log_on`.

---

## 4. Class and Function Analysis (selected, load‑bearing)

### `RX_IRQ(unsigned char data)` — `BambuBus.cpp:108`
- **Purpose.** Reassemble a framed packet from the UART byte stream and validate its
  header CRC8.
- **Input.** One received byte (called once per RX interrupt).
- **Output (side effects).** Fills `BambuBus_data_buf[]`; on completion copies `length`
  bytes to `buf_X[]` and sets `BambuBus_have_data = length`.
- **Internal logic.** Static `_index` state machine. On `0x3D` start byte, restart CRC8
  and set header length/CRC offsets. At index 1, the top bit (`0x80`) of byte 1 selects
  the *short* header (len@2, crc@3) vs *long* header (len@4, crc@6). It CRC‑checks the
  header, then keeps buffering until `_index >= length`. Guards `_index >= 999`.
- **Dependencies.** `_RX_IRQ_crcx` (CRC8 `0x39/0x66`), globals `BambuBus_data_buf`,
  `buf_X`, `BambuBus_have_data`.
- **Flow.** `0x3D → [flags] → … → len byte → … → header CRC8 (bail on mismatch) → …
  payload … → complete → publish`.
- **Risk.** `length` is a single unvalidated payload byte (≤255) and buffers are 1000 B,
  so a direct overflow is avoided — but the **body CRC16 is *not* checked here**; that
  happens later, so malformed but header‑valid frames still reach handlers (see §9).

### `get_packge_type(buf, length)` — `BambuBus.cpp:426`
- **Purpose.** Gate on CRC16, then classify the frame and latch the emulated AMS address.
- **Input.** Assembled frame + its length. **Output.** A `package_type`.
- **Logic.** `package_check_crc16()` first (returns `NONE` on failure). For `buf[1]==0xC5`
  short frames, switch on `buf[4]` subtype. For `buf[1]==0x05` long frames, parse the
  routed header, latch `BambuBus_address` from `target_address`, switch on `type`.
- **Dependency.** `crc_16`, `printer_data_long`.

### `send_for_Set_filament(buf, length)` — `BambuBus.cpp:1011`
- **Purpose.** Persist printer‑supplied slot metadata (ID, colour, temps, name).
- **Input.** Frame whose `buf[5]` encodes AMS+slot, followed by the payload.
- **Output.** Writes into `data_save.filament[...]`, ACKs, flags a Flash save.
- **Internal logic.** `AMS_num = read_num & 0xF0; read_num = read_num & 0x0F;` then
  `memcpy` into `data_save.filament[AMS_num][read_num].*`.
- **Defect (critical).** The AMS index is masked with `0xF0` instead of shifted
  (`>> 4`). `filament` is `[4][4]`, but `AMS_num` here ranges over `{0,16,32,…,240}` and
  `read_num` over `0..15` — both far outside bounds. A crafted frame yields an
  **out‑of‑bounds write of attacker‑controlled bytes** (see §9, Finding 1).

### `set_motion(AMS_num, read_num, statu_flags, fliment_motion_flag)` — `BambuBus.cpp:527`
- **Purpose.** Map printer state transitions to per‑slot motion intents (feed / retract /
  in‑use / idle), with separate truth tables for AMS08 (`0x700`) and AMS lite (`0x1200`).
- **I/O.** Reads packet fields; writes `motion_set`, `pressure`, `BambuBus_now_filament_num`.
- **Note.** `read_num` is range‑checked (`< 4` / `== 0xFF`) in most branches, but
  `AMS_num` is **not**, and callers pass it straight from the wire → OOB indexing.

### `class MOTOR_PID` / `_MOTOR_CONTROL::run()` — `Motion_control.cpp:65,130`
- **Purpose.** Closed‑loop speed control per motor. Setpoint from `motion` (send=+10,
  slow=+2, pull=−10 mm/s), error = `now_speed − speed_set`, PI(+D) → PWM with a ±200
  deadband kick and ±1000 clamp; watchdog zeroes `motion` after `motor_stop_time`.
- **Defects.** `run()` uses a **`static uint64_t time_last` shared by all four
  instances**, so `dt` is wrong whenever control interleaves across channels; and the
  deadband `if(x>10)…else if(x<10)…else x=0` makes the `x==10` case the only "zero"
  branch (logic smell). See §6/§13.

### `AS5600_soft_IIC_many::read_iic(bool ack)` — `many_soft_AS5600.cpp:195`
- **Purpose.** Clock in one byte from **all four** encoders simultaneously, shifting each
  into its own `data[j]`. Parallelism is the whole point — 4× throughput vs sequential.
- **Dependency.** Direct GPIO `INDR`/`BSHR`/`BCR` register access per device.

### `Flash_saves(buf, length, address)` — `Flash_saves.cpp:34`
- **Purpose.** Persist a RAM struct to Flash. **Defect:** `page_num = length / 4096`; the
  saved struct is < 4 KB, so `page_num == 0` and **no page is ever erased** before
  programming. Half‑word programming into non‑erased Flash cannot set bits back to 1, so
  saves after the first are unreliable (see §9 Finding 4 / §6).

---

## 5. Execution Flow

**Entry points.** Hardware reset → CRT/startup → Arduino core → `setup()` → `loop()`.
The one asynchronous entry is `USART1_IRQHandler()` (RX/TC), with `USART3_IRQHandler()`
for debug.

**Sequence.**
1. `setup()` brings up AFIO + PD0/1 remap, initialises BambuBus (reads persisted state
   or seeds default colours, configures USART1+DMA), debug UART, motion hardware
   (PWM, switches, four encoders), and LEDs; blanks LEDs.
2. `loop()` spins:
   - `BambuBus_run()`:
     - If `BambuBus_have_data`: `get_packge_type()` (CRC16 gate + classify) → dispatch to
       the matching `send_for_*()`, which mutates `data_save` and DMA‑sends a response.
     - Update heartbeat/motion timeouts; if a save was requested, `Bambubus_save()`.
     - Return the packet type (or `ERROR` when the heartbeat window lapses = offline).
   - Main loop reacts: **offline** → `Motion_control_run(-1)` + red LED; **heartbeat** →
     `Motion_control_run(0)` + blue LED.
3. `Motion_control_run(error)` each tick: read switches, update encoder distance/speed,
   set per‑slot online status, then `motor_motion_run()` picks a motor action from the
   current slot's `motion_set` and runs all four PID loops → PWM; LEDs updated.
4. Interrupt path: every RX byte → `RX_IRQ()` assembles frames independently of the loop.

**Call‑flow diagram.**

```
reset
 └─ setup()
     ├─ BambuBus_init() ─ Bambubus_read()/defaults ─ BambuBUS_UART_Init()
     ├─ DEBUG_init()
     ├─ Motion_control_init() ─ MC_PWM_init / keys / AS5600.init
     └─ RGB_init()
 └─ loop()  ──────────────── while(1) ───────────────────────────────┐
     └─ BambuBus_run()                                               │
         ├─ (ISR) RX_IRQ() ── fills buf_X, sets have_data            │
         ├─ get_packge_type() ── CRC16 + classify                    │
         ├─ send_for_Cxx/Dxx/Fxx/NFC/long_*/Set_filament()           │
         │      └─ package_send_with_crc() ─ send_uart() ─ DMA TX     │
         ├─ heartbeat/motion timeouts, Bambubus_save()               │
         └─ return package_type ─────────────────────────────────────┘
     └─ Motion_control_run(0|-1)
         ├─ MC_PULL_key_read / MC_ONLINE_key_read
         ├─ AS5600_distance_updata() ─ add_filament_meters()
         └─ motor_motion_run() ─ MOTOR_CONTROL[i].run() ─ set_PWM()
```

---

## 6. Algorithm Analysis

1. **Streaming frame assembler + CRC8 header check (`RX_IRQ`).** O(1) work per byte,
   O(n) per frame of length n; O(1) extra state. Optimal for an ISR. Weakness: single
   buffer, no double‑buffering (race with the consumer — §13).
2. **CRC8 (header) / CRC16‑CCITT variant (body).** Standard table/bitwise CRC from
   `robtillaart/CRC`. O(n). Correct choice for a noisy half‑duplex bus.
3. **Parallel soft‑I²C (`many_soft_AS5600`).** Clever: amortises the bit‑bang cost across
   4 devices by sharing SCL and sampling 4 SDA lines per clock. Time O(bytes) instead of
   O(4·bytes). Cost: all devices must share timing and a stuck line on one device is
   partially masked by per‑device `error[]` flags.
4. **Encoder → distance/speed integration (`AS5600_distance_updata`).** Handles 12‑bit
   wrap (`±4096`), converts counts→mm via `π·D/4096`, and low‑pass filters speed with a
   time‑constant blend `T = k/(t+k)`. O(1) per channel. Reasonable; accuracy depends on
   loop jitter since `dt` comes from `millis()` (1 ms resolution).
5. **PI(+D) motor control (`MOTOR_PID`).** Textbook PID with integral clamp and output
   saturation, plus a static‑friction deadband kick (±200). O(1). Bugs: shared `time_last`
   across instances; deadband branch logic (§4).
6. **Flash persistence.** Erase‑then‑program. **Algorithmic defect:** page count computed
   as `length/PAGE_SIZE` truncates to 0 for a sub‑page struct → no erase. Fix: erase
   `ceil(length/PAGE_SIZE)` pages, or at least 1.
7. **WS2812 encoding.** Each colour bit pre‑expanded to a fixed 3‑bit cell, emitted with
   NOP‑calibrated timing. O(24) per LED. Fragile against clock/optimisation changes.

**Complexities (summary).** Every hot path is O(1) or O(n) in bytes/channels; memory is
statically bounded except the one‑time heap allocations in the encoder/LED constructors.
There are no super‑linear algorithms.

---

## 7. Data Structures

- **`_filament` / `flash_save_struct` (`data_save`)** — the AMS state model, a fixed
  `[4][4]` array of slots plus bookkeeping and a magic word. *Chosen* for O(1) indexed
  access and trivial `memcpy` persistence. *Drawback:* raw indexing with wire‑supplied
  indices and no bounds checks is the root of the memory‑safety findings (§9). A safer
  design would wrap access in `filament_at(ams, slot)` with validation.
- **`BambuBus_data_buf[1000]` / `buf_X[1000]`** — fixed RX assembly + hand‑off buffers.
  Simple and allocation‑free; but a single `buf_X` shared between ISR and loop is a race.
  *Alternative:* ping‑pong buffers or a lock‑free ring with an index handshake.
- **Static response templates** (`Cxx_res`, `Dxx_res`, `long_packge_*`, `F01_res`, …) —
  pre‑baked frames patched in place before send. *Benefit:* zero formatting cost, tiny
  code. *Drawback:* magic‑number heavy, hard to maintain, and several are only partially
  understood (commented‑out alternates litter the file).
- **Parallel arrays in `AS5600_soft_IIC_many`** (`port_SDA[]`, `pin_SDA[]`, `error[]`,
  `raw_angle[]`, …) — structure‑of‑arrays, ideal for the "operate on all four at once"
  inner loop. *Alternative:* array‑of‑structs would be cleaner but hurt the parallel
  bit‑bang locality.
- **`long_packge_data` (`#pragma pack(1)`)** — packed header overlaid on the wire buffer.
  Note it contains a `uint8_t *datas` pointer, so `sizeof` and the `memcpy(...,11)` of
  the header rely on exact layout assumptions (fragile across compilers/architectures).

---

## 8. Dependency Analysis

| Dependency | Purpose | Assessment |
|-----------|---------|------------|
| **CH32V/WCH StdPeriph headers** (`ch32v20x*.h`) | Register/peripheral access (USART, DMA, TIM, FLASH, GPIO). | Required; vendor‑standard. |
| **PlatformIO platform** `Community-PIO-CH32V` (git URL, unpinned) | Toolchain + core for CH32V. | **Risk:** pulled from a git `HEAD`, not a released/pinned version → non‑reproducible builds and supply‑chain exposure. Pin a tag/commit. |
| **Arduino framework (CH32V core)** | `millis()`, `digitalRead/Write`, `pinMode`, pin‑name helpers. | Convenience layer; fine, though the code often bypasses it for raw registers. |
| **`robtillaart/CRC@^1.0.3`** | CRC8/CRC16 for BambuBus framing. | Legitimate, small, widely used. `^1.0.3` allows minor drift — acceptable, but pin for reproducibility. |

**Unnecessary / dead.** `Flash_saves.cpp` carries a block of unused globals (`Fadr`,
`buf[Fsize]` ≈ 1 KB RAM, protection words, `TestStatus`), and `main.cpp` has unused
helpers (`T_to_tangle`, `R/G/B`). The README references `Klipper.*` and `AMCU.h` that
don't exist in this tree.

**Outdated / risky.** The unpinned platform git URL is the main supply‑chain concern.
No networked/crypto libraries are present, so classic CVE exposure is minimal; the risk
is build‑time, not runtime.

---

## 9. Security Review

> **Threat model.** This is bus‑attached firmware with **no authentication by design** —
> it trusts whatever speaks BambuBus on its wire. The realistic adversary is a malicious
> or malfunctioning device on the same bus, a compromised/spoofed printer controller, or
> fault‑injected/garbled frames. "Remote" here means "anything on the serial bus," not
> the Internet. There is no network stack, no filesystem, no shell — so web‑class
> vulnerabilities (SQLi/XSS) are **not applicable**; memory safety and protocol parsing
> are the real attack surface.

### Finding 1 — Out‑of‑bounds write from `set_filament` index masking — **Critical**
- **Where.** `BambuBus.cpp:1011‑1027` (`send_for_Set_filament`).
- **Description.** `AMS_num = buf[5] & 0xF0` (should be `>> 4`); the value (0…240) then
  indexes `data_save.filament[AMS_num][read_num]`, an array bounded at `[4][4]`, and
  several `memcpy`s write attacker‑controlled bytes (ID, name up to 20 B, colours,
  temps) there.
- **Impact.** Attacker‑controlled **out‑of‑bounds write** across RAM → memory
  corruption, state/global overwrite, potential control‑flow hijack or crash. Highest‑
  severity issue in the codebase.
- **Fix.** `uint8_t AMS_num = (buf[5] >> 4) & 0x03; uint8_t read_num = buf[5] & 0x03;`
  and reject frames whose indices exceed `max_filament_num`. Validate `length` covers the
  fields before copying.

### Finding 2 — Unvalidated AMS/slot indices in every long/motion handler — **High**
- **Where.** `send_for_long_packge_filament` (`:918`, `datas[0]/[1]` → `filament[AMS_num][filament_num]`),
  `send_for_Dxx` (`:706`, `buf[5]`), `set_motion` (`:527`, `AMS_num` unchecked),
  `set_motion_res_datas` (`:502`), `get_filament_left_char` (`:484`).
- **Description.** AMS/slot numbers are taken directly from the wire and used as array
  indices (and as `memcpy` sources) without range checks.
- **Impact.** Out‑of‑bounds **reads** (info disclosure of adjacent RAM leaked back to the
  printer) and further OOB writes/state corruption; potential hard fault (DoS on the
  print).
- **Fix.** Centralise access behind a bounds‑checked accessor; drop frames with indices
  ≥ 4. Reject frames shorter than the field offsets each handler reads.

### Finding 3 — Asynchronous DMA transmit of a stack buffer — **High (correctness/DoS)**
- **Where.** `send_for_Fxx` (`:832`) builds `F00_res[4*sizeof(F01_res)]` **on the stack**
  and passes it to `package_send_with_crc → send_uart`, which starts a **non‑blocking**
  DMA1_Ch4 transfer (`BambuBus.cpp:178`) and returns immediately. The function then
  returns, freeing the stack frame while DMA is still reading it.
- **Description.** Classic use‑after‑scope: DMA races the stack. Under load the printer
  receives corrupted online‑detect responses; worst case the stack region is reused
  before/while DMA reads it.
- **Impact.** Intermittent protocol corruption, failed enumeration, hard‑to‑debug field
  failures. Not attacker‑controlled memory disclosure, but a real reliability/robustness
  defect.
- **Fix.** Use a static/global TX buffer for all responses, or block until the prior DMA
  completes before the buffer goes out of scope.

### Finding 4 — Flash persistence never erases (data‑integrity) — **Medium**
- **Where.** `Flash_saves.cpp:39` (`page_num = length / FLASH_PAGE_SIZE` → 0 for the
  ~0.8 KB struct; erase loop body never executes).
- **Impact.** After the first write, bits can only be cleared, not set, so persisted AMS
  state becomes corrupt/stale across saves — filament colours/meters silently wrong.
  Reliability and data‑integrity issue rather than a classic exploit.
- **Fix.** `uint32_t page_num = (length + FLASH_PAGE_SIZE - 1) / FLASH_PAGE_SIZE;` and
  verify the readback (the verification block is commented out).

### Finding 5 — Body CRC16 not enforced before some state reads — **Medium**
- **Where.** `RX_IRQ` validates only the **header** CRC8; `get_packge_type` checks CRC16,
  but classification of the long‑packet address (`BambuBus_address` latch at `:458‑465`)
  happens *after* the CRC16 gate, which is good — however several handlers then trust
  payload **lengths** implicitly. Combined with Findings 1‑2, a header‑valid frame with a
  correct CRC16 but hostile field values is fully trusted.
- **Impact.** Enables Findings 1‑2 with a legitimately‑CRC'd frame; broadens the attack
  surface for a bus‑resident adversary.
- **Fix.** Add explicit per‑type minimum‑length checks; treat all wire fields as untrusted.

### Finding 6 — Identity/serial spoofing constants — **Low (by design, note for awareness)**
- **Where.** `online_detect_num*`, `F01_res` (`:824‑831`), `serial_number = "STUDY0ONLY"`,
  `long_packge_version_serial_number` ("STUDYONLY"), `AMS08`/`AMS_F102` name blobs.
- **Description.** Hard‑coded identifiers make the device impersonate a genuine AMS. These
  are **not secrets/credentials** (nothing to leak), but they are spoofed‑identity
  material; the "STUDY…ONLY" strings and the README's GPL‑2.0 **non‑commercial** clause
  signal the authors intend research/study use only.
- **Impact.** Legal/warranty/compatibility rather than technical compromise.
- **Fix.** None technical; respect the licence and Bambu's terms.

### Finding 7 — `new`/`delete` (not `delete[]`) on arrays + never‑freed singletons — **Low**
- **Where.** `ws2812.cpp:21` (`delete RGB_buf`), `many_soft_AS5600.cpp` destructor
  (`delete` on `new[]` arrays).
- **Impact.** Undefined behaviour *if* these objects were ever destroyed — in practice
  they are file‑scope singletons that live forever, so it never triggers. Still a latent
  bug and a leak pattern.
- **Fix.** Use `delete[]`; better, use fixed‑size arrays (no heap at all on an MCU).

### Non‑applicable classes (stated explicitly, per request)
- **SQL Injection / XSS / template injection** — N/A (no DB, no HTML, no web layer).
- **Command injection / RCE via shell / unsafe deserialization (pickle/etc.)** — N/A
  (no OS, no interpreter, no serializer). The closest analogue to "unsafe
  deserialization" is the unchecked binary‑frame parsing covered by Findings 1‑2/5.
- **Path traversal** — N/A (no filesystem).
- **Hardcoded credentials / API keys / tokens** — **None found.** The only hard‑coded
  strings are the AMS identity blobs of Finding 6.
- **Insecure cryptography** — N/A: CRC is used for *integrity against noise*, correctly;
  it is **not** and does not claim to be a security/authentication mechanism.
- **Sensitive data exposure** — limited to the OOB reads of Finding 2 (adjacent RAM
  echoed to the printer). No PII/secrets are stored.

**Security posture summary.** The exploitable surface is **binary protocol parsing with
zero input validation**. Findings 1 and 2 are the ones to fix first; both are simple,
localized bounds/masking corrections.

---

## 10. Reverse Engineering Analysis

The code is **not obfuscated, packed, or encrypted** — it is ordinary (if
comment‑sparse and magic‑number‑heavy) C++ with Chinese comments. The "reverse
engineering" content is the **protocol itself**, which the authors reconstructed from
captured printer↔AMS traffic (the README credits testers for "providing communication
data"). Reconstructed protocol model:

- **Physical.** Half‑duplex serial, **1.25 Mbaud, 9‑bit word, even parity, 1 stop**, with
  a GPIO (PA12) toggling an RS‑485‑style transceiver's direction around each TX.
- **Framing.** Start byte `0x3D`. Byte 1 carries a type/flag nibble; bit `0x80` selects a
  **short header** (length@2, CRC8@3) or **long/routed header** (length@4, CRC8@6). The
  header is protected by **CRC8 (poly 0x39, init 0x66)**; the whole frame ends with
  **CRC16 (poly 0x1021, init 0x913D)**.
- **Short frames (`buf[1]==0xC5`)** carry AMS control keyed by `buf[4]`: `0x03/0x04`
  filament motion (short/long), `0x05` online‑detect, `0x06` REQx6, `0x07` NFC detect,
  `0x08` set‑filament, `0x20` heartbeat.
- **Long frames (`buf[1]==0x05`)** are routed (source/target address, type) and carry
  bulk data: `0x21A` MC‑online, `0x211` filament info, `0x103/0x402` version+serial.
- **Two AMS "personalities"** are emulated by target address: `0x0700` = **AMS08**,
  `0x1200` = **AMS lite** (note the sign flip on reported `meters` between them at
  `:511‑518` — the two product lines report travel with opposite polarity).
- **Motion semantics** were recovered as `(status_flag, motion_flag)` → intent pairs, with
  distinct tables per personality (`set_motion`, `:527‑609`) — e.g. AMS08 `03/00`=feed‑out,
  `07/00`=retract; AMS lite `03/BF`=feed‑out, `03/3F`=retract.

**Hidden/incomplete functionality.** Large commented‑out blocks (`Dxx_res2`, `REQx6`,
`NFC_detect_run`, alternate `C_test` payloads) reveal **partially reverse‑engineered
features** — NFC filament‑spool detection and a secondary detect‑response path — that are
staged but disabled. Reconstructed intent: full NFC/RFID spool recognition parity with
the genuine AMS, not yet trusted enough to enable.

Readable pseudocode for the core dispatch:

```
on each frame F that passes CRC16:
    t = classify(F)                       # by short-subtype or long-type
    latch emulated AMS address from F     # 0x700=AMS08, 0x1200=AMS lite
    switch t:
      heartbeat            -> refresh online deadline
      motion_short/long    -> update per-slot motion intent; reply status
      online_detect        -> reply 4 slot identities
      set_filament         -> store colour/name/temp; schedule flash save
      long: filament/version/mc_online -> reply bulk record
```

---

## 11. Network and External Communications

- **No IP networking.** There are **no URLs, domains, IP addresses, HTTP/REST endpoints,
  webhooks, or cloud services** in the firmware. (The only URLs anywhere are in
  `platformio.ini` — the toolchain git URL — and the README's project links; neither is
  contacted at runtime.)
- **External interfaces are all local buses:**
  - **USART1 (BambuBus)** ↔ the printer — the sole command/control channel. Data
    exchanged: heartbeats, motion commands, filament identity/colour/temperature,
    version/serial, online/NFC detect. Bidirectional, DMA‑driven TX.
  - **Soft‑I²C** ↔ four AS5600 encoders — reads angle/status registers only.
  - **USART3 (debug)** — outbound diagnostics at 115200; RX bytes are read and discarded.
  - **GPIO** — 8 switches in, 4 PWM motor pairs out, 5 WS2812 data lines out.
- **Data transmitted off‑device:** only what goes back to the printer over BambuBus
  (device identity + filament state) and the debug UART. Note Finding 2: OOB reads can
  cause **adjacent RAM to be transmitted to the printer** in malformed‑input cases.

---

## 12. Configuration Analysis

- **Build‑time configuration (the primary mechanism).**
  - `platformio.ini`: board `genericCH32V203C8T6`, `-D SYSCLK_FREQ_144MHz_HSI=144000000`
    (144 MHz clock — timing‑critical for WS2812/soft‑I²C), CRC lib version.
  - `Bambubus_version` (`BambuBus.h:5`, currently `5`) — bumping it invalidates saved
    Flash state (forces re‑init to defaults).
  - `#define Debug_log_on` (`Debug_log.h:4`) — compiles the debug UART in/out.
  - `#define _Bambubus_DEBUG_mode_` (referenced at `BambuBus.cpp:325`) — when defined,
    forces all slots `online` at init (test convenience). **Ship with this undefined.**
- **Runtime "configuration"** is the persisted `flash_save_struct` at `0x0800F000`
  (colours, names, temps, meters), validated by magic `0x40614061` + version.
- **Environment variables / config files / secrets manager:** **none** — this is bare
  metal; there is no `.env`, no secrets store, and (correctly) no secrets to store.
- **Feature flags:** the `#define`s above plus the large commented‑out feature blocks
  (NFC path) act as ad‑hoc flags. There is no structured configuration abstraction.
- **Hard‑coded pin map** is effectively configuration and is scattered across
  `Motion_control.cpp` (PWM/keys/encoder pins) and `main.cpp` (LED pins) — centralising
  it into one board header would help portability across BMCU PCB revisions.

---

## 13. Performance Analysis

- **Hot path cost is dominated by bit‑banging**, not computation. `WS2812::updata()`
  busy‑waits ~40 NOPs per bit × 24 bits × 5 strings with interrupts *enabled*; a
  well‑timed RX interrupt can jitter the LED waveform. Encoders' soft‑I²C uses fixed 3 µs
  delays. These are acceptable but are the main CPU sinks.
- **Redundant / wasteful.**
  - `Flash_saves.cpp` reserves `buf[Fsize]` (~1 KB) and other globals that are never used
    — pure RAM waste on a 20 KB‑class part.
  - Response builders re‑`memcpy` static templates every call; negligible but avoidable
    for the hot `Dxx` path.
  - `send_uart()` calls `DMA_DeInit`+`DMA_Init` on every transmit instead of just
    reloading address/count — extra register churn per frame.
- **Memory concerns.**
  - Two 1000‑byte frame buffers + static response templates dominate `.bss`. Fine for the
    part, but the **shared `buf_X`** (ISR writes, loop reads with no double‑buffer) is a
    correctness risk under back‑to‑back frames (§7).
  - Heap is used once at boot (encoder/LED ctors) and never freed — acceptable only
    because objects are singletons; still, prefer static arrays.
- **Control‑loop timing.** `dt` derives from `millis()` (1 ms granularity) and the shared
  `time_last` bug in `_MOTOR_CONTROL::run()` corrupts per‑motor `dt`. This degrades PID
  quality (jerky feed/retract) more than it costs CPU.
- **Improvements (ranked).** (1) Fix the `time_last`/`dt` and Flash‑erase bugs — they hurt
  *behaviour*, not just speed. (2) Double‑buffer RX. (3) Replace `DMA_DeInit/Init` per
  frame with a lightweight reload. (4) Drop dead globals to reclaim RAM. (5) Consider
  moving WS2812 to SPI/DMA to remove the NOP busy‑wait.

---

## 14. Refactoring Suggestions

**A. Bounds‑checked slot access (fixes Findings 1‑2, biggest win).**
```cpp
// before (BambuBus.cpp:1013)
uint8_t read_num = buf[5];
uint8_t AMS_num  = read_num & 0xF0;   // BUG: should be >>4; unbounded index
read_num = read_num & 0x0F;
memcpy(data_save.filament[AMS_num][read_num].ID, buf + 7, 8);

// after
static inline bool slot_ok(uint8_t a, uint8_t s){ return a < 4 && s < 4; }
uint8_t AMS_num  = (buf[5] >> 4) & 0x0F;
uint8_t read_num =  buf[5]       & 0x0F;
if (!slot_ok(AMS_num, read_num) || length < 23 + 20) return;   // validate first
memcpy(data_save.filament[AMS_num][read_num].ID, buf + 7, 8);
```

**B. Static TX buffer (fixes Finding 3).**
```cpp
// before (send_for_Fxx): stack buffer handed to async DMA
uint8_t F00_res[4 * sizeof(F01_res)];
...
package_send_with_crc(F00_res, sizeof(F00_res));   // DMA reads freed stack

// after: module-static buffer outlives the DMA transfer
static uint8_t F00_res[4 * sizeof(F01_res)];
```

**C. Correct Flash erase (fixes Finding 4).**
```cpp
uint32_t page_num = (length + FLASH_PAGE_SIZE - 1) / FLASH_PAGE_SIZE; // ceil, ≥1
```

**D. Per‑instance PID timing (fixes the shared‑`time_last` bug).**
Move `time_last` from a `static` local in `run()` to a member of `_MOTOR_CONTROL`.

**E. Design/maintainability.**
- Introduce a `board.h` centralising every pin/timer/DMA assignment (portability across
  BMCU PCB revisions).
- Replace `delete`→`delete[]`, or better, use fixed‑size arrays and eliminate heap.
- Name the protocol magic numbers (`enum` for subtypes/types/addresses; named response
  templates) — the file is currently readable only with a packet capture beside it.
- Delete dead code (`Flash_saves` globals, `T_to_tangle`, commented alternates) or move
  the staged NFC work behind a real feature flag.
- Add explicit per‑type length validation at the top of each `send_for_*`.

**F. Readability.** Consistent English comments, `constexpr` instead of `#define` for
typed constants, and small helpers for the repeated "patch template, set package_num,
send" idiom.

---

## 15. Documentation Generation

### System overview (for a new developer)
BMCU turns a CH32V203 board + four geared extruders + four AS5600 encoders into a
pretend Bambu AMS. The printer thinks it's talking to a real AMS over BambuBus; BMCU
answers the polls and moves the right motor to feed or retract the selected filament.
Everything runs in one `loop()` plus one UART interrupt.

### Developer documentation (module contracts)
- **`BambuBus_run() -> package_type`** — call every loop iteration. Consumes at most one
  received frame, updates AMS state, may transmit a response, and returns the frame class
  (or `BambuBus_package_ERROR` when the printer link has gone quiet). Side effects: may
  schedule a Flash save; latches the emulated AMS address.
- **`Motion_control_run(int error)`** — call each tick; `error=0` normal, `error=-1`
  offline (motors safe, red LEDs). Reads switches + encoders, updates online status, runs
  the four PID loops, updates LEDs.
- **State accessors** (`get/set_filament_online`, `add_filament_meters`,
  `get/set_filament_motion`, `get_now_filament_num`) — the only sanctioned way for the
  motion layer to touch `data_save`. *Today they take a flat `num` and index
  `[num/4][num%4]` without bounds checks — treat callers as trusted and fix per §14.*
- **`Flash_saves(buf, len, addr)`** — persist a blob; see the erase bug (§9‑4) before
  relying on repeated saves.
- **`AS5600_soft_IIC_many`** — `init(scl[], sda[], n)` once, then `updata_angle()` /
  `updata_stu()` each cycle; read `raw_angle[i]`, `online[i]`, `magnet_stu[i]`.

### Onboarding guide (fastest path to productive)
1. **Toolchain.** Install PlatformIO; open the folder; the CH32V platform + CRC lib
   resolve from `platformio.ini`. Pin the platform commit before you rely on the build.
2. **Flash & debug.** Build/upload for `genericCH32V203C8T6`; watch USART3 @115200 for
   debug. Keep `_Bambubus_DEBUG_mode_` **off** for real prints.
3. **Read order.** `main.cpp` (loop) → `BambuBus.cpp` (`BambuBus_run`, `get_packge_type`,
   the `send_for_*` family) with a BambuBus packet capture open → `Motion_control.cpp`
   (`Motion_control_run`, `MOTOR_PID`) → the drivers (`many_soft_AS5600`, `ws2812`,
   `Flash_saves`, `time64`).
4. **Mental model.** "One frame in → mutate `data_save` → one frame out"; motion is a
   separate tick that reconciles `data_save` intents with real motors.
5. **First safe tasks.** Apply the §14 A–D fixes (bounds check, static TX buffer, Flash
   erase, per‑instance PID time) — they are localized and each is independently testable.
6. **Gotchas.** Timing‑critical bit‑bang (144 MHz assumption); shared RX buffer;
   two AMS personalities with a `meters` sign flip; bumping `Bambubus_version` wipes saved
   state.

### Technical summary (one paragraph)
A 2.4 KLOC bare‑metal RISC‑V firmware that emulates a Bambu Lab AMS over the reverse‑
engineered BambuBus serial protocol, driving four PID‑controlled filament motors with
AS5600 encoder feedback and WS2812 status LEDs, persisting per‑slot filament metadata in
on‑chip Flash. Architecturally clean at the module level but carrying several memory‑
safety and data‑integrity defects rooted in trusting unvalidated wire input.

---

## 16. Final Assessment

**Purpose summary.** Open‑source (GPL‑2.0, non‑commercial) firmware that lets a DIY four‑
channel filament changer masquerade as a genuine Bambu AMS, enabling multi‑material
printing without the proprietary accessory.

**Strengths.**
- Clear module decomposition; each subsystem is small and single‑purpose.
- Genuinely clever engineering: parallel four‑device soft‑I²C, a compact byte‑wise frame
  assembler, dual AMS personality emulation, 64‑bit time extension.
- Correct use of DMA for UART TX and interrupt‑driven RX; sensible PID with anti‑windup.
- No secrets, no network attack surface, no crypto misuse.

**Weaknesses.**
- **Unvalidated protocol input** → the Critical `set_filament` OOB write (Finding 1) and
  the pervasive unchecked AMS/slot indexing (Finding 2).
- **Async DMA over a stack buffer** (Finding 3) and **Flash that never erases**
  (Finding 4) — real reliability bugs.
- Correctness bugs in PID timing (shared `time_last`) and `delete` vs `delete[]`.
- Maintainability drag: magic‑number‑heavy, comment‑sparse/mixed‑language, dead code,
  staged‑but‑disabled features, unpinned toolchain.

**Ratings.**

| Dimension | Rating | Rationale |
|-----------|--------|-----------|
| **Security** | **Poor / High‑risk** (in its bus threat model) | One Critical + one High memory‑safety defect from unvalidated input; trivially reachable by any bus device. Mitigated in practice by physical bus access being required. |
| **Maintainability** | **Fair** | Good module split, but magic numbers, sparse/mixed comments, dead code, and protocol knowledge locked in constants. |
| **Performance** | **Good** | All hot paths O(1)/O(n); costs are inherent bit‑banging; a few easy wins (DMA reload, dead RAM, RX double‑buffer). |
| **Reliability** | **Fair / at‑risk** | Flash‑erase, stack‑DMA, shared‑PID‑time, and RX‑race bugs can cause field misbehaviour independent of any attacker. |

**Overall risk assessment.** **Medium‑High.** For its intended hobbyist, physically‑
trusted‑bus use, day‑to‑day risk is moderate and mostly *reliability*. But the memory‑
safety defects are real and attacker‑influenceable by anything on the bus (including a
compromised/spoofed printer controller or fault‑injected frames), so from a pure
code‑security standpoint it rates **High** until Findings 1‑2 are fixed. The good news:
the top findings are small, localized changes (§14 A–D). Prioritise: **(1)** fix the
`set_filament` mask, **(2)** bounds‑check all wire‑derived indices, **(3)** move the
online‑detect response to a static buffer, **(4)** correct the Flash page count — in that
order.

---

### What could not be determined (stated explicitly)
- **Exact fidelity to your Drive copy.** I could not open the Google Drive folder (blocked
  by the environment network policy), so this analyzes the public `georgewoodall82/BMCU`
  tree. Line numbers/details may differ in your fork/revision; the findings' *nature*
  should still apply — re‑verify each against your files using the cited locations.
- **Full protocol semantics.** Some fields (e.g. `pressure = 0x3600`, several response
  bytes, the `0x402` serial layout) are used as reverse‑engineered magic values without
  documented meaning; their exact printer‑side interpretation is unverified.
- **Hardware‑in‑the‑loop behaviour.** Timing‑critical bit‑bang correctness, motor tuning,
  and Flash endurance can only be confirmed on real hardware, which was not available.
