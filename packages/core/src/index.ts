// @gracechords/core — barrel for new code (web + mobile).
// Existing web imports continue to resolve through the thin shims left at the
// original src/utils/... paths, so this barrel is purely additive.

// ChordPro parser + types (shareable; the renderer stays web-side)
export * from './chordpro/types'
export * from './chordpro/parser'
export * from './chordpro/serialize'
export * from './chordpro/lint'
export * from './chordpro/convert'
export * from './chordpro/lexer'
export * from './chordpro/solfege'
export * from './chordpro/diatonicChords'
// Key-spelled scale-degree notes + a spelling-preserving chord root
export * from './chordpro/scaleDegrees'
// Pure text-editing helpers for the shared song editor (insert/wrap + presets)
export * from './chordpro/editing'
// Transposition + KEYS (chordpro/index.js)
export * from './chordpro/index.js'

// Bible + M'Cheyne reading domain (shared with the mobile Daily Word Reader)
export * from './bible'

// Song-domain pure helpers
export * from './songs/chords'
export * from './songs/instrumental'
export * from './songs/verseRef'
export * from './songs/songMetadata'
export * from './songs/sort'
export * from './songs/songsRepo'
// Shared song-authoring form model + slug helpers (web + mobile editors)
export * from './songs/songAuthoring'
export * from './songs/songCatalog'
export * from './songs/legacySongCatalog'
export * from './songs/slug'
// Positioned chord-sheet text → ChordPro draft (Studio's PDF import; extractor-agnostic)
export * from './songs/pdfImport'
// Personal-song CRUD, editor direct-write, and suggestion submit/review
export * from './songs/personalSongsRepo'
export * from './songs/songsWriteRepo'
export * from './songs/songSuggestions'

// Compact relative timestamps ("5m ago"), rendered from the caller's i18n
export * from './format/relativeTime'

// Setlist codec + queries + summary math + per-role limits
export * from './setlists/setcode'
export * from './setlists/setlistsRepo'
export * from './setlists/copyName'
export * from './setlists/setlistSummary'
export * from './setlists/limits'

// Live sessions: fresh code generation + row queries + Realtime subscription
export * from './sessions/sessionCode'
export * from './sessions/sessionsRepo'

// Song Stats collection: capture rule, performer-session buffer, offline
// recorder, and the play/open/counter writes (Phase 1 — nothing reads yet)
export * from './songStats/rules'
export * from './songStats/performerSession'
export * from './songStats/songStatsRepo'
export * from './songStats/recorder'
export * from './songStats/insights'
export * from './songStats/insightsSource'
export * from './songStats/sample'

// Private per-user reading reflections (Daily Word landing + journal)
export * from './reflections/types'
export * from './reflections/reflectionsRepo'

// Password policy (single source of truth) + provider-error → i18n key mapper
export * from './auth/passwordPolicy'
export * from './auth/authErrorKey'
export * from './auth/passwordChange'
export * from './auth/identities'

// Role hierarchy + canonical role read
export * from './rbac/roles'
export * from './rbac/userRole'

// Supabase factory (createGcSupabase). Web imports it via the
// '@gracechords/core/supabase/client' subpath, which works under Vite; exposing
// it on the barrel too lets Metro (React Native) consume the same factory
// without the extensionless subpath its package-exports resolver rejects.
export * from './supabase/client'
