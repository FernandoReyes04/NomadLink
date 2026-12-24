export interface SharedFolder {
  name: string
  path: string
}

export interface PublicConfig {
  configured: boolean
  role: 'server' | 'client'
  deviceName: string
  port: number
  username: string
  sharedDir: string
  sharedFolders: SharedFolder[]
  remoteUrl: string
  remoteUser: string
  hasRemotePass: boolean
  driveLetter: string
  syncEnabled: boolean
  syncIntervalSec: number
  alertBatteryPct: number
  alertDiskPct: number
  hybridPowerSet: boolean
  autoStartSet: boolean
}

export interface PeerInfo {
  hostName: string
  dnsName: string
  ip: string
  online: boolean
  os: string
}

export interface TailscaleStatus {
  installed: boolean
  running: boolean
  backendState: string
  selfIp: string
  hostName: string
  dnsName: string
  peers: PeerInfo[]
  error?: string
}

export interface BatteryStats {
  hasBattery: boolean
  percent: number
  acPlugged: boolean
  charging: boolean
}

export interface Metrics {
  timestamp: number
  cpuPercent: number
  memUsedGb: number
  memTotalGb: number
  memPercent: number
  diskPath: string
  diskUsedGb: number
  diskFreeGb: number
  diskTotalGb: number
  diskPercent: number
  netUpKbs: number
  netDownKbs: number
  uptimeSec: number
  battery: BatteryStats
}

export interface Alert {
  id: string
  level: 'info' | 'warning' | 'critical'
  title: string
  message: string
  timestamp: number
}

export interface SyncStatus {
  enabled: boolean
  role: string
  connected: boolean
  state: 'idle' | 'syncing' | 'offline' | 'error'
  lastSyncAt: number
  filesSynced: number
  totalFiles: number
  lastMessage: string
  remoteUrl: string
  remoteMetrics?: Metrics
  remoteAlerts?: Alert[]
}

export interface FileEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  modTime: number
  ext: string
  editable: boolean
  previewable: boolean
}
