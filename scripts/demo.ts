#!/usr/bin/env tsx
/**
 * Lazarus CLI Demo
 * Usage: npx tsx scripts/demo.ts <github-url> [--override-date YYYY-MM-DD] [--ref REF] [--token TOKEN]
 *
 * Runs the full pipeline and prints the Dockerfile, requirements.lock.txt,
 * and death certificate summary to stdout.
 */

import { runPipeline } from '../src/lib/pipeline.ts'
import type { RepoInput } from '../src/lib/types.ts'

function parseArgs(argv: string[]): (RepoInput & { help?: boolean }) {
  const args = argv.slice(2)

  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    return { url: '', help: true }
  }

  const url = args[0] ?? ''
  const overrideDateIdx = args.indexOf('--override-date')
  const tokenIdx = args.indexOf('--token')
  const refIdx = args.indexOf('--ref')

  return {
    url,
    overrideDate: overrideDateIdx !== -1 ? args[overrideDateIdx + 1] : undefined,
    token: tokenIdx !== -1 ? args[tokenIdx + 1] : process.env['GITHUB_TOKEN'],
    ref: refIdx !== -1 ? args[refIdx + 1] : undefined,
  }
}

function hr(char = '─', width = 72): string {
  return char.repeat(width)
}

function printSection(title: string, content: string): void {
  console.log('\n' + hr('═'))
  console.log(`  ${title}`)
  console.log(hr('═'))
  console.log(content)
}

async function main(): Promise<void> {
  const input = parseArgs(process.argv)

  if (input.help || !input.url) {
    console.log(`
🪦 Lazarus — Resurrect dead Python code

Usage:
  npx tsx scripts/demo.ts <github-url> [options]

Options:
  --override-date YYYY-MM-DD   Use this date as the time of death instead of last commit
  --ref BRANCH_OR_SHA          Specific branch, tag, or commit SHA
  --token TOKEN                GitHub personal access token (or set GITHUB_TOKEN env var)
  --help                       Show this help

Example:
  npx tsx scripts/demo.ts https://github.com/kennethreitz/records
`)
    process.exit(0)
  }

  console.log(`\n🪦 Lazarus — Resurrecting ${input.url}\n`)

  if (input.overrideDate) {
    console.log(`📅 Using override date: ${input.overrideDate}`)
  }

  try {
    console.log('⏳ Running pipeline...\n')
    const result = await runPipeline(input)
    const { meta, kit, certificate } = result

    // Summary header
    console.log(hr('═'))
    console.log('  LAZARUS RESURRECTION SUMMARY')
    console.log(hr('═'))
    console.log(`Repository  : ${meta.owner}/${meta.repo}`)
    console.log(`Time of Death: ${meta.timeOfDeath}`)
    console.log(`Head SHA     : ${meta.headSha}`)
    console.log(`Python       : ${
      // Extract pythonVersion from kit — it's encoded in the dockerfile
      kit.dockerfile.includes('FROM python:') 
        ? kit.dockerfile.match(/FROM python:(\S+)-slim\s*$/m)?.[1] ?? 'unknown'
        : 'unknown'
    }`)
    console.log(`Strategy     : ${kit.dockerfileStrategy}`)
    console.log(`Confidence   : ${certificate.overallConfidence.toUpperCase()}`)
    console.log(`Rate limit   : ${result.rateLimitRemaining ?? 'unknown'} remaining`)

    if (result.warnings.length > 0) {
      console.log('\n⚠️  Pipeline warnings:')
      for (const w of result.warnings) {
        console.log(`   • ${w}`)
      }
    }

    // Dockerfile
    printSection('📄 Dockerfile', kit.dockerfile)

    // Lock file
    printSection(
      '🔒 requirements.lock.txt',
      kit.lockfile.trim() || '(empty — no packages resolved)',
    )

    // uv one-liner
    printSection('⚡ uv one-liner', `  $ ${kit.uvOneLiner}`)

    // Death certificate
    printSection('💀 Death Certificate', '')
    console.log(`Overall Confidence: ${certificate.overallConfidence.toUpperCase()}`)
    console.log(`Total items: ${certificate.items.length}`)

    if (certificate.items.length === 0) {
      console.log('\n✅ No issues found. This kit should work!')
    } else {
      const blockers = certificate.items.filter((i) => i.severity === 'blocker')
      const warnings = certificate.items.filter((i) => i.severity === 'warning')

      if (blockers.length > 0) {
        console.log(`\n🚫 BLOCKERS (${blockers.length}):`)
        for (const item of blockers) {
          const pkg = item.package ? `[${item.package}] ` : ''
          console.log(`   • ${pkg}${item.reason}: ${item.detail}`)
        }
      }

      if (warnings.length > 0) {
        console.log(`\n⚠️  WARNINGS (${warnings.length}):`)
        for (const item of warnings) {
          const pkg = item.package ? `[${item.package}] ` : ''
          console.log(`   • ${pkg}${item.reason}: ${item.detail}`)
        }
      }

      if (blockers.length > 0) {
        console.log(
          '\n⚠️  This kit may not run without manual intervention. Review the blockers above.',
        )
      }
    }

    console.log('\n' + hr('═'))
    console.log('  Done! Use the Dockerfile and requirements files to resurrect this repo.')
    console.log(hr('═') + '\n')

    process.exit(certificate.overallConfidence === 'low' ? 1 : 0)
  } catch (err: unknown) {
    const e = err as { kind?: string; message?: string }

    if (e.kind === 'GithubNotFoundError') {
      console.error(`\n❌ ${e.message}`)
      process.exit(1)
    }
    if (e.kind === 'GithubRateLimitError') {
      console.error(`\n⏱️  ${e.message}`)
      console.error('Set GITHUB_TOKEN env var or pass --token to continue.')
      process.exit(1)
    }
    if (e.kind === 'ValidationError') {
      console.error(`\n❌ Validation error: ${e.message}`)
      process.exit(1)
    }

    console.error('\n❌ Unexpected error:')
    console.error(err)
    process.exit(1)
  }
}

void main()
