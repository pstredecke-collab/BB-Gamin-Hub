export const VOICE_ROOM_NAME_MIN = 2
export const VOICE_ROOM_NAME_MAX = 40
export const VOICE_ROOM_PASSWORD_MIN = 4
export const VOICE_ROOM_PASSWORD_MAX = 64
export const VOICE_ROOM_MAX_PARTICIPANTS = 8
/** Maximum serialized size of a WebRTC signaling payload (SDP offer/answer or ICE candidate). */
export const VOICE_SIGNAL_MAX_BYTES = 64_000

/**
 * Public STUN servers used for WebRTC peer connections between voice chat participants.
 * Audio flows directly between participants (mesh); the community service only relays signaling.
 */
export const VOICE_ICE_SERVERS: ReadonlyArray<{ urls: string[] }> = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
]
