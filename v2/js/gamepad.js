(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C_V2 = root.MOF_ST8C_V2 || {});

  /**
   * NES/Famicom-style Virtual Controller mapped to MMIO Input Port (default 0xE0 = IN[0]).
   * Bit layout (active-high):
   *   bit 0 (0x01): UP    (ArrowUp)
   *   bit 1 (0x02): DOWN  (ArrowDown)
   *   bit 2 (0x04): LEFT  (ArrowLeft)
   *   bit 3 (0x08): RIGHT (ArrowRight)
   *   bit 4 (0x10): A     (KeyZ)
   *   bit 5 (0x20): B     (KeyX)
   */
  const GAMEPAD_BITS = {
    UP:    0x01,
    DOWN:  0x02,
    LEFT:  0x04,
    RIGHT: 0x08,
    A:     0x10,
    B:     0x20
  };

  const KEY_TO_BIT = {
    ArrowUp:    GAMEPAD_BITS.UP,
    ArrowDown:  GAMEPAD_BITS.DOWN,
    ArrowLeft:  GAMEPAD_BITS.LEFT,
    ArrowRight: GAMEPAD_BITS.RIGHT,
    KeyZ:       GAMEPAD_BITS.A,
    KeyX:       GAMEPAD_BITS.B,
    z:          GAMEPAD_BITS.A,
    Z:          GAMEPAD_BITS.A,
    x:          GAMEPAD_BITS.B,
    X:          GAMEPAD_BITS.B
  };

  class VirtualGamepad {
    constructor() {
      this.port = 0; // IN[0] = MMIO 0xE0 (0..15 or -1 OFF)
      this.keyboardEnabled = true;
      this.state = 0;
      this.keyState = 0;
      this.pointerState = 0;
      this.onChange = null;
    }

    setPort(p) {
      const n = Number(p);
      this.port = Number.isInteger(n) && n >= 0 && n <= 15 ? n : -1;
      this._emit();
    }

    setKeyBit(bit, pressed) {
      if (pressed) this.keyState |= bit;
      else this.keyState &= ~bit;
      this._sync();
    }

    setPointerBit(bit, pressed) {
      if (pressed) this.pointerState |= bit;
      else this.pointerState &= ~bit;
      this._sync();
    }

    releaseAll() {
      this.keyState = 0;
      this.pointerState = 0;
      this._sync();
    }

    _sync() {
      const next = (this.keyState | this.pointerState) & 0xFF;
      if (next !== this.state) {
        this.state = next;
        this._emit();
      }
    }

    _emit() {
      if (this.onChange) this.onChange(this.port, this.state);
    }
  }

  Object.assign(NS, {
    GAMEPAD_BITS,
    KEY_TO_BIT,
    VirtualGamepad
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
