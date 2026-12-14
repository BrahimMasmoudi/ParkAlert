<template>
  <div class="space-y-2">
    <div
      v-if="showTypeSelector"
      class="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
      role="radiogroup"
      :aria-label="t('plate.selectorLabel')"
    >
      <UButton
        v-for="option in PLATE_TYPE_OPTIONS"
        :key="option"
        type="button"
        size="xs"
        :variant="plateType === option ? 'solid' : 'outline'"
        :color="plateType === option ? 'primary' : 'neutral'"
        :disabled="disabled"
        :data-testid="`plate-type-${option}`"
        class="justify-center font-medium"
        @click="selectType(option)"
      >
        {{ t(PLATE_RULES[option].labelKey) }}
      </UButton>
    </div>

    <UInput
      :id="inputId"
      dir="ltr"
      :model-value="modelValue"
      :placeholder="currentRule.placeholder"
      :disabled="disabled"
      :size="size"
      :color="showBaselineError ? 'error' : 'neutral'"
      :class="['w-full uppercase font-mono', inputClass]"
      @update:model-value="onInput"
      @blur="onBlur"
    />

    <div
      v-if="preview && preview !== modelValue.trim()"
      class="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300"
    >
      <span>{{ t('plate.previewLabel') }}</span>
      <UBadge
        color="neutral"
        variant="subtle"
        size="sm"
        class="font-mono tracking-wider"
      >
        {{ preview }}
      </UBadge>
    </div>

    <p v-if="currentRule.hintKey" class="text-xs text-neutral-500 dark:text-neutral-400">
      {{ t(currentRule.hintKey) }}
    </p>

    <p v-if="showBaselineError" class="text-xs text-red-700 dark:text-red-400 font-medium">
      {{ t('plate.baselineError') }}
    </p>

    <p
      v-else-if="softWarningKey"
      data-testid="plate-soft-warning"
      class="text-xs text-amber-700 dark:text-amber-400 font-medium"
    >
      {{ t(softWarningKey) }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  PLATE_RULES,
  PLATE_TYPE_OPTIONS,
  useVehicleValidation,
  type PlateType,
} from '~/composables/useVehicleValidation'

const props = withDefaults(defineProps<{
  modelValue: string
  plateType?: PlateType
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg' | 'xl'
  inputClass?: string
  inputId?: string
  showTypeSelector?: boolean
}>(), {
  plateType: 'FR',
  disabled: false,
  size: 'lg',
  inputClass: '',
  inputId: undefined,
  showTypeSelector: true,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:plateType': [value: PlateType]
}>()

const { t } = useI18n()
const {
  formatPlateOnBlur,
  getPlatePreview,
  getSoftPlateWarningKey,
  isPlateBaselineValid,
} = useVehicleValidation()

const touched = ref(false)

const currentRule = computed(() => PLATE_RULES[props.plateType] ?? PLATE_RULES.FR)
const preview = computed(() => getPlatePreview(props.modelValue, props.plateType))
const showBaselineError = computed(() => {
  if (!touched.value || !props.modelValue.trim()) return false
  return !isPlateBaselineValid(props.modelValue, props.plateType)
})
const softWarningKey = computed(() => {
  if (!touched.value) return null
  return getSoftPlateWarningKey(props.modelValue, props.plateType)
})

function selectType(nextType: PlateType) {
  emit('update:plateType', nextType)
  if (props.modelValue.trim() && touched.value) {
    emit('update:modelValue', formatPlateOnBlur(props.modelValue, nextType))
  }
}

function onInput(val: string | number) {
  emit('update:modelValue', String(val ?? ''))
}

function onBlur() {
  touched.value = true
  if (props.modelValue.trim()) {
    emit('update:modelValue', formatPlateOnBlur(props.modelValue, props.plateType))
  }
}
</script>
