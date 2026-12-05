; ============================================================================
; MOF-ST8C v2: オセロ (3手読みAI + スプライトVRAM高速描画版)
; ============================================================================
; 推奨設定:
;   ・ディスプレイサイズ : 64x64 (X=0xF0, Y=0xF1, COLOR=0xF2)
;   ・仮想コントローラー : IN 0xE0 (矢印キー=十字, Z=A決定, X=Bタイトルへ戻る)
;   ・実行速度           : 最速実行モード (AI 3手読みが約0.05〜0.2秒で応答)
;
; メモリマップ:
;   Page 0 (0x0000..0x00FF) : ゼロページ変数 + MMIO (IN 0xE0 / OUT 0xF0..0xF2)
;   Page 1 (0x0100..0x01FF) : 統一スタック (PUSH/POP/CAL/RET)
;   Page 2 (0x0200..0x027F) : 盤面 BOARD[0..63] + 合法手マップ LEGAL[0..63]
;   Page 3 (0x0300..0x03FF) : Make/Unmake 差分 Undo スタック (3手探索用)
;   ROM (.dw / .db)         : 方向表, 位置重み表, 探索順表, 3x5ビットマップフォント
; ============================================================================

; --- MMIO アドレス (Page 0 常時到達) ---
#define MMIO_PAD    0xE0
#define MMIO_X      0xF0
#define MMIO_Y      0xF1
#define MMIO_C      0xF2
#define MMIO_SPR_C  0xF3        ; スプライト制御 (bit7=0:選択, bit7=1:描画)
#define MMIO_SPR_D  0xF4        ; スプライトVRAM転送データ
#define CMD_REFRESH 0x40

; --- スプライトスロット番号 (起動時にVRAMへ1回だけ転送) ---
#define SPR_CELL    0x00        ; 6x6 空マス (緑フェルト+黒枠)
#define SPR_BLACK   0x01        ; 6x6 黒石マス
#define SPR_WHITE   0x02        ; 6x6 白石マス
#define SPR_HINT    0x03        ; 6x6 合法手ヒントマス
#define SPR_CURSOR  0x04        ; 6x6 黄色カーソル枠 (透過=0x05)
#define SPR_HUD_B   0x05        ; 3x3 HUD黒石
#define SPR_HUD_W   0x06        ; 3x3 HUD白石
#define SPR_TURN_B  0x07        ; 5x5 HUD黒手番バッジ
#define SPR_TURN_W  0x08        ; 5x5 HUD白手番バッジ
#define SPR_DIGIT_0 0x10        ; 0x10..0x19: 3x5 数字 '0'..'9' (透過=0x00)

; --- コントローラービット ---
#define BTN_UP      0x01
#define BTN_DOWN    0x02
#define BTN_LEFT    0x04
#define BTN_RIGHT   0x08
#define BTN_A       0x10
#define BTN_B       0x20

; --- データページ ---
#define PAGE_BOARD  0x02
#define PAGE_UNDO   0x03

; --- ゼロページ変数 ---
#define ZP_HUMAN    0x01        ; 1=黒(先手), 2=白(後手)
#define ZP_AI       0x02        ; 2=白, 1=黒
#define ZP_TURN     0x03        ; 現在手番 1=黒, 2=白
#define ZP_CUR_X    0x04        ; カーソル X (0..7)
#define ZP_CUR_Y    0x05        ; カーソル Y (0..7)
#define ZP_TSEL     0x06        ; タイトル選択 (0=黒/先手, 1=白/後手)
#define ZP_PREV_BTN 0x07        ; 前回パッド状態
#define ZP_BTN_EDGE 0x08        ; 押下エッジ (cur & ~prev)
#define ZP_CNT_B    0x09        ; 黒石数 (0..64)
#define ZP_CNT_W    0x0A        ; 白石数 (0..64)
#define ZP_PASS_CNT 0x0B        ; 連続パス回数 (2で終局)
#define ZP_RESULT   0x0C        ; 0xFF=対局中, 0=DRAW, 1=WIN, 2=LOSE
#define ZP_BEST_POS 0x0D        ; AI最善手 (0..63 / 0xFF=なし)
#define ZP_LEGAL_CT 0x0E        ; 合法手総数
#define ZP_UNDO_PTR 0x0F        ; Page 3 Undoスタックポインタ
#define ZP_MOVE_POS 0x10        ; 引数: 着手位置 (0..63)
#define ZP_MOVE_COL 0x11        ; 引数: 着手色 (1 or 2)
#define ZP_FLIP_CNT 0x12        ; 戻り値: 反転石数 (0=非合法)
#define ZP_AI_THINK 0x13        ; 1=AI思考中
#define ZP_RX       0x14        ; DrawRect引数 X
#define ZP_RY       0x15        ; DrawRect引数 Y
#define ZP_RW       0x16        ; DrawRect引数 W
#define ZP_RH       0x17        ; DrawRect引数 H
#define ZP_RCOL     0x18        ; DrawRect引数 色
#define ZP_GX       0x1A        ; DrawGlyph/String X
#define ZP_GY       0x1B        ; DrawGlyph/String Y
#define ZP_GCOL     0x1C        ; DrawGlyph/String 色
#define ZP_ROOT_DEP 0x1D        ; AI探索深さ (3)

; --- カラー定数 (VGA 16色) ---
#define COL_BLACK   0x00
#define COL_BG      0x01        ; 濃青 (背景・HUD)
#define COL_FELT    0x02        ; 緑 (盤面)
#define COL_FRAME   0x03        ; シアン暗 (盤枠)
#define COL_LGRAY   0x07
#define COL_DGRAY   0x08
#define COL_LGREEN  0x0A
#define COL_HINT    0x0B        ; 水色 (合法手マーカー)
#define COL_RED     0x0C
#define COL_YELLOW  0x0E        ; 黄 (カーソル・タイトル)
#define COL_WHITE   0x0F

; ============================================================================
; 1. エントリーポイント & タイトル画面
; ============================================================================
Main:
        CAL  InitSprites        ; 起動時に1回だけ全スプライトをVRAMへ転送

TitleStart:
        LDI  0, R1
        MST  ZP_TSEL, R1        ; デフォルト選択: 1P=BLACK (先手)
        LDI  0xFF, R1
        MST  ZP_RESULT, R1      ; 対局中マーカー
        MLD  MMIO_PAD, R1       ; 押しっぱなし誤爆防止
        MST  ZP_PREV_BTN, R1
        CAL  DrawTitleScreen

TitleLoop:
        CAL  ReadButtons        ; R3 = 新規押下エッジ
        CMPI 0, R3
        BR   TitleLoop, ZE

        ; 上または下で 先手(黒) / 後手(白) を切替
        LDI  0x03, R4           ; BTN_UP | BTN_DOWN
        AND  R3, R4
        BR   TitleCheckA, ZE
        MLD  ZP_TSEL, R5
        LDI  1, R6
        XOR  R6, R5
        MST  ZP_TSEL, R5
        CAL  DrawTitleScreen
        JMP  TitleLoop

