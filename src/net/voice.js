// Live voice chat between room players over WebRTC audio. The room's MQTT
// channel carries only the small signalling messages (offers, answers, ICE
// candidates); the voices themselves travel directly between players. The
// microphone is captured only while Talk is switched on, but a player with
// the mic off can still listen to the speakers in the room; Voice off mutes
// everything they hear.

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

const RESYNC_MS = 7000;

export class VoiceChat {
  constructor(room, myId, options = {}) {
    this.room = room;
    this.id = myId;
    this.muted = !!options.muted;
    this.onChange = options.onChange || (() => {});
    this.active = false;
    this.busy = false;
    this.localStream = null;
    this.peers = new Map();
    this.liveIds = new Set();
    this.replied = new Set();
    this.peerIds = new Set();
    this.resumeHooked = false;
    this.resyncTimer = setInterval(() => this.resync(), RESYNC_MS);
    if (room && room.onRtc) room.onRtc((from, payload) => this.onSignal(from, payload));
  }

  // Speaks for the mic-live marker beside a player's name.
  hasPeer(id) {
    return this.liveIds.has(id);
  }

  // Either the microphone is on or the speakers are: both mean we take part in
  // audio connections. With Voice off nothing connects and nothing plays.
  canListen() {
    return this.active || !this.muted;
  }

  setMuted(muted) {
    const next = !!muted;
    if (next === this.muted) return;
    this.muted = next;
    this.peers.forEach((peer) => {
      if (peer.audio) peer.audio.muted = this.muted;
    });
    if (!this.muted && this.room) {
      this.peers.forEach((peer) => this.playPeer(peer));
      this.requestListen();
    }
  }

