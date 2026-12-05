using System.Diagnostics;
using MofSt8cV2.Core;

string v2WinRoot = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
string samplesDir = Path.Combine(v2WinRoot, "samples");

void Assert(bool cond, string msg)
{
    if (!cond) throw new Exception($"ASSERTION FAILED: {msg}");
}

// 1. Test v2_features.asm & stack_recursion.asm & display_demo.asm
{
    var asm = Assembler.Assemble(File.ReadAllText(Path.Combine(samplesDir, "stack_recursion.asm")));
    Assert(asm.Ok, "stack_recursion.asm assemble");
    var cpu = new MofSt8cV2Cpu();
    cpu.RunBatch(asm, 10000, null);
    Assert(cpu.Halted && cpu.Faults == FaultFlags.None, "stack_recursion halted cleanly");
    Assert(cpu.OutPorts[0] == 55 && cpu.Sp == 0, $"Sum(10)=55, got {cpu.OutPorts[0]}, SP={cpu.Sp}");
    Console.WriteLine("PASS: stack_recursion.asm (Sum(10)=55, SP=0)");
}

{
    var asm = Assembler.Assemble(File.ReadAllText(Path.Combine(samplesDir, "display_demo.asm")));
    Assert(asm.Ok, "display_demo.asm assemble");
    var cpu = new MofSt8cV2Cpu();
    var disp = new ColorDisplayDevice(32, 32);
    cpu.OnOutPortWrite = disp.OnOutPortWrite;
    cpu.RunBatch(asm, 50000, null);
    Assert(cpu.Halted && disp.RefreshCount >= 1, $"display_demo refresh={disp.RefreshCount}");
    Console.WriteLine($"PASS: display_demo.asm (refreshes={disp.RefreshCount}, cycles={cpu.Cycles})");
}

// 2. Test Bus-Error FAULT pins (ERR_RAM, ERR_ROM, ERR_STACK)
{
    var asmRam = Assembler.Assemble("LDPI 8\nLDI 0, R1\nMST R1, 0, R1\nHLT");
    var cpu = new MofSt8cV2Cpu { PhysicalRamPages = 8 };
    cpu.RunBatch(asmRam, 100, null);
    Assert(cpu.Halted && cpu.Faults.HasFlag(FaultFlags.Ram), "ERR_RAM triggered on Page 8");

    var asmRom = Assembler.Assemble("LDI 0x08, R1\nLDI 0x00, R2\nLPM R1, R2, R3\nHLT");
    cpu.ResetProcessor();
    cpu.PhysicalRomWords = 2048;
    cpu.RunBatch(asmRom, 100, null);
    Assert(cpu.Halted && cpu.Faults.HasFlag(FaultFlags.Rom), "ERR_ROM triggered on 0x0800");

    var asmStk = Assembler.Assemble("POP R1\nHLT");
    cpu.ResetProcessor();
    cpu.RunBatch(asmStk, 100, null);
    Assert(cpu.Halted && cpu.Faults.HasFlag(FaultFlags.Stack), "ERR_STACK triggered on underflow");
    Console.WriteLine("PASS: Hardware Bus-Error FAULT detection (ERR_RAM / ERR_ROM / ERR_STACK)");
}