TitleCheckA:
        LDI  BTN_A, R4
        AND  R3, R4
        BR   TitleLoop, ZE

        ; 決定! 先手/後手を確定してゲーム開始
        MLD  ZP_TSEL, R5
        CMPI 0, R5
        BR   PickWhite, NZ
        LDI  1, R1              ; Human = Black (1), AI = White (2)
        LDI  2, R2
        JMP  StartGame
PickWhite:
        LDI  2, R1              ; Human = White (2), AI = Black (1)
        LDI  1, R2

StartGame:
        MST  ZP_HUMAN, R1
        MST  ZP_AI, R2
        CAL  InitBoard

; ============================================================================
; 2. メイン対局ループ (ターン管理 → 人間手番 / AI手番 → 決着)
; ============================================================================
TurnStart:
        CAL  CountStones
        CAL  ComputeLegalMoves
        MLD  ZP_LEGAL_CT, R1
        CMPI 0, R1
        BR   HasLegalMove, NZ

        ; 合法手なし → パス処理 (2連続パスで決着)
        MLD  ZP_PASS_CNT, R2
        ADI  1, R2
        MST  ZP_PASS_CNT, R2
        CMPI 2, R2
        SKP  LT
        JMP  GameOver

        ; 手番交代して相手ターンへ
        MLD  ZP_TURN, R3
        LDI  3, R4
        SUB  R4, R3, R3
        MST  ZP_TURN, R3
        JMP  TurnStart

HasLegalMove:
        MST  ZP_PASS_CNT, R0    ; 連続パスカウンタリセット
        MLD  ZP_TURN, R1
        MLD  ZP_HUMAN, R2
        SUB  R1, R2, R0
        BR   HumanTurn, ZE
        JMP  AiTurn

; --- プレイヤー手番 ---
HumanTurn:
        MST  ZP_AI_THINK, R0
        CAL  DrawGameScreen

HumanLoop:
        CAL  ReadButtons        ; R3 = 押下エッジ
        CMPI 0, R3
        BR   HumanLoop, ZE

        ; Bボタン(Xキー)でタイトルへ戻る
        LDI  BTN_B, R4
        AND  R3, R4
        BR   HumanCheckUp, ZE
        JMP  TitleStart

HumanCheckUp:
        LDI  BTN_UP, R4
        AND  R3, R4
        BR   HumanCheckDown, ZE
        MLD  ZP_CUR_Y, R5
        ADI  -1, R5
        LDI  7, R6
        AND  R6, R5
        MST  ZP_CUR_Y, R5
        CAL  DrawGameScreen
        JMP  HumanLoop

HumanCheckDown:
        LDI  BTN_DOWN, R4
        AND  R3, R4
        BR   HumanCheckLeft, ZE
        MLD  ZP_CUR_Y, R5
        ADI  1, R5
        LDI  7, R6
        AND  R6, R5
        MST  ZP_CUR_Y, R5
        CAL  DrawGameScreen
        JMP  HumanLoop

HumanCheckLeft:
        LDI  BTN_LEFT, R4
        AND  R3, R4
        BR   HumanCheckRight, ZE
        MLD  ZP_CUR_X, R5
        ADI  -1, R5
        LDI  7, R6
        AND  R6, R5
        MST  ZP_CUR_X, R5
        CAL  DrawGameScreen
        JMP  HumanLoop

HumanCheckRight:
        LDI  BTN_RIGHT, R4
        AND  R3, R4
        BR   HumanCheckA, ZE
        MLD  ZP_CUR_X, R5
        ADI  1, R5
        LDI  7, R6
        AND  R6, R5
        MST  ZP_CUR_X, R5
        CAL  DrawGameScreen
        JMP  HumanLoop

HumanCheckA:
        LDI  BTN_A, R4
        AND  R3, R4
        BR   HumanLoop, ZE

        ; カーソル位置 pos = (Y << 3) | X へ着手を試みる
        MLD  ZP_CUR_Y, R1
        LSH  R1, R1
        LSH  R1, R1
        LSH  R1, R1
        MLD  ZP_CUR_X, R2
        OR   R2, R1             ; R1 = pos (0..63)
        MST  ZP_UNDO_PTR, R0
        MST  ZP_MOVE_POS, R1
        MLD  ZP_TURN, R2
        MST  ZP_MOVE_COL, R2
        CAL  MakeMove
        MLD  ZP_FLIP_CNT, R1
        CMPI 0, R1
        BR   HumanLoop, ZE      ; 置けないマスなら無視

        ; 着手成功 → 手番交代
        MLD  ZP_TURN, R3
        LDI  3, R4
        SUB  R4, R3, R3
        MST  ZP_TURN, R3
        JMP  TurnStart

; --- AI手番 (3手読み Alpha-Beta / NegaMax) ---
AiTurn:
        LDI  1, R1
        MST  ZP_AI_THINK, R1
        CAL  DrawGameScreen     ; プレイヤーの着手と AI 思考表示を即時反映

        MST  ZP_UNDO_PTR, R0
        LDI  0xFF, R1
        MST  ZP_BEST_POS, R1
        LDI  3, R1              ; 探索深さ = 3手読み
        MST  ZP_ROOT_DEP, R1
        LDI  -120, R2           ; alpha = -120
        LDI  +120, R3           ; beta  = +120
        MLD  ZP_AI, R4          ; color = AI
        CAL  NegaMax

        MLD  ZP_BEST_POS, R1
        CMPI 0xFF, R1
        BR   AiDoneTurn, ZE

        ; AIが選んだ最善手を実際に盤面へ適用
        MST  ZP_UNDO_PTR, R0
        MST  ZP_MOVE_POS, R1
        MLD  ZP_AI, R2
        MST  ZP_MOVE_COL, R2
        CAL  MakeMove

        ; AI着手位置へカーソルを合わせて視覚的に分かりやすくする
        MLD  ZP_BEST_POS, R1
        LDI  7, R2
        AND  R1, R2
        MST  ZP_CUR_X, R2
        RSH  R1, R1
        RSH  R1, R1
        RSH  R1, R1
        MST  ZP_CUR_Y, R1

AiDoneTurn:
        MST  ZP_AI_THINK, R0
        MLD  ZP_TURN, R3
        LDI  3, R4
        SUB  R4, R3, R3
        MST  ZP_TURN, R3
        JMP  TurnStart

; ============================================================================
; 3. 決着・リザルト画面 → タイトルへ戻る
; ============================================================================
GameOver:
        CAL  CountStones
        MST  ZP_AI_THINK, R0
        MLD  ZP_CNT_B, R1
        MLD  ZP_CNT_W, R2
        MLD  ZP_HUMAN, R3
        CMPI 1, R3
        BR   EvalResHumanW, NZ
        ; Human = Black: compare B vs W
        SUB  R1, R2, R0
        JMP  EvalResCmp
EvalResHumanW:
        ; Human = White: compare W vs B
        SUB  R2, R1, R0
EvalResCmp:
        BR   ResDraw, ZE
        BR   ResWin, NC         ; unsigned >= (not equal) -> Human > AI
        LDI  2, R4              ; LOSE
        JMP  ResShow
ResDraw:
        LDI  0, R4              ; DRAW
        JMP  ResShow
ResWin:
        LDI  1, R4              ; WIN
ResShow:
        MST  ZP_RESULT, R4
        CAL  DrawGameScreen
        CAL  DrawResultBanner

