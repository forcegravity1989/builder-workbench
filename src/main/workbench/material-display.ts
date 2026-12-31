import { z } from 'zod'
import {
  AcceptanceMaterialSchema,
  PlanningMaterialSchema
} from '../../shared/workbench/version-material'
import {
  AcceptanceIssueMarksSchema,
  VersionTaskReferenceSchema,
  VersionTaskSnapshotSchema
} from '../../shared/workbench/version-material-common'

function validRows(value: unknown, schema: z.ZodType) {
  return Array.isArray(value) ? value.filter((row) => schema.safeParse(row).success) : undefined
}

function validEntries(value: unknown, schema: z.ZodType) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => schema.safeParse(item).success)
  )
}

/** Partial recovery is presentation-only. The writer always decodes the original strictly. */
export function displayMaterial(value: unknown, workflow: 'plan' | 'acceptance') {
  const schema = workflow === 'plan' ? PlanningMaterialSchema : AcceptanceMaterialSchema
  const parsed = schema.safeParse(value)
  if (parsed.success) {
    return parsed.data
  }
  const copy = z.record(z.string(), z.unknown()).parse(value)
  const minutes = z.record(z.string(), z.unknown()).safeParse(copy.minutes)
  if (minutes.success) {
    const data = minutes.data
    const followup = z.object({
      id: z.string().trim().min(1),
      text: z.string(),
      ...(workflow === 'plan' ? { closed: z.boolean() } : {})
    })
    const seen = new Set<string>()
    const timestamp = z.iso.datetime({ offset: true })
    copy.minutes = {
      ...data,
      confirmed: data.confirmed === true,
      consensus: validRows(data.consensus, z.string()) ?? [],
      followups: (validRows(data.followups, followup) ?? []).filter((row) => {
        const { id } = followup.parse(row)
        if (seen.has(id)) {
          return false
        }
        seen.add(id)
        return true
      }),
      confirmedAt: timestamp.safeParse(data.confirmedAt).data,
      updatedAt: timestamp.safeParse(data.updatedAt).data,
      sources: typeof data.sources === 'string' ? data.sources : undefined
    }
  } else {
    delete copy.minutes
  }
  if (workflow === 'plan') {
    copy.tasks = validRows(copy.tasks, VersionTaskReferenceSchema) ?? []
  } else {
    copy.taskSnapshot = validRows(copy.taskSnapshot, VersionTaskSnapshotSchema)
    if (Array.isArray(copy.results)) {
      copy.results = copy.results.map((row) => ({
        ...row,
        issueNotes: validEntries(row?.issueNotes, z.string()),
        issueMarks: validEntries(row?.issueMarks, AcceptanceIssueMarksSchema)
      }))
    }
  }
  return schema.parse(copy)
}
