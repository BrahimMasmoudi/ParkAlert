import type { PlateType } from '../value-objects/plate';

export type ReportStatus = 'pending' | 'investigated' | 'resolved';

export type ReportPhotoSlot = 'context' | 'plate' | 'extra';

export interface ReportPhoto {
  path: string;
  slot: ReportPhotoSlot;
}

export type EnforcementAuditAction =
  | 'UPDATE_REPORT_PLATE'
  | 'DISMISS_REPORT'
  | 'ISSUE_FINE'
  | 'DISPUTE_FINE'
  | 'DISMISS_DISPUTE'
  | 'CANCEL_FINE'
  | 'PAY_FINE'
  | 'USER_PROVISIONED'
  | 'PRE_REGISTER_STAFF'
  | 'CANCEL_PRE_REGISTRATION'
  | 'UPDATE_STAFF_ROLE'
  | 'DISABLE_USER'
  | 'ENABLE_USER';

export interface EnforcementAuditLog {
  id?: string;
  targetType: 'report' | 'fine' | 'user' | 'pre_registration';
  targetId: string;
  actorId: string;
  action: EnforcementAuditAction;
  originalPlate?: string;
  issuedPlate?: string;
  previousRoles?: string[];
  newRoles?: string[];
  previousStatus?: string;
  newStatus?: string;
  reason?: string;
  paymentReference?: string;
  paymentProvider?: string;
  timestamp: Date | any;
}

export interface Report {
  id?: string;
  agentId: string;
  plateNumber: string;
  plateNumberNormalized?: string;
  plateType?: PlateType;
  plateKey?: string;
  location?: { lat: number; lng: number } | null;
  photos?: ReportPhoto[];
  photoUrl?: string;
  address?: string;
  status: ReportStatus;
  originalPlateNumber?: string;
  plateCorrectedBy?: string;
  plateCorrectedAt?: Date | any;
  resolutionReason?: string;
  resolvedBy?: string;
  resolvedAt?: Date | any;
  timestamp: Date | any;
}