ResultLoop:
        CAL  ReadButtons
        LDI  0x30, R4           ; BTN_A | BTN_B
        AND  R3, R4
        BR   ResultLoop, ZE
        JMP  TitleStart

; ============================================================================
; 4. ゲームロジック (初期化・入力・合法手・MakeMove・UnmakeMove・評価・NegaMax)
; ============================================================================
ReadButtons:
        MLD  MMIO_PAD, R1
        MLD  ZP_PREV_BTN, R2
        NOT  R2, R3
        AND  R1, R3             ; R3 = cur & ~prev
        MST  ZP_PREV_BTN, R1
        MST  ZP_BTN_EDGE, R3
        RET

InitBoard:
        LDPI PAGE_BOARD
        LDI  0, R1
InitClrLoop:
        MST  R1, 0, R0          ; BOARD[0..63] & LEGAL[0..63] を 0 クリア
        ADI  1, R1
        CMPI 128, R1
        BR   InitClrLoop, NZ

        ; 初期配置: (3,3)=白(2), (4,4)=白(2), (4,3)=黒(1), (3,4)=黒(1)
        LDI  2, R2
        LDI  27, R1             ; 3*8 + 3 = 27
        MST  R1, 0, R2
        LDI  36, R1             ; 4*8 + 4 = 36
        MST  R1, 0, R2
        LDI  1, R2
        LDI  28, R1             ; 3*8 + 4 = 28
        MST  R1, 0, R2
        LDI  35, R1             ; 4*8 + 3 = 35
        MST  R1, 0, R2

        LDI  1, R1
        MST  ZP_TURN, R1        ; 黒先手
        LDI  3, R1
        MST  ZP_CUR_X, R1
        LDI  2, R1
        MST  ZP_CUR_Y, R1
        MST  ZP_PASS_CNT, R0
        MST  ZP_UNDO_PTR, R0
        MST  ZP_AI_THINK, R0
        LDI  0xFF, R1
        MST  ZP_RESULT, R1
        RET

CountStones:
        LDPI PAGE_BOARD
        LDI  0, R1              ; Black count
        LDI  0, R2              ; White count
        LDI  0, R3              ; pos = 0..63
CntLoop:
        MLD  R3, 0, R4
        CMPI 1, R4
        BR   CntNotB, NZ
        ADI  1, R1
        JMP  CntNext
CntNotB:
        CMPI 2, R4
        BR   CntNext, NZ
        ADI  1, R2
CntNext:
        ADI  1, R3
        CMPI 64, R3
        BR   CntLoop, NZ
        MST  ZP_CNT_B, R1
        MST  ZP_CNT_W, R2
        RET

; --- CheckLegalAt: ZP_MOVE_POS, ZP_MOVE_COL -> R1 (1=合法, 0=非合法) ---
CheckLegalAt:
        LDPI PAGE_BOARD
        MLD  ZP_MOVE_POS, R2
        MLD  R2, 0, R3
        CMPI 0, R3
        BR   CL_Empty, ZE
        LDI  0, R1
        RET
CL_Empty:
        MLD  ZP_MOVE_COL, R4    ; my color
        LDI  3, R5
        SUB  R5, R4, R5         ; opp color
        LDI  7, R6
        AND  R2, R6             ; baseX
        MOV  R2, R7
        RSH  R7, R7
        RSH  R7, R7
        RSH  R7, R7             ; baseY
        LDI  0, R8              ; dir = 0..7
CL_DirLoop:
        LDI  HI(DirTable), R14
        LDI  LO(DirTable), R15
        ADD  R15, R8, R15
        ADC  R0, R14
        LPM  R14, R15, R9       ; dx
        LPMH R14, R15, R10      ; dy

        ADD  R6, R9, R11        ; nx = baseX + dx
        ADD  R7, R10, R12       ; ny = baseY + dy
        CMPI 8, R11
        BR   CL_NextDir, NC     ; nx < 0 or nx >= 8
        CMPI 8, R12
        BR   CL_NextDir, NC

        ; 隣は相手石でなければならない
        MOV  R12, R13
        LSH  R13, R13
        LSH  R13, R13
        LSH  R13, R13
        OR   R11, R13
        MLD  R13, 0, R1
        SUB  R1, R5, R0
        BR   CL_NextDir, NZ

CL_StepLoop:
        ADD  R11, R9, R11
        ADD  R12, R10, R12
        CMPI 8, R11
        BR   CL_NextDir, NC
        CMPI 8, R12
        BR   CL_NextDir, NC
        MOV  R12, R13
        LSH  R13, R13
        LSH  R13, R13
        LSH  R13, R13
        OR   R11, R13
        MLD  R13, 0, R1
        SUB  R1, R5, R0
        BR   CL_StepLoop, ZE    ; 相手石が続く
        SUB  R1, R4, R0
        BR   CL_NextDir, NZ     ; 空マスなら不成立
        LDI  1, R1              ; 自石で挟めた → 合法!
        RET
CL_NextDir:
        ADI  1, R8
        CMPI 8, R8
        BR   CL_DirLoop, NZ
        LDI  0, R1
        RET

ComputeLegalMoves:
        MLD  ZP_TURN, R1
        MST  ZP_MOVE_COL, R1
        MST  ZP_LEGAL_CT, R0
        LDI  0, R10             ; pos = 0..63
CLM_Loop:
        MST  ZP_MOVE_POS, R10
        PUSH R10
        CAL  CheckLegalAt       ; R1 = 0 or 1
        POP  R10
        LDPI PAGE_BOARD
        LDI  64, R2
        ADD  R10, R2, R2
        MST  R2, 0, R1          ; LEGAL[pos] = R1
        CMPI 0, R1
        BR   CLM_Next, ZE
        MLD  ZP_LEGAL_CT, R3
        ADI  1, R3
        MST  ZP_LEGAL_CT, R3
CLM_Next:
        ADI  1, R10
        CMPI 64, R10
        BR   CLM_Loop, NZ
        RET

; --- MakeMove: ZP_MOVE_POS, ZP_MOVE_COL -> 盤面更新 + Page3 Undo積載 + ZP_FLIP_CNT ---
MakeMove:
        LDPI PAGE_BOARD
        MLD  ZP_MOVE_POS, R2
        MLD  R2, 0, R3
        CMPI 0, R3
        BR   MM_Empty, ZE
        MST  ZP_FLIP_CNT, R0
        RET
MM_Empty:
        MLD  ZP_MOVE_COL, R4    ; my color
        LDI  3, R5
        SUB  R5, R4, R5         ; opp color
        LDI  7, R6
        AND  R2, R6             ; baseX
        MOV  R2, R7
        RSH  R7, R7
        RSH  R7, R7
        RSH  R7, R7             ; baseY
        LDI  0, R15             ; total flips
        LDI  0, R8              ; dir = 0..7

MM_DirLoop:
        LDI  HI(DirTable), R1
        LDI  LO(DirTable), R3
        ADD  R3, R8, R3
        ADC  R0, R1
        LPM  R1, R3, R9         ; dx
        LPMH R1, R3, R10        ; dy

        ADD  R6, R9, R11        ; nx
        ADD  R7, R10, R12       ; ny
        LDI  0, R14             ; dirFlipCount = 0
        LDPI PAGE_BOARD

