namespace MofSt8cV2.Core;

public sealed class ColorDisplayDevice
{
    public static readonly uint[] PaletteVga16 =
    [
        0xFF000000, 0xFF0000AA, 0xFF00AA00, 0xFF00AAAA,
        0xFFAA0000, 0xFFAA00AA, 0xFFAA5500, 0xFFAAAAAA,
        0xFF555555, 0xFF5555FF, 0xFF55FF55, 0xFF55FFFF,
        0xFFFF5555, 0xFFFF55FF, 0xFFFFFF55, 0xFFFFFFFF,
    ];

    public static readonly uint[] PalettePico8 =
    [
        0xFF000000, 0xFF1D2B53, 0xFF7E2553, 0xFF008751,
        0xFFAB5236, 0xFF5F574F, 0xFFC2C3C7, 0xFFFFF1E8,
        0xFFFF004D, 0xFFFFA300, 0xFFFFEC27, 0xFF00E436,
        0xFF29ADFF, 0xFF83769C, 0xFFFF77A8, 0xFFFFCCAA,
    ];

    public int Width { get; private set; }
    public int Height { get; private set; }
    public int PortX { get; set; } = 0;       // OUT 0xF0
    public int PortY { get; set; } = 1;       // OUT 0xF1
    public int PortC { get; set; } = 2;       // OUT 0xF2
    public int PortSprCtrl { get; set; } = 3; // OUT 0xF3 (0x00..0x7F select slot, 0x80..0xFF blit slot)
    public int PortSprData { get; set; } = 4; // OUT 0xF4 (stream sprite bytes)

    public uint[] Palette { get; } = new uint[16];
    public byte[] BackPixels { get; private set; }
    public byte[] FrontPixels { get; private set; }
    public uint[] FrontBgra { get; private set; }

    public long RefreshCount { get; private set; }
    public long FrameVersion => Volatile.Read(ref _frameVersion);
    private long _frameVersion;

    // Sprite VRAM (128 slots, CHR-RAM style streaming upload via 0xF3/0xF4)
    private readonly List<byte>[] _spriteSlots = new List<byte>[128];
    private int _activeSpriteSlot;
    private readonly object _frameLock = new();

    public ColorDisplayDevice(int width = 64, int height = 64)
    {
        Array.Copy(PaletteVga16, Palette, 16);
        for (int i = 0; i < 128; i++) _spriteSlots[i] = new List<byte>(64);
        Width = Math.Clamp(width, 1, 256);
        Height = Math.Clamp(height, 1, 256);
        int len = Width * Height;
        BackPixels = new byte[len];
        FrontPixels = new byte[len];
        FrontBgra = new uint[len];
        RebuildFrontBgraLocked();
    }

    public void SetSize(int width, int height)
    {
        lock (_frameLock)
        {
            Width = Math.Clamp(width, 1, 256);
            Height = Math.Clamp(height, 1, 256);
            int len = Width * Height;
            BackPixels = new byte[len];
            FrontPixels = new byte[len];
            FrontBgra = new uint[len];
            RefreshCount = 0;
            RebuildFrontBgraLocked();
            Interlocked.Increment(ref _frameVersion);
        }
    }

    public void SetPalette(uint[] bgra16)
    {
        lock (_frameLock)
        {
            Array.Copy(bgra16, Palette, 16);
            RebuildFrontBgraLocked();
            Interlocked.Increment(ref _frameVersion);
        }
    }

    public void Clear(byte color = 0)
    {
        byte c = (byte)(color & 0x0F);
        lock (_frameLock)
        {
            Array.Fill(BackPixels, c);
            Array.Fill(FrontPixels, c);
            Array.Fill(FrontBgra, Palette[c]);
            Interlocked.Increment(ref _frameVersion);
        }
    }

    public byte GetPixel(int x, int y)
    {
        if ((uint)x >= (uint)Width || (uint)y >= (uint)Height) return 0;
        return FrontPixels[y * Width + x];
    }

    public void CopyFrontBgraTo(uint[] dest)
    {
        lock (_frameLock)
        {
            int n = Math.Min(dest.Length, FrontBgra.Length);
            Array.Copy(FrontBgra, dest, n);
        }
    }

    public void OnOutPortWrite(int port, byte val, byte[] outPorts)
    {
        if (port == PortC)
        {
            // Bit 6 = 1 (0x40): Screen refresh priority (ignores all other bits)
            if ((val & 0x40) != 0)
            {
                lock (_frameLock)
                {
                    Array.Copy(BackPixels, FrontPixels, BackPixels.Length);
                    RebuildFrontBgraLocked();
                    RefreshCount++;
                    Interlocked.Increment(ref _frameVersion);
                }
                return;
            }

            // Bit 7 = 1, Bit 6 = 0 (0x80 | c): Back-buffer fill
            if ((val & 0x80) != 0)
            {
                Array.Fill(BackPixels, (byte)(val & 0x0F));
                return;
            }

            // Bit 7 = 0, Bit 6 = 0: Back-buffer plot with clipping
            int x = PortX >= 0 ? outPorts[PortX] : 0;
            int y = PortY >= 0 ? outPorts[PortY] : 0;
            if ((uint)x < (uint)Width && (uint)y < (uint)Height)
                BackPixels[y * Width + x] = (byte)(val & 0x0F);
            return;
        }

        // Hardware Sprite VRAM Control (0xF3)
        if (port == PortSprCtrl)
        {
            int slot = val & 0x7F;
            if ((val & 0x80) == 0)
            {
                _activeSpriteSlot = slot;
                _spriteSlots[slot].Clear();
            }
            else
            {
                int x0 = PortX >= 0 ? outPorts[PortX] : 0;
                int y0 = PortY >= 0 ? outPorts[PortY] : 0;
                BlitSprite(slot, x0, y0);
            }
            return;
        }

        // Hardware Sprite VRAM Data Stream (0xF4)
        if (port == PortSprData)
        {
            var buf = _spriteSlots[_activeSpriteSlot];
            if (buf.Count < 4096) buf.Add(val);
        }
    }

    private void BlitSprite(int slot, int x0, int y0)
    {
        var buf = _spriteSlots[slot];
        if (buf.Count < 4) return;
        int w = buf[0];
        int h = buf[1];
        byte trans = buf[2];
        if (w <= 0 || h <= 0) return;

        int idx = 4;
        for (int row = 0; row < h; row++)
        {
            int py = y0 + row;
            for (int col = 0; col < w; col++)
            {
                if (idx >= buf.Count) return;
                byte px = buf[idx++];
                if (px == trans) continue;
                int pxX = x0 + col;
                if ((uint)pxX < (uint)Width && (uint)py < (uint)Height)
                    BackPixels[py * Width + pxX] = (byte)(px & 0x0F);
            }
        }
    }

    private void RebuildFrontBgraLocked()
    {
        byte[] fp = FrontPixels;
        uint[] bgra = FrontBgra;
        uint[] pal = Palette;
        for (int i = 0; i < fp.Length; i++)
            bgra[i] = pal[fp[i] & 0x0F];
    }
}
