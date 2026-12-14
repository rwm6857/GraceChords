import React from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useSongs } from '../hooks/useSongs'
import { resolveSongRoute } from '../utils/songs/songUrls'
import { useAuth } from '../hooks/useAuth'
import { PencilIcon } from './Icons'

export default function EditorFab() {
  const { isLoggedIn } = useAuth()
  const location = useLocation()

  const pathname = location.pathname
  if (!isLoggedIn || !/^\/(?:[a-z]+\/)?songs?\/[^/]+\/?$/.test(pathname)) return null

  return <EditSongLink pathname={pathname} />
}

function EditSongLink({ pathname }) {
  const { songs } = useSongs()
  const entry = resolveSongRoute(songs, pathname)
  const slug = entry ? encodeURIComponent(entry.id) : pathname.match(/^\/songs?\/([^/]+)\/?$/)?.[1]
  if (!slug) return null

  return (
    <Link
      to={`/portal/editor/${slug}`}
      className="gc-editor-fab"
      aria-label="Edit this song"
      title="Edit this song"
    >
      <PencilIcon size={20} aria-hidden />
    </Link>
  )
}
