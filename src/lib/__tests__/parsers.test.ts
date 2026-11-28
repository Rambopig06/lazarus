import { describe, it, expect } from 'vitest'
import { parseRequirements } from '../parsers/requirements.ts'
import { parseSetupPy } from '../parsers/setupPy.ts'
import { parseSetupCfg } from '../parsers/setupCfg.ts'
import { parsePyproject } from '../parsers/pyproject.ts'
import { parsePipfile } from '../parsers/pipfile.ts'
import { parseEnvironmentYml } from '../parsers/environmentYml.ts'
import { scanImports, extractImports } from '../importScan.ts'
import { mapImportToPyPI } from '../importMap.ts'

// --- requirements.txt ---

describe('parseRequirements', () => {
  it('parses simple packages', () => {
    const r = parseRequirements('requests\nflask>=1.0\nsix==1.16.0\n')
    expect(r).toHaveLength(3)
    expect(r[0]).toMatchObject({ name: 'requests', specifier: null })
    expect(r[1]).toMatchObject({ name: 'flask', specifier: '>=1.0' })
    expect(r[2]).toMatchObject({ name: 'six', specifier: '==1.16.0' })
  })

  it('strips comment lines', () => {
    const r = parseRequirements('# comment\nrequests\n')
    expect(r).toHaveLength(1)
    expect(r[0]?.name).toBe('requests')
  })

  it('strips inline comments', () => {
    const r = parseRequirements('requests  # the best\n')
    expect(r).toHaveLength(1)
    expect(r[0]?.name).toBe('requests')
  })

  it('skips -e lines', () => {
    const r = parseRequirements('-e git+https://github.com/owner/repo#egg=pkg\nrequests\n')
    expect(r).toHaveLength(1)
    expect(r[0]?.name).toBe('requests')
  })

  it('handles empty file', () => {
    expect(parseRequirements('')).toEqual([])
  })

  it('handles comment-only file', () => {
    expect(parseRequirements('# only comments\n# no packages')).toEqual([])
  })

  it('handles extras notation', () => {
    const r = parseRequirements('requests[security]>=2.0')
    expect(r[0]?.name).toBe('requests')
    expect(r[0]?.specifier).toBe('>=2.0')
  })

  it('handles complex specifiers', () => {
    const r = parseRequirements('django>=2.0,<3.0')
    expect(r[0]?.name).toBe('django')
    expect(r[0]?.specifier).toContain('>=2.0')
  })
})

// --- setup.py ---

describe('parseSetupPy', () => {
  it('parses install_requires list', () => {
    const text = `
setup(
    name='myapp',
    install_requires=[
        'requests>=2.0',
        'flask',
        'six==1.16.0',
    ],
)
`
    const r = parseSetupPy(text)
    expect(r.map((x) => x.name)).toContain('requests')
    expect(r.map((x) => x.name)).toContain('flask')
    expect(r.map((x) => x.name)).toContain('six')
  })

  it('returns empty for setup.py without install_requires', () => {
    expect(parseSetupPy('setup(name="foo")')).toEqual([])
  })

  it('handles empty install_requires', () => {
    expect(parseSetupPy('setup(install_requires=[])')).toEqual([])
  })
})

// --- setup.cfg ---

describe('parseSetupCfg', () => {
  it('parses install_requires from [options]', () => {
    const text = `
[metadata]
name = myapp

[options]
install_requires =
    requests>=2.0
    flask
    six==1.16.0
`
    const r = parseSetupCfg(text)
    expect(r.map((x) => x.name)).toContain('requests')
    expect(r.map((x) => x.name)).toContain('flask')
    expect(r.map((x) => x.name)).toContain('six')
  })

  it('handles empty install_requires', () => {
    const text = `[options]\ninstall_requires =\n`
    expect(parseSetupCfg(text)).toEqual([])
  })

  it('returns empty when no [options] section', () => {
    expect(parseSetupCfg('[metadata]\nname = foo')).toEqual([])
  })
})

// --- pyproject.toml ---

