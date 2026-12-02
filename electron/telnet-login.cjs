// Respond only to recognizable login prompts, once each, during the initial login.
class TelnetLogin {
  constructor(username, password, send) {
    this.username = username;
    this.password = password;
    this.send = send;
    this.buffer = '';
    this.usernameSent = false;
    this.timer = setTimeout(() => this.cancel(), 60000);
    this.timer.unref();
  }
  cancel() {
    clearTimeout(this.timer);
    this.username = '';
    this.password = '';
    this.buffer = '';
  }
  feed(data) {
    if (!this.password) return;
    this.buffer = (this.buffer + data).slice(-1024);
    const text = this.buffer.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
    if (/(?:^|[\r\n])\s*(?:user(?:name)?|login)\s*:\s*$/i.test(text) && !this.usernameSent) {
      this.send(this.username + '\r');
      this.usernameSent = true;
      this.buffer = '';
    } else if (/(?:^|[\r\n])\s*password\s*:\s*$/i.test(text)) {
      const password = this.password;
      this.cancel();
      this.send(password + '\r');
    }
  }
}
module.exports = { TelnetLogin };
