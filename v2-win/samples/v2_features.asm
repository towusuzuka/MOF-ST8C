; ==========================================================
; MOF-ST8C v2 サンプル1: v2 拡張機能総合テスト
; ・LDPI による Page 2 拡張データRAMへの書込
; ・LPM / LPMH + HI()/LO() + .db によるプログラムROM定数読込
; ・CMPI / NEG / MOV / SKP + 符号付き比較 (LT: -100 < +50)
; ・Page 0 MMIO 出力ポート (0xF0..0xF3) への結果出力
; ==========================================================
#define MMIO_OUT0   0xF0
#define MMIO_OUT1   0xF1
#define MMIO_OUT2   0xF2
#define MMIO_OUT3   0xF3
#define PAGE_WORK   0x02

        ; 1. ROM上の .db テーブルから下位/上位バイトを LPM / LPMH で読込
        LDI  HI(ConstPair), R1
        LDI  LO(ConstPair), R2
        LPM  R1, R2, R3         ; R3 = 0x34 (下位バイト)
        LPMH R1, R2, R4         ; R4 = 0x12 (上位バイト)
        MST  MMIO_OUT0, R3      ; OUT0 = 0x34 (DP関係なく常にPage 0)
        MST  MMIO_OUT1, R4      ; OUT1 = 0x12

        ; 2. データページを Page 2 へ切替え、拡張RAM 0x0200..0x0201 に保存
        LDPI PAGE_WORK
        LDI  0, R5
        MST  R5, 0, R3          ; MEM[0x0200] = 0x34
        MST  R5, 1, R4          ; MEM[0x0201] = 0x12

        ; 3. 符号付き比較テスト (-100 vs +50 → オーバーフロー込みで LT 成立)
        LDI  -100, R6           ; 0x9C
        LDI  +50, R7            ; 0x32
        LDI  0x00, R8           ; 判定結果フラグ (成功なら 0xAA)
        SUB  R6, R7, R0         ; (-100) - (+50) = -150 -> S=0, V=1 -> S!=V (LT!)
        SKP  GE                 ; >= なら次命令をスキップ (今回は LT なので実行!)
        LDI  0xAA, R8           ; 符号付き比較成功!
        MST  MMIO_OUT2, R8      ; OUT2 = 0xAA

        ; 4. NEG (符号反転) テスト: -(-42) = +42 (0x2A)
        LDI  -42, R9
        NEG  R9, R10            ; R10 = 0x2A
        MST  MMIO_OUT3, R10     ; OUT3 = 0x2A

        HLT

; --- プログラムROM上のパック済み定数 (.db: 1ワードに2バイト格納) ---
ConstPair:
        .db  0x34, 0x12
