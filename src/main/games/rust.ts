import { queryA2S } from '../protocols/a2s'
import { serverAddress, type GameAdapter } from './types'

/**
 * Rust (Steam AppID 252490) adapter.
 * Live status: Steam A2S on the query port. Connect: steam://run with +connect <game address>.
 */
export const rustAdapter: GameAdapter = {
  gameId: 'rust',
  queryStatus(host, queryPort, options) {
    return queryA2S(host, queryPort, options)
  },
  buildConnectPlan({ server }) {
    const address = serverAddress(server)
    const uri = `steam://run/252490//+connect%20${address}`
    return {
      method: 'Steam-Direktverbindung (Rust)',
      message: `Steam startet Rust und verbindet mit ${address}. Steam muss installiert und angemeldet sein.`,
      actions: [{ type: 'open-uri', uri }],
      manualHint: `Im Spiel F1 drücken und „client.connect ${address}“ eingeben.`
    }
  }
}
