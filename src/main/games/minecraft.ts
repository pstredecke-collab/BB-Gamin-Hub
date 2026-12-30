import { queryMinecraftStatus } from '../protocols/minecraft'
import { serverAddress, type GameAdapter } from './types'

/**
 * Minecraft Java adapter.
 * Live status: Server List Ping. Connect: copy address + Quick Play (configured javaw.exe) or launcher.
 */
export const minecraftAdapter: GameAdapter = {
  gameId: 'minecraft',
  queryStatus(host, queryPort, options) {
    return queryMinecraftStatus(host, queryPort, options)
  },
  buildConnectPlan({ server, game }) {
    const address = serverAddress(server)
    const launchPath = game.launchPath?.trim()
    if (launchPath) {
      return {
        method: 'Minecraft Quick Play',
        message: `Minecraft wird über Quick Play gestartet. Die Serveradresse ${address} wurde kopiert.`,
        actions: [
          { type: 'clipboard', text: address },
          { type: 'spawn', executable: launchPath, args: ['--quickPlayMultiplayer', address] }
        ],
        manualHint: `Falls deine Minecraft-Version Quick Play nicht unterstützt: Mehrspieler → Server hinzufügen → ${address}.`
      }
    }
    return {
      method: 'Minecraft-Launcher',
      message: `Serveradresse ${address} kopiert. Der Minecraft-Launcher wurde geöffnet – füge die Adresse unter „Mehrspieler“ ein.`,
      actions: [
        { type: 'clipboard', text: address },
        { type: 'open-uri', uri: 'minecraft://' }
      ],
      manualHint: `Mehrspieler → Server hinzufügen → ${address}. Für direkten Beitritt kann ein Admin unter Admin → Spiele den Pfad zu javaw.exe (Java 1.20+) hinterlegen.`
    }
  }
}