MM_ScanLoop:
        CMPI 8, R11
        BR   MM_NextDir, NC
        CMPI 8, R12
        BR   MM_NextDir, NC
        MOV  R12, R13
        LSH  R13, R13
        LSH  R13, R13
        LSH  R13, R13
        OR   R11, R13           ; npos
        MLD  R13, 0, R1
        SUB  R1, R5, R0
        BR   MM_ScanCheckOwn, NZ
        ADI  1, R14             ; 相手石カウント++
        ADD  R11, R9, R11
        ADD  R12, R10, R12
        JMP  MM_ScanLoop

MM_ScanCheckOwn:
        SUB  R1, R4, R0
        BR   MM_NextDir, NZ
        CMPI 0, R14
        BR   MM_NextDir, ZE

        ; 挟めた! R14 回逆戻りしながら石を裏返し Page 3 Undo へ記録
MM_FlipBack:
        SUB  R11, R9, R11
        SUB  R12, R10, R12
        MOV  R12, R13
        LSH  R13, R13
        LSH  R13, R13
        LSH  R13, R13
        OR   R11, R13           ; fpos
        LDPI PAGE_BOARD
        MST  R13, 0, R4         ; BOARD[fpos] = my color
        LDPI PAGE_UNDO
        MLD  ZP_UNDO_PTR, R1
        MST  R1, 0, R13         ; UNDO[ptr++] = fpos
        ADI  1, R1
        MST  ZP_UNDO_PTR, R1
        ADI  1, R15             ; totalFlips++
        ADI  -1, R14
        BR   MM_FlipBack, NZ

MM_NextDir:
        ADI  1, R8
        CMPI 8, R8
        BR   MM_DirLoop, NZ

        CMPI 0, R15
        BR   MM_DoPlace, NZ
        MST  ZP_FLIP_CNT, R0    ; 非合法
        RET

MM_DoPlace:
        LDPI PAGE_BOARD
        MLD  ZP_MOVE_POS, R2
        MST  R2, 0, R4          ; 石を配置
        LDPI PAGE_UNDO
        MLD  ZP_UNDO_PTR, R1
        MST  R1, 0, R15         ; flipCount
        ADI  1, R1
        MST  R1, 0, R2          ; placedPos
        ADI  1, R1
        MST  ZP_UNDO_PTR, R1
        MST  ZP_FLIP_CNT, R15
        RET

; --- UnmakeMove: ZP_MOVE_COL (直前に着手した色) を元に盤面を完全復元 ---
UnmakeMove:
        MLD  ZP_MOVE_COL, R4
        LDI  3, R5
        SUB  R5, R4, R5         ; opp color
        LDPI PAGE_UNDO
        MLD  ZP_UNDO_PTR, R1
        ADI  -1, R1
        MLD  R1, 0, R2          ; placedPos
        ADI  -1, R1
        MLD  R1, 0, R3          ; flipCount
        LDPI PAGE_BOARD
        MST  R2, 0, R0          ; 配置石を消去
UM_Loop:
        ADI  -1, R1
        LDPI PAGE_UNDO
        MLD  R1, 0, R6          ; fpos
        LDPI PAGE_BOARD
        MST  R6, 0, R5          ; 相手色へ戻す
        ADI  -1, R3
        BR   UM_Loop, NZ
        MST  ZP_UNDO_PTR, R1
        RET

; --- EvalBoard: ZP_MOVE_COL 視点の静的評価値 (符号付き8bit [-110..+110]) -> R1 ---
EvalBoard:
        LDPI PAGE_BOARD
        LDI  0, R1              ; weight score
        LDI  0, R2              ; total stones
        LDI  0, R3              ; stone diff (my - opp)
        MLD  ZP_MOVE_COL, R4
        LDI  0, R5              ; pos = 0..63
EB_Loop:
        MLD  R5, 0, R6
        CMPI 0, R6
        BR   EB_Next, ZE
        ADI  1, R2              ; totalStones++
        LDI  HI(WeightTable), R8
        LDI  LO(WeightTable), R9
        ADD  R9, R5, R9
        ADC  R0, R8
        LPM  R8, R9, R7         ; R7 = WeightTable[pos]
        SUB  R6, R4, R0
        BR   EB_Opp, NZ
        ADD  R1, R7, R1
        ADI  +1, R3
        JMP  EB_Next
EB_Opp:
        SUB  R1, R7, R1
        ADI  -1, R3
EB_Next:
        ADI  1, R5
        CMPI 64, R5
        BR   EB_Loop, NZ

        ; 終盤 (52石以上) は純粋な石差で読み切る!
        CMPI 52, R2
        BR   EB_Done, CA
        MOV  R3, R1
EB_Done:
        RET

; --- NegaMax(R1=depth, R2=alpha, R3=beta, R4=color) -> R1=score ---
NegaMax:
        CMPI 0, R1
        BR   NM_Search, NZ
        MST  ZP_MOVE_COL, R4
        CAL  EvalBoard
        RET

NM_Search:
        LDI  -121, R5           ; bestScore = -121
        LDI  0, R6              ; moveIdx = 0..63 (MoveOrderTable順)
        LDI  0, R7              ; foundMove = 0

NM_Loop:
        LDI  HI(MoveOrderTable), R9
        LDI  LO(MoveOrderTable), R10
        ADD  R10, R6, R10
        ADC  R0, R9
        LPM  R9, R10, R8        ; R8 = candidate pos

        ; レジスタ退避して MakeMove を試行
        PUSH R1
        PUSH R2
        PUSH R3
        PUSH R4
        PUSH R5
        PUSH R6
        PUSH R7
        PUSH R8
        MST  ZP_MOVE_POS, R8
        MST  ZP_MOVE_COL, R4
        CAL  MakeMove
        POP  R8
        POP  R7
        POP  R6
        POP  R5
        POP  R4
        POP  R3
        POP  R2
        POP  R1

        MLD  ZP_FLIP_CNT, R9
        CMPI 0, R9
        BR   NM_NextMove, ZE    ; 非合法なら次候補へ

        LDI  1, R7              ; 合法手発見!

        ; 子ノードを NegaMax(depth-1, -beta, -alpha, 3-color) で再帰探索
        PUSH R1
        PUSH R2
        PUSH R3
        PUSH R4
        PUSH R5
        PUSH R6
        PUSH R7
        PUSH R8
        ADI  -1, R1             ; depth - 1
        NEG  R3, R10            ; newAlpha = -beta
        NEG  R2, R11            ; newBeta  = -alpha
        MOV  R10, R2
        MOV  R11, R3
        LDI  3, R12
        SUB  R12, R4, R4        ; 3 - color
        CAL  NegaMax            ; R1 = childScore
        NEG  R1, R9             ; R9 = -childScore
        POP  R8
        POP  R7
        POP  R6
        POP  R5
        POP  R4
        POP  R3
        POP  R2
        POP  R1

        ; 盤面を UnmakeMove で復元
        PUSH R1
        PUSH R2
        PUSH R3
        PUSH R4
        PUSH R5
        PUSH R6
        PUSH R7
        PUSH R8
        PUSH R9
        MST  ZP_MOVE_COL, R4
        CAL  UnmakeMove
        POP  R9
        POP  R8
        POP  R7
        POP  R6
        POP  R5
        POP  R4
        POP  R3
        POP  R2
        POP  R1

        ; if (score > bestScore) { bestScore = score; if (depth==root) bestPos = pos; }
        SUB  R9, R5, R0
        BR   NM_CheckAlpha, LE
        MOV  R9, R5
        MLD  ZP_ROOT_DEP, R10
        SUB  R1, R10, R0
        BR   NM_CheckAlpha, NZ
        MST  ZP_BEST_POS, R8

