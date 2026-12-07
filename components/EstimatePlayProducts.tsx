import type { EstimateAccount } from '../services/estimateAccount';

export interface EstimatePlayProductsProps {
  account: EstimateAccount;
  report: (message: string) => void;
}

export default function EstimatePlayProducts(_props: EstimatePlayProductsProps) {
  return null;
}
