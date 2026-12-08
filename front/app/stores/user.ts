import { doc, getDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { useDocument, useFirestore } from 'vuefire'
import { resolveUserRoles, type UserRole } from '~/utils/roles'

export const useUserStore = defineStore('user', () => {
  const authStore = useAuthStore()
  const toast = useToast()
  const router = useRouter()

  // Reactive Firestore document for the logged-in user
  const db = useFirestore()
  const userDocRef = computed(() =>
    authStore.currentUser?.uid
      ? doc(db, 'users', authStore.currentUser.uid)
      : null,
  )
  const { data: userProfile, pending: profileLoading } = useDocument(userDocRef)

  const roles = computed<UserRole[]>(() => resolveUserRoles(userProfile.value))
  const isMultiRole = computed(() => roles.value.length > 1)

  function hasRole(role: UserRole) {
    return roles.value.includes(role)
  }

  async function updateProfile(payload: { fullName: string, identityNumber: string, birthDate: string, phone: string }) {
    try {
      const { $functions } = useNuxtApp()
      await httpsCallable($functions, 'updateUserProfile')(payload)
      toast.add({ title: 'Profile updated successfully', color: 'success' })
    }
    catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to update profile'
      toast.add({ title: 'Error updating profile', description: msg, color: 'error' })
      throw e
    }
  }

  const usersCache = ref<Record<string, any>>({})

  async function fetchUser(uid: string) {
    if (usersCache.value[uid] || !uid) return usersCache.value[uid]

    // Mark as fetching to prevent duplicate calls
    usersCache.value[uid] = { _loading: true }

    try {
      const snap = await getDoc(doc(db, 'users', uid))
      if (snap.exists()) {
        usersCache.value[uid] = { id: snap.id, ...snap.data() }
      }
      else {
        usersCache.value[uid] = { name: 'Unknown User' }
      }
    }
    catch (e) {
      console.error('Failed to fetch user:', e)
      usersCache.value[uid] = { name: 'Unknown User' }
    }

    return usersCache.value[uid]
  }

  return {
    userProfile,
    profileLoading,
    roles,
    hasRole,
    isMultiRole,
    updateProfile,
    usersCache,
    fetchUser,
  }
})
