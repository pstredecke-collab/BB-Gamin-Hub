import { queryFiveMStatus } from '../protocols/fivem'
import { serverAddress, type GameAdapter } from './types'

/**
 * FiveM adapter.
 * Live status: HTTP info.json + dynamic.json (+ players.json). Connect: fivem://connect/<address>.
 */
export const fivemAdapter: GameAdapter = {
  gameId: 'fivem',
  queryStatus(host, queryPort, options) {
    return queryFiveMStatus(host, queryPort, options)
  },
  buildConnectPlan({ server }) {
    const address = serverAddress(server)
    const uri = `fivem://connect/${address}`
    return {
      method: 'FiveM-Protokoll',
      message: `FiveM wird geöffnet und verbindet mit ${address}. FiveM muss installiert sein.`,
      actions: [{ type: 'open-uri', uri }],
      manualHint: `Im Spiel F8 drücken und „connect ${address}“ eingeben.`
    }
  }
}
