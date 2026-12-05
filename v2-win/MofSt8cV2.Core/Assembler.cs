using System.Text;
using System.Text.RegularExpressions;

namespace MofSt8cV2.Core;

public sealed record AsmError(int Line, string Message);

public sealed class AssembleResult
{
    public DecodedInstr[] Program { get; } = new DecodedInstr[65536];
    public ushort[] RomWords { get; } = new ushort[65536];
    public bool[] HasWord { get; } = new bool[65536];
    public int[] PcToLine { get; } = new int[65536];
    public Dictionary<int, int> LineToPc { get; } = new();
    public Dictionary<string, int> Labels { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, string> Defines { get; } = new(StringComparer.Ordinal);
    public List<AsmError> Errors { get; } = new();
    public int WordCount { get; set; }
    public int InstrCount { get; set; }
    public int DataWordCount { get; set; }
    public int MaxAddr { get; set; } = -1;
    public bool Ok => Errors.Count == 0;
}

public static partial class Assembler
{
    [GeneratedRegex(@"^(HI|LO)\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)$", RegexOptions.IgnoreCase)]
    private static partial Regex HiLoRegex();

    [GeneratedRegex(@"^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$")]
    private static partial Regex LabelPrefixRegex();

    [GeneratedRegex(@"^(\S+)(?:\s+(.*))?$")]
    private static partial Regex HeadTailRegex();

    private enum PendingKind { Instr, Dw, Db }

    private sealed class PendingItem
    {
        public PendingKind Kind;
        public int Pc;
        public int Line;
        public string Mnemonic = "";
        public string OperandStr = "";
        public List<string>? Tokens;
    }

