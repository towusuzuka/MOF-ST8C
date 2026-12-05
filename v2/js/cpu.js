(function (root) {
  'use strict';

  const NS = (root.MOF_ST8C_V2 = root.MOF_ST8C_V2 || {});

  class MofSt8cV2Cpu {
    constructor() {
      this.regs = new Uint8Array(16);
      this.mem = new Uint8Array(65536); // 64 KB Data Memory (Pages 0x00..0xFF)
      this.inPorts = new Uint8Array(16); // MMIO Page 0: 0x00E0..0x00EF (preserved on reset)
      this.outPorts = new Uint8Array(16); // MMIO Page 0: 0x00F0..0x00FF
      this.onOutPortWrite = null;
      this.resetProcessor();
    }

    /** Reset everything EXCEPT MMIO input ports */
    resetProcessor() {
      this.regs.fill(0);
      this.mem.fill(0);
      this.outPorts.fill(0);
      // Mirror preserved input ports into mem[0x00E0..0x00EF] for unified display
      for (let i = 0; i < 16; i++) this.mem[0x00E0 + i] = this.inPorts[i];
      this.pc = 0;
      this.sp = 0; // Unified stack depth (0..256) in Page 1 (0x0100..0x01FF)
      this.dp = 0; // Data Page Register (0x00..0xFF)
      this.flags = { Z: 0, C: 0, S: 0, V: 0, E: 0 };
      this.cycles = 0;
      this.lastChangedReg = -1;
      this.lastMemWrite = -1;
      this.lastMemRead = -1;
      this.lastOutPort = -1;
      this.halted = false;
      this.error = null;
    }

    resetPC() {
      this.pc = 0;
      this.halted = false;
      this.error = null;
    }

    setInPort(portIdx, val) {
      const p = portIdx & 0xF;
      const v = val & 0xFF;
      this.inPorts[p] = v;
      this.mem[0x00E0 + p] = v;
    }

    readMem(addr16) {
      const a = addr16 & 0xFFFF;
      this.lastMemRead = a;
      if (a >= 0x00E0 && a <= 0x00EF) {
        return this.inPorts[a - 0x00E0];
      }
      if (a >= 0x00F0 && a <= 0x00FF) {
        return this.outPorts[a - 0x00F0];
      }
      return this.mem[a];
    }

    writeMem(addr16, value) {
      const a = addr16 & 0xFFFF;
      const v = value & 0xFF;
      if (a >= 0x00E0 && a <= 0x00EF) {
        // MMIO input ports are Read-Only (writes ignored)
        return;
      }
      this.lastMemWrite = a;
      this.mem[a] = v;
      if (a >= 0x00F0 && a <= 0x00FF) {
        const port = a - 0x00F0;
        this.outPorts[port] = v;
        this.lastOutPort = port;
        if (this.onOutPortWrite) {
          this.onOutPortWrite(port, v, this.outPorts);
        }
      }
    }

    writeReg(idx, value) {
      const v = value & 0xFF;
      if (idx !== 0) {
        this.regs[idx] = v;
        this.lastChangedReg = idx;
      } else {
        this.regs[0] = 0;
      }
    }

    updateFlags(result, carry, overflow) {
      const r = result & 0xFF;
      this.flags.Z = r === 0 ? 1 : 0;
      this.flags.C = carry ? 1 : 0;
      this.flags.S = (r & 0x80) !== 0 ? 1 : 0;
      this.flags.V = overflow ? 1 : 0;
      this.flags.E = (r & 1) === 0 ? 1 : 0;
    }

    checkCond(cond) {
      const f = this.flags;
      switch (cond) {
        case 'AL': return true;
        case 'NV': return false;
        case 'ZE': return f.Z === 1;
        case 'NZ': return f.Z === 0;
        case 'CA': return f.C === 1;
        case 'NC': return f.C === 0;
        case 'NE': return f.S === 1;
        case 'PO': return f.S === 0;
        case 'EV': return f.E === 1;
        case 'OD': return f.E === 0;
        case 'VS': return f.V === 1;
        case 'VC': return f.V === 0;
        case 'LT': return f.S !== f.V;
        case 'GE': return f.S === f.V;
        case 'LE': return f.Z === 1 || f.S !== f.V;
        case 'GT': return f.Z === 0 && f.S === f.V;
        default: return false;
      }
    }

    /** Execute a single instruction. Accepts full assemble() result or { program, romWords }. */
    step(asmObj) {
      const { hex4 } = NS;
      const program = asmObj.program || asmObj;
      const romWords = asmObj.romWords || null;

      this.lastChangedReg = -1;
      this.lastMemWrite = -1;
      this.lastMemRead = -1;
      this.lastOutPort = -1;

      const instr = program.get(this.pc);
      if (!instr) {
        this.halted = true;
        return 'halted';
      }

      this.cycles++;
      this.regs[0] = 0;

      switch (instr.op) {
        case 'SYS': {
          switch (instr.subop) {
            case 'NOP':
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';

            case 'HLT':
              this.halted = true;
              return 'halted';

            case 'RET': {
              if (this.sp < 2) {
                this.error = `スタック アンダーフロー (RET @ PC=0x${hex4(this.pc)}, SP=0x${this.sp.toString(16).toUpperCase()})`;
                this.halted = true;
                return 'error';
              }
              this.sp -= 2;
              const hi = this.mem[0x0100 + this.sp];
              const lo = this.mem[0x0100 + this.sp + 1];
              const retFrom = ((hi << 8) | lo) & 0xFFFF;
              this.pc = (retFrom + 1) & 0xFFFF;
              return 'ok';
            }

            case 'PUSH': {
              if (this.sp >= 256) {
                this.error = `スタック オーバーフロー (PUSH @ PC=0x${hex4(this.pc)}, SP=0x100)`;
                this.halted = true;
                return 'error';
              }
              const addr = 0x0100 + this.sp;
              this.mem[addr] = this.regs[instr.reg];
              this.lastMemWrite = addr;
              this.sp++;
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';
            }

            case 'POP': {
              if (this.sp < 1) {
                this.error = `スタック アンダーフロー (POP @ PC=0x${hex4(this.pc)}, SP=0x00)`;
                this.halted = true;
                return 'error';
              }
              this.sp--;
              const addr = 0x0100 + this.sp;
              const val = this.mem[addr];
              this.lastMemRead = addr;
              this.writeReg(instr.reg, val);
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';
            }

            case 'SKP': {
              const delta = this.checkCond(instr.cond) ? 2 : 1;
              this.pc = (this.pc + delta) & 0xFFFF;
              return 'ok';
            }

            case 'SETDP':
              this.dp = this.regs[instr.reg] & 0xFF;
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';

            case 'GETDP':
              this.writeReg(instr.reg, this.dp);
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';

            case 'SETSP':
              this.sp = this.regs[instr.reg] & 0xFF;
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';

            case 'GETSP':
              this.writeReg(instr.reg, this.sp & 0xFF);
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';

            case 'LDPI':
              this.dp = instr.imm & 0xFF;
              this.pc = (this.pc + 1) & 0xFFFF;
              return 'ok';

            default:
              this.error = `未知の SYS サブ命令: ${instr.subop}`;
              this.halted = true;
              return 'error';
          }
        }

        case 'BR': {
          if (this.checkCond(instr.cond)) {
            this.pc = (this.pc + instr.offset) & 0xFFFF;
          } else {
            this.pc = (this.pc + 1) & 0xFFFF;
          }
          return 'ok';
        }

        case 'JMP_REL11':
        case 'CAL_REL11': {
          if (instr.isCall) {
            if (this.sp + 2 > 256) {
              this.error = `スタック オーバーフロー (CAL @ PC=0x${hex4(this.pc)}, SP=0x${this.sp.toString(16).toUpperCase()})`;
              this.halted = true;
              return 'error';
            }
            this.mem[0x0100 + this.sp] = (this.pc >>> 8) & 0xFF;
            this.mem[0x0100 + this.sp + 1] = this.pc & 0xFF;
            this.lastMemWrite = 0x0100 + this.sp + 1;
            this.sp += 2;
          }
          this.pc = (this.pc + instr.offset) & 0xFFFF;
          return 'ok';
        }

        case 'JMP_ABS':
        case 'CAL_ABS': {
          if (instr.isCall) {
            if (this.sp + 2 > 256) {
              this.error = `スタック オーバーフロー (CAL @ PC=0x${hex4(this.pc)}, SP=0x${this.sp.toString(16).toUpperCase()})`;
              this.halted = true;
              return 'error';
            }
            this.mem[0x0100 + this.sp] = (this.pc >>> 8) & 0xFF;
            this.mem[0x0100 + this.sp + 1] = this.pc & 0xFF;
            this.lastMemWrite = 0x0100 + this.sp + 1;
            this.sp += 2;
          }
          const target = ((this.regs[instr.high] << 8) | this.regs[instr.low]) & 0xFFFF;
          this.pc = target;
          return 'ok';
        }

        case 'MLD_ABS': {
          // Always Page 0 (0x0000..0x00FF)
          const val = this.readMem(instr.addr & 0xFF);
          this.writeReg(instr.reg, val);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MLD_IDX': {
          const lo = (this.regs[instr.base] + instr.offset) & 0xFF;
          const ea = ((this.dp << 8) | lo) & 0xFFFF;
          const val = this.readMem(ea);
          this.writeReg(instr.reg, val);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MST_ABS': {
          // Always Page 0 (0x0000..0x00FF)
          this.writeMem(instr.addr & 0xFF, this.regs[instr.reg]);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'MST_IDX': {
          const lo = (this.regs[instr.base] + instr.offset) & 0xFF;
          const ea = ((this.dp << 8) | lo) & 0xFFFF;
          this.writeMem(ea, this.regs[instr.reg]);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'LPM':
        case 'LPMH': {
          const romAddr = ((this.regs[instr.high] << 8) | this.regs[instr.low]) & 0xFFFF;
          const word = romWords ? (romWords.get(romAddr) ?? 0x0000) : 0x0000;
          const byteVal = instr.op === 'LPM' ? (word & 0xFF) : ((word >>> 8) & 0xFF);
          this.writeReg(instr.dest, byteVal);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'LDI': {
          const res = instr.imm & 0xFF;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, 0, 0);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'ADI': {
          const a = this.regs[instr.dest];
          const b = instr.imm & 0xFF;
          const sum = a + b;
          const res = sum & 0xFF;
          const carry = sum > 0xFF ? 1 : 0;
          const ovf = ((~(a ^ b) & (a ^ res)) & 0x80) !== 0 ? 1 : 0;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, carry, ovf);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'ADD': {
          const a = this.regs[instr.srcA];
          const b = this.regs[instr.srcB];
          const sum = a + b;
          const res = sum & 0xFF;
          const carry = sum > 0xFF ? 1 : 0;
          const ovf = ((~(a ^ b) & (a ^ res)) & 0x80) !== 0 ? 1 : 0;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, carry, ovf);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'SUB': {
          const a = this.regs[instr.srcA];
          const b = this.regs[instr.srcB];
          const res = (a - b) & 0xFF;
          const borrow = a < b ? 1 : 0;
          const ovf = (((a ^ b) & (a ^ res)) & 0x80) !== 0 ? 1 : 0;
          this.writeReg(instr.dest, res);
          this.updateFlags(res, borrow, ovf);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'CMPI': {
          const a = this.regs[instr.src];
          const b = instr.imm & 0xFF;
          const res = (a - b) & 0xFF;
          const borrow = a < b ? 1 : 0;
          const ovf = (((a ^ b) & (a ^ res)) & 0x80) !== 0 ? 1 : 0;
          this.updateFlags(res, borrow, ovf);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        case 'ALU2': {
          const s = this.regs[instr.src];
          const d = this.regs[instr.dest];
          const oldC = this.flags.C;
          let res = 0;
          let carry = 0;
          let ovf = 0;

          switch (instr.subtype) {
            case 'RSH':
              res = (s >>> 1) & 0xFF;
              carry = s & 1;
              break;
            case 'RSA':
              res = ((s & 0x80) | (s >>> 1)) & 0xFF;
              carry = s & 1;
              break;
            case 'OR':
              res = (d | s) & 0xFF;
              break;
            case 'NOR':
              res = (~(d | s)) & 0xFF;
              break;
            case 'AND':
              res = (d & s) & 0xFF;
              break;
            case 'NAND':
              res = (~(d & s)) & 0xFF;
              break;
            case 'XOR':
              res = (d ^ s) & 0xFF;
              break;
            case 'XNOR':
              res = (~(d ^ s)) & 0xFF;
              break;
            case 'LSH':
              res = (s << 1) & 0xFF;
              carry = (s >>> 7) & 1;
              break;
            case 'ROL':
              res = ((s << 1) | oldC) & 0xFF;
              carry = (s >>> 7) & 1;
              break;
            case 'ROR':
              res = ((oldC << 7) | (s >>> 1)) & 0xFF;
              carry = s & 1;
              break;
            case 'NOT':
              res = (~s) & 0xFF;
              break;
            case 'NEG':
              res = (-s) & 0xFF;
              carry = s !== 0 ? 1 : 0;
              ovf = s === 0x80 ? 1 : 0;
              break;
            case 'MOV':
              res = s;
              break;
            case 'ADC': {
              const sum = d + s + oldC;
              res = sum & 0xFF;
              carry = sum > 0xFF ? 1 : 0;
              ovf = ((~(d ^ s) & (d ^ res)) & 0x80) !== 0 ? 1 : 0;
              break;
            }
            case 'SBC': {
              res = (d - s - oldC) & 0xFF;
              carry = d < (s + oldC) ? 1 : 0;
              ovf = (((d ^ s) & (d ^ res)) & 0x80) !== 0 ? 1 : 0;
              break;
            }
          }
          this.writeReg(instr.dest, res);
          this.updateFlags(res, carry, ovf);
          this.pc = (this.pc + 1) & 0xFFFF;
          return 'ok';
        }

        default:
          this.error = `未知の内部命令: ${instr.op}`;
          this.halted = true;
          return 'error';
      }
    }
  }

  NS.MofSt8cV2Cpu = MofSt8cV2Cpu;
})(typeof globalThis !== 'undefined' ? globalThis : window);
