using System.Runtime.CompilerServices;

namespace MofSt8cV2.Core;

public enum Opcode : byte
{
    Sys = 0x0,
    Br = 0x1,
    JmpCalRel = 0x2,
    JmpCalInd = 0x3,
    MldAbs = 0x4,
    MldIdx = 0x5,
    MstAbs = 0x6,
    MstIdx = 0x7,
    Lpm = 0x8,
    Lpmh = 0x9,
    Ldi = 0xA,
    Adi = 0xB,
    Add = 0xC,
    Sub = 0xD,
    Alu2 = 0xE,
    Cmpi = 0xF,
}

public enum SysSubOp : byte
{
    Nop = 0x0,
    Ret = 0x1,
    Push = 0x2,
    Pop = 0x3,
    Skp = 0x4,
    SetDp = 0x5,
    GetDp = 0x6,
    SetSp = 0x7,
    GetSp = 0x8,
    Ldpi = 0x9,
    Hlt = 0xF,
}

public enum Alu2Op : byte
{
    Rsh = 0x0,
    Rsa = 0x1,
    Or = 0x2,
    Nor = 0x3,
    And = 0x4,
    Nand = 0x5,
    Xor = 0x6,
    Xnor = 0x7,
    Lsh = 0x8,
    Rol = 0x9,
    Ror = 0xA,
    Not = 0xB,
    Neg = 0xC,
    Mov = 0xD,
    Adc = 0xE,
    Sbc = 0xF,
}

public enum CondCode : byte
{
    Al = 0x0,
    Nv = 0x1,
    Ze = 0x2,
    Nz = 0x3,
    Ca = 0x4,
    Nc = 0x5,
    Ne = 0x6,
    Po = 0x7,
    Ev = 0x8,
    Od = 0x9,
    Vs = 0xA,
    Vc = 0xB,
    Lt = 0xC,
    Ge = 0xD,
    Le = 0xE,
    Gt = 0xF,
}

[Flags]
public enum FaultFlags : byte
{
    None = 0,
    Stack = 1 << 0,
    Ram = 1 << 1,
    Rom = 1 << 2,
}

/// <summary>
/// Pre-decoded 16-bit instruction for zero-allocation, high-speed execution.
/// </summary>
public struct DecodedInstr
{
    public bool Valid;
    public Opcode Op;
    public byte SubOp;      // SysSubOp, Alu2Op, CondCode, or CallFlag(0/1)
    public byte A;          // RegA / Base / High / Src
    public byte B;          // RegB / Off4 / Low
    public byte Dst;        // Dest / Src (for MST/PUSH/CMPI)
    public short Imm;       // Imm8 / Addr8 / Off8 / Off11 (signed when branch)
    public ushort RawWord;
    public int Line;
}

