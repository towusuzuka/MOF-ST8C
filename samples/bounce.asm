; ============================================
; MOF-ST8C サンプル10: バウンドボール (ダブルバッファ・アニメーション)
; デフォルト設定: X=OUT 0x0, Y=OUT 0x1, COLOR=OUT 0x2 (32x32)
; おすすめ速度: 500〜2000 Hz
; 入力ポート 0x0 を 01 以上にすると残像（軌跡）モードになります！
; 1フレームの描画完了後に bit6 (0x40) を書き込んでちらつきなく画面更新します
; ============================================
#define PORT_X      0x0
#define PORT_Y      0x1
#define PORT_C      0x2
#define CMD_REFRESH 0x40
#define MAX_POS     30      ; 2x2ボールの右端/下端 (32 - 2)

        LDI CMD_REFRESH, R13 ; 画面更新コマンド (bit6=1)
        LDI 0x80, R5        ; バックバッファ全体を黒 (0x0) でフィル
        PST PORT_C, R5

        LDI 3, R1           ; ボール X 座標
        LDI 7, R2           ; ボール Y 座標
        LDI +1, R3          ; 速度 VX = +1
        LDI +1, R4          ; 速度 VY = +1
        LDI 0x0A, R6        ; ボール初期色 (0xA)
        LDI MAX_POS, R7     ; 壁の最大座標 = 30
        LDI -1, R8          ; 定数 -1
        LDI +1, R9          ; 定数 +1

        ADD R0, R6, R5      ; 初回描画
        CAL DrawBall
        PST PORT_C, R13     ; 初回フレームを画面反映

BounceLoop:
        ; 入力ポート 0x0 が 0 ならバックバッファ上の前フレームのボールを消去
        PLD 0x0, R10
        ADD R10, R0, R0
        JMP SkipErase, NZ
        LDI 0x00, R5
        CAL DrawBall
SkipErase:
        ; X移動と壁反射
        ADD R1, R3, R1
        ADD R1, R0, R0
        JMP CheckRight, NZ
        ADD R0, R9, R3      ; 左壁ヒット: VX = +1
        CAL NextColor
CheckRight:
        SUB R1, R7, R0
        JMP MoveY, NZ
        ADD R0, R8, R3      ; 右壁ヒット: VX = -1
        CAL NextColor

MoveY:
        ; Y移動と壁反射
        ADD R2, R4, R2
        ADD R2, R0, R0
        JMP CheckBottom, NZ
        ADD R0, R9, R4      ; 上壁ヒット: VY = +1
        CAL NextColor
CheckBottom:
        SUB R2, R7, R0
        JMP DrawNew, NZ
        ADD R0, R8, R4      ; 下壁ヒット: VY = -1
        CAL NextColor

DrawNew:
        ADD R0, R6, R5
        CAL DrawBall        ; バックバッファへ新しい位置を描画
        PST PORT_C, R13     ; 画面更新パルス (bit6=1) でフレーム切替！
        JMP BounceLoop

; --- サブルーチン: (R1, R2) に 2x2 ブロックを色 R5 で描画 ---
DrawBall:
        PST PORT_X, R1
        PST PORT_Y, R2
        PST PORT_C, R5
        ADD R1, R9, R11     ; X + 1
        PST PORT_X, R11
        PST PORT_C, R5
        ADD R2, R9, R12     ; Y + 1
        PST PORT_Y, R12
        PST PORT_C, R5
        PST PORT_X, R1
        PST PORT_C, R5
        RET

; --- サブルーチン: 壁ヒット時にボール色 R6 を変更 (0x0黒は除外) ---
NextColor:
        ADI 1, R6
        LDI 0x0F, R10
        AND R10, R6
        JMP ColorValid, NZ
        LDI 0x09, R6
ColorValid:
        RET
