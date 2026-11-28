#!/usr/bin/env tsx
/**
 * Lazarus MCP server (stdio).
 *
 * Exposes one tool, `resurrect_repo`, that runs the exact same pipeline as the web app
 * (src/lib/pipeline.ts) — the lib modules take an injectable fetch, so Node's global
 * fetch is passed straight through with no changes.
 *
 * Run:      npx tsx mcp/server.ts
 * Register: see README → "Use it from your AI assistant (MCP)".
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { runPipeline } from '../src/lib/pipeline.ts'

const server = new McpServer({ name: 'lazarus', version: '0.1.0' })

server.tool(
  'resurrect_repo',
  'Resurrect a dead Python GitHub repository: find its time of death, the Python version and ' +
    'every package version that existed then, and return a Dockerfile, a date-locked ' +
    'requirements.lock.txt, RESURRECTION.md and a death certificate listing what may still break.',
  {
    url: z.string().describe('GitHub repository URL, e.g. https://github.com/jmcarp/robobrowser'),
    ref: z.string().optional().describe('Branch, tag or commit SHA (default: default branch)'),
    overrideDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('Use this date (YYYY-MM-DD) as the time of death instead of the last commit'),
    token: z.string().optional().describe('GitHub token; falls back to the GITHUB_TOKEN env var'),
  },
  async ({ url, ref, overrideDate, token }) => {
    try {
      const result = await runPipeline(
        { url, ref, overrideDate, token: token ?? process.env.GITHUB_TOKEN },
        globalThis.fetch,
      )
      const summary =
        `${result.meta.owner}/${result.meta.repo} died ${result.meta.timeOfDeath.slice(0, 10)}; ` +
        `Python ${result.pythonVersion}, ${result.resolvedCount} packages pinned, ` +
        `confidence ${result.certificate.overallConfidence}, ` +
        `${result.certificate.items.filter((i) => i.severity === 'blocker').length} blocker(s).`
      return {
        content: [
          { type: 'text', text: summary },
          {
            type: 'text',
            text: JSON.stringify(
              {
                meta: result.meta,
                pythonVersion: result.pythonVersion,
                kit: result.kit,
                certificate: result.certificate,
                warnings: result.warnings,
              },
              null,
              2,
            ),
          },
        ],
      }
    } catch (e) {
      const message =
        e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e)
      return { isError: true, content: [{ type: 'text', text: `Lazarus failed: ${message}` }] }
    }
  },
)

await server.connect(new StdioServerTransport())
