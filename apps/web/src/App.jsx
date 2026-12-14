import React from 'react'
import { Routes, Route, Outlet, useLocation } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import lazyRoute from './utils/app/lazyRoute'
import HomeDashboard from './pages/HomeDashboardPage'
import Songs from './pages/SongsPage'
import SongView from './pages/SongViewPage'
const Setlist = lazyRoute(() => import('./pages/SetlistWorkspacePage'))
const ReadingsPage = lazyRoute(() => import('./pages/ReadingsPage'))
import Bundle from './pages/BundlePage'
const Songbook = lazyRoute(() => import('./pages/SongbookPage'))
const About = lazyRoute(() => import('./pages/AboutPage'))
const PrivacyPage = lazyRoute(() => import('./pages/PrivacyPage'))
const TermsPage = lazyRoute(() => import('./pages/TermsPage'))
const LicensesPage = lazyRoute(() => import('./pages/LicensesPage'))
const DeleteAccountPage = lazyRoute(() => import('./pages/DeleteAccountPage'))
const LoginPage = lazyRoute(() => import('./pages/LoginPage'))
const SignupPage = lazyRoute(() => import('./pages/SignupPage'))
const ProfilePage = lazyRoute(() => import('./pages/ProfilePage'))
const SongStatsPage = lazyRoute(() => import('./pages/SongStatsPage'))
const AuthCallbackPage = lazyRoute(() => import('./pages/AuthCallbackPage'))
const ResetPasswordPage = lazyRoute(() => import('./pages/ResetPasswordPage'))
const ForgotPasswordPage = lazyRoute(() => import('./pages/ForgotPasswordPage'))
const AdminPage = lazyRoute(() => import('./pages/AdminPage'))
const AdminStatsPage = lazyRoute(() => import('./pages/AdminStatsPage'))
const EditorPage = lazyRoute(() => import('./pages/EditorPage'))
const PortalEditorPage = lazyRoute(() => import('./pages/portal/EditorPage'))
const AuditLogPage = lazyRoute(() => import('./components/editor/AuditLogPanel'))
const DownloadPage = lazyRoute(() => import('./pages/DownloadPage'))
const PostsPage = lazyRoute(() => import('./pages/PostsPage'))
const PostDetailPage = lazyRoute(() => import('./pages/PostDetailPage'))
const NotFoundPage = lazyRoute(() => import('./pages/NotFoundPage'))
const SessionViewer = lazyRoute(() => import('./pages/SessionViewerPage'))
const ManagePostsPage = lazyRoute(() => import('./pages/portal/ManagePostsPage'))
const EditPostPage = lazyRoute(() => import('./pages/portal/EditPostPage'))
import NavBar from './components/ui/Navbar'
import RoleGuard from './components/auth/RoleGuard'
const WorshipMode = lazyRoute(() => import('./pages/WorshipModePage'))
import ErrorBoundary from './components/ErrorBoundary'
const WorshipSetRoute = lazyRoute(() => import('./pages/WorshipSetRoutePage'))
import Toast from './components/Toast'
import AnnouncementStrip from './components/AnnouncementStrip'
import SiteDisclaimer from './components/SiteDisclaimer'
import EditorFab from './components/EditorFab'
import OfflineBanner from './components/OfflineBanner'

