import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { authService } from '@/services'
import { useSession } from '@/stores/session'
import { useData } from '@/hooks/data'
import Login from '@/pages/auth/Login'
import { Bind, FirstPassword } from '@/pages/auth/Account'
import { Exception, Loading } from '@/pages/exception/Exception'
import { basePath } from '@/router/navigation'
import { normalizeError } from '@/api/errors'
const Workspace = lazy(() => import('./router/Workspace').then((m) => ({ default: m.Workspace })))
export default function App() {
  const { token, me, identify } = useSession(),
    loc = useLocation()
  const profile = useData('me', () => authService.getCurrentUser(), null, !!token)
  useEffect(() => {
    if (profile.data) identify(profile.data)
  }, [identify, profile.data])
  useEffect(() => {
    if (!me) return
    const timeout = window.setTimeout(
      () => useSession.getState().clear(true),
      Math.max(0, Date.parse(me.expiresAt) - Date.now()),
    )
    return () => clearTimeout(timeout)
  }, [me])
  if (!token)
    return (
      <Routes>
        <Route path="/login" element={<Login key="login" />} />
        <Route path="/register" element={<Login key="register" />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  if (profile.error) {
    const e = normalizeError(profile.error)
    return <Exception code={e.status} message={e.message} retry={() => void profile.refetch()} />
  }
  if (!me || profile.data !== me) return <Loading />
  if (me.forceChange) return <FirstPassword />
  if (me.role === 'PATIENT' && !me.patientId) return <Bind />
  if (['/', '/login', '/register'].includes(loc.pathname)) return <Navigate replace to={basePath(me)} />
  if (
    /^\/(doctor|nurse|admin|patient)(\/|$)/.test(loc.pathname) &&
    loc.pathname.split('/')[1] !== me.role.toLowerCase()
  )
    return <Exception code={403} />
  return (
    <Suspense fallback={<Loading />}>
      <Workspace />
    </Suspense>
  )
}
