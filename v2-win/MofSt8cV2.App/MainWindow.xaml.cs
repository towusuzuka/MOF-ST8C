using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using MofSt8cV2.Core;

namespace MofSt8cV2.App;

public partial class MainWindow : Window
{
    private readonly MofSt8cV2Cpu _cpu = new();
    private readonly ColorDisplayDevice _display = new(64, 64);
    private readonly VirtualGamepad _gamepad = new();

    private AssembleResult _asm = new();
    private readonly object _cpuLock = new();

    private volatile bool _running;
    private volatile bool _maxSpeed = true;
    private volatile int _targetHz = 100;
    private Thread? _workerThread;
    private volatile bool _closing;

    private readonly DispatcherTimer _uiTimer;
    private WriteableBitmap? _bitmap;
    private uint[] _frameScratch = Array.Empty<uint>();
    private long _lastRenderedFrameVer = -1;

    private long _lastPerfCycles;
    private readonly Stopwatch _perfSw = Stopwatch.StartNew();

    private readonly TextBlock[] _regTextBlocks = new TextBlock[16];
    private readonly Border[] _regBorders = new Border[16];
    private int _viewMemPage;
    private string _currentFilePath = "";
    private bool _initialized;

    private sealed record SampleEntry(string Title, string FilePath, int DisplaySize, bool PreferMaxSpeed)
    {
        public override string ToString() => Title;
    }

    public MainWindow()
    {
        InitializeComponent();
        _initialized = true;

        _cpu.OnOutPortWrite = _display.OnOutPortWrite;
        _gamepad.OnChange = (port, state) => _cpu.SetInPort(port, state);

        BuildRegisterGrid();
        RecreateBitmap();
        PopulateSamples();

        _uiTimer = new DispatcherTimer(DispatcherPriority.Render)
        {
            Interval = TimeSpan.FromMilliseconds(16) // ~60 fps UI refresh
        };
        _uiTimer.Tick += UiTimer_Tick;
        _uiTimer.Start();

        StartWorkerThread();
        UpdateMonitors();
    }

    private void BuildRegisterGrid()
    {
        GridRegs.Children.Clear();
        for (int i = 0; i < 16; i++)
        {
            var tb = new TextBlock
            {
                Text = $"R{i}:00",
                FontFamily = new FontFamily("Consolas"),
                FontSize = 11.5,
                HorizontalAlignment = HorizontalAlignment.Center
            };
            var bd = new Border
            {
                Background = new SolidColorBrush(Color.FromRgb(0x20, 0x20, 0x23)),
                BorderBrush = new SolidColorBrush(Color.FromRgb(0x38, 0x38, 0x3D)),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(3),
                Margin = new Thickness(2),
                Padding = new Thickness(4, 3, 4, 3),
                Child = tb
            };
            _regTextBlocks[i] = tb;
            _regBorders[i] = bd;
            GridRegs.Children.Add(bd);
        }
    }

    private void PopulateSamples()
    {
        string? samplesDir = FindSamplesDir();
        if (samplesDir == null) return;

        var defs = new (string File, string Title, int Size, bool Max)[]
        {
            ("v2_features.asm", "1. v2 新機能デモ (LPM / DP / 符号付比較)", 32, false),
            ("stack_recursion.asm", "2. 統一スタック再帰 (Sum 1..10)", 32, false),
            ("mmio_io.asm", "3. MMIO 入出力デモ", 32, false),
            ("display_demo.asm", "4. 16色ディスプレイデモ (32x32)", 32, true),
            ("othello.asm", "5. オセロ対戦 (ピクセル描画版)", 64, true),
            ("othello_sprite.asm", "6. オセロ対戦 (スプライトVRAM高速描画版)", 64, true),
        };

        foreach (var d in defs)
        {
            string full = Path.Combine(samplesDir, d.File);
            if (File.Exists(full))
                CmbSamples.Items.Add(new SampleEntry(d.Title, full, d.Size, d.Max));
        }

        if (CmbSamples.Items.Count > 0)
            CmbSamples.SelectedIndex = CmbSamples.Items.Count - 1; // Default to Othello!
    }

