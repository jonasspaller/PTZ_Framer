const net = require('node:net');

class UniverseTcpServer {
  constructor() {
    this.server = null;
    this.port = null;
  }

  getStatus() {
    return { state: this.server ? 'listening' : 'stopped', port: this.port };
  }

  start(port, onCommand) {
    if (this.server) throw new Error('TCP-Server läuft bereits.');
    this.port = Number(port);
    this.server = net.createServer((socket) => {
      socket.setEncoding('utf8');
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) onCommand(line, socket);
        }
      });
    });
    this.server.listen(this.port, '0.0.0.0');
  }

  stop() {
    if (this.server) this.server.close();
    this.server = null;
    this.port = null;
  }
}

module.exports = { UniverseTcpServer };