// 3. Test Hardware Sprite VRAM (0xF3 / 0xF4)
{
    string sprSrc = """
        LDI  0x81, R1
        MST  0xF2, R1
        LDI  0x00, R1
        MST  0xF3, R1
        LDI  2, R1
        MST  0xF4, R1
        MST  0xF4, R1
        LDI  0x00, R1
        MST  0xF4, R1
        MST  0xF4, R1
        LDI  0x0E, R1
        MST  0xF4, R1
        LDI  0x00, R1
        MST  0xF4, R1
        LDI  0x00, R1
        MST  0xF4, R1
        LDI  0x0C, R1
        MST  0xF4, R1
        LDI  5, R1
        MST  0xF0, R1
        LDI  6, R1
        MST  0xF1, R1
        LDI  0x80, R1
        MST  0xF3, R1
        LDI  0x40, R1
        MST  0xF2, R1
        HLT
    """;
    var asm = Assembler.Assemble(sprSrc);
    Assert(asm.Ok, "sprite vram asm");
    var cpu = new MofSt8cV2Cpu();
    var disp = new ColorDisplayDevice(16, 16);
    cpu.OnOutPortWrite = disp.OnOutPortWrite;
    cpu.RunBatch(asm, 1000, null);
    Assert(disp.GetPixel(5, 6) == 0xE && disp.GetPixel(6, 6) == 0x1 && disp.GetPixel(6, 7) == 0xC, "sprite blit transparency");
    Console.WriteLine("PASS: Hardware Sprite VRAM (0xF3/0xF4 upload + transparent blit)");
}

// 4. Full 60-move Othello 3-ply AI game + Speed Benchmark under Minecraft 2KB RAM / 2K ROM limits!
{
    var asm = Assembler.Assemble(File.ReadAllText(Path.Combine(samplesDir, "othello.asm")));
    Assert(asm.Ok, $"othello.asm errors: {asm.Errors.Count}");

    var cpu = new MofSt8cV2Cpu
    {
        PhysicalRamPages = 8,     // Minecraft 2KB RAM (Pages 0..7)
        PhysicalRomWords = 2048,  // Minecraft 2K ROM
    };
    var disp = new ColorDisplayDevice(64, 64);
    cpu.OnOutPortWrite = disp.OnOutPortWrite;

    int waitPadPc = asm.Labels["ReadButtons"];
    void RunUntilInput(int max = 5_000_000)
    {
        int n = 0;
        while (!cpu.Halted && n < max)
        {
            if (cpu.Pc == waitPadPc && cpu.InPorts[0] == 0) break;
            cpu.Step(asm);
            n++;
        }
        Assert(!cpu.Halted && cpu.Faults == FaultFlags.None, $"Halted unexpectedly: {cpu.HaltReason}");
    }

    void Tap(byte bit)
    {
        cpu.SetInPort(0, bit);
        for (int i = 0; i < 600 && !cpu.Halted; i++)
        {
            cpu.Step(asm);
            if (cpu.Pc != waitPadPc && i > 40) break;
        }
        cpu.SetInPort(0, 0);
        // Let CPU run past ReadButtons once with 0 so ZP_PREV_BTN clears to 0
        RunUntilInput();
        for (int i = 0; i < 40 && !cpu.Halted; i++) cpu.Step(asm);
        RunUntilInput();
    }

    var sw = Stopwatch.StartNew();
    RunUntilInput();
    Tap(0x10); // Start game as Black (1P)

    int turns = 0;
    long maxTurnCycles = 0;
    while (cpu.Mem[0x000C] == 0xFF && turns < 64)
    {
        int legalCnt = cpu.Mem[0x000E];
        Assert(legalCnt > 0, "human has legal moves");
        int targetPos = -1;
        for (int p = 0; p < 64; p++) { if (cpu.Mem[0x0240 + p] != 0) { targetPos = p; break; } }
        Assert(targetPos >= 0, "found legal move");
        int tx = targetPos & 7, ty = targetPos >> 3;
        while (cpu.Mem[0x0004] != tx) Tap(cpu.Mem[0x0004] < tx ? (byte)0x08 : (byte)0x04);
        while (cpu.Mem[0x0005] != ty) Tap(cpu.Mem[0x0005] < ty ? (byte)0x02 : (byte)0x01);

        long c0 = cpu.Cycles;
        Tap(0x10); // Place stone -> 3-ply AI thinks & responds!
        long dc = cpu.Cycles - c0;
        if (dc > maxTurnCycles) maxTurnCycles = dc;
        Assert(cpu.Sp == 2, $"SP balanced inside ReadButtons (SP={cpu.Sp})");
        turns++;
    }
    sw.Stop();

    int cntB = cpu.Mem[0x0009], cntW = cpu.Mem[0x000A], res = cpu.Mem[0x000C];
    Assert(res != 0xFF, "game completed");
    double mhz = (cpu.Cycles / sw.Elapsed.TotalSeconds) / 1_000_000.0;
    Console.WriteLine($"PASS: Full Othello 3-ply AI game ({turns} human turns, Final B={cntB} W={cntW}, Result={res})");
    Console.WriteLine($"      Minecraft Hardware Limits (2KB RAM / 2K ROM): 0 FAULTS!");
    Console.WriteLine($"      Total: {cpu.Cycles:N0} cycles in {sw.Elapsed.TotalMilliseconds:F1} ms ({mhz:F2} MHz via single-step!)");

    // Raw RunBatch throughput benchmark (no per-step overhead)
    var benchAsm = Assembler.Assemble("LDI 0, R1\nLoop:\nADI 1, R1\nBR Loop, AL");
    var benchCpu = new MofSt8cV2Cpu();
    var sw2 = Stopwatch.StartNew();
    benchCpu.RunBatch(benchAsm, 20_000_000, null);
    sw2.Stop();
    double batchMhz = (20_000_000 / sw2.Elapsed.TotalSeconds) / 1_000_000.0;
    Console.WriteLine($"BENCH: RunBatch native throughput = {batchMhz:F1} MHz ({20_000_000:N0} cycles in {sw2.Elapsed.TotalMilliseconds:F1} ms)!");
}