NM_CheckAlpha:
        ; if (bestScore > alpha) alpha = bestScore
        SUB  R5, R2, R0
        SKP  LE
        MOV  R5, R2

        ; Alpha-Beta 枝刈り: if (alpha >= beta) break
        SUB  R2, R3, R0
        BR   NM_Cutoff, GE

NM_NextMove:
        ADI  1, R6
        CMPI 64, R6
        BR   NM_Loop, NZ

NM_Cutoff:
        CMPI 0, R7
        BR   NM_PassEval, ZE
        MOV  R5, R1
        RET

NM_PassEval:
        MST  ZP_MOVE_COL, R4
        CAL  EvalBoard
        RET

; ============================================================================
; 5. グラフィックス描画 (64x64 MMIO ダブルバッファ)
; ============================================================================

; --- DrawRect: ZP_RX, ZP_RY, ZP_RW, ZP_RH, ZP_RCOL ---
DrawRect:
        MLD  ZP_RY, R2
        MLD  ZP_RH, R4
        MLD  ZP_RCOL, R5
DR_Row:
        MST  MMIO_Y, R2
        MLD  ZP_RX, R1
        MLD  ZP_RW, R3
DR_Col:
        MST  MMIO_X, R1
        MST  MMIO_C, R5
        ADI  1, R1
        ADI  -1, R3
        BR   DR_Col, NZ
        ADI  1, R2
        ADI  -1, R4
        BR   DR_Row, NZ
        RET

; --- DrawGlyph: R1=glyphIdx, ZP_GX, ZP_GY, ZP_GCOL ---
DrawGlyph:
        LDI  HI(Font3x5), R2
        LDI  LO(Font3x5), R3
        ADD  R3, R1, R3
        ADC  R0, R2
        LPM  R2, R3, R4         ; low 8 bits (bits 7..0)
        LPMH R2, R3, R5         ; high 8 bits (bits 14..8)
        LSH  R4, R4             ; bit7 of R4 -> C
        ROL  R5, R5             ; 16-bit pre-shift: align bit 14..7 into R5[7..0]

        MLD  ZP_GY, R6          ; curY
        MLD  ZP_GCOL, R10
        LDI  5, R7              ; 5 rows
DG_Row:
        MST  MMIO_Y, R6
        MLD  ZP_GX, R8          ; curX
        LDI  3, R9              ; 3 cols
DG_Col:
        ; Shift MSB out of R5:R4 (16-bit left shift via LSH + ROL!)
        LSH  R4, R4             ; bit7 of R4 -> C
        ROL  R5, R5             ; old bit7 of R5 -> C, old bit7 of R4 -> bit0 of R5
        BR   DG_SkipPx, NC
        MST  MMIO_X, R8
        MST  MMIO_C, R10
DG_SkipPx:
        ADI  1, R8
        ADI  -1, R9
        BR   DG_Col, NZ
        ADI  1, R6
        ADI  -1, R7
        BR   DG_Row, NZ
        RET

; --- DrawString: R1=strHi, R2=strLo, ZP_GX, ZP_GY, ZP_GCOL ---
DrawString:
        PUSH R1
        PUSH R2
DS_Loop:
        POP  R2
        POP  R1
        LPM  R1, R2, R3         ; glyphIdx or 0xFF terminator
        CMPI 0xFF, R3
        BR   DS_End, ZE
        ADI  1, R2
        ADC  R0, R1
        PUSH R1
        PUSH R2
        MOV  R3, R1
        CAL  DrawGlyph
        MLD  ZP_GX, R4
        ADI  4, R4
        MST  ZP_GX, R4
        JMP  DS_Loop
DS_End:
        RET

; --- DrawNumber2: R1=value(0..99), ZP_GX, ZP_GY, ZP_GCOL ---
DrawNumber2:
        LDI  0, R2              ; tens = 0
DN_Div:
        CMPI 10, R1
        BR   DN_Done, CA
        ADI  -10, R1
        ADI  1, R2
        JMP  DN_Div
DN_Done:
        PUSH R1                 ; ones
        MOV  R2, R1
        CAL  DrawGlyph
        MLD  ZP_GX, R3
        ADI  4, R3
        MST  ZP_GX, R3
        POP  R1
        CAL  DrawGlyph
        RET

; --- タイトル画面描画 ---
DrawTitleScreen:
        LDI  0x81, R1           ; 濃青フィル (バックバッファ)
        MST  MMIO_C, R1

        ; "OTHELLO" タイトル (X=18, Y=6)
        LDI  18, R1
        MST  ZP_GX, R1
        LDI  6, R1
        MST  ZP_GY, R1
        LDI  COL_YELLOW, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrOthello), R1
        LDI  LO(StrOthello), R2
        CAL  DrawString

        ; 中央ミニ盤面ロゴ (X=24, Y=15, 16x16)
        LDI  24, R1
        MST  ZP_RX, R1
        LDI  15, R1
        MST  ZP_RY, R1
        LDI  16, R1
        MST  ZP_RW, R1
        MST  ZP_RH, R1
        LDI  COL_FELT, R1
        MST  ZP_RCOL, R1
        CAL  DrawRect

        ; 白石(26,17) & (34,25), 黒石(34,17) & (26,25)
        LDI  4, R1
        MST  ZP_RW, R1
        MST  ZP_RH, R1
        LDI  COL_WHITE, R1
        MST  ZP_RCOL, R1
        LDI  26, R1
        MST  ZP_RX, R1
        LDI  17, R1
        MST  ZP_RY, R1
        CAL  DrawRect
        LDI  34, R1
        MST  ZP_RX, R1
        LDI  25, R1
        MST  ZP_RY, R1
        CAL  DrawRect
        LDI  COL_BLACK, R1
        MST  ZP_RCOL, R1
        LDI  34, R1
        MST  ZP_RX, R1
        LDI  17, R1
        MST  ZP_RY, R1
        CAL  DrawRect
        LDI  26, R1
        MST  ZP_RX, R1
        LDI  25, R1
        MST  ZP_RY, R1
        CAL  DrawRect

        ; "1P:BLACK" (Y=36) & "1P:WHITE" (Y=44)
        LDI  17, R1
        MST  ZP_GX, R1
        LDI  36, R1
        MST  ZP_GY, R1
        LDI  COL_WHITE, R1
        MST  ZP_GCOL, R1
        LDI  HI(Str1PBlack), R1
        LDI  LO(Str1PBlack), R2
        CAL  DrawString

        LDI  17, R1
        MST  ZP_GX, R1
        LDI  44, R1
        MST  ZP_GY, R1
        LDI  COL_WHITE, R1
        MST  ZP_GCOL, R1
        LDI  HI(Str1PWhite), R1
        LDI  LO(Str1PWhite), R2
        CAL  DrawString

        ; 選択カーソル '>' (glyph 30)
        LDI  12, R1
        MST  ZP_GX, R1
        MLD  ZP_TSEL, R2
        CMPI 0, R2
        BR   TS_Sel1, NZ
        LDI  36, R1
        JMP  TS_DrawCur
