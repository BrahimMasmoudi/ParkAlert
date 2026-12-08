import { getAuth } from 'firebase-admin/auth';
import { AuthAdminPort } from '../../../domain/repositories/auth-admin.port';

/**
 * Firebase Admin Auth adapter for resolving users by email and toggling account disabled status.
 */
export class FirebaseAuthAdminAdapter implements AuthAdminPort {
  async getUidByEmail(normalizedEmail: string): Promise<string | null> {
    try {
      const record = await getAuth().getUserByEmail(normalizedEmail);
      return record.uid;
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/user-not-found') {
        return null;
      }
      throw error;
    }
  }

  async setAccountDisabled(uid: string, disabled: boolean): Promise<void> {
    const auth = getAuth();
    await auth.updateUser(uid, { disabled });
    if (disabled) {
      await auth.revokeRefreshTokens(uid);
    }
  }
}
