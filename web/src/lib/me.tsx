"use client"

// Who is looking at the page. On the open demo nobody has to sign in, so the page never waits for this; where
// signing in is required (SORTDESK_ACCESS=members) the page is replaced by the form until someone has.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { SignInPage } from "@/components/account/SignIn"
import { api, SIGNED_OUT, type Me } from "@/lib/api"
import { untilAnswered } from "@/lib/retry"

type Ctx = { me: Me | null; reload: () => Promise<void> }
const Account = createContext<Ctx>({ me: null, reload: async () => {} })

export function MeProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  // without an answer the page is as for a visitor who is not signed in
  const reload = useCallback(() => api.me().then(setMe, () => {}), [])
  useEffect(() => {
    const stop = untilAnswered(api.me, setMe)
    window.addEventListener(SIGNED_OUT, reload)
    return () => {
      stop()
      window.removeEventListener(SIGNED_OUT, reload)
    }
  }, [reload])
  const value = useMemo(() => ({ me, reload }), [me, reload])
  return <Account.Provider value={value}>{me?.required && !me.user ? <SignInPage /> : children}</Account.Provider>
}

export const useMe = () => useContext(Account)
