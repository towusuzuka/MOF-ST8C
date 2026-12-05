using System.Runtime.CompilerServices;

namespace MofSt8cV2.Core;

public sealed class MofSt8cV2Cpu
{
    public byte[] Regs { get; } = new byte[16];
    public byte[] Mem { get; } = new byte[65536];
    public byte[] InPorts { get; } = new byte[16];
    public byte[] OutPorts { get; } = new byte[16];

    public ushort Pc;
    public int Sp;       // 0..256
    public byte Dp;      // 0..255

    public bool FlagZ;
    public bool FlagC;
    public bool FlagS;
    public bool FlagV;
    public bool FlagE;

    public bool Halted;
    public string HaltReason = "";
    public FaultFlags Faults = FaultFlags.None;
    public long Cycles;

    // Last-access tracking for debugger highlights
    public int LastChangedReg = -1;
    public int LastMemWrite = -1;
    public int LastMemRead = -1;
    public int LastOutPort = -1;

    // Configurable physical hardware limits (for Minecraft real-hardware simulation)
    public int PhysicalRamPages { get; set; } = 256;   // 2..256 (Page 0 & 1 always present)
    public int PhysicalRomWords { get; set; } = 65536; // 64..65536

    public Action<int, byte, byte[]>? OnOutPortWrite { get; set; }

    public void ResetProcessor(bool clearInPorts = false)
    {
        Array.Clear(Regs);
        Array.Clear(Mem);
        Array.Clear(OutPorts);
        if (clearInPorts) Array.Clear(InPorts);
        Pc = 0;
        Sp = 0;
        Dp = 0;
        FlagZ = FlagC = FlagS = FlagV = FlagE = false;
        Halted = false;
        HaltReason = "";
        Faults = FaultFlags.None;
        Cycles = 0;
        LastChangedReg = LastMemWrite = LastMemRead = LastOutPort = -1;
    }

