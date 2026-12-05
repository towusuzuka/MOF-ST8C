# MOF-ST8C Processor, ISA & Assembly Specification (LLM Reference)

This document is the complete, authoritative specification of the **MOF-ST8C** 8-bit processor architecture, 16-bit Instruction Set Architecture (ISA), assembly language grammar, binary encoding, and 16-color display peripheral. It is structured so that an LLM (or human developer) can read it once and generate 100% valid, bug-free MOF-ST8C assembly code and machine code.

---

## 0. Critical Rules & Common Pitfalls (Read First)

When generating MOF-ST8C assembly code, strictly obey these rules:

1. **Operand order is SOURCE first, DESTINATION last** (AT&T-like, NOT Intel/ARM):
   - `LDI IMMEDIATE, $DEST` (`$DEST = IMMEDIATE`)
   - `ADI IMMEDIATE, $DEST` (`$DEST = $DEST + IMMEDIATE`)
   - `ADD $SRC_A, $SRC_B, $DEST` (`$DEST = $SRC_A + $SRC_B`)
   - `SUB $SRC_A, $SRC_B, $DEST` (`$DEST = $SRC_A - $SRC_B`)
   - `(OP) $SRC, $DEST` (`$DEST = $DEST (op) $SRC` for `OR`/`NOR`/`AND`/`NAND`/`XOR`/`XNOR`; `$DEST = shift($SRC)` for `RSH`/`RSA`)
   - `MLD ADDRESS, $DEST` / `MLD $BASE, OFFSET, $DEST`
   - `MST ADDRESS, $SRC` / `MST $BASE, OFFSET, $SRC`
   - `PLD PORT, $DEST` / `PST PORT, $SRC`
2. **NEVER use `#` before numbers, addresses, or ports**:
   - `MLD #0x10, R1` is a **SYNTAX ERROR**. Write `MLD 0x10, R1`.
   - `#` is ONLY valid for `#define`.
3. **`R0` is a hardwired Zero Register (`0x00`)**:
   - Reading `R0` always returns `0x00`. Writing to `R0` discards the value (`R0` remains `0x00`).
   - **HOWEVER**, when `R0` is the `$DEST` of a flag-updating instruction (`LDI`, `ADI`, `ADD`, `SUB`, 2-op ALU/Shift), **all 4 flags ARE still updated** based on the computed result. Use this for comparisons and tests (e.g., `SUB R1, R2, R0` or `ADD R1, R0, R0`).
4. **Only 5 instruction categories update flags**:
   - `LDI`, `ADI`, `ADD`, `SUB`, and 2-op ALU/Shift (`RSH`, `RSA`, `OR`, `NOR`, `AND`, `NAND`, `XOR`, `XNOR`).
   - `NOP`, `JMP`, `CAL`, `RET`, `MLD`, `MST`, `PLD`, `PST`, `HLT` **NEVER** modify flags.
5. **Carry (`C`) on `SUB` means BORROW**:
   - `SUB $SRC_A, $SRC_B, $DEST` sets `C = 1` if unsigned `$SRC_A < $SRC_B`, else `C = 0`.
   - `LDI`, `RSH`, `RSA`, `OR`, `NOR`, `AND`, `NAND`, `XOR`, `XNOR` always **clear `C = 0`**.
6. **Condition `PO` includes zero**:
   - `PO` evaluates `S == 0` (i.e., signed value `>= 0`, including `0x00`).
7. **Missing convenience mnemonics (use these idioms instead)**:
   - No `MOV`: use `ADD R0, $SRC, $DEST`
   - No `CMP`: use `SUB $A, $B, R0`
   - No `TEST`: use `ADD $REG, R0, R0`
   - No `LSH` (left shift): use `ADD $REG, $REG, $REG`
   - No `INC` / `DEC`: use `ADI +1, $REG` / `ADI -1, $REG`
8. **Relative jump range is `-128` to `+127` instructions**, measured from the **current jump instruction's PC** (`PC_next = (PC + offset) & 0xFFFF`).
9. **Case sensitivity**:
   - Mnemonics, registers (`R0`–`R15`), condition codes (`AL`–`NC`), `#define`, and number prefixes (`0x`, `0b`) are **case-insensitive**.
   - **Label names** and **`#define` macro names** are **case-sensitive**.
10. **16-color display is double-buffered**:
    - Pixel writes (`bit7=0, bit6=0`) and full-screen fills (`bit7=1, bit6=0`) modify ONLY the back buffer.
    - Writing **`bit6 = 1` (e.g., `0x40`)** to the Color port refreshes the visible screen (ignoring all other bits; no pixel write or fill occurs).

