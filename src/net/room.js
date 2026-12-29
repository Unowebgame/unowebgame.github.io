// A game room on a public MQTT broker (no account needed).
// Topics under uno/<code>/:
//   state  — retained JSON written by the host, read by everyone
//   hello  — a guest announcing itself so the host can seat it
//   act    — a guest's action for the host to apply

import { MqttClient } from './mqtt.js';

const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/'
];

export const MAX_PLAYERS = 8;

export function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
}

function makeClientId() {
  try {
    const saved = window.sessionStorage.getItem('uno-cid');
    if (saved) return saved;
    const id = 'u' + Math.random().toString(36).slice(2, 10);
    window.sessionStorage.setItem('uno-cid', id);
    return id;
  } catch (err) {
    return 'u' + Math.random().toString(36).slice(2, 10);
  }
}

export class Room {
  constructor(code) {
    this.code = code;
    this.base = `uno/${code}`;
    this.client = new MqttClient(BROKERS, makeClientId());
    this.stateHandlers = [];
    this.actionHandlers = [];
    this.helloHandlers = [];
    this.reactionHandlers = [];
    this.rtcHandlers = [];
    this.leaveHandlers = [];
    this.statusHandlers = [];
    this.client.onMessage((topic, payload) => this.handle(topic, payload));
    this.client.onStatus((status) => {
      for (const fn of this.statusHandlers) fn(status);
    });
  }

  get id() {
    return this.client.clientId;
  }

  onState(fn) {
    this.stateHandlers.push(fn);
  }

  onAction(fn) {
    this.actionHandlers.push(fn);
  }

  onHello(fn) {
    this.helloHandlers.push(fn);
  }

  onStatus(fn) {
    this.statusHandlers.push(fn);
  }

  onReact(fn) {
    this.reactionHandlers.push(fn);
  }

  onRtc(fn) {
    this.rtcHandlers.push(fn);
  }

  onLeave(fn) {
    this.leaveHandlers.push(fn);
  }

  sendRtc(payload) {
    this.client.publish(`${this.base}/rtc`, JSON.stringify({ from: this.client.clientId, ...payload }));
  }

  connect() {
    return this.client.connect().then(() => {
      this.client.subscribe(`${this.base}/#`);
    });
  }

  publishState(state) {
    this.client.publish(`${this.base}/state`, JSON.stringify(state), true);
  }

  clearState() {
    this.client.publish(`${this.base}/state`, '', true);
  }

  sendHello(name) {
    this.client.publish(`${this.base}/hello`, JSON.stringify({ from: this.client.clientId, name }));
  }

  sendAction(action) {
    this.client.publish(`${this.base}/act`, JSON.stringify({ from: this.client.clientId, action }));
  }

  sendReaction(reaction) {
    this.client.publish(`${this.base}/react`, JSON.stringify({ from: this.client.clientId, reaction }));
  }

  sendLeave() {
    this.client.publish(`${this.base}/leave`, JSON.stringify({ from: this.client.clientId }));
  }

  close(clear) {
    if (clear) this.clearState();
    this.client.close();
  }

  handle(topic, payload) {
    if (!topic.startsWith(`${this.base}/`)) return;
    const kind = topic.slice(this.base.length + 1);
    let data;
    try {
      data = JSON.parse(payload);
    } catch (err) {
      return;
    }
    if (!data || typeof data !== 'object') return;

    if (kind === 'state' && Array.isArray(data.seats)) {
      this.stateHandlers.forEach((fn) => fn(data));
    } else if (kind === 'act' && data.action && data.from !== this.client.clientId) {
      this.actionHandlers.forEach((fn) => fn(data.from, data.action));
    } else if (kind === 'hello' && data.from && data.from !== this.client.clientId) {
      this.helloHandlers.forEach((fn) => fn(data.from, data.name || 'Guest'));
    } else if (kind === 'react' && data.reaction && data.from !== this.client.clientId) {
      this.reactionHandlers.forEach((fn) => fn(data.from, data.reaction));
    } else if (kind === 'rtc' && data.from && data.from !== this.client.clientId) {
      this.rtcHandlers.forEach((fn) => fn(data.from, data));
    } else if (kind === 'leave' && data.from && data.from !== this.client.clientId) {
      this.leaveHandlers.forEach((fn) => fn(data.from));
    }
  }
}