TS_Sel1:
        LDI  44, R1
TS_DrawCur:
        MST  ZP_GY, R1
        LDI  COL_YELLOW, R1
        MST  ZP_GCOL, R1
        LDI  30, R1             ; '>'
        CAL  DrawGlyph

        ; "PRESS Z" (X=18, Y=55)
        LDI  18, R1
        MST  ZP_GX, R1
        LDI  55, R1
        MST  ZP_GY, R1
        LDI  COL_HINT, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrPressZ), R1
        LDI  LO(StrPressZ), R2
        CAL  DrawString

        ; 画面更新 (bit6 = 1)
        LDI  CMD_REFRESH, R1
        MST  MMIO_C, R1
        RET

; --- 起動時スプライトVRAM転送 (0xF3 / 0xF4 連続MST) ---
; UploadSpriteRom: R1=slot(0..127), R2=HI(tbl), R3=LO(tbl), R4=wordCount
UploadSpriteRom:
        MST  MMIO_SPR_C, R1     ; bit7=0: スロット選択＆書込ポインタ=0
USR_Loop:
        LPM  R2, R3, R5
        MST  MMIO_SPR_D, R5     ; 下位バイト転送
        LPMH R2, R3, R5
        MST  MMIO_SPR_D, R5     ; 上位バイト転送
        ADI  1, R3
        ADC  R0, R2
        ADI  -1, R4
        BR   USR_Loop, NZ
        RET

InitSprites:
        LDI  SPR_CELL, R1
        LDI  HI(SprCell), R2
        LDI  LO(SprCell), R3
        LDI  20, R4             ; 4Bヘッダ + 36B = 40B = 20ワード
        CAL  UploadSpriteRom

        LDI  SPR_BLACK, R1
        LDI  HI(SprBlack), R2
        LDI  LO(SprBlack), R3
        LDI  20, R4
        CAL  UploadSpriteRom

        LDI  SPR_WHITE, R1
        LDI  HI(SprWhite), R2
        LDI  LO(SprWhite), R3
        LDI  20, R4
        CAL  UploadSpriteRom

        LDI  SPR_HINT, R1
        LDI  HI(SprHint), R2
        LDI  LO(SprHint), R3
        LDI  20, R4
        CAL  UploadSpriteRom

        LDI  SPR_CURSOR, R1
        LDI  HI(SprCursor), R2
        LDI  LO(SprCursor), R3
        LDI  20, R4
        CAL  UploadSpriteRom

        LDI  SPR_HUD_B, R1
        LDI  HI(SprHudB), R2
        LDI  LO(SprHudB), R3
        LDI  7, R4              ; 4B + 9B = 13B -> 7ワード
        CAL  UploadSpriteRom

        LDI  SPR_HUD_W, R1
        LDI  HI(SprHudW), R2
        LDI  LO(SprHudW), R3
        LDI  7, R4
        CAL  UploadSpriteRom

        LDI  SPR_TURN_B, R1
        LDI  HI(SprTurnB), R2
        LDI  LO(SprTurnB), R3
        LDI  15, R4             ; 4B + 25B = 29B -> 15ワード
        CAL  UploadSpriteRom

        LDI  SPR_TURN_W, R1
        LDI  HI(SprTurnW), R2
        LDI  LO(SprTurnW), R3
        LDI  15, R4
        CAL  UploadSpriteRom

        ; 数字フォント '0'..'9' (Font3x5) を 3x5 スプライトとしてスロット 0x10..0x19 へ展開登録
        LDI  0, R11             ; digit = 0..9
IS_DigLoop:
        LDI  SPR_DIGIT_0, R1
        ADD  R1, R11, R1
        MST  MMIO_SPR_C, R1     ; スロット選択
        LDI  3, R1
        MST  MMIO_SPR_D, R1     ; Width = 3
        LDI  5, R1
        MST  MMIO_SPR_D, R1     ; Height = 5
        MST  MMIO_SPR_D, R0     ; TransColor = 0x00 (透過)
        MST  MMIO_SPR_D, R0     ; Flags = 0x00

        LDI  HI(Font3x5), R2
        LDI  LO(Font3x5), R3
        ADD  R3, R11, R3
        ADC  R0, R2
        LPM  R2, R3, R4
        LPMH R2, R3, R5
        LSH  R4, R4
        ROL  R5, R5             ; 15bit整列
        LDI  15, R6
IS_BitLoop:
        LSH  R4, R4
        ROL  R5, R5
        BR   IS_BitZero, NC
        LDI  COL_WHITE, R1
        JMP  IS_BitSend
IS_BitZero:
        LDI  0x00, R1
IS_BitSend:
        MST  MMIO_SPR_D, R1
        ADI  -1, R6
        BR   IS_BitLoop, NZ

        ADI  1, R11
        CMPI 10, R11
        BR   IS_DigLoop, NZ
        RET

; --- DrawNumber2Spr: R1=value(0..99), R2=x, R3=y (2命令のBlitで2桁表示!) ---
DrawNumber2Spr:
        LDI  0, R4              ; tens = 0
DNS_Div:
        CMPI 10, R1
        BR   DNS_Draw, CA
        ADI  -10, R1
        ADI  1, R4
        JMP  DNS_Div
DNS_Draw:
        MST  MMIO_Y, R3
        MST  MMIO_X, R2
        LDI  0x90, R5           ; 0x80(Blit) | SPR_DIGIT_0(0x10)
        ADD  R5, R4, R6
        MST  MMIO_SPR_C, R6     ; 十の位を1命令でBlit!
        ADI  4, R2
        MST  MMIO_X, R2
        ADD  R5, R1, R6
        MST  MMIO_SPR_C, R6     ; 一の位を1命令でBlit!
        RET

; --- 対局画面描画 (スプライトVRAM高速描画版!) ---
DrawGameScreen:
        LDI  0x81, R1           ; 濃青背景フィル
        MST  MMIO_C, R1

        ; --- 上部HUD: 黒石アイコン + 石数 (すべてスプライトBlit!) ---
        LDI  3, R1
        MST  MMIO_X, R1
        LDI  4, R1
        MST  MMIO_Y, R1
        LDI  0x85, R1           ; 0x80 | SPR_HUD_B
        MST  MMIO_SPR_C, R1

        MLD  ZP_CNT_B, R1
        LDI  8, R2
        LDI  3, R3
        CAL  DrawNumber2Spr

        ; --- 上部HUD: 中央ターン / AI思考表示 ---
        MLD  ZP_AI_THINK, R1
        CMPI 0, R1
        BR   HUD_ShowTurn, ZE
        LDI  28, R1
        MST  ZP_GX, R1
        LDI  3, R1
        MST  ZP_GY, R1
        LDI  COL_RED, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrAI), R1
        LDI  LO(StrAI), R2
        CAL  DrawString
        JMP  HUD_White

