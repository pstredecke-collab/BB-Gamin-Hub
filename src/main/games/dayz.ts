import { queryA2S } from '../protocols/a2s'
import { serverAddress, type GameAdapter } from './types'

/**
 * DayZ (Steam AppID 221100) adapter.
 * Live status: Steam A2S on the query port. Connect: Steam launch with -connect/-port.
 */
export const dayzAdapter: GameAdapter = {
  gameId: 'dayz',
  queryStatus(host, queryPort, options) {
    return queryA2S(host, queryPort, options)
  },
  buildConnectPlan({ server }) {
    const address = serverAddress(server)
    const host = server.host.includes(':') ? `[${server.host}]` : server.host
    const uri = `steam://run/221100//-connect=${host}%20-port=${server.port}`
    return {
      method: 'Steam-Direktverbindung (DayZ)',
      message: `Steam startet DayZ und verbindet mit ${address}. Steam muss installiert und angemeldet sein.`,
      actions: [{ type: 'open-uri', uri }],
      manualHint: `DayZ-Launcher → Servers → Direct Connect → ${address} (Game-Port) eingeben.`
    }
  }
}