    public static AssembleResult Assemble(string source)
    {
        var result = new AssembleResult();
        string[] lines = source.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var pending = new List<PendingItem>();
        int pc = 0;

        void AddError(int line, string msg) => result.Errors.Add(new AsmError(line, msg));

        string ExpandMacro(string tok, int line)
        {
            string cur = tok;
            var seen = new HashSet<string>(StringComparer.Ordinal);
            for (int depth = 0; depth < 32; depth++)
            {
                if (!result.Defines.TryGetValue(cur, out string? next)) break;
                if (!seen.Add(cur))
                {
                    AddError(line, $"#define マクロ \"{tok}\" が循環参照しています");
                    return cur;
                }
                cur = next;
            }
            return cur;
        }

        // ---------------- Pass 1 ----------------
        for (int i = 0; i < lines.Length; i++)
        {
            int lineNo = i + 1;
            string raw = lines[i];
            int semi = raw.IndexOf(';');
            string code = (semi >= 0 ? raw[..semi] : raw).Trim();
            if (code.Length == 0) continue;

            // Preprocessor #define
            if (code[0] == '#')
            {
                var mDef = Regex.Match(code, @"^#([A-Za-z_]+)\s+(.*)$");
                if (!mDef.Success || !mDef.Groups[1].Value.Equals("define", StringComparison.OrdinalIgnoreCase))
                {
                    AddError(lineNo, $"未対応のプリプロセッサディレクティブです: \"{code}\"");
                    continue;
                }
                var mPair = Regex.Match(mDef.Groups[2].Value.Trim(), @"^(\S+)\s+(.+)$");
                if (!mPair.Success)
                {
                    AddError(lineNo, "#define の構文エラーです (#define NAME VALUE の形式で記述してください)");
                    continue;
                }
                string name = mPair.Groups[1].Value;
                string val = mPair.Groups[2].Value.Trim();
                if (!Isa.IsValidIdent(name))
                {
                    AddError(lineNo, $"無効なマクロ名です: \"{name}\"");
                    continue;
                }
                if (Isa.IsReservedMacro(name))
                {
                    AddError(lineNo, $"予約語 \"{name}\" はマクロ名に使用できません");
                    continue;
                }
                result.Defines[name] = val;
                continue;
            }

            // Label prefixes
            string rest = code;
            while (true)
            {
                var mLbl = LabelPrefixRegex().Match(rest);
                if (!mLbl.Success) break;
                string lbl = mLbl.Groups[1].Value;
                if (Isa.IsReservedLabel(lbl))
                    AddError(lineNo, $"予約語 \"{lbl}\" はラベル名に使用できません");
                else if (result.Labels.ContainsKey(lbl))
                    AddError(lineNo, $"ラベル \"{lbl}\" が重複定義されています");
                else
                    result.Labels[lbl] = pc;
                rest = mLbl.Groups[2].Value.Trim();
                if (rest.Length == 0) break;
            }
            if (rest.Length == 0) continue;

            var mHead = HeadTailRegex().Match(rest);
            if (!mHead.Success) continue;
            string head = mHead.Groups[1].Value;
            string tail = mHead.Groups[2].Success ? mHead.Groups[2].Value.Trim() : "";

            if (head.Equals(".DW", StringComparison.OrdinalIgnoreCase) || head.Equals(".DB", StringComparison.OrdinalIgnoreCase))
            {
                if (!TryTokenizeOperands(tail, out var toks, out string? tokErr))
                {
                    AddError(lineNo, tokErr!);
                    continue;
                }
                if (toks.Count == 0)
                {
                    AddError(lineNo, $"{head} には1個以上の値が必要です");
                    continue;
                }
                bool isDw = head.Equals(".DW", StringComparison.OrdinalIgnoreCase);
                int words = isDw ? toks.Count : (toks.Count + 1) / 2;
                if (pc + words > 65536)
                {
                    AddError(lineNo, "プログラムメモリ上限 (65536ワード) を超えています");
                    continue;
                }
                pending.Add(new PendingItem
                {
                    Kind = isDw ? PendingKind.Dw : PendingKind.Db,
                    Pc = pc,
                    Line = lineNo,
                    Mnemonic = head.ToUpperInvariant(),
                    Tokens = toks
                });
                result.LineToPc.TryAdd(lineNo, pc);
                pc += words;
                continue;
            }

            if (pc >= 65536)
            {
                AddError(lineNo, "プログラムメモリ上限 (65536ワード) を超えています");
                continue;
            }

            pending.Add(new PendingItem
            {
                Kind = PendingKind.Instr,
                Pc = pc,
                Line = lineNo,
                Mnemonic = head.ToUpperInvariant(),
                OperandStr = tail
            });
            result.LineToPc.TryAdd(lineNo, pc);
            pc++;
        }

        // ---------------- Pass 2 ----------------
        bool TryResolveExpr(string rawTok, int min, int max, string desc, int line, bool allowLabel, out int val)
        {
            val = 0;
            string tok = ExpandMacro(rawTok, line);

            var mHl = HiLoRegex().Match(tok);
            if (mHl.Success)
            {
                string fn = mHl.Groups[1].Value.ToUpperInvariant();
                string lbl = mHl.Groups[2].Value;
                if (!result.Labels.TryGetValue(lbl, out int addr))
                {
                    AddError(line, $"未定義ラベルです: \"{lbl}\"");
                    return false;
                }
                val = fn == "HI" ? (addr >> 8) & 0xFF : addr & 0xFF;
                return true;
            }

            if (allowLabel && result.Labels.TryGetValue(tok, out int lblAddr))
            {
                val = lblAddr;
                return true;
            }

            if (!Isa.TryParseNumber(tok, out int num, out string? numErr))
            {
                if (Isa.IsValidIdent(tok))
                    AddError(line, $"未定義のシンボル/ラベルです: \"{rawTok}\"");
                else
                    AddError(line, numErr!);
                return false;
            }

            if (num < min || num > max)
            {
                AddError(line, $"{desc} の値が範囲外です ({min}〜{max}): {num}");
                return false;
            }
            val = num;
            return true;
        }

        bool TryCheckReg(string rawTok, int line, out byte reg)
        {
            string tok = ExpandMacro(rawTok, line);
            if (Isa.TryParseRegister(tok, out reg)) return true;
            AddError(line, $"レジスタ指定が不正です (R0〜R15): \"{rawTok}\"");
            return false;
        }

        bool TryCheckCond(string rawTok, int line, out CondCode cond)
        {
            string tok = ExpandMacro(rawTok, line);
            if (Isa.CondMap.TryGetValue(tok, out cond)) return true;
            AddError(line, $"無効な条件コードです: \"{rawTok}\"");
            return false;
        }

        void EmitInstr(int addr, DecodedInstr ins)
        {
            ins.Valid = true;
            ins.RawWord = Isa.Encode(ins);
            result.Program[addr] = ins;
            result.RomWords[addr] = ins.RawWord;
            result.HasWord[addr] = true;
            result.PcToLine[addr] = ins.Line;
            result.InstrCount++;
            if (addr > result.MaxAddr) result.MaxAddr = addr;
        }

        foreach (var item in pending)
        {
            int addr = item.Pc;
            int line = item.Line;

            if (item.Kind == PendingKind.Dw)
            {
                int curPc = addr;
                foreach (string tok in item.Tokens!)
                {
                    if (!TryResolveExpr(tok, -32768, 65535, ".dw ワード値", line, true, out int v)) continue;
                    result.RomWords[curPc] = (ushort)(v & 0xFFFF);
                    result.HasWord[curPc] = true;
                    result.PcToLine[curPc] = line;
                    result.DataWordCount++;
                    if (curPc > result.MaxAddr) result.MaxAddr = curPc;
                    curPc++;
                }
                continue;
            }

            if (item.Kind == PendingKind.Db)
            {
                var bytes = new List<byte>(item.Tokens!.Count);
                bool ok = true;
                foreach (string tok in item.Tokens!)
                {
                    if (!TryResolveExpr(tok, -128, 255, ".db バイト値", line, false, out int v)) { ok = false; break; }
                    bytes.Add((byte)(v & 0xFF));
                }
                if (!ok) continue;
                int curPc = addr;
                for (int i = 0; i < bytes.Count; i += 2)
                {
                    byte lo = bytes[i];
                    byte hi = (i + 1 < bytes.Count) ? bytes[i + 1] : (byte)0;
                    result.RomWords[curPc] = (ushort)((hi << 8) | lo);
                    result.HasWord[curPc] = true;
                    result.PcToLine[curPc] = line;
                    result.DataWordCount++;
                    if (curPc > result.MaxAddr) result.MaxAddr = curPc;
                    curPc++;
                }
                continue;
            }

            string mn = item.Mnemonic;
            if (!Isa.AllMnemonics.Contains(mn))
            {
                AddError(line, $"不明な命令です: \"{mn}\"");
                continue;
            }

            if (!TryTokenizeOperands(item.OperandStr, out var ops, out string? tokErr))
            {
                AddError(line, tokErr!);
                continue;
            }

            // SYS
            if (Isa.SysMap.TryGetValue(mn, out SysSubOp sysOp))
            {
                switch (sysOp)
                {
                    case SysSubOp.Nop:
                    case SysSubOp.Ret:
                    case SysSubOp.Hlt:
                        if (ops.Count != 0) { AddError(line, $"{mn} 命令はオペランドを取りません"); continue; }
                        EmitInstr(addr, new DecodedInstr { Op = Opcode.Sys, SubOp = (byte)sysOp, Line = line });
                        break;
                    case SysSubOp.Skp:
                        if (ops.Count != 1) { AddError(line, "SKP 命令は条件コード (COND) が1個必要です"); continue; }
                        if (!TryCheckCond(ops[0], line, out CondCode cond)) continue;
                        EmitInstr(addr, new DecodedInstr { Op = Opcode.Sys, SubOp = (byte)sysOp, Dst = (byte)cond, Line = line });
                        break;
                    case SysSubOp.Ldpi:
                        if (ops.Count != 1) { AddError(line, "LDPI 命令はデータページ即値 (0〜255) が1個必要です"); continue; }
                        if (!TryResolveExpr(ops[0], 0, 255, "LDPI 即値", line, false, out int dpImm)) continue;
                        EmitInstr(addr, new DecodedInstr { Op = Opcode.Sys, SubOp = (byte)sysOp, Imm = (short)(dpImm & 0xFF), Line = line });
                        break;
                    default:
                        if (ops.Count != 1) { AddError(line, $"{mn} 命令はレジスタが1個必要です"); continue; }
                        if (!TryCheckReg(ops[0], line, out byte r)) continue;
                        EmitInstr(addr, new DecodedInstr { Op = Opcode.Sys, SubOp = (byte)sysOp, Dst = r, Line = line });
                        break;
                }
                continue;
            }

            // BR
            if (mn == "BR")
            {
                if (ops.Count != 2) { AddError(line, "BR 命令は 2 オペランド (OFFSET8/LABEL, COND) が必要です"); continue; }
                string t0 = ExpandMacro(ops[0], line);
                int off;
                if (result.Labels.TryGetValue(t0, out int targetPc))
                {
                    off = targetPc - addr;
                    if (off < -128 || off > 127)
                    {
                        AddError(line, $"BR の相対距離が範囲外です (-128〜+127): ラベル \"{t0}\" (距離 {off})");
                        continue;
                    }
                }
                else
                {
                    if (!TryResolveExpr(ops[0], -128, 127, "BR オフセット", line, false, out off)) continue;
                }
                if (!TryCheckCond(ops[1], line, out CondCode cond)) continue;
                EmitInstr(addr, new DecodedInstr { Op = Opcode.Br, SubOp = (byte)cond, Imm = (short)off, Line = line });
                continue;
            }

            // JMP / CAL
            if (mn == "JMP" || mn == "CAL")
            {
                byte isCall = mn == "CAL" ? (byte)1 : (byte)0;
                if (ops.Count == 1)
                {
                    string t0 = ExpandMacro(ops[0], line);
                    int off;
                    if (result.Labels.TryGetValue(t0, out int targetPc))
                    {
                        off = targetPc - addr;
                        if (off < -1024 || off > 1023)
                        {
                            AddError(line, $"{mn} の相対距離が範囲外です (-1024〜+1023): ラベル \"{t0}\" (距離 {off})");
                            continue;
                        }
                    }
                    else
                    {
                        if (!TryResolveExpr(ops[0], -1024, 1023, $"{mn} オフセット", line, false, out off)) continue;
                    }
                    EmitInstr(addr, new DecodedInstr { Op = Opcode.JmpCalRel, SubOp = isCall, Imm = (short)off, Line = line });
                }
                else if (ops.Count == 2)
                {
                    if (!TryCheckReg(ops[0], line, out byte rHi)) continue;
                    if (!TryCheckReg(ops[1], line, out byte rLo)) continue;
                    EmitInstr(addr, new DecodedInstr { Op = Opcode.JmpCalInd, SubOp = isCall, A = rHi, B = rLo, Line = line });
                }
                else
                {
                    AddError(line, $"{mn} 命令は 1 オペランド (LABEL/OFF11) または 2 オペランド ($HI, $LO) です");
                }
                continue;
            }

            // MLD / MST
            if (mn == "MLD" || mn == "MST")
            {
                bool isLoad = mn == "MLD";
                if (ops.Count == 2)
                {
                    if (!TryResolveExpr(ops[0], 0, 255, $"{mn} 絶対アドレス", line, false, out int a8)) continue;
                    if (!TryCheckReg(ops[1], line, out byte reg)) continue;
                    EmitInstr(addr, new DecodedInstr
                    {
                        Op = isLoad ? Opcode.MldAbs : Opcode.MstAbs,
                        Imm = (short)(a8 & 0xFF),
                        Dst = reg,
                        Line = line
                    });
                }
                else if (ops.Count == 3)
                {
                    if (!TryCheckReg(ops[0], line, out byte rBase)) continue;
                    if (!TryResolveExpr(ops[1], 0, 15, $"{mn} インデックスオフセット", line, false, out int off4)) continue;
                    if (!TryCheckReg(ops[2], line, out byte reg)) continue;
                    EmitInstr(addr, new DecodedInstr
                    {
                        Op = isLoad ? Opcode.MldIdx : Opcode.MstIdx,
                        A = rBase,
                        B = (byte)(off4 & 0xF),
                        Dst = reg,
                        Line = line
                    });
                }
                else
                {
                    AddError(line, $"{mn} 命令は 2 オペランド (ADDR8, REG) または 3 オペランド ($BASE, OFF4, REG) です");
                }
                continue;
            }

            // LPM / LPMH
            if (mn == "LPM" || mn == "LPMH")
            {
                if (ops.Count != 3) { AddError(line, $"{mn} 命令は 3 オペランド ($HI, $LO, $DEST) が必要です"); continue; }
                if (!TryCheckReg(ops[0], line, out byte rHi)) continue;
                if (!TryCheckReg(ops[1], line, out byte rLo)) continue;
                if (!TryCheckReg(ops[2], line, out byte dst)) continue;
                EmitInstr(addr, new DecodedInstr
                {
                    Op = mn == "LPM" ? Opcode.Lpm : Opcode.Lpmh,
                    A = rHi, B = rLo, Dst = dst, Line = line
                });
                continue;
            }

            // LDI / ADI / CMPI
            if (mn == "LDI" || mn == "ADI" || mn == "CMPI")
            {
                if (ops.Count != 2) { AddError(line, $"{mn} 命令は 2 オペランド (IMM8, REG) が必要です"); continue; }
                if (!TryResolveExpr(ops[0], -128, 255, $"{mn} 即値", line, false, out int imm)) continue;
                if (!TryCheckReg(ops[1], line, out byte reg)) continue;
                Opcode op = mn == "LDI" ? Opcode.Ldi : mn == "ADI" ? Opcode.Adi : Opcode.Cmpi;
                EmitInstr(addr, new DecodedInstr { Op = op, Imm = (short)(imm & 0xFF), Dst = reg, Line = line });
                continue;
            }

            // ADD / SUB
            if (mn == "ADD" || mn == "SUB")
            {
                if (ops.Count != 3) { AddError(line, $"{mn} 命令は 3 オペランド ($A, $B, $DEST) が必要です"); continue; }
                if (!TryCheckReg(ops[0], line, out byte rA)) continue;
                if (!TryCheckReg(ops[1], line, out byte rB)) continue;
                if (!TryCheckReg(ops[2], line, out byte dst)) continue;
                EmitInstr(addr, new DecodedInstr
                {
                    Op = mn == "ADD" ? Opcode.Add : Opcode.Sub,
                    A = rA, B = rB, Dst = dst, Line = line
                });
                continue;
            }

            // ALU2
            if (Isa.Alu2Map.TryGetValue(mn, out Alu2Op alu2))
            {
                if (ops.Count != 2) { AddError(line, $"{mn} 命令は 2 オペランド ($SRC, $DEST) が必要です"); continue; }
                if (!TryCheckReg(ops[0], line, out byte src)) continue;
                if (!TryCheckReg(ops[1], line, out byte dst)) continue;
                EmitInstr(addr, new DecodedInstr
                {
                    Op = Opcode.Alu2, SubOp = (byte)alu2, A = src, Dst = dst, Line = line
                });
            }
        }

        result.WordCount = result.InstrCount + result.DataWordCount;
        return result;
    }

