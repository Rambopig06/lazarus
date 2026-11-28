import { describe, it, expect } from 'vitest'
import JSZip from 'jszip'
import { kitZip } from '../../components/KitPanel.tsx'
import type { ResurrectionKit } from '../types.ts'

const kit: ResurrectionKit = {
  dockerfile: 'FROM python:3.8-slim\n',
  requirementsIn: 'requests==2.22.0\n',
  lockfile: 'requests==2.22.0\n',
  resurrectionMd: '# Resurrection Kit\n',
  uvOneLiner: 'uv pip install ...',
  dockerfileStrategy: 'two-stage',
}

describe('DownloadZipButton bundle', () => {
  it('contains the four kit files with their contents', async () => {
    const bytes = await kitZip(kit).generateAsync({ type: 'uint8array' })
    const zip = await JSZip.loadAsync(bytes)
    expect(Object.keys(zip.files).sort()).toEqual(
      ['Dockerfile', 'RESURRECTION.md', 'requirements.in', 'requirements.lock.txt'].sort(),
    )
    expect(await zip.file('Dockerfile')!.async('string')).toBe(kit.dockerfile)
    expect(await zip.file('requirements.lock.txt')!.async('string')).toBe(kit.lockfile)
  })
})
