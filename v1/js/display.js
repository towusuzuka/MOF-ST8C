(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C = root.MOF_ST8C || {});

  const DISPLAY_PALETTE_PRESETS = {
    vga16: [
      '#000000', '#0000AA', '#00AA00', '#00AAAA',
      '#AA0000', '#AA00AA', '#AA5500', '#AAAAAA',
      '#555555', '#5555FF', '#55FF55', '#55FFFF',
      '#FF5555', '#FF55FF', '#FFFF55', '#FFFFFF'
    ],
    pico8: [
      '#000000', '#1D2B53', '#7E2553', '#008751',
      '#AB5236', '#5F574F', '#C2C3C7', '#FFF1E8',
      '#FF004D', '#FFA300', '#FFEC27', '#00E436',
      '#29ADFF', '#83769C', '#FF77A8', '#FFCCAA'
    ],
    grayscale: [
      '#000000', '#111111', '#222222', '#333333',
      '#444444', '#555555', '#666666', '#777777',
      '#888888', '#999999', '#AAAAAA', '#BBBBBB',
      '#CCCCCC', '#DDDDDD', '#EEEEEE', '#FFFFFF'
    ]
  };

  function hexColorToAbgr32(hex) {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
    if (!m) return 0xFF000000;
    const n = parseInt(m[1], 16);
    const r = (n >>> 16) & 0xFF;
    const g = (n >>> 8) & 0xFF;
    const b = n & 0xFF;
    return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  /**
   * 16-Color Double-Buffered Display Device.
   * Color pin (8-bit):
   *   - bit 6 (0x40) == 1: Refresh display (copy backPixels -> frontPixels).
   *                        ALL other bits are ignored; no pixel write or fill occurs.
   *   - bit 7 (0x80) == 1 (and bit 6 == 0): Fill back buffer with color (bit 3..0).
   *   - bit 7 == 0 and bit 6 == 0: Draw pixel at (X, Y) in back buffer with color (bit 3..0).
   */
  class ColorDisplayDevice {
    constructor() {
      this.width = 32;
      this.height = 32;
      this.portX = 0;      // 0..15 or -1 (disconnected)
      this.portY = 1;      // 0..15 or -1
      this.portColor = 2;  // 0..15 or -1
      this.palette = [...DISPLAY_PALETTE_PRESETS.vga16];
      this.paletteAbgr = new Uint32Array(16);
      this.rebuildPaletteLut();
      this.backPixels = new Uint8Array(256 * 256);
      this.frontPixels = new Uint8Array(256 * 256);
      this.dirty = true;
      this.pulseCount = 0;
      this.refreshCount = 0;
      this.lastAction = '待機中 (bit6=1 で画面更新)';
      this.lastPulseColor = 0;
    }

    rebuildPaletteLut() {
      for (let i = 0; i < 16; i++) {
        this.paletteAbgr[i] = hexColorToAbgr32(this.palette[i]);
      }
    }

    setSize(w, h) {
      this.width = Math.max(1, Math.min(256, Math.floor(Number(w) || 1)));
      this.height = Math.max(1, Math.min(256, Math.floor(Number(h) || 1)));
      this.dirty = true;
    }

    setPorts(px, py, pc) {
      const clampPort = (p) => {
        const n = Number(p);
        return Number.isInteger(n) && n >= 0 && n <= 15 ? n : -1;
      };
      this.portX = clampPort(px);
      this.portY = clampPort(py);
      this.portColor = clampPort(pc);
    }

    setPaletteColor(idx, hex) {
      if (idx < 0 || idx > 15) return false;
      const norm = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : null;
      if (!norm) return false;
      this.palette[idx] = norm;
      this.paletteAbgr[idx] = hexColorToAbgr32(norm);
      this.dirty = true;
      return true;
    }

    setPalette(arr) {
      if (!Array.isArray(arr) || arr.length !== 16) return;
      for (let i = 0; i < 16; i++) {
        if (/^#[0-9a-fA-F]{6}$/.test(arr[i])) {
          this.palette[i] = arr[i].toUpperCase();
        }
      }
      this.rebuildPaletteLut();
      this.dirty = true;
    }

    clear(colorIdx = 0) {
      const c = colorIdx & 0x0F;
      this.backPixels.fill(c);
      this.frontPixels.fill(c);
      this.pulseCount = 0;
      this.refreshCount = 0;
      this.lastAction = '画面クリア済み';
      this.dirty = true;
    }

    /** Returns pixel currently visible on screen (front buffer) */
    getPixel(x, y) {
      if (x < 0 || x >= 256 || y < 0 || y >= 256) return 0;
      return this.frontPixels[(y << 8) | x];
    }

    /** Returns pixel in the drawing back buffer */
    getBackPixel(x, y) {
      if (x < 0 || x >= 256 || y < 0 || y >= 256) return 0;
      return this.backPixels[(y << 8) | x];
    }

    /**
     * Catch output port write pulse.
     * Only acts when port === portColor.
     */
    onOutPortWrite(port, value, outPorts) {
      if (this.portColor < 0 || port !== this.portColor) return null;
      const { hex2 } = NS;
      const v = value & 0xFF;
      this.pulseCount++;
      this.lastPulseColor = v;

      // Priority 1: bit 6 (0x40) == 1 -> Refresh screen only (ignore all other bits!)
      if ((v & 0x40) !== 0) {
        this.frontPixels.set(this.backPixels);
        this.refreshCount++;
        this.lastAction = `画面更新 #${this.refreshCount} (bit6=1)`;
        this.dirty = true;
        return 'refresh';
      }

      const colorIdx = v & 0x0F;

      // Priority 2: bit 7 (0x80) == 1 -> Fill back buffer (does NOT refresh screen)
      if ((v & 0x80) !== 0) {
        if (this.width === 256 && this.height === 256) {
          this.backPixels.fill(colorIdx);
        } else {
          for (let y = 0; y < this.height; y++) {
            const row = y << 8;
            this.backPixels.fill(colorIdx, row, row + this.width);
          }
        }
        this.lastAction = `BUF FILL 0x${colorIdx.toString(16).toUpperCase()} (未更新)`;
        return 'fill';
      }

      // Priority 3: Draw pixel into back buffer (does NOT refresh screen)
      const x = this.portX >= 0 ? (outPorts[this.portX] & 0xFF) : 0;
      const y = this.portY >= 0 ? (outPorts[this.portY] & 0xFF) : 0;
      if (x < this.width && y < this.height) {
        this.backPixels[(y << 8) | x] = colorIdx;
        this.lastAction = `BUF PX (${hex2(x)},${hex2(y)})=0x${colorIdx.toString(16).toUpperCase()}`;
        return 'pixel';
      }
      this.lastAction = `範囲外 (${hex2(x)},${hex2(y)})`;
      return 'oob';
    }
  }

  Object.assign(NS, {
    DISPLAY_PALETTE_PRESETS,
    ColorDisplayDevice
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
