import { getCurrentUser, useFirebaseAuth, useFirestore } from 'vuefire'
import { signOut } from 'firebase/auth'
import { doc, getDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { resolveUserRoles, type UserRole } from '~/utils/roles'

const rolePaths: Record<UserRole, string> = {
  admin: '/admin',
  agent: '/agent',
  police: '/police',
  owner: '/owner',
}

export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return

  const user = await getCurrentUser()
  if (!user) return

  const db = useFirestore()
  const auth = useFirebaseAuth()
  const userDoc = await getDoc(doc(db, 'users', user.uid))

  let roles: UserRole[]
  let status: string

  if (!userDoc.exists()) {
    try {
      const { $functions } = useNuxtApp()
      const res = await httpsCallable($functions, 'provisionUser')({})
      const data = res.data as { roles?: unknown, status?: string }
      roles = resolveUserRoles(data)
      status = data.status ?? 'active'
    }
    catch (err) {
      console.error('Failed to provision user:', err)
      if (auth) await signOut(auth)
      if (to.path !== '/login') {
        return navigateTo('/login')
      }
      return
    }
  }
  else {
    const data = userDoc.data()
    roles = resolveUserRoles(data)
    status = typeof data?.status === 'string' ? data.status : 'active'
  }

  if (status === 'disabled') {
    if (auth) await signOut(auth)
    if (to.path !== '/login') {
      return navigateTo('/login')
    }
    return
  }

  if (roles.length === 0) {
    if (to.path !== '/login') {
      return navigateTo('/login')
    }
    return
  }

  if (roles.length === 1) {
    const targetPath = rolePaths[roles[0]!]
    if (to.path !== targetPath && !to.path.startsWith(`${targetPath}/`)) {
      return navigateTo(targetPath)
    }
    return
  }

  if (to.path === '/' || to.path === '/login') {
    return navigateTo('/select-role')
  }
  if (to.path === '/select-role') {
    return
  }

  const matchedRole = (Object.keys(rolePaths) as UserRole[]).find(
    r => to.path === rolePaths[r] || to.path.startsWith(`${rolePaths[r]}/`),
  )
  if (matchedRole && roles.includes(matchedRole)) {
    return
  }

  return navigateTo('/select-role')
})
