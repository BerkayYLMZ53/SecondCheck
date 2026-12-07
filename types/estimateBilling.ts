import type { PriceAssessment } from './product';

export const SINGLE_ESTIMATE_PRODUCT = 'secondcheck_estimate_1';
export const MONTHLY_PRO_PRODUCT = 'secondcheck_pro_monthly';

export interface Estimate {
  assessment: PriceAssessment;
  askingPrice: number;
  min: number;
  fair: number;
  max: number;
}

export interface EstimateQuota {
  freeLeft: number;
  paidLeft: number;
  pro: boolean;
  resetsAt: string;
}

export interface EstimateSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
}
