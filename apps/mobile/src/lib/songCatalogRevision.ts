import { useSyncExternalStore } from 'react'

let revision = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getSongCatalogRevision() {
  return revision
}

export function markSongCatalogChanged() {
  revision += 1
  for (const listener of listeners) listener()
}

export function useSongCatalogRevision() {
  return useSyncExternalStore(subscribe, getSongCatalogRevision, getSongCatalogRevision)
}
