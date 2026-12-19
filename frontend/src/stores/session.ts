import { create } from 'zustand'
import type { Me } from '@/contracts/access'
import { mockEnabled } from '@/app/config'
const key = mockEnabled
  ? 'radloop.demo.session'
  : 'radloop.session.' + (import.meta.env.VITE_API_BASE_URL || 'same-origin')
const storage = typeof sessionStorage === 'undefined' ? undefined : sessionStorage
interface State {
  token: string | null
  me: Me | null
  expired: boolean
  accessRevision: number
  forgetAccess: () => void
  open: (token: string) => void
  identify: (me: Me) => void
  clear: (expired?: boolean) => void
}
export const useSession = create<State>((set) => ({
  token: storage?.getItem(key) ?? null,
  me: null,
  expired: false,
  accessRevision: 0,
  forgetAccess: () => set((s) => ({ accessRevision: s.accessRevision + 1, me: null })),
  open: (token) => {
    storage?.setItem(key, token)
    set({ token, me: null, expired: false })
  },
  identify: (me) => set({ me }),
  clear: (expired = false) => {
    storage?.removeItem(key)
    set({ token: null, me: null, expired })
  },
}))
export function useMe() {
  return useSession((s) => s.me)!
}
export const useCan = (key: Me['permissions'][number]) =>
  useSession((s) => !!s.me?.permissions.includes(key))
