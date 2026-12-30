import { assistantInitials, assistantLogos, type AssistantLogoId } from '../../utils/assistantIdentity'

export function AssistantGlyph({ name, icon, size = 23 }: { name: string; icon?: AssistantLogoId | string; size?: number }) {
  const Logo = assistantLogos.find(choice => choice.id === icon)?.Icon
  return Logo ? <Logo size={size} strokeWidth={1.8} aria-hidden/> : <span aria-hidden>{assistantInitials(name)}</span>
}