    private static bool TryTokenizeOperands(string str, out List<string> tokens, out string? error)
    {
        tokens = new List<string>();
        error = null;
        string s = str.Trim();
        if (s.Length == 0) return true;
        if (s[0] == ',') { error = "オペランド先頭に不正なカンマがあります"; return false; }
        if (s[^1] == ',') { error = "オペランド末尾に余分なカンマがあります"; return false; }

        int i = 0;
        bool expectToken = true;
        while (i < s.Length)
        {
            while (i < s.Length && char.IsWhiteSpace(s[i])) i++;
            if (i >= s.Length) break;

            if (s[i] == ',')
            {
                if (expectToken) { error = "連続したカンマがあります"; return false; }
                expectToken = true;
                i++;
                continue;
            }

            int start = i;
            int paren = 0;
            while (i < s.Length)
            {
                char ch = s[i];
                if (ch == '(') paren++;
                else if (ch == ')') paren = Math.Max(0, paren - 1);
                else if (paren == 0 && (char.IsWhiteSpace(ch) || ch == ',')) break;
                i++;
            }
            tokens.Add(s[start..i]);
            expectToken = false;
        }
        return true;
    }

    public static string ExportBinaryText(AssembleResult res, bool nibbleSep = true, int padWords = 0, ushort padFill = 0xF000)
    {
        int total = Math.Max(res.MaxAddr + 1, padWords);
        var sb = new StringBuilder(total * 20);
        for (int a = 0; a < total; a++)
        {
            ushort w = res.HasWord[a] ? res.RomWords[a] : padFill;
            string b = Convert.ToString(w, 2).PadLeft(16, '0');
            if (nibbleSep)
                sb.Append(b, 0, 4).Append('_').Append(b, 4, 4).Append('_').Append(b, 8, 4).Append('_').Append(b, 12, 4);
            else
                sb.Append(b);
            sb.AppendLine();
        }
        return sb.ToString();
    }

    public static byte[] ExportBinaryBytes(AssembleResult res, bool bigEndian = true, int padWords = 0, ushort padFill = 0xF000)
    {
        int total = Math.Max(res.MaxAddr + 1, padWords);
        var bytes = new byte[total * 2];
        for (int a = 0; a < total; a++)
        {
            ushort w = res.HasWord[a] ? res.RomWords[a] : padFill;
            if (bigEndian)
            {
                bytes[a * 2] = (byte)(w >> 8);
                bytes[a * 2 + 1] = (byte)(w & 0xFF);
            }
            else
            {
                bytes[a * 2] = (byte)(w & 0xFF);
                bytes[a * 2 + 1] = (byte)(w >> 8);
            }
        }
        return bytes;
    }
}