HUD_ShowTurn:
        LDI  29, R1
        MST  MMIO_X, R1
        LDI  3, R1
        MST  MMIO_Y, R1
        MLD  ZP_TURN, R2
        CMPI 1, R2
        BR   HUD_TurnW, NZ
        LDI  0x87, R1           ; 0x80 | SPR_TURN_B
        JMP  HUD_TurnBlit
HUD_TurnW:
        LDI  0x88, R1           ; 0x80 | SPR_TURN_W
HUD_TurnBlit:
        MST  MMIO_SPR_C, R1

HUD_White:
        ; --- 上部HUD: 白石アイコン + 石数 ---
        LDI  45, R1
        MST  MMIO_X, R1
        LDI  4, R1
        MST  MMIO_Y, R1
        LDI  0x86, R1           ; 0x80 | SPR_HUD_W
        MST  MMIO_SPR_C, R1

        MLD  ZP_CNT_W, R1
        LDI  50, R2
        LDI  3, R3
        CAL  DrawNumber2Spr

        ; --- 盤面外枠 (細い1px枠 4辺のみ描画で高速化: (7,13)〜(56,62)) ---
        LDI  COL_FRAME, R1
        MST  ZP_RCOL, R1
        ; 上辺 & 下辺 (50x1)
        LDI  7, R1
        MST  ZP_RX, R1
        LDI  13, R1
        MST  ZP_RY, R1
        LDI  50, R1
        MST  ZP_RW, R1
        LDI  1, R1
        MST  ZP_RH, R1
        CAL  DrawRect
        LDI  62, R1
        MST  ZP_RY, R1
        CAL  DrawRect
        ; 左辺 & 右辺 (1x48)
        LDI  7, R1
        MST  ZP_RX, R1
        LDI  14, R1
        MST  ZP_RY, R1
        LDI  1, R1
        MST  ZP_RW, R1
        LDI  48, R1
        MST  ZP_RH, R1
        CAL  DrawRect
        LDI  56, R1
        MST  ZP_RX, R1
        CAL  DrawRect

        ; --- 8x8 マス描画 (1マス=1回のスプライトBlit!) ---
        ; R10 = 合法手表示有効フラグ (1=表示する, 0=しない)
        LDI  0, R10
        MLD  ZP_RESULT, R1
        CMPI 0xFF, R1
        BR   DG_InitLoop, NZ
        MLD  ZP_AI_THINK, R1
        CMPI 0, R1
        BR   DG_InitLoop, NZ
        LDI  1, R10

DG_InitLoop:
        LDPI PAGE_BOARD
        LDI  0, R11             ; cy = 0..7
        LDI  14, R12            ; py = 14
        LDI  0, R15             ; pos = 0..63
DG_YLoop:
        MST  MMIO_Y, R12        ; Y座標は1行に1回だけ設定!
        LDI  0, R13             ; cx = 0..7
        LDI  8, R14             ; px = 8
DG_XLoop:
        MST  MMIO_X, R14
        MLD  R15, 0, R1         ; BOARD[pos]: 0=空, 1=黒, 2=白
        CMPI 0, R1
        BR   DG_BlitCell, NZ    ; 1->SPR_BLACK, 2->SPR_WHITE!

        ; 空マス: 合法手ヒント表示チェック
        CMPI 0, R10
        BR   DG_BlitCell, ZE
        LDI  64, R2
        ADD  R15, R2, R2
        MLD  R2, 0, R3          ; LEGAL[pos]
        CMPI 0, R3
        BR   DG_BlitCell, ZE
        LDI  SPR_HINT, R1       ; 合法手あり -> SPR_HINT(3)

DG_BlitCell:
        LDI  0x80, R2
        OR   R2, R1             ; 0x80 | slot
        MST  MMIO_SPR_C, R1     ; 6x6マス+石+枠を1命令でBlit!

        ADI  1, R15
        ADI  6, R14
        ADI  1, R13
        CMPI 8, R13
        BR   DG_XLoop, NZ

        ADI  6, R12
        ADI  1, R11
        CMPI 8, R11
        BR   DG_YLoop, NZ

        ; --- カーソル枠 (透過スプライトを1回だけ重ね描き!) ---
        MLD  ZP_RESULT, R1
        CMPI 0xFF, R1
        BR   DG_Refresh, NZ
        ; px = 8 + curX * 6  (curX*6 = curX*4 + curX*2)
        MLD  ZP_CUR_X, R1
        LSH  R1, R2             ; *2
        LSH  R2, R3             ; *4
        ADD  R2, R3, R1         ; *6
        ADI  8, R1
        MST  MMIO_X, R1
        ; py = 14 + curY * 6
        MLD  ZP_CUR_Y, R1
        LSH  R1, R2
        LSH  R2, R3
        ADD  R2, R3, R1
        ADI  14, R1
        MST  MMIO_Y, R1
        LDI  0x84, R1           ; 0x80 | SPR_CURSOR
        MST  MMIO_SPR_C, R1

DG_Refresh:
        LDI  CMD_REFRESH, R1
        MST  MMIO_C, R1
        RET

; --- リザルトバナー描画 (最終盤面の上に重畳表示) ---
DrawResultBanner:
        ; 外枠 (X=10, Y=24, W=44, H=21)
        LDI  10, R1
        MST  ZP_RX, R1
        LDI  24, R1
        MST  ZP_RY, R1
        LDI  44, R1
        MST  ZP_RW, R1
        LDI  21, R1
        MST  ZP_RH, R1
        LDI  COL_YELLOW, R1
        MST  ZP_RCOL, R1
        CAL  DrawRect

        ; 内側背景 (X=11, Y=25, W=42, H=19)
        LDI  11, R1
        MST  ZP_RX, R1
        LDI  25, R1
        MST  ZP_RY, R1
        LDI  42, R1
        MST  ZP_RW, R1
        LDI  19, R1
        MST  ZP_RH, R1
        LDI  COL_BG, R1
        MST  ZP_RCOL, R1
        CAL  DrawRect

        LDI  28, R1
        MST  ZP_GY, R1
        MLD  ZP_RESULT, R5
        CMPI 1, R5
        BR   DRB_NotWin, NZ
        LDI  16, R1
        MST  ZP_GX, R1
        LDI  COL_LGREEN, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrWin), R1
        LDI  LO(StrWin), R2
        CAL  DrawString
        JMP  DRB_Prompt
DRB_NotWin:
        CMPI 2, R5
        BR   DRB_Draw, NZ
        LDI  16, R1
        MST  ZP_GX, R1
        LDI  COL_RED, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrLose), R1
        LDI  LO(StrLose), R2
        CAL  DrawString
        JMP  DRB_Prompt
DRB_Draw:
        LDI  22, R1
        MST  ZP_GX, R1
        LDI  COL_YELLOW, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrDraw), R1
        LDI  LO(StrDraw), R2
        CAL  DrawString

DRB_Prompt:
        LDI  18, R1
        MST  ZP_GX, R1
        LDI  36, R1
        MST  ZP_GY, R1
        LDI  COL_WHITE, R1
        MST  ZP_GCOL, R1
        LDI  HI(StrPressZ), R1
        LDI  LO(StrPressZ), R2
        CAL  DrawString

        LDI  CMD_REFRESH, R1
        MST  MMIO_C, R1
        RET

