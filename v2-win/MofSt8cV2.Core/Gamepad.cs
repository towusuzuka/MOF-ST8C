namespace MofSt8cV2.Core;

[Flags]
public enum GamepadBits : byte
{
    None  = 0x00,
    Up    = 0x01,
    Down  = 0x02,
    Left  = 0x04,
    Right = 0x08,
    A     = 0x10,
    B     = 0x20,
}

public sealed class VirtualGamepad
{
    private byte _keyBits;
    private byte _pointerBits;
    public int Port { get; set; } = 0; // IN 0xE0
    public byte State => (byte)(_keyBits | _pointerBits);

    public Action<int, byte>? OnChange { get; set; }

    public void SetKeyBit(GamepadBits bit, bool pressed)
    {
        byte next = pressed ? (byte)(_keyBits | (byte)bit) : (byte)(_keyBits & ~(byte)bit);
        if (next == _keyBits) return;
        _keyBits = next;
        Notify();
    }

    public void SetPointerBit(GamepadBits bit, bool pressed)
    {
        byte next = pressed ? (byte)(_pointerBits | (byte)bit) : (byte)(_pointerBits & ~(byte)bit);
        if (next == _pointerBits) return;
        _pointerBits = next;
        Notify();
    }

    public void ReleaseAll()
    {
        if (_keyBits == 0 && _pointerBits == 0) return;
        _keyBits = 0;
        _pointerBits = 0;
        Notify();
    }

    private void Notify()
    {
        if (Port >= 0 && Port <= 15)
            OnChange?.Invoke(Port, State);
    }
}