    private static string? FindSamplesDir()
    {
        string cur = AppContext.BaseDirectory;
        for (int i = 0; i < 7; i++)
        {
            string candWin = Path.Combine(cur, "samples");
            if (Directory.Exists(candWin) && File.Exists(Path.Combine(candWin, "othello_sprite.asm"))) return candWin;
            string candV2Win = Path.Combine(cur, "v2-win", "samples");
            if (Directory.Exists(candV2Win)) return candV2Win;
            string candV2 = Path.Combine(cur, "v2", "samples");
            if (Directory.Exists(candV2)) return candV2;
            DirectoryInfo? parent = Directory.GetParent(cur);
            if (parent == null) break;
            cur = parent.FullName;
        }
        return null;
    }

    private void RecreateBitmap()
    {
        if (ImgDisplay == null) return;
        int w = _display.Width;
        int h = _display.Height;
        _bitmap = new WriteableBitmap(w, h, 96, 96, PixelFormats.Bgra32, null);
        _frameScratch = new uint[w * h];
        ImgDisplay.Source = _bitmap;
        _lastRenderedFrameVer = -1;
    }

    private void StartWorkerThread()
    {
        _workerThread = new Thread(() =>
        {
            var sw = Stopwatch.StartNew();
            double budget = 0;
            long lastTicks = sw.ElapsedTicks;

            while (!_closing)
            {
                if (!_running)
                {
                    Thread.Sleep(5);
                    lastTicks = sw.ElapsedTicks;
                    budget = 0;
                    continue;
                }

                AssembleResult asm = _asm;
                if (!asm.Ok)
                {
                    _running = false;
                    continue;
                }

                if (_maxSpeed)
                {
                    lock (_cpuLock)
                    {
                        _cpu.RunBatch(asm, 250_000, null);
                        if (_cpu.Halted) _running = false;
                    }
                }
                else
                {
                    long now = sw.ElapsedTicks;
                    double dt = (now - lastTicks) / (double)Stopwatch.Frequency;
                    lastTicks = now;
                    budget += dt * _targetHz;
                    int toRun = (int)Math.Min(budget, 50_000);
                    if (toRun > 0)
                    {
                        budget -= toRun;
                        lock (_cpuLock)
                        {
                            _cpu.RunBatch(asm, toRun, null);
                            if (_cpu.Halted) _running = false;
                        }
                    }
                    else
                    {
                        Thread.Sleep(1);
                    }
                }
            }
        })
        {
            IsBackground = true,
            Name = "MofSt8cV2-CpuWorker",
            Priority = ThreadPriority.AboveNormal
        };
        _workerThread.Start();
    }

    private void UiTimer_Tick(object? sender, EventArgs e)
    {
        // Update 16-color display bitmap only when frame changed
        long ver = _display.FrameVersion;
        if (ver != _lastRenderedFrameVer && _bitmap != null)
        {
            if (_bitmap.PixelWidth != _display.Width || _bitmap.PixelHeight != _display.Height)
                RecreateBitmap();

            _display.CopyFrontBgraTo(_frameScratch);
            _bitmap!.WritePixels(
                new Int32Rect(0, 0, _display.Width, _display.Height),
                _frameScratch,
                _display.Width * 4,
                0);
            _lastRenderedFrameVer = ver;
        }

        UpdateMonitors();
    }

