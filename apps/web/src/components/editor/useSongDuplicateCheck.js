import { useEffect, useRef, useState } from 'react'
import { fetchSongDuplicates } from '@gracechords/core'
import { supabase } from '../../lib/supabase'

export default function useSongDuplicateCheck(form, routeKey, translationSourceSlug) {
  const activeCheck = useRef(null)
  const [duplicateWarning, setDuplicateWarning] = useState(null)

  // A warning only applies to the form and editor route that requested it.
  useEffect(() => () => activeCheck.current?.abort(), [form, routeKey])

  async function confirmNewSong() {
    if (activeCheck.current) return false
    const controller = new AbortController()
    activeCheck.current = controller
    const { signal } = controller
    try {
      const matches = await fetchSongDuplicates(supabase, form, signal)
      if (signal.aborted) return false
      if (matches.length === 0) return true

      return await new Promise(resolve => {
        function finish(confirmed) {
          signal.removeEventListener('abort', cancel)
          setDuplicateWarning(null)
          resolve(confirmed)
        }
        const cancel = () => finish(false)
        signal.addEventListener('abort', cancel, { once: true })
        setDuplicateWarning({ matches, translationSourceSlug, onCancel: cancel, onContinue: () => finish(true) })
      })
    } catch (error) {
      if (signal.aborted) return false
      throw new Error(`Could not check for duplicate songs. ${error.message}`)
    } finally {
      activeCheck.current = null
    }
  }

  return { confirmNewSong, duplicateWarning }
}