// 5. Verify Sprite-VRAM Othello (othello_sprite.asm) + Measure DrawGameScreen Speedup!
{
    var asmPx = Assembler.Assemble(File.ReadAllText(Path.Combine(samplesDir, "othello.asm")));
    var asmSpr = Assembler.Assemble(File.ReadAllText(Path.Combine(samplesDir, "othello_sprite.asm")));
    Assert(asmSpr.Ok, $"othello_sprite.asm errors: {string.Join("; ", asmSpr.Errors.Select(e => $"L{e.Line}:{e.Message}"))}");
    Console.WriteLine($"PASS: othello_sprite.asm assembled cleanly ({asmSpr.WordCount} words, {asmSpr.InstrCount} instr, {asmSpr.DataWordCount} data)");

    long MeasureSingleDraw(AssembleResult a)
    {
        var c = new MofSt8cV2Cpu { PhysicalRamPages = 8, PhysicalRomWords = 2048 };
        var d = new ColorDisplayDevice(64, 64);
        c.OnOutPortWrite = d.OnOutPortWrite;
        int readBtnPc = a.Labels["ReadButtons"];
        int drawPc = a.Labels["DrawGameScreen"];
        // Boot to Title -> press A -> reach first HumanLoop ReadButtons
        void RunToInput() { while (!c.Halted && !(c.Pc == readBtnPc && c.InPorts[0] == 0)) c.Step(a); }
        RunToInput();
        c.SetInPort(0, 0x10);
        for (int i = 0; i < 600 && !c.Halted; i++) { c.Step(a); if (c.Pc != readBtnPc && i > 40) break; }
        c.SetInPort(0, 0);
        RunToInput();
        for (int i = 0; i < 40 && !c.Halted; i++) c.Step(a);
        RunToInput();
        // Move cursor right -> triggers exactly 1 DrawGameScreen!
        long startDraw = -1, endDraw = -1;
        c.SetInPort(0, 0x08);
        for (int i = 0; i < 100000 && !c.Halted; i++)
        {
            if (startDraw < 0 && c.Pc == drawPc) startDraw = c.Cycles;
            c.Step(a);
            if (startDraw >= 0 && d.RefreshCount >= 3) { endDraw = c.Cycles; break; }
        }
        Assert(!c.Halted && c.Faults == FaultFlags.None, $"Draw failed: {c.HaltReason}");
        Assert(endDraw > startDraw, "DrawGameScreen measured");
        return endDraw - startDraw;
    }

    long pxCycles = MeasureSingleDraw(asmPx);
    long sprCycles = MeasureSingleDraw(asmSpr);
    double speedup = (double)pxCycles / sprCycles;
    Console.WriteLine($"BENCH: DrawGameScreen (Pixel-by-pixel) = {pxCycles:N0} cycles/frame");
    Console.WriteLine($"BENCH: DrawGameScreen (Sprite VRAM)    = {sprCycles:N0} cycles/frame ({speedup:F1}x FASTER!)");

    // Full 60-move game check on othello_sprite.asm under 2KB RAM / 2K ROM limits!
    var cpu = new MofSt8cV2Cpu { PhysicalRamPages = 8, PhysicalRomWords = 2048 };
    var disp = new ColorDisplayDevice(64, 64);
    cpu.OnOutPortWrite = disp.OnOutPortWrite;
    int waitPadPc = asmSpr.Labels["ReadButtons"];
    void RunUntilInput() { while (!cpu.Halted && !(cpu.Pc == waitPadPc && cpu.InPorts[0] == 0)) cpu.Step(asmSpr); Assert(!cpu.Halted && cpu.Faults == FaultFlags.None, cpu.HaltReason); }
    void Tap(byte bit)
    {
        cpu.SetInPort(0, bit);
        for (int i = 0; i < 600 && !cpu.Halted; i++) { cpu.Step(asmSpr); if (cpu.Pc != waitPadPc && i > 40) break; }
        cpu.SetInPort(0, 0);
        RunUntilInput();
        for (int i = 0; i < 40 && !cpu.Halted; i++) cpu.Step(asmSpr);
        RunUntilInput();
    }
    RunUntilInput();
    Tap(0x10);
    // Verify initial board stone pixels rendered cleanly via Sprite VRAM (3,3)=White at (8+18+2, 14+18+2)=(28,34)
    Assert(disp.GetPixel(28, 34) == 0x0F, $"Expected white stone pixel at (28,34), got 0x{disp.GetPixel(28,34):X}");
    Assert(disp.GetPixel(34, 34) == 0x00, $"Expected black stone pixel at (34,34), got 0x{disp.GetPixel(34,34):X}");
    // Verify cursor frame yellow pixel at initial cursor (3,2) -> (8+18, 14+12)=(26,26)
    Assert(disp.GetPixel(26, 26) == 0x0E, $"Expected yellow cursor at (26,26), got 0x{disp.GetPixel(26,26):X}");

    int turns = 0;
    while (cpu.Mem[0x000C] == 0xFF && turns < 64)
    {
        int targetPos = -1;
        for (int p = 0; p < 64; p++) { if (cpu.Mem[0x0240 + p] != 0) { targetPos = p; break; } }
        int tx = targetPos & 7, ty = targetPos >> 3;
        while (cpu.Mem[0x0004] != tx) Tap(cpu.Mem[0x0004] < tx ? (byte)0x08 : (byte)0x04);
        while (cpu.Mem[0x0005] != ty) Tap(cpu.Mem[0x0005] < ty ? (byte)0x02 : (byte)0x01);
        Tap(0x10);
        Assert(cpu.Sp == 2, $"SP balanced (SP={cpu.Sp})");
        turns++;
    }
    Assert(cpu.Mem[0x000C] != 0xFF, "sprite othello game completed");
    Console.WriteLine($"PASS: othello_sprite.asm full game ({turns} human turns, Final B={cpu.Mem[0x0009]} W={cpu.Mem[0x000A]}, 2KB RAM / 2K ROM 0 FAULTS!)");
}

Console.WriteLine("\nALL CORE TESTS & BENCHMARKS PASSED!");