    private void UpdateMonitors()
    {
        byte[] regs = new byte[16];
        byte[] inP = new byte[16];
        byte[] outP = new byte[16];
        ushort pc;
        int sp, lastReg;
        byte dp;
        bool fz, fc, fs, fv, fe, halted;
        string haltReason;
        FaultFlags faults;
        long cycles;
        byte[] pageBytes = new byte[256];
        byte[] stackBytes = new byte[256];

        lock (_cpuLock)
        {
            Array.Copy(_cpu.Regs, regs, 16);
            Array.Copy(_cpu.InPorts, inP, 16);
            Array.Copy(_cpu.OutPorts, outP, 16);
            pc = _cpu.Pc;
            sp = _cpu.Sp;
            dp = _cpu.Dp;
            fz = _cpu.FlagZ; fc = _cpu.FlagC; fs = _cpu.FlagS; fv = _cpu.FlagV; fe = _cpu.FlagE;
            halted = _cpu.Halted;
            haltReason = _cpu.HaltReason;
            faults = _cpu.Faults;
            cycles = _cpu.Cycles;
            lastReg = _cpu.LastChangedReg;

            if (ChkFollowDp.IsChecked == true) _viewMemPage = dp;
            Array.Copy(_cpu.Mem, _viewMemPage << 8, pageBytes, 0, 256);
            Array.Copy(_cpu.Mem, 0x0100, stackBytes, 0, 256);
        }

        // Performance counter (updated every ~250ms)
        if (_perfSw.ElapsedMilliseconds >= 250)
        {
            double sec = _perfSw.Elapsed.TotalSeconds;
            long dClk = cycles - _lastPerfCycles;
            _lastPerfCycles = cycles;
            _perfSw.Restart();
            double hz = dClk / sec;
            string rate = hz >= 1_000_000 ? $"{hz / 1_000_000:F2} MHz"
                        : hz >= 1_000 ? $"{hz / 1_000:F1} kHz"
                        : $"{hz:F0} Hz";
            TxtPerf.Text = $"{rate} | {cycles:N0} clk";
        }

        // Run state & buttons
        BtnRun.IsEnabled = !_running && _asm.Ok;
        BtnPause.IsEnabled = _running;
        BtnStep.IsEnabled = !_running && _asm.Ok;

        if (faults != FaultFlags.None)
        {
            TxtRunStatus.Text = $"FAULT ({faults})";
            TxtRunStatus.Foreground = (Brush)FindResource("AccentRed");
            TxtFooter.Text = haltReason;
        }
        else if (halted)
        {
            TxtRunStatus.Text = "HALTED";
            TxtRunStatus.Foreground = (Brush)FindResource("AccentAmber");
            TxtFooter.Text = string.IsNullOrEmpty(haltReason) ? "停止しました" : haltReason;
        }
        else if (_running)
        {
            TxtRunStatus.Text = _maxSpeed ? "RUNNING (MAX)" : $"RUNNING ({_targetHz} Hz)";
            TxtRunStatus.Foreground = (Brush)FindResource("AccentGreen");
        }
        else
        {
            TxtRunStatus.Text = "READY";
            TxtRunStatus.Foreground = new SolidColorBrush(Color.FromRgb(0x9C, 0xDC, 0xFE));
        }

        // FAULT lamps
        SetLamp(LampErrStack, faults.HasFlag(FaultFlags.Stack));
        SetLamp(LampErrRam, faults.HasFlag(FaultFlags.Ram));
        SetLamp(LampErrRom, faults.HasFlag(FaultFlags.Rom));

        // PC / SP / DP / Flags
        TxtPC.Text = $"0x{pc:X4}";
        TxtSP.Text = $"0x{sp:X2}";
        TxtDP.Text = $"0x{dp:X2}";
        SetFlagBadge(FlagZ, "Z", fz);
        SetFlagBadge(FlagC, "C", fc);
        SetFlagBadge(FlagS, "S", fs);
        SetFlagBadge(FlagV, "V", fv);
        SetFlagBadge(FlagE, "E", fe);

        // Registers
        for (int i = 0; i < 16; i++)
        {
            _regTextBlocks[i].Text = $"R{i}:{regs[i]:X2}";
            _regBorders[i].BorderBrush = i == lastReg
                ? (Brush)FindResource("AccentBlue")
                : new SolidColorBrush(Color.FromRgb(0x38, 0x38, 0x3D));
        }

        // Display & Gamepad meta
        TxtDispMeta.Text = $"{_display.Width}x{_display.Height} | 画面更新 #{_display.RefreshCount} (bit6=1)";
        TxtDispPorts.Text = $"X:{outP[0]:X2} Y:{outP[1]:X2} C:{outP[2]:X2}";
        TxtPadState.Text = $"0x{_gamepad.State:X2}";
        int line = _asm.PcToLine[pc];
        TxtCurrentLine.Text = line > 0 ? $"PC=0x{pc:X4} (Line {line})" : $"PC=0x{pc:X4}";

        // Memory dump (256B page)
        var sb = new StringBuilder(1024);
        sb.AppendLine($"Page 0x{_viewMemPage:X2} (0x{_viewMemPage:X2}00..0x{_viewMemPage:X2}FF)");
        sb.AppendLine("     00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F");
        for (int r = 0; r < 16; r++)
        {
            sb.Append($"{r * 16:X2}: ");
            for (int c = 0; c < 16; c++)
                sb.Append($"{pageBytes[r * 16 + c]:X2} ");
            sb.AppendLine();
        }
        TxtMemDump.Text = sb.ToString();

        // Stack dump
        if (sp == 0)
        {
            TxtStackDump.Text = "統一スタックは空です (SP = 0x00)";
        }
        else
        {
            var ss = new StringBuilder();
            ss.AppendLine($"SP = 0x{sp:X2} / 0x100 (Page 1: 0x0100..0x01FF)");
            for (int i = sp - 1; i >= Math.Max(0, sp - 32); i--)
                ss.AppendLine($"[0x{0x0100 + i:X4}] = 0x{stackBytes[i]:X2}");
            TxtStackDump.Text = ss.ToString();
        }

        // MMIO dump
        var ms = new StringBuilder();
        ms.AppendLine("--- IN Ports (0xE0..0xEF) ---");
        for (int i = 0; i < 16; i += 4)
            ms.AppendLine($"0x{0xE0 + i:X2}:{inP[i]:X2}  0x{0xE1 + i:X2}:{inP[i + 1]:X2}  0x{0xE2 + i:X2}:{inP[i + 2]:X2}  0x{0xE3 + i:X2}:{inP[i + 3]:X2}");
        ms.AppendLine();
        ms.AppendLine("--- OUT Ports (0xF0..0xFF) ---");
        for (int i = 0; i < 16; i += 4)
            ms.AppendLine($"0x{0xF0 + i:X2}:{outP[i]:X2}  0x{0xF1 + i:X2}:{outP[i + 1]:X2}  0x{0xF2 + i:X2}:{outP[i + 2]:X2}  0x{0xF3 + i:X2}:{outP[i + 3]:X2}");
        TxtMmioDump.Text = ms.ToString();
    }

