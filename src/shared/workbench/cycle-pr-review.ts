import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { validatePlanningVersion, type VersionWorkflow } from './version-document'

export type CyclePrFileEntry = {
  path: string
  oldPath?: string | null
  status?: string
}

export type CyclePrClassificationInput = {
  headRefName?: string | null
  files?: readonly CyclePrFileEntry[] | null
}

export type CyclePrTarget = {
  workflow: VersionWorkflow
  version: string
  filePath: string
  fileStatus?: string
  oldPath?: string
}

const MATERIAL_FILE_RE = /^\.bw\/planning\/([^/]+)\/(data|acceptance)\.json$/
const BRANCH_FLOW_RE = /^bw\/([^/]+)\/(plan|acceptance)$/

function isValidVersion(version: string): boolean {
  try {
    validatePlanningVersion(version)
    return true
  } catch {
    return false
  }
}

function matchBranchFlow(branch: string | null | undefined): {
  workflow: VersionWorkflow
  version: string
} | null {
  if (!branch) {
    return null
  }
  const trimmed = branch.trim().replace(/^refs\/heads\//, '')
  const match = BRANCH_FLOW_RE.exec(trimmed)
  if (!match) {
    return null
  }
  const version = match[1]
  const workflow: VersionWorkflow = match[2] === 'acceptance' ? 'acceptance' : 'plan'
  if (!isValidVersion(version)) {
    return null
  }
  return { workflow, version }
}

function matchMaterialFile(file: CyclePrFileEntry): CyclePrTarget | null {
  const candidates = [file.path, file.oldPath].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    const normalized = candidate.replace(/\\/g, '/').replace(/^\/+/, '')
    const match = MATERIAL_FILE_RE.exec(normalized)
    if (!match) {
      continue
    }
    const version = match[1]
    const workflow: VersionWorkflow = match[2] === 'acceptance' ? 'acceptance' : 'plan'
    if (!isValidVersion(version)) {
      continue
    }
    return {
      workflow,
      version,
      filePath: normalized,
      fileStatus: file.status,
      oldPath: file.oldPath ?? undefined
    }
  }
  return null
}

/**
 * Classifies whether a PR/MR is a version planning or acceptance material PR.
 * File path match takes precedence because it yields the exact version and file
 * status; branch naming (`bw/<version>/plan` or `bw/<version>/acceptance`)
 * disambiguates multi-file PRs and acts as a fallback when file lists are not
 * yet loaded.
 */
export function classifyCyclePr(input: CyclePrClassificationInput): CyclePrTarget | null {
  const branchMatch = matchBranchFlow(input.headRefName)
  const fileMatches: CyclePrTarget[] = []
  for (const file of input.files ?? []) {
    const matched = matchMaterialFile(file)
    if (matched) {
      fileMatches.push(matched)
    }
  }

  if (fileMatches.length > 0) {
    if (branchMatch) {
      const exact = fileMatches.find(
        (item) => item.workflow === branchMatch.workflow && item.version === branchMatch.version
      )
      if (exact) {
        return exact
      }
      const sameWorkflow = fileMatches.find((item) => item.workflow === branchMatch.workflow)
      if (sameWorkflow) {
        return sameWorkflow
      }
    }
    // Prefer acceptance when both plan and acceptance materials are touched without a disambiguating branch.
    return fileMatches.find((item) => item.workflow === 'acceptance') ?? fileMatches[0] ?? null
  }

  if (branchMatch) {
    return {
      workflow: branchMatch.workflow,
      version: branchMatch.version,
      filePath: `.bw/planning/${branchMatch.version}/${branchMatch.workflow === 'acceptance' ? 'acceptance.json' : 'data.json'}`
    }
  }

  return null
}

export const ReviewVerdictEventSchema = lazyZodSchema(() =>
  z.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT'])
)
export type ReviewVerdictEvent = z.infer<typeof ReviewVerdictEventSchema>

export const SubmitReviewVerdictSchema = lazyZodSchema(() =>
  z.object({
    repo: z.string().trim().min(1),
    prNumber: z.number().int().positive(),
    event: ReviewVerdictEventSchema,
    body: z.string().max(65_535).optional(),
    prRepo: z
      .object({
        host: z.string().trim().min(1).optional(),
        owner: z.string().trim().min(1),
        repo: z.string().trim().min(1)
      })
      .nullable()
      .optional()
  })
)
export type SubmitReviewVerdictParams = z.infer<typeof SubmitReviewVerdictSchema>
