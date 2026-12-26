import { useEffect, useState } from 'react'
import type { ResourceLink } from '@shared/resources'
import { api } from '../../lib/utils'
import { error, useStudio } from '../state'
import { useApp } from '../../store/appStore'

export function useLinks() {
  const [links, set] = useState<ResourceLink[]>([])
  const project = useStudio((s) => s.current)
  const env = useStudio((s) => s.env)
  const connections = useApp((s) => s.connections)
  useEffect(() => {
    let active = true
    const refresh = () =>
      void api.resources
        .links()
        .then((data) => {
          if (active) set(data)
        })
        .catch(error)
    refresh()
    const unsubscribe = api.resources.onChange(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [connections])
  return links.filter(
    (l) => (!project || l.project === project) && connections.some((c) => c.id === l.connectionId && (!env || env === c.environmentId))
  )
}
