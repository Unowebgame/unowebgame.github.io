// Live voice chat between room players over WebRTC audio. The room's MQTT
// channel carries only the small signalling messages (offers, answers, ICE
// candidates); the voices themselves travel directly between players. The
// microphone is captured only while Talk is switched on.

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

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
    if (room && room.onRtc) room.onRtc((from, payload) => this.onSignal(from, payload));
  }

  hasPeer(id) {
    return this.liveIds.has(id);
  }

  setMuted(muted) {
    this.muted = !!muted;
    this.peers.forEach((peer) => {
      if (peer.audio) peer.audio.muted = this.muted;
    });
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
    this.localStream = stream;
    this.active = true;
    this.busy = false;
    this.room.sendRtc({ kind: 'voice', on: true, fresh: true });
    Array.from(this.liveIds).forEach((id) => this.ensureConnection(id));
    this.onChange();
    return true;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    if (this.room) this.room.sendRtc({ kind: 'voice', on: false });
    this.liveIds.clear();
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
  }

  destroy() {
    if (this.active) this.stop();
    else this.closeAllPeers();
    this.room = null;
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

  ensureConnection(peerId) {
    if (peerId === this.id || !this.active || !this.room) return null;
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
      const playing = entry.audio.play();
      if (playing && playing.catch) playing.catch(() => {});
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
      if (msg.on) {
        const isNew = !this.liveIds.has(from);
        this.liveIds.add(from);
        if (!this.active) {
          if (isNew) this.onChange();
          return;
        }
        if (isNew) this.onChange();
        if (!this.replied.has(from)) {
          this.replied.add(from);
          this.room.sendRtc({ kind: 'voice', on: true, fresh: false, to: from });
        }
        if (this.id < from) this.makeOffer(from);
      } else {
        const had = this.liveIds.delete(from);
        this.replied.delete(from);
        this.dropPeer(from);
        if (had) this.onChange();
      }
      return;
    }

    if (!this.active) return;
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