export default function App(){
  return (
    <ErrorBoundary>
      {/* Pages without their own <title> fall back to this instead of keeping
          the previous route's title. */}
      <Helmet defaultTitle="GraceChords" />
      <React.Suspense fallback={<RouteLoading fullHeight />}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<HomeDashboard />} />
            <Route path="/songs" element={<Songs />} />
            <Route path="/about" element={<About />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/licenses" element={<LicensesPage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
            <Route path="/download" element={<DownloadPage />} />
            <Route path="/song/:id" element={<SongView />} />
            <Route path="/songs/:id" element={<SongView />} />
            <Route path="/:language/songs/:id" element={<SongView />} />
            <Route path="/setlists" element={<Setlist />} />
            <Route path="/setlists/:id" element={<Setlist />} />
            <Route path="/setlist" element={<Setlist />} />
            <Route path="/setlist/:songIds" element={<Setlist />} />
            <Route path="/set/:code" element={<Setlist />} />
            <Route path="/reading" element={<ReadingsPage />} />
            <Route path="/bundle" element={<Bundle />} />
            <Route path="/songbook" element={<Songbook />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/song-stats" element={<SongStatsPage />} />
            <Route path="/admin" element={<RoleGuard minRole="admin"><AdminPage /></RoleGuard>} />
            <Route path="/admin/stats" element={<RoleGuard minRole="admin"><AdminStatsPage /></RoleGuard>} />
            <Route path="/editor" element={<RoleGuard minRole="editor"><EditorPage /></RoleGuard>} />
            <Route path="/portal/editor" element={<RoleGuard minRole="user"><PortalEditorPage /></RoleGuard>} />
            <Route path="/portal/editor/:slug" element={<RoleGuard minRole="user"><PortalEditorPage /></RoleGuard>} />
            <Route path="/portal/audit" element={<RoleGuard minRole="admin"><AuditLogPage /></RoleGuard>} />
            <Route path="/portal/posts" element={<RoleGuard minRole="editor"><ManagePostsPage /></RoleGuard>} />
            <Route path="/portal/posts/new" element={<RoleGuard minRole="editor"><EditPostPage /></RoleGuard>} />
            <Route path="/portal/posts/:id/edit" element={<RoleGuard minRole="editor"><EditPostPage /></RoleGuard>} />
            <Route path="/posts" element={<PostsPage />} />
            <Route path="/posts/:slug" element={<PostDetailPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          {/* Fallbacks for the two paths the mobile app claims (iOS Universal
              Links / Android App Links). They are only ever requested BY the
              app, but the link still has to work when it is opened somewhere
              the app is not installed — a desktop browser, or a phone without
              it. Same components as the browser-initiated routes: the Supabase
              client reads the recovery/confirmation tokens off the URL the same
              way whichever path served the page. Web's own /auth/callback and
              /reset-password stay unclaimed — see
              apps/web/public/.well-known/README.md. */}
          <Route path="/app/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/app/reset-password" element={<ResetPasswordPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/worship/:songIds?" element={<WorshipMode />} />
          <Route path="/worship/set/:code" element={<WorshipSetRoute />} />
          <Route path="/s/:code" element={<SessionViewer />} />
        </Routes>
      </React.Suspense>
      <SiteDisclaimer />
      <Toast />
      <EditorFab />
    </ErrorBoundary>
  )
}

// Fills the viewport when it stands in for the whole layout (the outer boundary,
// before a lazy page outside the layout loads): otherwise the footer renders
// right under it and jumps down when the page arrives (CLS ~0.18 on /posts).
function RouteLoading({ fullHeight = false }){
  return (
    <div className={`container${fullHeight ? ' gc-route-loading--full' : ''}`}>
      <h3>Loading...</h3>
    </div>
  )
}

function Layout(){
  const { pathname } = useLocation()
  return (
    <div className="App">
      {/* Above the sticky navbar and not sticky itself, so it scrolls away and
          the nav keeps its top:0 anchor. */}
      <AnnouncementStrip />
      <OfflineBanner />
      <NavBar />
      <main id="main" className="Route">
        {/* Route-level boundary: a crashing page keeps the nav usable, and
            navigating elsewhere clears the error. */}
        <ErrorBoundary resetKey={pathname}>
          {/* Lazy pages suspend here, inside the layout, so the nav stays and
              the footer stays below the fold while their code loads. */}
          <React.Suspense fallback={<RouteLoading />}>
            <Outlet />
          </React.Suspense>
        </ErrorBoundary>
      </main>
    </div>
  )
}