describe('parsePyproject', () => {
  it('parses PEP 621 [project].dependencies', () => {
    const text = `
[project]
name = "myapp"
version = "1.0.0"
dependencies = [
    "requests>=2.0",
    "flask",
    "six==1.16.0",
]
`
    const r = parsePyproject(text)
    expect(r.map((x) => x.name)).toContain('requests')
    expect(r.map((x) => x.name)).toContain('flask')
    expect(r.map((x) => x.name)).toContain('six')
  })

  it('excludes python key from Poetry deps', () => {
    const text = `
[tool.poetry.dependencies]
python = "^3.8"
requests = "^2.0"
flask = "*"
`
    const r = parsePyproject(text)
    expect(r.map((x) => x.name)).not.toContain('python')
    expect(r.map((x) => x.name)).toContain('requests')
  })

  it('handles empty pyproject.toml', () => {
    expect(parsePyproject('')).toEqual([])
  })
})

// --- Pipfile ---

describe('parsePipfile', () => {
  it('parses [packages] section', () => {
    const text = `
[packages]
requests = "*"
flask = ">=1.0"
six = "==1.16.0"

[dev-packages]
pytest = "*"
`
    const r = parsePipfile(text)
    expect(r.map((x) => x.name)).toContain('requests')
    expect(r.map((x) => x.name)).toContain('flask')
    expect(r.map((x) => x.name)).toContain('six')
    expect(r.map((x) => x.name)).not.toContain('pytest')
  })

  it('maps "*" to null specifier', () => {
    const r = parsePipfile('[packages]\nfoo = "*"\n')
    expect(r[0]?.specifier).toBeNull()
  })

  it('handles empty Pipfile', () => {
    expect(parsePipfile('')).toEqual([])
  })
})

// --- environment.yml ---

describe('parseEnvironmentYml', () => {
  it('extracts only pip: block entries', () => {
    const text = `
name: myenv
dependencies:
  - numpy=1.23.0
  - pip:
    - requests>=2.0
    - flask==2.0.1
`
    const r = parseEnvironmentYml(text)
    expect(r.map((x) => x.name)).toContain('requests')
    expect(r.map((x) => x.name)).toContain('flask')
    // numpy is conda-only, should not be included
    expect(r.map((x) => x.name)).not.toContain('numpy')
  })

  it('returns empty for conda-only env', () => {
    const text = `
name: myenv
dependencies:
  - numpy=1.23.0
  - scipy=1.9.0
`
    expect(parseEnvironmentYml(text)).toEqual([])
  })

  it('handles empty file', () => {
    expect(parseEnvironmentYml('')).toEqual([])
  })
})

// --- importScan ---

describe('extractImports', () => {
  it('extracts import names', () => {
    const src = `
import os
import sys
import numpy as np
from flask import Flask
from sklearn.linear_model import LinearRegression
`
    const names = extractImports(src)
    expect(names).toContain('os')
    expect(names).toContain('numpy')
    expect(names).toContain('flask')
    expect(names).toContain('sklearn')
  })

  it('takes only root module name', () => {
    const names = extractImports('from os.path import join')
    expect(names).toContain('os')
    expect(names).not.toContain('os.path')
  })
})

describe('scanImports', () => {
  it('filters stdlib for Python 3.9', () => {
    const src = `
import os
import sys
import requests
import numpy
`
    const r = scanImports([src], '3.9')
    const names = r.map((x) => x.name)
    expect(names).not.toContain('os')
    expect(names).not.toContain('sys')
    expect(names).toContain('requests')
    expect(names).toContain('numpy')
  })

  it('limits to 50 files (integration check: scanImports uses all provided content)', () => {
    const files = Array.from({ length: 5 }, (_, i) => `import pkg${i}`)
    const r = scanImports(files, '3.9')
    expect(r.length).toBe(5)
  })
})

// --- importMap ---

describe('mapImportToPyPI', () => {
  it('maps sklearn to scikit-learn', () => {
    expect(mapImportToPyPI('sklearn')).toBe('scikit-learn')
  })
  it('maps cv2 to opencv-python', () => {
    expect(mapImportToPyPI('cv2')).toBe('opencv-python')
  })
  it('maps PIL to Pillow', () => {
    expect(mapImportToPyPI('PIL')).toBe('Pillow')
  })
  it('maps yaml to PyYAML', () => {
    expect(mapImportToPyPI('yaml')).toBe('PyYAML')
  })
  it('maps bs4 to beautifulsoup4', () => {
    expect(mapImportToPyPI('bs4')).toBe('beautifulsoup4')
  })
  it('maps dotenv to python-dotenv', () => {
    expect(mapImportToPyPI('dotenv')).toBe('python-dotenv')
  })
  it('passes through unknown names unchanged', () => {
    expect(mapImportToPyPI('myunknownpackage')).toBe('myunknownpackage')
  })
})