  // Tells the room who is here in the game, so connections follow the table
  // (players who joined, and players who left).
  syncPeers(ids) {
    const next = new Set();
    (ids || []).forEach((id) => {
      if (id && id !== this.id) next.add(id);
    });
    let changed = next.size !== this.peerIds.size;
    if (!changed) {
      for (const id of next) {
        if (!this.peerIds.has(id)) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    this.peerIds = next;
    this.prunePeers();
    if (this.room && !this.muted && !this.active) this.requestListen();
    this.onChange();
  }

  prunePeers() {
    for (const id of Array.from(this.liveIds)) {
      if (!this.peerIds.has(id)) {
        this.liveIds.delete(id);
        this.replied.delete(id);
      }
    }
    for (const id of Array.from(this.replied)) {
      if (!this.peerIds.has(id)) this.replied.delete(id);
    }
    for (const id of Array.from(this.peers.keys())) {
      if (!this.peerIds.has(id)) this.dropPeer(id);
    }
  }

  // A listener asks the speakers to send their voice.
  requestListen() {
    if (!this.room || this.active || this.muted) return;
    if (this.peerIds.size === 0) return;
    this.room.sendRtc({ kind: 'voice', want: true });
  }

  async start() {
    if (this.active || this.busy || !this.room) return this.active;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof RTCPeerConnection === 'undefined'
    ) {
      return false;
    }
    this.busy = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
    } catch (err) {
      this.busy = false;
      return false;
    }
    if (!this.room) {
      this.busy = false;
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (err) {
          /* ignore */
        }
      });
      return false;
    }
    // Connections made while listening had no microphone track; rebuild them
    // with the microphone and tell the others to do the same.
    this.closeAllPeers();
    this.replied.clear();
    this.localStream = stream;
    this.active = true;
    this.busy = false;
    this.room.sendRtc({ kind: 'voice', on: true, fresh: true, reset: true });
    Array.from(this.liveIds).forEach((id) => {
      if (!this.peerIds.has(id)) return;
      if (this.id < id) this.offerIfNeeded(id);
      else this.ensureConnection(id);
    });
    this.onChange();
    return true;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    if (this.room) this.room.sendRtc({ kind: 'voice', on: false });
    this.replied.clear();
    this.closeAllPeers();
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (err) {
          /* ignore */
        }
      });
      this.localStream = null;
    }
    this.onChange();
    // Still able to hear the others if the speakers are on.
    if (this.room && !this.muted) this.requestListen();
  }

  destroy() {
    if (this.resyncTimer) {
      clearInterval(this.resyncTimer);
      this.resyncTimer = null;
    }
    if (this.active) this.stop();
    else this.closeAllPeers();
    this.room = null;
  }

  // Heals what a dropped signal left behind: listeners keep asking, speakers
  // rebuild connections that died.
  resync() {
    if (!this.room) return;
    if (!this.muted && !this.active) {
      this.requestListen();
      return;
    }
    if (!this.active) return;
    Array.from(this.liveIds).forEach((id) => {
      if (!this.peerIds.has(id)) return;
      const entry = this.peers.get(id);
      const state = entry ? entry.pc.connectionState : '';
      if (entry && state !== 'failed' && state !== 'closed') return;
      if (entry) this.dropPeer(id);
      if (this.id < id) this.offerIfNeeded(id);
    });
  }

  closeAllPeers() {
    this.peers.forEach((peer) => {
      try {
        peer.pc.close();
      } catch (err) {
        /* ignore */
      }
      this.removeAudio(peer);
    });
    this.peers.clear();
  }

  removeAudio(peer) {
    if (!peer.audio) return;
    try {
      peer.audio.pause();
      peer.audio.srcObject = null;
      if (peer.audio.parentNode) peer.audio.parentNode.removeChild(peer.audio);
    } catch (err) {
      /* ignore */
    }
    peer.audio = null;
  }

  playPeer(peer) {
    if (!peer || !peer.audio) return;
    if (this.muted) {
      peer.audio.muted = true;
      return;
    }
    peer.audio.muted = false;
    try {
      const playing = peer.audio.play();
      if (playing && playing.catch) playing.catch(() => this.armResume());
    } catch (err) {
      this.armResume();
    }
  }

  // Mobile browsers only let audio start after a touch; the next tap anywhere
  // on the table starts the sound that was held back.
  armResume() {
    if (this.resumeHooked || typeof document === 'undefined') return;
    this.resumeHooked = true;
    const retry = () => {
      if (!this.resumeHooked) return;
      this.resumeHooked = false;
      this.peers.forEach((peer) => {
        if (!peer.audio || this.muted) return;
        try {
          const playing = peer.audio.play();
          if (playing && playing.catch) playing.catch(() => {});
        } catch (err) {
          /* ignore */
        }
      });
    };
    try {
      document.addEventListener('pointerdown', retry, { once: true, capture: true });
      document.addEventListener('touchend', retry, { once: true, capture: true });
    } catch (err) {
      /* ignore */
    }
  }

  ensureConnection(peerId) {
    if (peerId === this.id || !this.canListen() || !this.room) return null;
    const existing = this.peers.get(peerId);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const entry = { pc, audio: null, pending: [], remoteSet: false };
    this.peers.set(peerId, entry);
    pc.onicecandidate = (event) => {
      if (event.candidate && this.room) {
        const c = event.candidate;
        this.room.sendRtc({
          kind: 'ice',
          to: peerId,
          candidate: { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex }
        });
      }
    };
    pc.ontrack = (event) => {
      const stream = event.streams && event.streams[0] ? event.streams[0] : null;
      if (!entry.audio) {
        const audio = new Audio();
        audio.autoplay = true;
        audio.setAttribute('playsinline', '');
        audio.muted = this.muted;
        audio.style.display = 'none';
        document.body.appendChild(audio);
        entry.audio = audio;
      }
      if (stream) entry.audio.srcObject = stream;
      this.playPeer(entry);
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'failed' || state === 'closed') this.dropPeer(peerId);
    };
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));
    }
    return entry;
  }

  offerIfNeeded(peerId) {
    const entry = this.peers.get(peerId);
    if (entry) {
      const state = entry.pc.connectionState;
      if (state !== 'failed' && state !== 'closed' && state !== 'disconnected') return;
      this.dropPeer(peerId);
    }
    this.makeOffer(peerId);
  }

  dropPeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    try {
      peer.pc.close();
    } catch (err) {
      /* ignore */
    }
    this.removeAudio(peer);
    this.onChange();
  }

  async makeOffer(peerId) {
    const entry = this.ensureConnection(peerId);
    if (!entry || !this.room) return;
    try {
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      this.room.sendRtc({ kind: 'offer', to: peerId, sdp: { type: offer.type, sdp: offer.sdp } });
    } catch (err) {
      this.dropPeer(peerId);
    }
  }

  async handleOffer(from, sdp) {
    let entry = this.peers.get(from);
    if (!entry) entry = this.ensureConnection(from);
    if (!entry || !this.room) return;
    try {
      await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      entry.remoteSet = true;
      this.flushCandidates(entry);
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      this.room.sendRtc({ kind: 'answer', to: from, sdp: { type: answer.type, sdp: answer.sdp } });
    } catch (err) {
      this.dropPeer(from);
    }
  }

  flushCandidates(entry) {
    const waiting = entry.pending.splice(0);
    waiting.forEach((candidate) => {
      entry.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    });
  }

  onSignal(from, msg) {
    if (!msg || !this.room || from === this.id) return;
    if (msg.to && msg.to !== this.id) return;

    if (msg.kind === 'voice') {
      if (msg.want) {
        // A listener is asking for the speakers: answer and connect to them.
        if (this.active) {
          this.room.sendRtc({ kind: 'voice', on: true, to: from });
          this.offerIfNeeded(from);
        }
        return;
      }
      if (msg.on) {
        // The sender rebuilt its microphone connection: start this side fresh too.
        if (msg.reset) this.dropPeer(from);
        const isNew = !this.liveIds.has(from);
        this.liveIds.add(from);
        if (!this.active) {
          if (isNew) this.onChange();
          // Listening only: ask this speaker to connect to us.
          if (!this.muted && !msg.to) this.room.sendRtc({ kind: 'voice', want: true, to: from });
          return;
        }
        if (isNew) this.onChange();
        if (!msg.to && !this.replied.has(from)) {
          this.replied.add(from);
          this.room.sendRtc({ kind: 'voice', on: true, fresh: false, to: from });
        }
        // Between two speakers the one with the lower id makes the offer.
        if (this.id < from) this.offerIfNeeded(from);
        return;
      }
      const had = this.liveIds.delete(from);
      this.replied.delete(from);
      this.dropPeer(from);
      if (had) this.onChange();
      return;
    }

    if (!this.canListen()) return;
    if (msg.kind === 'offer' && msg.sdp) {
      this.handleOffer(from, msg.sdp);
      return;
    }
    if (msg.kind === 'answer' && msg.sdp) {
      const entry = this.peers.get(from);
      if (entry && !entry.remoteSet) {
        entry.pc
          .setRemoteDescription(new RTCSessionDescription(msg.sdp))
          .then(() => {
            entry.remoteSet = true;
            this.flushCandidates(entry);
          })
          .catch(() => this.dropPeer(from));
      }
      return;
    }
    if (msg.kind === 'ice' && msg.candidate) {
      const entry = this.peers.get(from);
      if (!entry) return;
      if (entry.remoteSet) {
        entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
      } else {
        entry.pending.push(msg.candidate);
      }
    }
  }
}