; ============================================================================
; 6. プログラムメモリ (ROM) 定数テーブル (RAM消費ゼロ!)
; ============================================================================

; 8方向ベクトル (LO=dx, HI=dy)
DirTable:
        .db  -1, -1
        .db   0, -1
        .db  +1, -1
        .db  -1,  0
        .db  +1,  0
        .db  -1, +1
        .db   0, +1
        .db  +1, +1

; オセロ盤面 位置評価テーブル (総和が必ず [-110..+110] に収まり8bit符号溢れなし)
WeightTable:
        .dw  12, -3,  2,  2,  2,  2, -3, 12
        .dw  -3, -4,  0,  0,  0,  0, -4, -3
        .dw   2,  0,  1,  1,  1,  1,  0,  2
        .dw   2,  0,  1,  0,  0,  1,  0,  2
        .dw   2,  0,  1,  0,  0,  1,  0,  2
        .dw   2,  0,  1,  1,  1,  1,  0,  2
        .dw  -3, -4,  0,  0,  0,  0, -4, -3
        .dw  12, -3,  2,  2,  2,  2, -3, 12

; Alpha-Beta 枝刈り効率化のための探索順 (角 → 優良辺 → 内側 → C/X打ち)
MoveOrderTable:
        .dw   0,  7, 56, 63
        .dw   2,  5, 16, 23, 40, 47, 58, 61
        .dw   3,  4, 24, 31, 32, 39, 59, 60
        .dw  18, 21, 42, 45, 19, 20, 26, 29, 34, 37, 43, 44
        .dw  27, 28, 35, 36
        .dw  17, 22, 10, 13, 41, 46, 50, 53
        .dw  11, 12, 25, 30, 33, 38, 51, 52
        .dw   1,  6,  8, 15, 48, 55, 57, 62
        .dw   9, 14, 49, 54

; 3x5 ピクセルフォント (bit 14..0 = 5行x3列)
Font3x5:
        .dw  0x7B6F, 0x2C97, 0x73E7, 0x73CF, 0x5BC9, 0x79CF, 0x79EF, 0x7252, 0x7BEF, 0x7BCF
        .dw  0x2BED, 0x6BAE, 0x7927, 0x6B6E, 0x79A7, 0x5BED, 0x7497, 0x5BAD, 0x4927, 0x7B6D
        .dw  0x7B6F, 0x7BE4, 0x6BAD, 0x79CF, 0x7492, 0x5B6F, 0x5B7D, 0x5A92, 0x72A7, 0x0410
        .dw  0x4454, 0x2482, 0x0000

; 文字列テーブル (0xFF終端)
StrOthello: .dw 20, 24, 15, 14, 18, 18, 20, 0xFF
Str1PBlack: .dw  1, 21, 29, 11, 18, 10, 12, 17, 0xFF
Str1PWhite: .dw  1, 21, 29, 26, 15, 16, 24, 14, 0xFF
StrPressZ:  .dw 21, 22, 14, 23, 23, 32, 28, 0xFF
StrWin:     .dw 27, 20, 25, 32, 26, 16, 19, 31, 0xFF
StrLose:    .dw 27, 20, 25, 32, 18, 20, 23, 14, 0xFF
StrDraw:    .dw 13, 22, 10, 26, 31, 0xFF
StrAI:      .dw 10, 16, 0xFF

; ============================================================================
; 7. ハードウェアスプライト構造体データ (ROM -> 起動時 0xF3/0xF4 へ転送)
;    形式: [Width, Height, TransColor(0xFF=透過なし), Flags(0), Pixels...]
; ============================================================================

; スロット 0: 6x6 空マス (5x5緑フェルト + 右下黒グリッド線, 透過なし)
SprCell:
        .db  6, 6, 0xFF, 0x00
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x0, 0x0, 0x0, 0x0, 0x0, 0x0

; スロット 1: 6x6 黒石マス (緑 + 3x3黒石 + 左上ハイライト + 黒グリッド線)
SprBlack:
        .db  6, 6, 0xFF, 0x00
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x8, 0x0, 0x0, 0x2, 0x0
        .db  0x2, 0x0, 0x0, 0x0, 0x2, 0x0
        .db  0x2, 0x0, 0x0, 0x0, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x0, 0x0, 0x0, 0x0, 0x0, 0x0

; スロット 2: 6x6 白石マス (緑 + 3x3白石 + 右下シャドウ + 黒グリッド線)
SprWhite:
        .db  6, 6, 0xFF, 0x00
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0xF, 0xF, 0xF, 0x2, 0x0
        .db  0x2, 0xF, 0xF, 0xF, 0x2, 0x0
        .db  0x2, 0xF, 0xF, 0x7, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x0, 0x0, 0x0, 0x0, 0x0, 0x0

; スロット 3: 6x6 合法手ヒントマス (緑 + 中央水色ドット + 黒グリッド線)
SprHint:
        .db  6, 6, 0xFF, 0x00
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0xB, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x2, 0x2, 0x2, 0x2, 0x2, 0x0
        .db  0x0, 0x0, 0x0, 0x0, 0x0, 0x0

; スロット 4: 6x6 黄色中抜きカーソル枠 (透過色=0x05 マゼンタ)
SprCursor:
        .db  6, 6, 0x05, 0x00
        .db  0xE, 0xE, 0xE, 0xE, 0xE, 0xE
        .db  0xE, 0x5, 0x5, 0x5, 0x5, 0xE
        .db  0xE, 0x5, 0x5, 0x5, 0x5, 0xE
        .db  0xE, 0x5, 0x5, 0x5, 0x5, 0xE
        .db  0xE, 0x5, 0x5, 0x5, 0x5, 0xE
        .db  0xE, 0xE, 0xE, 0xE, 0xE, 0xE

; スロット 5: 3x3 HUD黒石アイコン (透過なし)
SprHudB:
        .db  3, 3, 0xFF, 0x00
        .db  0x8, 0x0, 0x0, 0x0, 0x0, 0x0, 0x0, 0x0, 0x0, 0x0

; スロット 6: 3x3 HUD白石アイコン (透過なし)
SprHudW:
        .db  3, 3, 0xFF, 0x00
        .db  0xF, 0xF, 0xF, 0xF, 0xF, 0xF, 0xF, 0xF, 0x7, 0x0

; スロット 7: 5x5 HUD黒手番バッジ (黄枠+黒)
SprTurnB:
        .db  5, 5, 0xFF, 0x00
        .db  0xE, 0xE, 0xE, 0xE, 0xE, 0xE, 0x0, 0x0, 0x0, 0xE
        .db  0xE, 0x0, 0x0, 0x0, 0xE, 0xE, 0x0, 0x0, 0x0, 0xE
        .db  0xE, 0xE, 0xE, 0xE, 0xE, 0x0

; スロット 8: 5x5 HUD白手番バッジ (黄枠+白)
SprTurnW:
        .db  5, 5, 0xFF, 0x00
        .db  0xE, 0xE, 0xE, 0xE, 0xE, 0xE, 0xF, 0xF, 0xF, 0xE
        .db  0xE, 0xF, 0xF, 0xF, 0xE, 0xE, 0xF, 0xF, 0xF, 0xE
        .db  0xE, 0xE, 0xE, 0xE, 0xE, 0x0