    private static void SetLamp(Border lamp, bool on)
    {
        lamp.Background = on
            ? new SolidColorBrush(Color.FromRgb(0xC6, 0x28, 0x28))
            : new SolidColorBrush(Color.FromRgb(0x2B, 0x2B, 0x2E));
        if (lamp.Child is TextBlock tb)
            tb.Foreground = on ? Brushes.White : new SolidColorBrush(Color.FromRgb(0x77, 0x77, 0x77));
    }

    private static void SetFlagBadge(Border badge, string name, bool on)
    {
        badge.Background = on
            ? new SolidColorBrush(Color.FromRgb(0x1E, 0x5C, 0x3A))
            : new SolidColorBrush(Color.FromRgb(0x25, 0x25, 0x26));
        if (badge.Child is TextBlock tb)
        {
            tb.Text = $"{name}:{(on ? 1 : 0)}";
            tb.Foreground = on ? Brushes.White : new SolidColorBrush(Color.FromRgb(0x9E, 0x9E, 0x9E));
        }
    }

    private void Reassemble()
    {
        _running = false;
        _asm = Assembler.Assemble(TxtEditor.Text);
        TxtAsmStats.Text = $"ワード: {_asm.WordCount} (命令: {_asm.InstrCount}) | エラー: {_asm.Errors.Count}";

        if (_asm.Ok)
        {
            ErrorPanel.Visibility = Visibility.Collapsed;
            LstErrors.Items.Clear();
        }
        else
        {
            ErrorPanel.Visibility = Visibility.Visible;
            LstErrors.Items.Clear();
            foreach (var err in _asm.Errors)
                LstErrors.Items.Add($"Line {err.Line}: {err.Message}");
        }
    }