    public void ResetPc()
    {
        Pc = 0;
        Halted = false;
        HaltReason = "";
        Faults = FaultFlags.None;
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void SetInPort(int port, byte val)
    {
        if ((uint)port < 16u)
            Volatile.Write(ref InPorts[port], val);
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private void WriteReg(int reg, byte val)
    {
        if (reg == 0) return;
        Regs[reg] = val;
        LastChangedReg = reg;
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private void UpdateFlags(byte res, bool c, bool v)
    {
        FlagZ = res == 0;
        FlagC = c;
        FlagS = (res & 0x80) != 0;
        FlagV = v;
        FlagE = (res & 1) == 0;
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private bool CheckCond(byte cond) => (CondCode)cond switch
    {
        CondCode.Al => true,
        CondCode.Nv => false,
        CondCode.Ze => FlagZ,
        CondCode.Nz => !FlagZ,
        CondCode.Ca => FlagC,
        CondCode.Nc => !FlagC,
        CondCode.Ne => FlagS,
        CondCode.Po => !FlagS,
        CondCode.Ev => FlagE,
        CondCode.Od => !FlagE,
        CondCode.Vs => FlagV,
        CondCode.Vc => !FlagV,
        CondCode.Lt => FlagS != FlagV,
        CondCode.Ge => FlagS == FlagV,
        CondCode.Le => FlagZ || (FlagS != FlagV),
        CondCode.Gt => !FlagZ && (FlagS == FlagV),
        _ => false,
    };

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private bool ReadMem(int addr, out byte val)
    {
        addr &= 0xFFFF;
        int page = addr >> 8;
        if (page >= PhysicalRamPages)
        {
            val = 0;
            Faults |= FaultFlags.Ram;
            Halted = true;
            HaltReason = $"ERR_RAM: 未実装データページ 0x{page:X2} からの読込 (上限: {PhysicalRamPages}ページ)";
            return false;
        }
        LastMemRead = addr;
        if (addr >= 0x00E0 && addr <= 0x00EF)
            val = Volatile.Read(ref InPorts[addr - 0x00E0]);
        else if (addr >= 0x00F0 && addr <= 0x00FF)
            val = OutPorts[addr - 0x00F0];
        else
            val = Mem[addr];
        return true;
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private bool WriteMem(int addr, byte val)
    {
        addr &= 0xFFFF;
        int page = addr >> 8;
        if (page >= PhysicalRamPages)
        {
            Faults |= FaultFlags.Ram;
            Halted = true;
            HaltReason = $"ERR_RAM: 未実装データページ 0x{page:X2} への書込 (上限: {PhysicalRamPages}ページ)";
            return false;
        }
        LastMemWrite = addr;
        if (addr >= 0x00E0 && addr <= 0x00EF)
        {
            // Input port write is ignored by spec
            return true;
        }
        if (addr >= 0x00F0 && addr <= 0x00FF)
        {
            int p = addr - 0x00F0;
            OutPorts[p] = val;
            Mem[addr] = val;
            LastOutPort = p;
            OnOutPortWrite?.Invoke(p, val, OutPorts);
            return true;
        }
        Mem[addr] = val;
        return true;
    }

    public bool Step(AssembleResult asm) => RunBatch(asm, 1, null) > 0;

    /// <summary>
    /// High-speed zero-allocation batch execution loop.
    /// Returns number of cycles executed. Stops early on HLT, FAULT, end of program, or breakpoint.
    /// </summary>
    public int RunBatch(AssembleResult asm, int maxCycles, bool[]? breakLines)
    {
        if (Halted) return 0;

        DecodedInstr[] prog = asm.Program;
        ushort[] rom = asm.RomWords;
        byte[] regs = Regs;
        byte[] mem = Mem;
        int executed = 0;

        while (executed < maxCycles && !Halted)
        {
            int curPc = Pc;

            // Physical ROM bounds check (Bus Error)
            if (curPc >= PhysicalRomWords)
            {
                Faults |= FaultFlags.Rom;
                Halted = true;
                HaltReason = $"ERR_ROM: 未実装ROM領域 0x{curPc:X4} のフェッチ (上限: {PhysicalRomWords}ワード)";
                break;
            }

            ref readonly DecodedInstr ins = ref prog[curPc];
            if (!ins.Valid)
            {
                Halted = true;
                HaltReason = $"プログラム末尾到達 (PC=0x{curPc:X4})";
                break;
            }

            // Breakpoint check (skip on first instruction of batch so Resume works smoothly)
            if (executed > 0 && breakLines != null && (uint)ins.Line < (uint)breakLines.Length && breakLines[ins.Line])
            {
                break;
            }

            int nextPc = (curPc + 1) & 0xFFFF;
            Cycles++;
            executed++;

            switch (ins.Op)
            {
                case Opcode.Sys:
                    switch ((SysSubOp)ins.SubOp)
                    {
                        case SysSubOp.Nop:
                            break;
                        case SysSubOp.Hlt:
                            Halted = true;
                            HaltReason = $"HLT 実行 (PC=0x{curPc:X4})";
                            nextPc = curPc;
                            break;
                        case SysSubOp.Push:
                            if (Sp >= 256)
                            {
                                Faults |= FaultFlags.Stack;
                                Halted = true;
                                HaltReason = $"ERR_STACK: スタックオーバーフロー (PUSH, PC=0x{curPc:X4})";
                                nextPc = curPc;
                                break;
                            }
                            mem[0x0100 + Sp] = regs[ins.Dst];
                            LastMemWrite = 0x0100 + Sp;
                            Sp++;
                            break;
                        case SysSubOp.Pop:
                            if (Sp < 1)
                            {
                                Faults |= FaultFlags.Stack;
                                Halted = true;
                                HaltReason = $"ERR_STACK: スタックアンダーフロー (POP, PC=0x{curPc:X4})";
                                nextPc = curPc;
                                break;
                            }
                            Sp--;
                            LastMemRead = 0x0100 + Sp;
                            WriteReg(ins.Dst, mem[0x0100 + Sp]);
                            break;
                        case SysSubOp.Ret:
                            if (Sp < 2)
                            {
                                Faults |= FaultFlags.Stack;
                                Halted = true;
                                HaltReason = $"ERR_STACK: スタックアンダーフロー (RET, PC=0x{curPc:X4})";
                                nextPc = curPc;
                                break;
                            }
                            Sp -= 2;
                            byte rHi = mem[0x0100 + Sp];
                            byte rLo = mem[0x0100 + Sp + 1];
                            LastMemRead = 0x0100 + Sp;
                            nextPc = (((rHi << 8) | rLo) + 1) & 0xFFFF;
                            break;
                        case SysSubOp.Skp:
                            if (CheckCond(ins.Dst))
                                nextPc = (curPc + 2) & 0xFFFF;
                            break;
                        case SysSubOp.SetDp:
                            Dp = regs[ins.Dst];
                            break;
                        case SysSubOp.GetDp:
                            WriteReg(ins.Dst, Dp);
                            break;
                        case SysSubOp.SetSp:
                            Sp = regs[ins.Dst];
                            break;
                        case SysSubOp.GetSp:
                            WriteReg(ins.Dst, (byte)(Sp & 0xFF));
                            break;
                        case SysSubOp.Ldpi:
                            Dp = (byte)(ins.Imm & 0xFF);
                            break;
                    }
                    break;

                case Opcode.Br:
                    if (CheckCond(ins.SubOp))
                        nextPc = (curPc + ins.Imm) & 0xFFFF;
                    break;

                case Opcode.JmpCalRel:
                    if (ins.SubOp == 1)
                    {
                        if (Sp + 2 > 256)
                        {
                            Faults |= FaultFlags.Stack;
                            Halted = true;
                            HaltReason = $"ERR_STACK: スタックオーバーフロー (CAL, PC=0x{curPc:X4})";
                            nextPc = curPc;
                            break;
                        }
                        mem[0x0100 + Sp] = (byte)((curPc >> 8) & 0xFF);
                        mem[0x0100 + Sp + 1] = (byte)(curPc & 0xFF);
                        LastMemWrite = 0x0100 + Sp + 1;
                        Sp += 2;
                    }
                    nextPc = (curPc + ins.Imm) & 0xFFFF;
                    break;

                case Opcode.JmpCalInd:
                    if (ins.SubOp == 1)
                    {
                        if (Sp + 2 > 256)
                        {
                            Faults |= FaultFlags.Stack;
                            Halted = true;
                            HaltReason = $"ERR_STACK: スタックオーバーフロー (CAL間接, PC=0x{curPc:X4})";
                            nextPc = curPc;
                            break;
                        }
                        mem[0x0100 + Sp] = (byte)((curPc >> 8) & 0xFF);
                        mem[0x0100 + Sp + 1] = (byte)(curPc & 0xFF);
                        LastMemWrite = 0x0100 + Sp + 1;
                        Sp += 2;
                    }
                    nextPc = ((regs[ins.A] << 8) | regs[ins.B]) & 0xFFFF;
                    break;

                case Opcode.MldAbs:
                    if (!ReadMem(ins.Imm & 0xFF, out byte vAbs)) { nextPc = curPc; break; }
                    WriteReg(ins.Dst, vAbs);
                    break;

                case Opcode.MldIdx:
                {
                    int addr = (Dp << 8) | ((regs[ins.A] + ins.B) & 0xFF);
                    if (!ReadMem(addr, out byte vIdx)) { nextPc = curPc; break; }
                    WriteReg(ins.Dst, vIdx);
                    break;
                }

                case Opcode.MstAbs:
                    if (!WriteMem(ins.Imm & 0xFF, regs[ins.Dst])) { nextPc = curPc; break; }
                    break;

                case Opcode.MstIdx:
                {
                    int addr = (Dp << 8) | ((regs[ins.A] + ins.B) & 0xFF);
                    if (!WriteMem(addr, regs[ins.Dst])) { nextPc = curPc; break; }
                    break;
                }

                case Opcode.Lpm:
                case Opcode.Lpmh:
                {
                    int romAddr = ((regs[ins.A] << 8) | regs[ins.B]) & 0xFFFF;
                    if (romAddr >= PhysicalRomWords)
                    {
                        Faults |= FaultFlags.Rom;
                        Halted = true;
                        HaltReason = $"ERR_ROM: 未実装ROM領域 0x{romAddr:X4} のLPM読込 (上限: {PhysicalRomWords}ワード)";
                        nextPc = curPc;
                        break;
                    }
                    ushort w = rom[romAddr];
                    WriteReg(ins.Dst, ins.Op == Opcode.Lpm ? (byte)(w & 0xFF) : (byte)(w >> 8));
                    break;
                }

                case Opcode.Ldi:
                {
                    byte val = (byte)(ins.Imm & 0xFF);
                    WriteReg(ins.Dst, val);
                    UpdateFlags(val, false, false);
                    break;
                }

                case Opcode.Adi:
                {
                    byte a = regs[ins.Dst];
                    byte b = (byte)(ins.Imm & 0xFF);
                    int sum = a + b;
                    byte r = (byte)sum;
                    bool v = ((~(a ^ b)) & (a ^ r) & 0x80) != 0;
                    WriteReg(ins.Dst, r);
                    UpdateFlags(r, sum > 0xFF, v);
                    break;
                }

                case Opcode.Add:
                {
                    byte a = regs[ins.A];
                    byte b = regs[ins.B];
                    int sum = a + b;
                    byte r = (byte)sum;
                    bool v = ((~(a ^ b)) & (a ^ r) & 0x80) != 0;
                    WriteReg(ins.Dst, r);
                    UpdateFlags(r, sum > 0xFF, v);
                    break;
                }

                case Opcode.Sub:
                {
                    byte a = regs[ins.A];
                    byte b = regs[ins.B];
                    int diff = a - b;
                    byte r = (byte)diff;
                    bool v = (((a ^ b) & (a ^ r)) & 0x80) != 0;
                    WriteReg(ins.Dst, r);
                    UpdateFlags(r, a < b, v);
                    break;
                }

                case Opcode.Cmpi:
                {
                    byte a = regs[ins.Dst];
                    byte b = (byte)(ins.Imm & 0xFF);
                    int diff = a - b;
                    byte r = (byte)diff;
                    bool v = (((a ^ b) & (a ^ r)) & 0x80) != 0;
                    UpdateFlags(r, a < b, v);
                    break;
                }

                case Opcode.Alu2:
                {
                    byte s = regs[ins.A];
                    byte d = regs[ins.Dst];
                    int oldC = FlagC ? 1 : 0;
                    byte r;
                    bool c = false, v = false;

                    switch ((Alu2Op)ins.SubOp)
                    {
                        case Alu2Op.Rsh: r = (byte)(s >> 1); c = (s & 1) != 0; break;
                        case Alu2Op.Rsa: r = (byte)((s & 0x80) | (s >> 1)); c = (s & 1) != 0; break;
                        case Alu2Op.Or: r = (byte)(d | s); break;
                        case Alu2Op.Nor: r = (byte)~(d | s); break;
                        case Alu2Op.And: r = (byte)(d & s); break;
                        case Alu2Op.Nand: r = (byte)~(d & s); break;
                        case Alu2Op.Xor: r = (byte)(d ^ s); break;
                        case Alu2Op.Xnor: r = (byte)~(d ^ s); break;
                        case Alu2Op.Lsh: r = (byte)(s << 1); c = (s & 0x80) != 0; break;
                        case Alu2Op.Rol: r = (byte)((s << 1) | oldC); c = (s & 0x80) != 0; break;
                        case Alu2Op.Ror: r = (byte)((oldC << 7) | (s >> 1)); c = (s & 1) != 0; break;
                        case Alu2Op.Not: r = (byte)~s; break;
                        case Alu2Op.Neg: r = (byte)-s; c = s != 0; v = s == 0x80; break;
                        case Alu2Op.Mov: r = s; break;
                        case Alu2Op.Adc:
                        {
                            int sum = d + s + oldC;
                            r = (byte)sum;
                            c = sum > 0xFF;
                            v = ((~(d ^ s)) & (d ^ r) & 0x80) != 0;
                            break;
                        }
                        case Alu2Op.Sbc:
                        {
                            int diff = d - s - oldC;
                            r = (byte)diff;
                            c = d < s + oldC;
                            v = (((d ^ s) & (d ^ r)) & 0x80) != 0;
                            break;
                        }
                        default: r = 0; break;
                    }
                    WriteReg(ins.Dst, r);
                    UpdateFlags(r, c, v);
                    break;
                }
            }

            Pc = (ushort)nextPc;
        }

        return executed;
    }
}