public static class Isa
{
    public static readonly Dictionary<string, CondCode> CondMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["AL"] = CondCode.Al,
        ["NV"] = CondCode.Nv,
        ["ZE"] = CondCode.Ze, ["EQ"] = CondCode.Ze,
        ["NZ"] = CondCode.Nz, ["NEQ"] = CondCode.Nz,
        ["CA"] = CondCode.Ca, ["LO"] = CondCode.Ca,
        ["NC"] = CondCode.Nc, ["HS"] = CondCode.Nc,
        ["NE"] = CondCode.Ne, ["MI"] = CondCode.Ne,
        ["PO"] = CondCode.Po, ["PL"] = CondCode.Po,
        ["EV"] = CondCode.Ev,
        ["OD"] = CondCode.Od,
        ["VS"] = CondCode.Vs,
        ["VC"] = CondCode.Vc,
        ["LT"] = CondCode.Lt,
        ["GE"] = CondCode.Ge,
        ["LE"] = CondCode.Le,
        ["GT"] = CondCode.Gt,
    };

    public static readonly Dictionary<string, Alu2Op> Alu2Map = new(StringComparer.OrdinalIgnoreCase)
    {
        ["RSH"] = Alu2Op.Rsh, ["RSA"] = Alu2Op.Rsa,
        ["OR"] = Alu2Op.Or, ["NOR"] = Alu2Op.Nor,
        ["AND"] = Alu2Op.And, ["NAND"] = Alu2Op.Nand,
        ["XOR"] = Alu2Op.Xor, ["XNOR"] = Alu2Op.Xnor,
        ["LSH"] = Alu2Op.Lsh, ["ROL"] = Alu2Op.Rol, ["ROR"] = Alu2Op.Ror,
        ["NOT"] = Alu2Op.Not, ["NEG"] = Alu2Op.Neg, ["MOV"] = Alu2Op.Mov,
        ["ADC"] = Alu2Op.Adc, ["SBC"] = Alu2Op.Sbc,
    };

    public static readonly Dictionary<string, SysSubOp> SysMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["NOP"] = SysSubOp.Nop,
        ["RET"] = SysSubOp.Ret,
        ["PUSH"] = SysSubOp.Push,
        ["POP"] = SysSubOp.Pop,
        ["SKP"] = SysSubOp.Skp,
        ["SETDP"] = SysSubOp.SetDp,
        ["GETDP"] = SysSubOp.GetDp,
        ["SETSP"] = SysSubOp.SetSp,
        ["GETSP"] = SysSubOp.GetSp,
        ["LDPI"] = SysSubOp.Ldpi,
        ["HLT"] = SysSubOp.Hlt,
    };

    public static readonly HashSet<string> AllMnemonics = new(StringComparer.OrdinalIgnoreCase)
    {
        "NOP", "RET", "PUSH", "POP", "SKP", "SETDP", "GETDP", "SETSP", "GETSP", "LDPI", "HLT",
        "BR", "JMP", "CAL",
        "MLD", "MST", "LPM", "LPMH",
        "LDI", "ADI", "ADD", "SUB", "CMPI",
        "RSH", "RSA", "OR", "NOR", "AND", "NAND", "XOR", "XNOR",
        "LSH", "ROL", "ROR", "NOT", "NEG", "MOV", "ADC", "SBC",
    };

    public static bool TryParseRegister(string tok, out byte reg)
    {
        reg = 0;
        if (tok.Length < 2 || tok.Length > 3) return false;
        if (tok[0] != 'R' && tok[0] != 'r') return false;
        if (int.TryParse(tok.AsSpan(1), out int n) && n >= 0 && n <= 15)
        {
            reg = (byte)n;
            return true;
        }
        return false;
    }

    public static bool IsValidIdent(string s)
    {
        if (string.IsNullOrEmpty(s)) return false;
        if (!(char.IsAsciiLetter(s[0]) || s[0] == '_')) return false;
        for (int i = 1; i < s.Length; i++)
        {
            if (!(char.IsAsciiLetterOrDigit(s[i]) || s[i] == '_')) return false;
        }
        return true;
    }

    public static bool IsReservedLabel(string s) =>
        CondMap.ContainsKey(s) || TryParseRegister(s, out _);

    public static bool IsReservedMacro(string s) =>
        AllMnemonics.Contains(s) || CondMap.ContainsKey(s) || TryParseRegister(s, out _) ||
        s.Equals("HI", StringComparison.OrdinalIgnoreCase) || s.Equals("LO", StringComparison.OrdinalIgnoreCase);

    public static bool TryParseNumber(string tok, out int value, out string? error)
    {
        value = 0;
        error = null;
        if (string.IsNullOrEmpty(tok))
        {
            error = "空の数値トークンです";
            return false;
        }
        if (tok[0] == '#')
        {
            error = $"\"#\" プレフィックスは使用できません (\"{tok[1..]}\" のように記述してください)";
            return false;
        }

        int sign = 1;
        ReadOnlySpan<char> span = tok.AsSpan();
        if (span[0] == '+') span = span[1..];
        else if (span[0] == '-') { sign = -1; span = span[1..]; }

        if (span.IsEmpty)
        {
            error = $"無効な数値表記です: \"{tok}\"";
            return false;
        }

        try
        {
            int mag;
            if (span.Length > 2 && span[0] == '0' && (span[1] == 'x' || span[1] == 'X'))
                mag = Convert.ToInt32(span[2..].ToString(), 16);
            else if (span.Length > 2 && span[0] == '0' && (span[1] == 'b' || span[1] == 'B'))
                mag = Convert.ToInt32(span[2..].ToString(), 2);
            else if (int.TryParse(span, out int dec))
                mag = dec;
            else
            {
                error = $"無効な数値表記です: \"{tok}\"";
                return false;
            }
            value = sign * mag;
            return true;
        }
        catch
        {
            error = $"無効な数値表記です: \"{tok}\"";
            return false;
        }
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static ushort Encode(in DecodedInstr ins)
    {
        return ins.Op switch
        {
            Opcode.Sys => ins.SubOp switch
            {
                (byte)SysSubOp.Ldpi => (ushort)(((ins.SubOp & 0xF) << 12) | ((ins.Imm & 0xFF) << 4) | 0x0),
                _ => (ushort)(((ins.SubOp & 0xF) << 12) | ((ins.Dst & 0xF) << 4) | 0x0),
            },
            Opcode.Br => (ushort)(((ins.Imm & 0xFF) << 8) | ((ins.SubOp & 0xF) << 4) | 0x1),
            Opcode.JmpCalRel => (ushort)(((ins.Imm & 0x7FF) << 5) | ((ins.SubOp & 0x1) << 4) | 0x2),
            Opcode.JmpCalInd => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.SubOp & 0x1) << 4) | 0x3),
            Opcode.MldAbs => (ushort)(((ins.Imm & 0xFF) << 8) | ((ins.Dst & 0xF) << 4) | 0x4),
            Opcode.MldIdx => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0x5),
            Opcode.MstAbs => (ushort)(((ins.Imm & 0xFF) << 8) | ((ins.Dst & 0xF) << 4) | 0x6),
            Opcode.MstIdx => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0x7),
            Opcode.Lpm => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0x8),
            Opcode.Lpmh => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0x9),
            Opcode.Ldi => (ushort)(((ins.Imm & 0xFF) << 8) | ((ins.Dst & 0xF) << 4) | 0xA),
            Opcode.Adi => (ushort)(((ins.Imm & 0xFF) << 8) | ((ins.Dst & 0xF) << 4) | 0xB),
            Opcode.Add => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0xC),
            Opcode.Sub => (ushort)(((ins.A & 0xF) << 12) | ((ins.B & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0xD),
            Opcode.Alu2 => (ushort)(((ins.SubOp & 0xF) << 12) | ((ins.A & 0xF) << 8) | ((ins.Dst & 0xF) << 4) | 0xE),
            Opcode.Cmpi => (ushort)(((ins.Imm & 0xFF) << 8) | ((ins.Dst & 0xF) << 4) | 0xF),
            _ => 0,
        };
    }
}
