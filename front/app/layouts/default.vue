<template>
  <div class="min-h-screen bg-default text-default relative">
    <AppHeader :title="route.meta.title" :role="route.meta.role" />
    <UContainer :class="[route.meta.containerClass || 'mx-auto', route.meta.containerPadding || 'py-6']">
      <slot />
    </UContainer>

    <UModal
      v-model:open="revocationModalOpen"
      :title="$t('session.role_revoked_title')"
      :dismissible="false"
    >
      <template #body>
        <div class="flex items-start gap-3">
          <UIcon
            name="lucide:shield-off"
            class="w-6 h-6 text-warning shrink-0 mt-0.5"
          />
          <p class="text-sm text-muted leading-relaxed">
            {{ $t('session.role_revoked_description') }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end w-full">
          <UButton
            id="acknowledge-revocation-btn"
            color="primary"
            @click="confirmRevocationRedirect"
          >
            {{ $t('session.continue_to_owner') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="grantedModalOpen"
      :title="$t('session.role_granted_title')"
    >
      <template #body>
        <div class="flex items-start gap-3">
          <UIcon
            name="lucide:shield-check"
            class="w-6 h-6 text-success shrink-0 mt-0.5"
          />
          <p class="text-sm text-muted leading-relaxed">
            {{ $t('session.role_granted_description', { role: grantedRole ? $t(`roles.${grantedRole}`) : '' }) }}
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="grantedModalOpen = false"
          >
            {{ $t('common.close') }}
          </UButton>
          <UButton
            id="go-to-granted-role-btn"
            color="primary"
            @click="goToGrantedWorkspace"
          >
            {{ $t('session.go_to_workspace', { role: grantedRole ? $t(`roles.${grantedRole}`) : '' }) }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import type { UserRole } from '~/utils/roles'

const route = useRoute()
const authStore = useAuthStore()
const userStore = useUserStore()
const toast = useToast()
const { t } = useI18n()

const revocationModalOpen = ref(false)
const grantedModalOpen = ref(false)
const grantedRole = ref<'agent' | 'police' | null>(null)
const previousRoles = ref<UserRole[] | null>(null)
const handlingDisable = ref(false)

watch(
  () => userStore.userProfile,
  async (profile) => {
    if (!authStore.currentUser || !profile) {
      previousRoles.value = null
      return
    }

    if (profile.status === 'disabled') {
      if (handlingDisable.value) return
      handlingDisable.value = true
      toast.add({
        title: t('session.account_disabled_title'),
        description: t('session.account_disabled_description'),
        color: 'error',
      })
      await authStore.logout()
      handlingDisable.value = false
      return
    }

    const currentRoles = [...userStore.roles]

    if (previousRoles.value !== null) {
      const addedStaffRole = currentRoles.find(
        (r): r is 'agent' | 'police' =>
          (r === 'agent' || r === 'police') && !previousRoles.value!.includes(r),
      )
      if (addedStaffRole) {
        grantedRole.value = addedStaffRole
        grantedModalOpen.value = true
      }
    }

    previousRoles.value = currentRoles

    const activeWorkspaceRole = route.meta.role
    if (
      (activeWorkspaceRole === 'agent' || activeWorkspaceRole === 'police')
      && !currentRoles.includes(activeWorkspaceRole)
    ) {
      revocationModalOpen.value = true
    }
  },
  { deep: true },
)

async function confirmRevocationRedirect() {
  revocationModalOpen.value = false
  await navigateTo('/owner')
}

async function goToGrantedWorkspace() {
  const target = grantedRole.value
  grantedModalOpen.value = false
  if (target) {
    await navigateTo(`/${target}`)
  }
}
</script>
