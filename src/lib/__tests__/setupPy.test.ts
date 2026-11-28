import { describe, it, expect } from 'vitest'
import { parseSetupPy, parseSetupPyFull } from '../parsers/setupPy.ts'
import { parseSelfReference } from '../parsers/requirements.ts'
import { mergeRequirements } from '../relicCollector.ts'

// --- parseSelfReference ---

describe('parseSelfReference', () => {
  it('recognises -e .', () => {
    expect(parseSelfReference('-e .')).toEqual({ extras: [] })
  })

  it('recognises -e .[pg]', () => {
    expect(parseSelfReference('-e .[pg]')).toEqual({ extras: ['pg'] })
  })

  it('recognises -e .[pg,pandas]', () => {
    expect(parseSelfReference('-e .[pg,pandas]')).toEqual({ extras: ['pg', 'pandas'] })
  })

  it('recognises .[pg]', () => {
    expect(parseSelfReference('.[pg]')).toEqual({ extras: ['pg'] })
  })

  it('returns null for a normal package line', () => {
    expect(parseSelfReference('requests>=2.0')).toBeNull()
  })

  it('returns null for -e git+... lines', () => {
    expect(parseSelfReference('-e git+https://github.com/owner/repo#egg=pkg')).toBeNull()
  })
})

// --- parseSetupPyFull: variable-reference install_requires ---

describe('parseSetupPyFull — variable reference install_requires', () => {
  it('resolves install_requires = requires where requires is a module-level list', () => {
    const text = `
requires = [
    "SQLAlchemy>=2.0",
    "tablib>=0.11.4",
    "openpyxl>2.6.0",
    "docopt",
]

setup(
    name="records",
    install_requires=requires,
)
`
    const { installRequires } = parseSetupPyFull(text)
    const names = installRequires.map((r) => r.name)
    expect(names).toContain('SQLAlchemy')
    expect(names).toContain('tablib')
    expect(names).toContain('openpyxl')
    expect(names).toContain('docopt')
    expect(installRequires.find((r) => r.name === 'SQLAlchemy')?.specifier).toBe('>=2.0')
  })

  it('handles inline list in install_requires', () => {
    const text = `
setup(
    name="myapp",
    install_requires=["requests>=2.0", "flask"],
)
`
    const { installRequires } = parseSetupPyFull(text)
    expect(installRequires.map((r) => r.name)).toContain('requests')
    expect(installRequires.map((r) => r.name)).toContain('flask')
  })
})

// --- parseSetupPyFull: extras_require ---

describe('parseSetupPyFull — extras_require', () => {
  it('extracts extras from inline dict', () => {
    const text = `
setup(
    name="records",
    install_requires=["SQLAlchemy>=2.0"],
    extras_require={
        "pg": ["psycopg2-binary"],
        "pandas": ["tablib[pandas]"],
    },
)
`
    const { extrasRequire } = parseSetupPyFull(text)
    expect(extrasRequire['pg']?.map((r) => r.name)).toContain('psycopg2-binary')
    expect(extrasRequire['pandas']?.map((r) => r.name)).toContain('tablib')
  })

  it('handles variable reference in extras_require', () => {
    const text = `
extras = {
    "pg": ["psycopg2-binary"],
}

setup(
    name="records",
    install_requires=["SQLAlchemy>=2.0"],
    extras_require=extras,
)
`
    const { extrasRequire } = parseSetupPyFull(text)
    expect(extrasRequire['pg']?.map((r) => r.name)).toContain('psycopg2-binary')
  })
})

// --- Full records-style setup.py ---

describe('parseSetupPyFull — records-style setup.py', () => {
  const recordsSetupPy = `
#!/usr/bin/env python
import io, os, sys
from setuptools import setup

requires = [
    "SQLAlchemy>=2.0",
    "tablib>=0.11.4",
    "openpyxl>2.6.0",
    "docopt",
]

setup(
    name="records",
    version="0.6.0",
    install_requires=requires,
    extras_require={
        "pandas": ["tablib[pandas]"],
        "pg": ["psycopg2-binary"],
        "redshift": ["sqlalchemy-redshift", "psycopg2"],
    },
)
`

  it('extracts install_requires', () => {
    const { installRequires } = parseSetupPyFull(recordsSetupPy)
    const names = installRequires.map((r) => r.name)
    expect(names).toEqual(expect.arrayContaining(['SQLAlchemy', 'tablib', 'openpyxl', 'docopt']))
  })

  it('extracts pg extras', () => {
    const { extrasRequire } = parseSetupPyFull(recordsSetupPy)
    expect(extrasRequire['pg']?.map((r) => r.name)).toContain('psycopg2-binary')
  })

  it('extracts redshift extras with multiple packages', () => {
    const { extrasRequire } = parseSetupPyFull(recordsSetupPy)
    const names = extrasRequire['redshift']?.map((r) => r.name) ?? []
    expect(names).toContain('sqlalchemy-redshift')
    expect(names).toContain('psycopg2')
  })
})

// --- self-reference integration via mergeRequirements ---

describe('self-reference extras merging', () => {
  it('merges install_requires with selected extras', () => {
    const installRequires = [
      { name: 'SQLAlchemy', specifier: '>=2.0', source: 'setup.py' },
      { name: 'docopt', specifier: null, source: 'setup.py' },
    ]
    const pgExtras = [
      { name: 'psycopg2-binary', specifier: null, source: 'setup.py' },
    ]
    const merged = mergeRequirements([installRequires, pgExtras])
    const names = merged.map((r) => r.name)
    expect(names).toContain('SQLAlchemy')
    expect(names).toContain('docopt')
    expect(names).toContain('psycopg2-binary')
  })
})

// --- backward-compatible parseSetupPy convenience wrapper ---

describe('parseSetupPy convenience wrapper', () => {
  it('still returns install_requires only', () => {
    const text = `
requires = ["requests>=2.0", "flask"]
setup(install_requires=requires, extras_require={"dev": ["pytest"]})
`
    const result = parseSetupPy(text)
    expect(result.map((r) => r.name)).toContain('requests')
    expect(result.map((r) => r.name)).toContain('flask')
    expect(result.map((r) => r.name)).not.toContain('pytest')
  })
})
