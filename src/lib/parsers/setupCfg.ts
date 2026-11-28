import type { ParsedRequirement } from '../types.ts'
import { parseRequirements } from './requirements.ts'

/**
 * Parse setup.cfg: extract install_requires from [options] section.
 */
export function parseSetupCfg(text: string, source = 'setup.cfg'): ParsedRequirement[] {
  const lines = text.split('\n')
  let inOptions = false
  let inInstallRequires = false
  const requireLines: string[] = []

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0]! // strip inline comments

    // Section header detection
    const sectionMatch = /^\[([^\]]+)\]/.exec(line.trim())
    if (sectionMatch) {
      inOptions = sectionMatch[1]!.trim() === 'options'
      inInstallRequires = false
      continue
    }

    if (!inOptions) continue

    // Key detection
    const keyMatch = /^(\w+)\s*=\s*(.*)/.exec(line)
    if (keyMatch) {
      inInstallRequires = keyMatch[1]!.trim() === 'install_requires'
      if (inInstallRequires) {
        const val = keyMatch[2]!.trim()
        if (val) requireLines.push(val)
      }
      continue
    }

    // Continuation line (leading whitespace)
    if (inInstallRequires && /^\s+\S/.test(line)) {
      requireLines.push(line.trim())
    }
  }

  return requireLines.flatMap((l) => parseRequirements(l, source))
}
