export type UserRole = 'admin' | 'agent' | 'police' | 'owner';

export type StaffRole = 'agent' | 'police';

export type UserStatus = 'active' | 'disabled';

export interface User {
  uid: string;
  email: string;
  name: string;
  phone?: string;
  photoURL?: string;
  roles: UserRole[];
  status?: UserStatus;
  fullName?: string;
  identityNumber?: string;
  birthDate?: string;
  createdAt?: Date | any; // Using any to accommodate Firestore Timestamp or Date
  updatedAt?: Date | any;
}

export interface PreRegistration {
  email: string;
  role: StaffRole;
  createdAt?: Date | any;
  createdBy: string;
}

export interface StaffUserRow {
  uid: string | null;
  email: string;
  name: string | null;
  roles: UserRole[];
  status: UserStatus | 'pending';
  createdAt: string | null;
}

/** Normalizes an email address for case-insensitive matching and document IDs. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
