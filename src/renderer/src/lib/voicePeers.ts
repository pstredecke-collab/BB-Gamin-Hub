import { VOICE_ICE_SERVERS } from '@shared/voice'
import type { VoiceSignal, VoiceSignalData } from '@shared/types'

/**
 * WebRTC mesh for voice chat rooms. Every participant keeps one RTCPeerConnection per
 * other participant. The member who joins a room sends the offers to everyone already
 * inside; existing members answer. Audio flows directly between participants; only
 * offers, answers and ICE candidates go through the community service.
 */
export class VoicePeerManager {
  private readonly peers = new Map<number, RTCPeerConnection>()
  private readonly pendingCandidates = new Map<number, RTCIceCandidateInit[]>()
  private localStream: MediaStream | null = null
  private audioHost: HTMLElement | null = null

  constructor(private readonly send: (toUserId: number, data: VoiceSignalData) => void) {}

  setAudioHost(element: HTMLElement | null): void {
    this.audioHost = element
  }

  setLocalStream(stream: MediaStream | null): void {
    this.localStream = stream
  }

  private audioElement(peerId: number): HTMLAudioElement | null {
    if (!this.audioHost) return null
    const selector = `audio[data-voice-peer="${peerId}"]`
    let element = this.audioHost.querySelector<HTMLAudioElement>(selector)
    if (!element) {
      element = document.createElement('audio')
      element.autoplay = true
      element.setAttribute('playsinline', 'true')
      element.dataset.voicePeer = String(peerId)
      this.audioHost.appendChild(element)
    }
    return element
  }

  private createPeer(peerId: number): RTCPeerConnection {
    this.removePeer(peerId)
    const pc = new RTCPeerConnection({
      iceServers: VOICE_ICE_SERVERS.map((server) => ({ urls: [...server.urls] }))
    })
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.send(peerId, { type: 'candidate', candidate: event.candidate.toJSON() })
      }
    }
    pc.ontrack = (event) => {
      const element = this.audioElement(peerId)
      if (!element) return
      const stream = event.streams[0] ?? new MediaStream([event.track])
      element.srcObject = stream
      void element.play().catch(() => undefined)
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.removePeer(peerId)
    }
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream)
      }
    }
    this.peers.set(peerId, pc)
    return pc
  }

  removePeer(peerId: number): void {
    const pc = this.peers.get(peerId)
    if (pc) {
      pc.onicecandidate = null
      pc.ontrack = null
      pc.onconnectionstatechange = null
      try {
        pc.close()
      } catch {
        // ignore
      }
      this.peers.delete(peerId)
    }
    this.pendingCandidates.delete(peerId)
    this.audioHost?.querySelector(`audio[data-voice-peer="${peerId}"]`)?.remove()
  }

  /** Closes connections to members that are no longer in the room. */
  syncPeers(peerIds: number[]): void {
    const allowed = new Set(peerIds)
    for (const peerId of [...this.peers.keys()]) {
      if (!allowed.has(peerId)) this.removePeer(peerId)
    }
  }

  dispose(): void {
    for (const peerId of [...this.peers.keys()]) this.removePeer(peerId)
    this.pendingCandidates.clear()
    if (this.audioHost) this.audioHost.innerHTML = ''
    this.localStream = null
  }

  /** New joiner: creates an offer for an existing participant. */
  async makeOffer(peerId: number): Promise<void> {
    const pc = this.createPeer(peerId)
    if (!this.localStream) pc.addTransceiver('audio', { direction: 'recvonly' })
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    const sdp = pc.localDescription?.sdp ?? offer.sdp
    if (sdp) this.send(peerId, { type: 'offer', sdp })
  }

  private async flushCandidates(peerId: number, pc: RTCPeerConnection): Promise<void> {
    const queued = this.pendingCandidates.get(peerId)
    if (!queued || queued.length === 0) return
    this.pendingCandidates.delete(peerId)
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate).catch(() => undefined)
    }
  }

  async handleSignal(signal: VoiceSignal): Promise<void> {
    const from = signal.fromUserId
    const data = signal.data
    if (!Number.isFinite(from)) return
    try {
      if (data.type === 'offer' && data.sdp) {
        const pc = this.createPeer(from)
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp })
        await this.flushCandidates(from, pc)
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        const sdp = pc.localDescription?.sdp ?? answer.sdp
        if (sdp) this.send(from, { type: 'answer', sdp })
        return
      }
      if (data.type === 'answer' && data.sdp) {
        const pc = this.peers.get(from)
        if (!pc || pc.signalingState !== 'have-local-offer') return
        await pc.setRemoteDescription({ type: 'answer', sdp: data.sdp })
        await this.flushCandidates(from, pc)
        return
      }
      if (data.type === 'candidate') {
        const raw = data.candidate
        if (!raw || typeof raw !== 'object') return
        const candidate = raw as RTCIceCandidateInit
        const pc = this.peers.get(from)
        if (!pc || !pc.remoteDescription) {
          const queued = this.pendingCandidates.get(from) ?? []
          queued.push(candidate)
          this.pendingCandidates.set(from, queued)
          return
        }
        await pc.addIceCandidate(candidate).catch(() => undefined)
        return
      }
      if (data.type === 'bye') this.removePeer(from)
    } catch {
      // Peer connections are best effort; a failed signal must never break the room.
    }
  }
}
