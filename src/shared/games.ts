import type { GameId } from './types'

export interface GameMeta {
  id: GameId
  name: string
  shortName: string
  tagline: string
  description: string
  defaultPort: number
  defaultQueryPort: number
  queryProtocol: string
  connectMechanism: string
  statusNote: string
  connectNote: string
  launchPathHint: string
  accent: string
}

/**
 * Static, non-editable metadata for the five supported games.
 * Everything a community admin can change lives in the `games` table.
 */
export const GAME_META: Record<GameId, GameMeta> = {
  minecraft: {
    id: 'minecraft',
    name: 'Minecraft',
    shortName: 'JAVA EDITION',
    tagline: 'Block für Block. Gemeinsam.',
    description:
      'Baue, kämpfe und entdecke mit der Beerenbande. Der Status wird direkt über das Java-Server-List-Ping-Protokoll abgefragt.',
    defaultPort: 25565,
    defaultQueryPort: 25565,
    queryProtocol: 'Java Server List Ping (TCP)',
    connectMechanism: 'Adresse kopieren + Minecraft-Launcher oder Quick Play',
    statusNote:
      'Der Status wird per Java Server List Ping abgefragt. Der Abfrage-Port entspricht dem Server-Port (Standard 25565).',
    connectNote:
      'Die Serveradresse wird in die Zwischenablage kopiert und der Minecraft-Launcher geöffnet. Ist unter „Startprogramm“ ein javaw.exe-Pfad hinterlegt, startet der Launcher das Spiel direkt mit Quick Play (Java 1.20+).',
    launchPathHint: 'Optional: vollständiger Pfad zu javaw.exe (Java 1.20+) für direkten Quick-PLAY-Beitritt.',
    accent: '#5fd67a'
  },
  dayz: {
    id: 'dayz',
    name: 'DayZ',
    shortName: 'SURVIVAL',
    tagline: 'Jeder Schuss zählt. Jede Begegnung auch.',
    description:
      'Überlebe in einer erbarmungslosen Welt. Der Live-Status wird über das Steam-A2S-Protokoll am Query-Port abgefragt.',
    defaultPort: 2302,
    defaultQueryPort: 27016,
    queryProtocol: 'Steam A2S_INFO (UDP)',
    connectMechanism: 'Steam startet DayZ mit Direktverbindungs-Parametern',
    statusNote:
      'A2S_INFO wird am Steam-Query-Port abgefragt (bei Standard-Servern oft 27016, bei gehosteten Servern häufig Game-Port + 4). Der Verbindungs-Port bleibt der Game-Port.',
    connectNote:
      'Steam wird über steam://run/221100 mit -connect=<IP> -port=<Game-Port> aufgerufen. Steam muss installiert und angemeldet sein. Falls nichts passiert: Adresse im DayZ-Launcher unter „Direct Connect“ eingeben.',
    launchPathHint: '',
    accent: '#e0604a'
  },
  rust: {
    id: 'rust',
    name: 'Rust',
    shortName: 'SURVIVAL',
    tagline: 'Aus Nichts. Für alles.',
    description:
      'Sammle, baue und verteidige deine Basis. Der Live-Status kommt direkt vom Rust-Server über Steam A2S.',
    defaultPort: 28015,
    defaultQueryPort: 28017,
    queryProtocol: 'Steam A2S_INFO (UDP)',
    connectMechanism: 'Steam startet Rust mit +connect-Adresse',
    statusNote:
      'Der Query-Port ist standardmäßig der höhere von Game- und RCON-Port plus 1 (Standard: 28017). Der Verbindungs-Port ist der Game-Port (Standard 28015).',
    connectNote:
      'Steam wird über steam://run/252490//+connect <IP>:<Game-Port> aufgerufen. Ist Rust bereits gestartet, verbinde alternativ über die F1-Konsole: client.connect <IP>:<Port>.',
    launchPathHint: '',
    accent: '#e39a4c'
  },
  ark: {
    id: 'ark',
    name: 'ARK',
    shortName: 'SURVIVAL EVOLVED',
    tagline: 'Zähme das Unmögliche.',
    description:
      'Überlebe zwischen Dinosauriern und uralten Geheimnissen. Der Live-Status wird über Steam A2S am Query-Port abgefragt.',
    defaultPort: 7777,
    defaultQueryPort: 27015,
    queryProtocol: 'Steam A2S_INFO (UDP)',
    connectMechanism: 'Steam startet ARK mit +connect-Adresse',
    statusNote:
      'ARK nutzt getrennte Ports: Game-Port (Standard 7777) und Steam-Query-Port (Standard 27015). Für die Statusabfrage wird der Query-Port verwendet.',
    connectNote:
      'Steam wird über steam://run/346110//+connect <IP>:<Game-Port> aufgerufen. Wegen eines bekannten Steam-Fehlers wird bewusst nicht steam://connect verwendet. Läuft ARK bereits, hilft die Konsole (Tab): open <IP>:<Game-Port>.',
    launchPathHint: '',
    accent: '#9d7bf5'
  },
  fivem: {
    id: 'fivem',
    name: 'FiveM',
    shortName: 'GTA V ROLEPLAY',
    tagline: 'Deine Stadt. Deine Geschichte.',
    description:
      'Rolle spielen, Rennen fahren, gemeinsam lachen. Der Live-Status wird über die FiveM-HTTP-Endpunkte info.json und dynamic.json abgefragt.',
    defaultPort: 30120,
    defaultQueryPort: 30120,
    queryProtocol: 'FiveM HTTP info.json + dynamic.json',
    connectMechanism: 'fivem://connect/<IP>:<Port>',
    statusNote:
      'FiveM beantwortet info.json und dynamic.json auf dem Server-Port (Standard 30120). Spielernamen werden, wenn öffentlich verfügbar, über players.json geladen.',
    connectNote:
      'Der Link fivem://connect/<IP>:<Port> öffnet FiveM und verbindet direkt. FiveM muss installiert sein.',
    launchPathHint: '',
    accent: '#f0a33e'
  }
}

export const GAME_ORDER: readonly GameId[] = ['minecraft', 'dayz', 'rust', 'ark', 'fivem']
