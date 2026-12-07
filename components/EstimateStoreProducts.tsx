import type { EstimateAccount } from '../services/estimateAccount';

export interface EstimateStoreProductsProps {
  account: EstimateAccount;
  report: (message: string) => void;
}

export default function EstimateStoreProducts(_props: EstimateStoreProductsProps) {
  return null;
}
