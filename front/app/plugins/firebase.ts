import type { Firestore } from 'firebase/firestore/lite'
import type { Functions } from 'firebase/functions'
import type { Messaging } from 'firebase/messaging'
import type { FirebaseStorage } from 'firebase/storage'
import {
    getAnalytics,
    type Analytics,
    setUserId,
    setUserProperties,
} from 'firebase/analytics'
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator } from 'firebase/firestore'
import { useFirebaseApp, useFirestore, getCurrentUser, useFirebaseStorage } from 'vuefire'
import { getMessaging } from 'firebase/messaging'
import { initializeAppCheck, ReCaptchaV3Provider, CustomProvider, getToken } from 'firebase/app-check'
import { connectStorageEmulator } from 'firebase/storage'

type RemoteConfig = Record<string, any>

declare module '#app' {
    interface NuxtApp {
        $firestore: Firestore
        $functions: Functions
        $storage: FirebaseStorage
        $remoteConfig: RemoteConfig
        $analytics: Analytics
        $messaging: Messaging
    }
}

declare module 'vue' {
    interface ComponentCustomProperties {
        $firestore: Firestore
        $functions: Functions
        $storage: FirebaseStorage
        $remoteConfig: RemoteConfig
        $analytics: Analytics
    }
}

declare module '@vue/runtime-core' {
    interface ComponentCustomProperties {
        $firestore: Firestore
        $functions: Functions
        $storage: FirebaseStorage
        $remoteConfig: RemoteConfig
        $analytics: Analytics
    }
}

export default defineNuxtPlugin(async ({ provide, $config }) => {
    const {
        auth: authConfig,
        firestore: firestoreConfig,
        storage: storageConfig,
        functions: functionsConfig,
        analytics: analyticsConfig,
    } = $config.public.firebase

    const firebaseApp = useFirebaseApp()

    if (import.meta.client) {
        const authInstance = getAuth(firebaseApp)
        if (authConfig?.enableEmulator && !authInstance.emulatorConfig) {
            connectAuthEmulator(
                authInstance,
                `http://${authConfig.emulatorHost || '127.0.0.1'}:${authConfig.emulatorPort || 9099}`,
                { disableWarnings: true },
            )
        }
    }

    if (import.meta.client) {
        const siteKey = import.meta.env.VITE_FIREBASE_APP_CHECK_SITE_KEY || 'dummy-key'
        const windowDebugToken = (window as any).FIREBASE_APPCHECK_DEBUG_TOKEN
        const envDebugToken = import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN
        const isCypress = Boolean((window as any).Cypress)

        if (windowDebugToken || envDebugToken) {
            // Expose debug token on window so ReCaptchaV3Provider exchanges it for a valid App Check JWT
            (window as any).FIREBASE_APPCHECK_DEBUG_TOKEN = windowDebugToken || envDebugToken
        }

        if (isCypress && !windowDebugToken && !envDebugToken) {
            try {
                initializeAppCheck(firebaseApp, {
                    provider: new CustomProvider({
                        getToken: () => Promise.resolve({
                            token: 'placeholder-token',
                            expireTimeMillis: Date.now() + 3600000
                        })
                    }),
                    isTokenAutoRefreshEnabled: true,
                })
            } catch (e) {
                console.debug('App Check already initialized or failed:', e)
            }
        } else {
            try {
                const appCheck = initializeAppCheck(firebaseApp, {
                    provider: new ReCaptchaV3Provider(siteKey),
                    isTokenAutoRefreshEnabled: true,
                })
                if (isCypress) {
                    (window as any).__appCheckDebugInfo = {
                        mode: 'recaptcha-debug',
                        hasDebugToken: Boolean(windowDebugToken || envDebugToken),
                    }
                    void getToken(appCheck).then(
                        () => {
                            (window as any).__appCheckDebugInfo.tokenOk = true
                        },
                        (err: unknown) => {
                            (window as any).__appCheckDebugInfo.tokenError = err instanceof Error ? err.message : String(err)
                        },
                    )
                }
            } catch (e) {
                if (isCypress) {
                    (window as any).__appCheckDebugInfo = {
                        mode: 'recaptcha-debug',
                        initError: e instanceof Error ? e.message : String(e),
                    }
                }
                console.debug('App Check already initialized or failed:', e)
            }
        }
    }

    const firestoreInstance = useFirestore()
    const storageInstance = useFirebaseStorage()

    provide('firestore', firestoreInstance)
    provide('storage', storageInstance)

    if (import.meta.client && firestoreConfig?.enableEmulator) {
        try {
            connectFirestoreEmulator(
                firestoreInstance,
                firestoreConfig.emulatorHost || '127.0.0.1',
                firestoreConfig.emulatorPort || 8080,
            )
        } catch (e) {
            console.debug('Firestore emulator already connected:', e)
        }
    }

    if (import.meta.client && (storageConfig?.enableEmulator || import.meta.dev)) {
        try {
            connectStorageEmulator(
                storageInstance,
                storageConfig?.emulatorHost || '127.0.0.1',
                storageConfig?.emulatorPort || 9199,
            )
        } catch (e) {
            console.debug('Storage emulator already connected:', e)
        }
    }

    if (functionsConfig.enable) {
        const functionsInstance = getFunctions(firebaseApp, 'europe-west3')
        if (functionsConfig.enableEmulator) {
            connectFunctionsEmulator(functionsInstance, '127.0.0.1', 5001)
        }
        provide('functions', functionsInstance)
    }

    if (analyticsConfig?.enable) {
        const analyticsInstance = getAnalytics(firebaseApp)
        const user = useCurrentUser()
        if (user?.value?.uid) {
            setUserId(analyticsInstance, user.value?.uid)
            setUserProperties(analyticsInstance, {
                email: user.value?.email,
                displayName: user.value?.displayName,
            })
        }

        provide('analytics', analyticsInstance)
    }

    if (import.meta.client) {
        try {
            const messaging = getMessaging(firebaseApp)
            provide('messaging', messaging)
        } catch (e) {
            console.error('Messaging init failed:', e)
        }
    }
})