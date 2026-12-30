import { queryA2S } from '../protocols/a2s'
import { serverAddress, type GameAdapter } from './types'

/**
 * ARK: Survival Evolved (Steam AppID 346110) adapter.
 * Live status: Steam A2S on the query port (default 27015, separate from the game port 7777).
 * Connect: steam://run with +connect <game port>. Deliberately not steam://connect, which is
 * broken for ARK on current Steam clients ("app id specified by server is invalid").
 */
export const arkAdapter: GameAdapter = {
  gameId: 'ark',
  queryStatus(host, queryPort, options) {
    return queryA2S(host, queryPort, options)
  },
  buildConnectPlan({ server }) {
    const address = serverAddress(server)
    const uri = `steam://run/346110//+connect%20${address}`
    return {
      method: 'Steam-Direktverbindung (ARK)',
      message: `Steam startet ARK und verbindet mit ${address}. Steam muss installiert und angemeldet sein.`,
      actions: [{ type: 'open-uri', uri }],
      manualHint: `Im Hauptmenü Tab drücken und „open ${address}“ eingeben (Game-Port).`
    }
  }
}