---

## 1. Processor Architecture

| Component | Specification |
| --- | --- |
| **Word / Data Width** | 8-bit (`0x00`–`0xFF`, unsigned `0..255` / signed 2's complement `-128..127`) |
| **Instruction Width** | 16-bit fixed length. Each `PC` value addresses one 16-bit instruction fetched in 1 cycle. |
| **Program Memory** | $2^{16} = 65,536$ words (`PC` = `0x0000`–`0xFFFF`, wraps modulo `0x10000`). Reaching an empty/unloaded address automatically halts (`HLT`). |
| **Data Memory** | $2^8 = 256$ bytes (`0x00`–`0xFF`, 8-bit each). Indexed addresses wrap modulo `256` (`& 0xFF`). |
| **General Registers** | 16 registers: `R0`–`R15` (8-bit each). `R0` is hardwired to `0x00` (writes ignored). |
| **Call Stack & SP** | Dedicated hardware stack of $2^8 = 256$ entries, each 16-bit. `SP` starts at `0x00`. Pushing when `SP == 256` halts with **Stack Overflow** error; `RET` when `SP == 0` halts with **Stack Underflow** error. |
| **I/O Ports** | 16 independent 8-bit **Input Ports** (`0x0`–`0xF`) and 16 independent 8-bit **Output Ports** (`0x0`–`0xF`). |
| **Reset State** | Processor reset clears `PC=0`, `SP=0`, `R0..R15=0`, Data Memory=`0`, Call Stack=`0`, Flags=`0`, Output Ports=`0`. **Input Ports are preserved.** |

### Call / Return Mechanics
- **`CAL` (when condition is true)** at address `P`:
  1. If `SP >= 256` → Runtime Error (Stack Overflow), HALT.
  2. `CallStack[SP] = P` (pushes the address of the `CAL` instruction itself).
  3. `SP = SP + 1`.
  4. `PC = target`.
- **`CAL` (when condition is false)**: does NOT push to stack; `PC = (P + 1) & 0xFFFF`.
- **`RET`**:
  1. If `SP == 0` → Runtime Error (Stack Underflow), HALT.
  2. `SP = SP - 1`.
  3. `PC = (CallStack[SP] + 1) & 0xFFFF`.

---

## 2. Flags & Condition Codes

### 2.1 Flags (4 bits: `Z`, `C`, `S`, `E`)

All 4 flags are updated **simultaneously** ONLY by `LDI`, `ADI`, `ADD`, `SUB`, and 2-operand ALU/Shift instructions. Given 8-bit masked result `R = result & 0xFF`:

| Flag | Name | Formula | Notes |
| --- | --- | --- | --- |
| `Z` | Zero | `R === 0 ? 1 : 0` | `1` when result is `0x00` |
| `C` | Carry / Borrow | `ADD`: `(A + B) > 0xFF ? 1 : 0`<br>`ADI`: `(DEST + (IMM & 0xFF)) > 0xFF ? 1 : 0`<br>`SUB`: `A < B ? 1 : 0` (unsigned borrow)<br>`LDI`, `RSH`, `RSA`, `OR`, `NOR`, `AND`, `NAND`, `XOR`, `XNOR`: **`0`** | Always cleared to `0` on non-carry instructions |
| `S` | Sign | `(R & 0x80) !== 0 ? 1 : 0` | MSB (bit 7) of 8-bit result |
| `E` | Even | `(R & 1) === 0 ? 1 : 0` | `1` when result is even (LSB = `0`) |

### 2.2 Condition Codes (`COND`, 3 bits)

Used in `JMP` and `CAL`. If omitted, defaults to `AL`.

| Mnemonic | 3-bit Code | Meaning | Predicate |
| --- | --- | --- | --- |
| `AL` | `000` | Always (unconditional; optional) | `true` |
| `EV` | `001` | Even | `E === 1` |
| `PO` | `010` | Positive / Non-negative (**includes 0**) | `S === 0` |
| `NE` | `011` | Negative | `S === 1` |
| `ZE` | `100` | Zero | `Z === 1` |
| `NZ` | `101` | Not Zero | `Z === 0` |
| `CA` | `110` | Carry (or Borrow after `SUB`) | `C === 1` |
| `NC` | `111` | No Carry (or No Borrow after `SUB`) | `C === 0` |

---

## 3. Instruction Set Architecture (All 16 Opcodes)

### 3.1 Summary Table & Exact Semantics

In all descriptions below, register writes `Reg[d] = v` silently do nothing when `d == 0` (`Reg[0]` stays `0x00`), while flags still reflect `v`.

| Opcode (`3..0`) | Assembly Syntax | Exact Behavior | Flags |
| --- | --- | --- | --- |
| `0000` | `NOP` | No operation. `PC = (PC + 1) & 0xFFFF` | None |
| `0001` | `JMP OFFSET [COND]`<br>`CAL OFFSET [COND]` | Relative jump/call. `OFFSET` is signed 8-bit (`-128..127`) or label (`labelPC - PC`). If `cond(COND)`: if `CAL`, push `PC`; `PC = (PC + OFFSET) & 0xFFFF`. Else `PC = (PC + 1) & 0xFFFF`. | None |
| `0010` | `JMP $HIGH $LOW [COND]`<br>`CAL $HIGH $LOW [COND]` | Absolute jump/call. `target = (Reg[$HIGH] << 8) \| Reg[$LOW]`. If `cond(COND)`: if `CAL`, push `PC`; `PC = target`. Else `PC = (PC + 1) & 0xFFFF`. | None |
| `0011` | `RET` | Pop 16-bit `P` from Call Stack; `PC = (P + 1) & 0xFFFF`. Underflow halts with error. | None |
| `0100` | `MLD ADDRESS $DEST` | Absolute memory load: `Reg[$DEST] = Mem[ADDRESS]` (`ADDRESS`: `0..255`). `PC++`. | None |
| `0101` | `MLD $BASE OFFSET $DEST` | Indexed memory load: `ea = (Reg[$BASE] + OFFSET) & 0xFF` (`OFFSET`: `0..15`); `Reg[$DEST] = Mem[ea]`. `PC++`. | None |
| `0110` | `MST ADDRESS $SRC` | Absolute memory store: `Mem[ADDRESS] = Reg[$SRC]` (`ADDRESS`: `0..255`). `PC++`. | None |
| `0111` | `MST $BASE OFFSET $SRC` | Indexed memory store: `ea = (Reg[$BASE] + OFFSET) & 0xFF` (`OFFSET`: `0..15`); `Mem[ea] = Reg[$SRC]`. `PC++`. | None |
| `1000` | `PLD PORT $DEST` | Input port read: `Reg[$DEST] = InPort[PORT]` (`PORT`: `0..15`). `PC++`. | None |
| `1001` | `PST PORT $SRC` | Output port write: `OutPort[PORT] = Reg[$SRC]` (`PORT`: `0..15`), emits hardware write pulse on `PORT`. `PC++`. | None |
| `1010` | `LDI IMMEDIATE $DEST` | Load immediate (`-128..255`): `res = IMMEDIATE & 0xFF`; `Reg[$DEST] = res`. `PC++`. | `Z, C=0, S, E` |
| `1011` | `ADI IMMEDIATE $DEST` | Add immediate (`-128..255`): `sum = Reg[$DEST] + (IMMEDIATE & 0xFF)`; `res = sum & 0xFF`; `C = sum > 0xFF`; `Reg[$DEST] = res`. `PC++`. | `Z, C, S, E` |
| `1100` | `ADD $SRC_A $SRC_B $DEST` | Register add: `sum = Reg[$SRC_A] + Reg[$SRC_B]`; `res = sum & 0xFF`; `C = sum > 0xFF`; `Reg[$DEST] = res`. `PC++`. | `Z, C, S, E` |
| `1101` | `SUB $SRC_A $SRC_B $DEST` | Register subtract: `res = (Reg[$SRC_A] - Reg[$SRC_B]) & 0xFF`; `C = Reg[$SRC_A] < Reg[$SRC_B]`; `Reg[$DEST] = res`. `PC++`. | `Z, C(borrow), S, E` |
| `1110` | `(TYPE) $SRC $DEST` | 2-operand shift or bitwise op (see Section 3.2). `PC++`. | `Z, C=0, S, E` |
| `1111` | `HLT` | Halt execution (`PC` remains at `HLT`). | None |

### 3.2 Opcode `1110`: 2-Operand Shift & Bitwise Operations (`TYPE`, 3 bits)

All 8 operations update `Z`, `S`, `E` from `res` and **always set `C = 0`**.

| Mnemonic | `TYPE` (3-bit) | Operation (`s = Reg[$SRC]`, `d = Reg[$DEST]`) |
| --- | --- | --- |
| `RSH $SRC $DEST` | `000` | Logical right shift by 1 bit: `res = (s >>> 1) & 0xFF` (`$SRC` shifted into `$DEST`) |
| `RSA $SRC $DEST` | `001` | Arithmetic right shift by 1 bit: `res = ((s & 0x80) \| (s >>> 1)) & 0xFF` (sign bit preserved) |
| `OR $SRC $DEST` | `010` | `res = (d \| s) & 0xFF` |
| `NOR $SRC $DEST` | `011` | `res = (~(d \| s)) & 0xFF` |
| `AND $SRC $DEST` | `100` | `res = (d & s) & 0xFF` |
| `NAND $SRC $DEST` | `101` | `res = (~(d & s)) & 0xFF` |
| `XOR $SRC $DEST` | `110` | `res = (d ^ s) & 0xFF` |
| `XNOR $SRC $DEST` | `111` | `res = (~(d ^ s)) & 0xFF` |

### 3.3 16-Bit Machine Code Binary Layout

Bit `15` is MSB (leftmost); bit `0` is LSB (rightmost). All unused bits are `0`.
In `.bin` files, each instruction is 2 bytes (Big-Endian default: high byte `15..8` first, then low byte `7..0`; Little-Endian also supported as export option).

| Opcode (`3..0`) | Instruction | Bits `15..12` | Bits `11..8` | Bits `7..4` | Bits `3..0` |
| --- | --- | --- | --- | --- | --- |
| `0000` | `NOP` | `0000` | `0000` | `0000` | `0000` |
| `0001` | `JMP/CAL` (Rel) | `OFFSET[7:4]` | `OFFSET[3:0]` | `C?(1)` `COND(3)` | `0001` |
| `0010` | `JMP/CAL` (Abs) | `$HIGH(4)` | `$LOW(4)` | `C?(1)` `COND(3)` | `0010` |
| `0011` | `RET` | `0000` | `0000` | `0000` | `0011` |
| `0100` | `MLD` (Abs) | `ADDR[7:4]` | `ADDR[3:0]` | `$DEST(4)` | `0100` |
| `0101` | `MLD` (Idx) | `$BASE(4)` | `OFFSET(4)` | `$DEST(4)` | `0101` |
| `0110` | `MST` (Abs) | `ADDR[7:4]` | `ADDR[3:0]` | `$SRC(4)` | `0110` |
| `0111` | `MST` (Idx) | `$BASE(4)` | `OFFSET(4)` | `$SRC(4)` | `0111` |
| `1000` | `PLD` | `0000` | `PORT(4)` | `$DEST(4)` | `1000` |
| `1001` | `PST` | `0000` | `PORT(4)` | `$SRC(4)` | `1001` |
| `1010` | `LDI` | `IMM[7:4]` | `IMM[3:0]` | `$DEST(4)` | `1010` |
| `1011` | `ADI` | `IMM[7:4]` | `IMM[3:0]` | `$DEST(4)` | `1011` |
| `1100` | `ADD` | `$SRC_A(4)` | `$SRC_B(4)` | `$DEST(4)` | `1100` |
| `1101` | `SUB` | `$SRC_A(4)` | `$SRC_B(4)` | `$DEST(4)` | `1101` |
| `1110` | 2-Op ALU/Shift | `0(1)` `TYPE(3)` | `$SRC(4)` | `$DEST(4)` | `1110` |
| `1111` | `HLT` | `0000` | `0000` | `0000` | `1111` |

- `C?` bit (bit 7): `0` for `JMP`, `1` for `CAL`.
- **Encoding verification examples**:
  - `LDI 0x12, R3` → `00010010 0011 1010` = `0x123A`
  - `JMP -1, CA` → `11111111 0 110 0001` = `0xFF61`
  - `CAL R15, R10, ZE` → `1111 1010 1 100 0010` = `0xFAC2`
  - `XOR R2, R3` → `0 110 0010 0011 1110` = `0x623E`
  - `HLT` → `000000000000 1111` = `0x000F`

---

## 4. Assembly Language Syntax & Preprocessor

### 4.1 Line Grammar

```ebnf
line        := [ directive | label_list [ instruction ] ] [ ";" comment ]
directive   := "#define" WS+ IDENT WS+ value_expr
label_list  := ( IDENT ":" WS* )+
instruction := MNEMONIC [ WS+ operand ( sep operand )* ]
sep         := WS+ | WS* "," WS*
```

### 4.2 Lexical & Formatting Rules
- **Comments**: Start with `;` and run to end of line. Stripped before directive, label, and instruction parsing.
- **Separators**: Operands may be separated by spaces/tabs, commas (`,`), or both (`ADD R1 R2 R3` and `ADD R1, R2, R3` are equivalent).
  - Invalid comma placement (comma immediately after mnemonic like `ADD, R1, R2`, consecutive commas `R1,, R2`, or trailing comma `R1, R2,`) is a syntax error.
- **Identifiers** (`IDENT`): `/^[A-Za-z_][A-Za-z0-9_]*$/`. **Case-sensitive** for both labels and `#define` macros.
- **Registers**: `R0`–`R15` (case-insensitive, e.g., `r0`, `R15`).
- **Numeric Literals**:
  - Regex: `/^([+-])?(?:0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+)$/`
  - Supports decimal (`0`–`255`), hexadecimal (`0x00`–`0xFF`), binary (`0b00000000`–`0b11111111`), and explicit `+` sign (`+1`, `+0x10`, `+0b10`).
  - `#` prefix is **strictly forbidden** on numeric operands.

### 4.3 Operand Value Ranges

| Operand Kind | Valid Range | Notes |
| --- | --- | --- |
| Register (`$SRC`, `$DEST`, `$BASE`, `$HIGH`, `$LOW`) | `R0`–`R15` | 4-bit register index |
| Absolute Data Address (`MLD`/`MST` 2-op) | `0`..`255` (`0x00`..`0xFF`) | Unsigned 8-bit |
| Indexed Data Offset (`MLD`/`MST` 3-op) | `0`..`15` (`0x0`..`0xF`) | Unsigned 4-bit |
| I/O Port Address (`PLD`/`PST`) | `0`..`15` (`0x0`..`0xF`) | Unsigned 4-bit |
| Relative Jump Offset (`JMP`/`CAL` rel) | `-128`..`127` (`-0x80`..`0x7F`) | Signed 8-bit, or label resolving within `-128..127` |
| Immediate (`LDI`/`ADI`) | `-128`..`255` (`-0x80`..`0xFF`) | Both signed and unsigned 8-bit accepted; stored as `val & 0xFF` |

### 4.4 Preprocessor (`#define`) Rules
- Format: `#define <IDENT> <VALUE>` (`#define` keyword is case-insensitive; `<IDENT>` is case-sensitive).
- Scope: applies to lines **after** the `#define` line, matching whole tokens bounded by whitespace/commas.
- Chained macros are expanded up to depth 16 (circular expansion triggers a syntax error).
- Duplicate `#define` of the same identifier is an error.
- Reserved words (any mnemonic, register `R0`–`R15`, or condition code `AL`–`NC`) cannot be used as macro names.

### 4.5 Label Rules
- Format: `<IDENT>:` on its own line or before an instruction on the same line (`Loop: ADI 1, R1`). Multiple consecutive labels may point to the same address.
- Case-sensitive (`Loop` and `loop` are distinct).
- Duplicate labels are a syntax error.
- Registers (`R0`–`R15`) and condition codes (`AL`–`NC`) cannot be used as label names.
- Labels can be referenced as the target of relative `JMP`/`CAL` instructions. Offset is computed as `labelPC - instrPC`; if outside `-128..127`, assembly fails with an out-of-range error.
- Absolute `JMP`/`CAL` takes two registers (`$HIGH $LOW [COND]`); automatic label-to-HI/LO splitting is NOT built into the assembler.

### 4.6 Disambiguating Overloaded Mnemonics
- **`MLD` / `MST`**: 2 operands → Absolute (`ADDR $REG`); 3 operands → Indexed (`$BASE OFFSET $REG`).
- **`JMP` / `CAL`**:
  - 1 operand → Relative (`OFFSET_OR_LABEL`, `COND = AL`).
  - 2 operands → If BOTH operands are registers (`R0`–`R15`), Absolute (`$HIGH $LOW`, `COND = AL`); else Relative (`OFFSET_OR_LABEL COND`).
  - 3 operands → Absolute (`$HIGH $LOW COND`).

---

## 5. Peripheral Module: 16-Color Double-Buffered Display

The emulator includes an optional 16-color pixel display peripheral connected to CPU output ports.

### 5.1 Configurable Hardware Settings
- **Pin Mapping**: Three display input pins mapped independently to any processor output port `0x0`–`0xF` (or disconnected):
  - `X` pin (`0..255`, default: **`OUT 0x0`**)
  - `Y` pin (`0..255`, default: **`OUT 0x1`**)
  - `COLOR` pin (8-bit command/color, default: **`OUT 0x2`**)
- **Resolution**: `width` (`1..256`) × `height` (`1..256`), default **`32×32`**. Origin `(0, 0)` is top-left; out-of-bounds coordinates (`X >= width` or `Y >= height`) are ignored.
- **Palette**: 16 individually customizable RGB colors indexed `0x0`–`0xF`. Default **VGA 16-color palette**:
  - `0x0`: `#000000` (Black), `0x1`: `#0000AA` (Blue), `0x2`: `#00AA00` (Green), `0x3`: `#00AAAA` (Cyan)
  - `0x4`: `#AA0000` (Red), `0x5`: `#AA00AA` (Magenta), `0x6`: `#AA5500` (Brown), `0x7`: `#AAAAAA` (Light Gray)
  - `0x8`: `#555555` (Dark Gray), `0x9`: `#5555FF` (Light Blue), `0xA`: `#55FF55` (Light Green), `0xB`: `#55FFFF` (Light Cyan)
  - `0xC`: `#FF5555` (Light Red), `0xD`: `#FF55FF` (Light Magenta), `0xE`: `#FFFF55` (Yellow), `0xF`: `#FFFFFF` (White)

### 5.2 Color Pin Write-Pulse Protocol (`PST PORT_C, $SRC`)

The display reacts ONLY when `PST` writes to the configured `COLOR` port (catching every write pulse, even when the written value equals the previous value). Writing to `X` or `Y` ports latches coordinates without drawing.

Given the 8-bit value `V` written to `COLOR` port:

| Priority | Condition on `V` | Action | Screen Updated? |
| --- | --- | --- | --- |
| **1 (Highest)** | `(V & 0x40) !== 0` (**bit 6 = `1`**) | **Refresh / Flip**: copies entire `backBuffer` → `frontBuffer`. **All other bits (including bit 7 and bits 3..0) are ignored; no pixel write or fill occurs.** | **YES** |
| **2** | `(V & 0x40) === 0` and `(V & 0x80) !== 0` (**bit 7 = `1`, bit 6 = `0`**) | **Full Fill (Back Buffer)**: fills `backBuffer[0..W-1, 0..H-1]` with color `V & 0x0F`. | No (wait for bit 6 = 1) |
| **3** | `(V & 0xC0) === 0` (**bit 7 = `0`, bit 6 = `0`**) | **Plot Pixel (Back Buffer)**: if `X < W && Y < H`, sets `backBuffer[X, Y] = V & 0x0F`. | No (wait for bit 6 = 1) |

---

## 6. Idioms & Verified Code Patterns

### 6.1 Common Assembly Idioms

```asm
; Register copy: R2 = R1
ADD R0, R1, R2

; Clear register: R1 = 0
LDI 0, R1

; Test if R1 == 0 (without modifying R1)
ADD R1, R0, R0
JMP IsZero, ZE

; Compare R1 vs R2 (unsigned) without modifying registers
SUB R1, R2, R0
JMP Equal,    ZE        ; R1 == R2
JMP LessThan, CA        ; R1 <  R2 (unsigned borrow)
JMP GreaterEq, NC       ; R1 >= R2 (no borrow)

; Left shift R1 by 1 bit (R1 = R1 << 1)
ADD R1, R1, R1

; Fast countdown loop (N iterations, avoids SUB)
LDI 10, R1
Loop:
        ; ... loop body ...
        ADI -1, R1
        JMP Loop, NZ
```

### 6.2 Complete Verified Example (Double-Buffered Display)

```asm
#define PORT_X      0x0
#define PORT_Y      0x1
#define PORT_C      0x2
#define CMD_REFRESH 0x40

        LDI CMD_REFRESH, R7 ; Refresh command (bit6 = 1)
        LDI 0x80, R1        ; Fill back buffer with black (bit7 = 1, color = 0x0)
        PST PORT_C, R1

        LDI 10, R2          ; X = 10
        LDI 12, R3          ; Y = 12
        LDI 0x0E, R4        ; Color = 0xE (Yellow)
        PST PORT_X, R2
        PST PORT_Y, R3
        PST PORT_C, R4      ; Plot pixel into back buffer

        PST PORT_C, R7      ; Refresh visible screen (bit6 = 1)
        HLT
```
