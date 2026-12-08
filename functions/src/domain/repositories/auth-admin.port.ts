/**
 * Port for Firebase Auth Admin operations needed by staff provisioning and lifecycle use cases.
 */
export interface AuthAdminPort {
  getUidByEmail(normalizedEmail: string): Promise<string | null>;
  setAccountDisabled(uid: string, disabled: boolean): Promise<void>;
}
