const { StringDecoder } = require('node:string_decoder');

const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240;
const ECHO = 1, SGA = 3, TTYPE = 24, NAWS = 31;

class TelnetProtocol {
  constructor(send, onData, cols = 80, rows = 24) {
    this.send = send; this.onData = onData; this.cols = cols; this.rows = rows;
    this.state = 'data'; this.command = 0; this.sub = []; this.local = new Set(); this.remote = new Set();
    this.decoder = new StringDecoder('utf8'); this.afterCR = false;
  }
  reply(...bytes) { this.send(Buffer.from(bytes)); }
  windowSize(cols, rows) {
    this.cols = Math.max(1, Math.min(65535, Number(cols) || 80));
    this.rows = Math.max(1, Math.min(65535, Number(rows) || 24));
    if (!this.local.has(NAWS)) return;
    const bytes = [this.cols >> 8, this.cols & 255, this.rows >> 8, this.rows & 255];
    this.reply(IAC, SB, NAWS, ...bytes.flatMap((b) => b === IAC ? [IAC, IAC] : [b]), IAC, SE);
  }
  negotiate(cmd, option) {
    if (cmd === DO) {
      if ([SGA, TTYPE, NAWS].includes(option)) {
        if (!this.local.has(option)) { this.local.add(option); this.reply(IAC, WILL, option); if (option === NAWS) this.windowSize(this.cols, this.rows); }
      } else this.reply(IAC, WONT, option);
    } else if (cmd === DONT) {
      if (this.local.delete(option)) this.reply(IAC, WONT, option);
    } else if (cmd === WILL) {
      if ([ECHO, SGA].includes(option)) { if (!this.remote.has(option)) { this.remote.add(option); this.reply(IAC, DO, option); } }
      else this.reply(IAC, DONT, option);
    } else if (cmd === WONT) {
      if (this.remote.delete(option)) this.reply(IAC, DONT, option);
    }
  }
  feed(chunk) {
    const output = [];
    const append = (byte) => { if (this.afterCR && byte === 0) { this.afterCR = false; return; } output.push(byte); this.afterCR = byte === 13; };
    for (const byte of chunk) {
      if (this.state === 'data') { if (byte === IAC) this.state = 'iac'; else append(byte); }
      else if (this.state === 'iac') {
        if (byte === IAC) { append(IAC); this.state = 'data'; }
        else if ([DO, DONT, WILL, WONT].includes(byte)) { this.command = byte; this.state = 'option'; }
        else if (byte === SB) { this.sub = []; this.state = 'sub'; }
        else this.state = 'data';
      } else if (this.state === 'option') { this.negotiate(this.command, byte); this.state = 'data'; }
      else if (this.state === 'sub') { if (byte === IAC) this.state = 'sub-iac'; else if (this.sub.length < 1024) this.sub.push(byte); }
      else if (this.state === 'sub-iac') {
        if (byte === IAC) { if (this.sub.length < 1024) this.sub.push(IAC); this.state = 'sub'; }
        else { if (byte === SE && this.sub[0] === TTYPE && this.sub[1] === 1 && this.local.has(TTYPE)) this.reply(IAC, SB, TTYPE, 0, ...Buffer.from('xterm-256color'), IAC, SE); this.sub = []; this.state = 'data'; }
      }
    }
    if (output.length) { const text = this.decoder.write(Buffer.from(output)); if (text) this.onData(text); }
  }
  end() { const text = this.decoder.end(); if (text) this.onData(text); }
  encode(data) { const bytes = Buffer.from(data.replace(/\r(?!\n)/g, '\r\n'), 'utf8'); const output = []; for (const b of bytes) { output.push(b); if (b === IAC) output.push(IAC); } return Buffer.from(output); }
}
module.exports = { TelnetProtocol };