    private void TxtEditor_TextChanged(object sender, TextChangedEventArgs e)
    {
        Reassemble();
    }

    private void CmbSamples_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (CmbSamples.SelectedItem is not SampleEntry entry) return;
        _running = false;
        _currentFilePath = entry.FilePath;
        TxtEditor.Text = File.ReadAllText(entry.FilePath, Encoding.UTF8);

        // Apply recommended display size & speed
        foreach (ComboBoxItem item in CmbDispSize.Items)
        {
            if (int.TryParse(item.Tag?.ToString(), out int sz) && sz == entry.DisplaySize)
            {
                CmbDispSize.SelectedItem = item;
                break;
            }
        }
        ChkMaxSpeed.IsChecked = entry.PreferMaxSpeed;

        lock (_cpuLock) _cpu.ResetProcessor();
        _display.Clear(0);
        Keyboard.ClearFocus();
        TxtFooter.Text = $"サンプル読込: {entry.Title}";
    }

    private void BtnRun_Click(object sender, RoutedEventArgs e)
    {
        if (!_asm.Ok) return;
        lock (_cpuLock)
        {
            if (_cpu.Halted) _cpu.ResetProcessor();
        }
        _running = true;
        Keyboard.ClearFocus();
    }

    private void BtnPause_Click(object sender, RoutedEventArgs e) => _running = false;

    private void BtnStep_Click(object sender, RoutedEventArgs e)
    {
        if (!_asm.Ok) return;
        _running = false;
        lock (_cpuLock) _cpu.Step(_asm);
        UpdateMonitors();
    }

    private void BtnStop_Click(object sender, RoutedEventArgs e)
    {
        _running = false;
        lock (_cpuLock) _cpu.ResetPc();
        UpdateMonitors();
    }

    private void BtnReset_Click(object sender, RoutedEventArgs e)
    {
        _running = false;
        lock (_cpuLock) _cpu.ResetProcessor();
        _display.Clear(0);
        UpdateMonitors();
    }

    private void ChkMaxSpeed_Changed(object sender, RoutedEventArgs e)
    {
        if (!_initialized) return;
        _maxSpeed = ChkMaxSpeed.IsChecked == true;
        if (SldSpeed != null) SldSpeed.IsEnabled = !_maxSpeed;
    }

    private void SldSpeed_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (!_initialized || TxtSpeedHz == null) return;
        // Logarithmic 1 Hz .. 100,000 Hz
        double hz = Math.Pow(10, e.NewValue / 20.0);
        _targetHz = Math.Clamp((int)Math.Round(hz), 1, 100_000);
        TxtSpeedHz.Text = _targetHz >= 1000 ? $"{_targetHz / 1000.0:F1} kHz" : $"{_targetHz} Hz";
    }

    private void CmbHardwareLimit_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (!_initialized || CmbRamLimit == null || CmbRomLimit == null) return;
        lock (_cpuLock)
        {
            if (CmbRamLimit.SelectedItem is ComboBoxItem ri && int.TryParse(ri.Tag?.ToString(), out int rp))
                _cpu.PhysicalRamPages = rp;
            if (CmbRomLimit.SelectedItem is ComboBoxItem romi && int.TryParse(romi.Tag?.ToString(), out int rw))
                _cpu.PhysicalRomWords = rw;
        }
        Keyboard.ClearFocus();
    }

    private void CmbDispSize_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (!_initialized) return;
        if (CmbDispSize?.SelectedItem is ComboBoxItem item && int.TryParse(item.Tag?.ToString(), out int sz))
        {
            _display.SetSize(sz, sz);
            RecreateBitmap();
            Keyboard.ClearFocus();
        }
    }

    private void CmbPalette_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (!_initialized) return;
        if (CmbPalette?.SelectedItem is ComboBoxItem item)
        {
            string tag = item.Tag?.ToString() ?? "vga";
            _display.SetPalette(tag == "pico8" ? ColorDisplayDevice.PalettePico8 : ColorDisplayDevice.PaletteVga16);
            Keyboard.ClearFocus();
        }
    }

    private void BtnDispClear_Click(object sender, RoutedEventArgs e) => _display.Clear(0);

    private void BtnMemPage_Click(object sender, RoutedEventArgs e)
    {
        if (sender is Button b && int.TryParse(b.Tag?.ToString(), out int p))
        {
            ChkFollowDp.IsChecked = false;
            _viewMemPage = p;
        }
    }

    private void DisplayArea_MouseDown(object sender, MouseButtonEventArgs e) => Keyboard.ClearFocus();

    private void PadBtn_Down(object sender, MouseButtonEventArgs e)
    {
        if (sender is Button b && byte.TryParse(b.Tag?.ToString(), out byte bit))
            _gamepad.SetPointerBit((GamepadBits)bit, true);
    }

    private void PadBtn_Up(object sender, MouseEventArgs e)
    {
        if (sender is Button b && byte.TryParse(b.Tag?.ToString(), out byte bit))
            _gamepad.SetPointerBit((GamepadBits)bit, false);
    }

    private static GamepadBits MapKey(Key k) => k switch
    {
        Key.Up => GamepadBits.Up,
        Key.Down => GamepadBits.Down,
        Key.Left => GamepadBits.Left,
        Key.Right => GamepadBits.Right,
        Key.Z => GamepadBits.A,
        Key.X => GamepadBits.B,
        _ => GamepadBits.None,
    };

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (Keyboard.FocusedElement is TextBox) return;
        GamepadBits bit = MapKey(e.Key);
        if (bit == GamepadBits.None) return;
        _gamepad.SetKeyBit(bit, true);
        e.Handled = true;
    }

    private void Window_PreviewKeyUp(object sender, KeyEventArgs e)
    {
        GamepadBits bit = MapKey(e.Key);
        if (bit == GamepadBits.None) return;
        _gamepad.SetKeyBit(bit, false);
    }

    private void BtnOpen_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog { Filter = "Assembly (*.asm;*.txt)|*.asm;*.txt|All files (*.*)|*.*" };
        if (dlg.ShowDialog() == true)
        {
            _running = false;
            _currentFilePath = dlg.FileName;
            TxtEditor.Text = File.ReadAllText(dlg.FileName, Encoding.UTF8);
            lock (_cpuLock) _cpu.ResetProcessor();
        }
    }

    private void BtnSave_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new SaveFileDialog
        {
            Filter = "Assembly (*.asm)|*.asm|All files (*.*)|*.*",
            FileName = string.IsNullOrEmpty(_currentFilePath) ? "program.asm" : Path.GetFileName(_currentFilePath)
        };
        if (dlg.ShowDialog() == true)
        {
            _currentFilePath = dlg.FileName;
            File.WriteAllText(dlg.FileName, TxtEditor.Text, Encoding.UTF8);
            TxtFooter.Text = $"保存しました: {dlg.FileName}";
        }
    }

    private void BtnExportBin_Click(object sender, RoutedEventArgs e)
    {
        if (!_asm.Ok) { MessageBox.Show("アセンブルエラーがあるため出力できません。", "出力エラー"); return; }
        var dlg = new SaveFileDialog
        {
            Filter = "16bit 2進数テキスト (*.txt)|*.txt|Raw 16bit Binary (Big-Endian) (*.bin)|*.bin",
            FileName = "mof_st8c_v2_rom.txt"
        };
        if (dlg.ShowDialog() == true)
        {
            if (dlg.FileName.EndsWith(".bin", StringComparison.OrdinalIgnoreCase))
                File.WriteAllBytes(dlg.FileName, Assembler.ExportBinaryBytes(_asm, bigEndian: true));
            else
                File.WriteAllText(dlg.FileName, Assembler.ExportBinaryText(_asm, nibbleSep: true), Encoding.UTF8);
            TxtFooter.Text = $"ROM バイナリ出力完了: {dlg.FileName}";
        }
    }

    private void Window_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        _closing = true;
        _running = false;
        _uiTimer.Stop();
    }
}
