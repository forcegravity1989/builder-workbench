import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import { getProjectGroupingSettings } from '../../../shared/project/grouping/project-grouping-settings'
import { projectSectionIndex } from './project-sections'

export function useProjectSectionIndex() {
  const { projects, setups } = useProjectHostSetupProjection()
  const groupingSettings = useAppStore((state) => getProjectGroupingSettings(state.settings))
  return useMemo(
    () => projectSectionIndex({ projects, projectHostSetups: setups, groupingSettings }),
    [projects, setups, groupingSettings]
  )
}
