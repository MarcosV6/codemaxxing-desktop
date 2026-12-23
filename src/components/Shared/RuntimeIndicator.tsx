import { Activity, Cpu } from 'lucide-react'
import { useAppStore } from '../../store/appStore'

/** Display only actual run information, never infer GPU fit or connectivity
 * from a model name or a local-looking provider. */
export function RuntimeIndicator({compact=false}:{compact?:boolean}={}) {
  const session = useAppStore(s => s.activeSession)
  const running = useAppStore(s => s.isRunning)
  const stats = useAppStore(s => s.currentStats)
  const providers = useAppStore(s => s.providers)
  if (!session) return null
  const provider = session.provider === 'lmstudio' ? 'LM Studio' : session.provider === 'ollama' ? 'Ollama' :
    session.provider === 'custom' ? 'Custom endpoint' : providers.find(p => p.id === session.provider)?.name || session.provider
  const speed = stats?.tokensPerSecond
  const measured = typeof speed === 'number' && Number.isFinite(speed) && speed > 0
  if (compact) {
    if (!running && !measured) return null
    return <div className="runtime-indicator runtime-compact" aria-label="Model runtime status">
      {running && <span className="runtime-state"><span className="runtime-dot running"/>Working</span>}
      {measured && <span className="runtime-speed" title="Reported generation throughput"><Activity size={11}/>{speed >= 100 ? Math.round(speed) : speed.toFixed(1)} tok/s</span>}
    </div>
  }
  return (
    <div className="runtime-indicator" aria-label="Model runtime status">
      <span className="runtime-provider" title={'Selected provider: ' + provider}><Cpu size={12}/><strong>{provider}</strong></span>
      <span className="runtime-divider"/>
      <span className="runtime-state"><span className={`runtime-dot ${running ? 'running' : ''}`}/>{running ? 'Working' : 'Model selected'}</span>
      <span className="runtime-speed" title="Reported generation throughput. This does not confirm GPU residency or VRAM use.">
        <Activity size={12}/>{measured ? `${speed >= 100 ? Math.round(speed) : speed.toFixed(1)} tok/s measured` : 'Speed unmeasured'}
      </span>
    </div>
  )
}
