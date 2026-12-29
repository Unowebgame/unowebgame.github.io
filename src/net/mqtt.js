// A small MQTT 3.1.1 client over WebSocket, QoS 0 only — just enough to
// publish and subscribe on a public broker without any library.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeLength(length) {
  const bytes = [];
  let n = length;
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 128;
    bytes.push(b);
  } while (n > 0);
  return bytes;
}

function encodeString(text) {
  const data = encoder.encode(text);
  return [data.length >> 8, data.length & 255, ...data];
}

function packet(head, body) {
  return new Uint8Array([head, ...encodeLength(body.length), ...body]);
}

export class MqttClient {
  constructor(urls, clientId) {
    this.urls = urls;
    this.clientId = clientId;
    this.ws = null;
    this.buffer = new Uint8Array(0);
    this.filters = new Set();
    this.packetId = 1;
    this.connected = false;
    this.closed = false;
    this.attempt = 0;
    this.urlIndex = 0;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.connectTimer = null;
    this.connectResolve = null;
    this.connectReject = null;
    this.messageHandlers = [];
    this.statusHandlers = [];
  }

  onMessage(fn) {
    this.messageHandlers.push(fn);
  }

  onStatus(fn) {
    this.statusHandlers.push(fn);
  }

  emitStatus(status) {
    for (const fn of this.statusHandlers) fn(status);
  }

  connect() {
    if (this.connectResolve || this.connectReject) {
      return new Promise((resolve, reject) => {
        const prevResolve = this.connectResolve;
        const prevReject = this.connectReject;
        this.connectResolve = () => {
          if (prevResolve) prevResolve();
          resolve();
        };
        this.connectReject = (err) => {
          if (prevReject) prevReject(err);
          reject(err);
        };
      });
    }
    this.closed = false;
    return new Promise((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.connectTimer = setTimeout(() => {
        if (this.connectReject) {
          const rejectFn = this.connectReject;
          this.connectResolve = null;
          this.connectReject = null;
          this.abortAttempt();
          rejectFn(new Error('Connection timed out'));
        }
      }, 6500);
      this.openSocket();
    });
  }

  // A socket that never settled (dead network, blocked port): drop it and move
  // on to the next broker instead of waiting forever.
  abortAttempt() {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch (err) {
        /* ignore */
      }
    }
    this.connected = false;
    this.stopPing();
    this.urlIndex = (this.urls.length > 0 ? this.urlIndex + 1 : 0) % Math.max(1, this.urls.length);
    this.attempt += 1;
    this.emitStatus('offline');
    if (!this.closed) this.scheduleReconnect();
  }

  openSocket() {
    const url = this.urls[this.urlIndex % this.urls.length];
    this.buffer = new Uint8Array(0);
    this.emitStatus('connecting');

    let ws;
    try {
      ws = new WebSocket(url, 'mqtt');
    } catch (err) {
      this.urlIndex = (this.urlIndex + 1) % this.urls.length;
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      const body = [
        ...encodeString('MQTT'),
        4,
        0x02, // clean session
        0,
        60
      ];
      body.push(...encodeString(this.clientId));
      try {
        ws.send(packet(0x10, body));
      } catch (err) {
        ws.close();
      }
    };

    ws.onmessage = (event) => {
      const data = event.data;
      if (!data || !data.byteLength) return;
      this.pushData(new Uint8Array(data));
    };

    ws.onerror = () => {};

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      const wasConnected = this.connected;
      this.connected = false;
      this.stopPing();
      this.emitStatus('offline');
      if (this.closed) return;
      if (!wasConnected && this.urls.length > 1) {
        this.urlIndex = (this.urlIndex + 1) % this.urls.length;
      }
      this.scheduleReconnect();
    };
  }

  scheduleReconnect() {
    if (this.closed) return;
    if (this.reconnectTimer) return;
    const delay = Math.min(600 * Math.pow(1.6, this.attempt), 5000);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) this.openSocket();
    }, delay);
  }

  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.connected && this.ws) {
        try {
          this.ws.send(new Uint8Array([0xc0, 0x00]));
        } catch (err) {
          /* the close handler reconnects */
        }
      }
    }, 25000);
  }

  stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  pushData(chunk) {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;

    while (this.buffer.length >= 2) {
      const head = this.buffer[0];
      const type = head >> 4;
      const flags = head & 15;
      let multiplier = 1;
      let length = 0;
      let i = 1;
      let complete = false;
      while (i < this.buffer.length && i <= 4) {
        const b = this.buffer[i];
        length += (b & 127) * multiplier;
        multiplier *= 128;
        i += 1;
        if ((b & 128) === 0) {
          complete = true;
          break;
        }
      }
      if (!complete) return;
      const total = i + length;
      if (this.buffer.length < total) return;
      const body = this.buffer.slice(i, total);
      this.buffer = this.buffer.slice(total);
      this.handlePacket(type, flags, body);
    }
  }

  handlePacket(type, flags, body) {
    if (type === 2) {
      // CONNACK
      const code = body[1];
      if (this.connectTimer) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      if (code === 0) {
        this.connected = true;
        this.attempt = 0;
        this.emitStatus('online');
        this.filters.forEach((filter) => this.sendSubscribe(filter));
        this.startPing();
        if (this.connectResolve) {
          const resolveFn = this.connectResolve;
          this.connectResolve = null;
          this.connectReject = null;
          resolveFn();
        }
      } else if (this.connectReject) {
        const rejectFn = this.connectReject;
        this.connectResolve = null;
        this.connectReject = null;
        rejectFn(new Error(`Broker refused (${code})`));
      }
      return;
    }

    if (type === 3) {
      // PUBLISH
      if (!body || body.length < 2) return;
      const qos = (flags >> 1) & 3;
      const topicLen = (body[0] << 8) | body[1];
      if (body.length < 2 + topicLen) return;
      const topic = decoder.decode(body.slice(2, 2 + topicLen));
      let offset = 2 + topicLen;
      if (qos > 0) {
        if (body.length < offset + 2) return;
        if (qos === 1 && this.ws) {
          try {
            this.ws.send(new Uint8Array([0x40, 0x02, body[offset], body[offset + 1]]));
          } catch (err) {
            /* ignore */
          }
        }
        offset += 2;
      }
      const payload = decoder.decode(body.slice(offset));
      for (const fn of this.messageHandlers) fn(topic, payload);
    }
  }

  subscribe(filter) {
    this.filters.add(filter);
    if (this.connected) this.sendSubscribe(filter);
  }

  sendSubscribe(filter) {
    if (!this.ws) return;
    this.packetId = (this.packetId % 60000) + 1;
    const id = this.packetId;
    const body = [id >> 8, id & 255, ...encodeString(filter), 0];
    try {
      this.ws.send(packet(0x82, body));
    } catch (err) {
      /* ignore */
    }
  }

  publish(topic, payload, retain = false) {
    if (!this.connected || !this.ws) return false;
    const body = [...encodeString(topic), ...encoder.encode(payload)];
    try {
      this.ws.send(packet(retain ? 0x31 : 0x30, body));
      return true;
    } catch (err) {
      return false;
    }
  }

  close() {
    this.closed = true;
    this.connected = false;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.send(new Uint8Array([0xe0, 0x00]));
      } catch (err) {
        /* ignore */
      }
      try {
        ws.close();
      } catch (err) {
        /* ignore */
      }
    }
  }
}
