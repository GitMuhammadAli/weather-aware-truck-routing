import { RISKS } from '../risk'
import type { Risk } from '../types'

/** Colour plus the written level, so risk never depends on colour alone. */
export function RiskBadge({ risk }: { risk: Risk }) {
  return (
    <span className="risk">
      <i style={{ background: RISKS[risk].color }} />
      {RISKS[risk].name}
    </span>
  )
}
